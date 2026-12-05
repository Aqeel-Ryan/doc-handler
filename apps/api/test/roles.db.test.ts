import 'reflect-metadata';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { alertUnclaimed } from '@spot/intake/service';
import { withTenant } from '@spot/db';
import { appDb, closeDbs } from '../../../tools/dev/testkit.ts';
import { createApp } from '../src/app.module.ts';
import { call, company, ins, must, q, rfq, server, type Who } from './access-walk.kit.ts';

// The four roles at work (docs/plans/ROLES.md, as the owner amended it): deactivation gives RFQs back, "also a coordinator", the Managers switch and the manager's read-only view,
// who may be passed an RFQ, the invitations, and the last-holder rules. The route-by-route matrix is in access-walk.db.test.ts.
let http: Server, A = '';
let owner: Who, admin: Who, mina: Who, sara: Who, omar: Who, nadia: Who;

beforeAll(async () => {
  const app = await createApp({ db: appDb(), now: () => new Date() });
  await app.listen(0, '127.0.0.1');
  http = app.getHttpServer();
  server.base = `http://127.0.0.1:${(http.address() as { port: number }).port}`;
  const a = await company('Roles Freight', 'roles.test', ['sara', 'omar', 'nadia'], { owner: 'plain', manager: 'mina' });
  [A, owner, sara, omar, nadia] = [a.tenant, ...a.who] as [string, Who, Who, Who, Who];
  admin = a.admin; mina = a.manager!;
}, 120_000);
afterAll(async () => { http?.close(); await closeDbs(); });

const patch = (who: Who, id: string, body: unknown) => call('PATCH', `/team/users/${id}`, who, body);
const me = async (who: Who) => (await call('GET', '/me', who)).json;

describe('deactivation gives a person\'s open RFQs back to "unassigned", and nothing else does', () => {
  it('in the same step: open and paused RFQs go to nobody, with a timeline line and an audit line each; closed ones stay; the unclaimed alert can fire again; the person is signed out', async () => {
    const open = (await rfq(A, nadia.id)).id, paused = (await rfq(A, nadia.id, { status: 'paused' })).id, won = (await rfq(A, nadia.id, { status: 'won', stage: 'closed' })).id, others = (await rfq(A, omar.id)).id;
    await q(A, `UPDATE rfq SET unclaimed_alerted_at = now() WHERE id = $1`, [open]);
    expect((await patch(admin, nadia.id, { status: 'deactivated' })).status).toBe(200);
    const rows = await q<{ id: string; assignee_id: string | null; assigned_how: string | null; unclaimed_alerted_at: Date | null }>(A, `SELECT id, assignee_id, assigned_how, unclaimed_alerted_at FROM rfq WHERE id = ANY($1)`, [[open, paused, won, others]]);
    const by = Object.fromEntries(rows.map((r) => [r.id, r]));
    for (const id of [open, paused]) expect(by[id]).toMatchObject({ assignee_id: null, assigned_how: null, unclaimed_alerted_at: null });
    expect(by[won]!.assignee_id).toBe(nadia.id);      // a closed RFQ is history, not work
    expect(by[others]!.assignee_id).toBe(omar.id);
    for (const id of [open, paused]) {
      expect((await q(A, `SELECT 1 FROM timeline_event WHERE rfq_id = $1 AND kind = 'rfq.released'`, [id])).length).toBe(1);
      expect((await q(A, `SELECT 1 FROM audit_entry WHERE entity_id = $1 AND action = 'rfq.released'`, [id])).length).toBe(1);
    }
    expect((await q<{ data: { count: number } }>(A, `SELECT data FROM audit_entry WHERE entity_id = $1 AND action = 'user.open_rfqs_released'`, [nadia.id]))[0]!.data.count).toBe(2);
    // the RFQs are now anyone's to claim, and the unclaimed alert goes to the coordinators, not the Owner or the Admin
    expect((await call('GET', `/rfqs/${open}`, omar)).json.rfq).toMatchObject({ assignee: null, canClaim: true });
    expect((await call('GET', '/me', nadia)).status).toBe(401);
    await withTenant(appDb(), A, (tx) => alertUnclaimed(tx, new Date(Date.now() + 60 * 864e5)));
    const alerted = (await q<{ user_id: string }>(A, `SELECT user_id FROM alert WHERE kind = 'rfq_unclaimed' AND rfq_id = $1`, [open])).map((r) => r.user_id).sort();
    expect(alerted).toEqual([sara.id, omar.id].sort());   // Nadia is gone; the Owner, the manager and the Admin are not told
    expect((await call('POST', `/rfqs/${open}/claim`, omar, {})).status).toBe(200);
    // and once back: reactivating gives her nothing back
    expect((await patch(admin, nadia.id, { status: 'active' })).status).toBe(200);
    expect((await q(A, `SELECT 1 FROM rfq WHERE id = $1 AND assignee_id = $2`, [open, nadia.id])).length).toBe(0);
  });

  it('a person who works RFQs cannot be given another role while holding open ones (nothing else releases an RFQ)', async () => {
    const held = (await rfq(A, omar.id)).id;
    const r = await patch(admin, omar.id, { role: 'manager' });
    expect(r.status).toBe(422);
    expect((await q(A, `SELECT role FROM app_user WHERE id = $1`, [omar.id]))[0]!.role).toBe('coordinator');
    expect((await call('POST', `/rfqs/${held}/pass-on`, omar, { toUserId: sara.id })).status).toBe(200);
    await q(A, `UPDATE rfq SET status = 'lost', stage = 'closed' WHERE assignee_id = $1`, [omar.id]);
    expect((await patch(admin, omar.id, { role: 'manager' })).status).toBe(200);
    expect((await patch(admin, omar.id, { role: 'coordinator' })).status).toBe(200);
  });
});

describe('an Owner the Admin marks as also a coordinator', () => {
  it('works RFQs under the coordinator rules (own and unassigned, nobody else\'s), is passed RFQs, and still has no all-RFQs view; unmarked, none of it', async () => {
    const o = (await call('GET', '/team', admin)).json.users.find((u: { id: string }) => u.id === owner.id);
    expect(o).toMatchObject({ role: 'owner', alsoCoordinator: false });
    const theirs = (await rfq(A, sara.id)).id, free = (await rfq(A, sara.id, { assignee_id: null, created_by_id: null })).id;
    expect((await call('GET', `/rfqs/${free}`, owner)).status).toBe(404);
    expect((await patch(admin, owner.id, { alsoCoordinator: true })).status).toBe(200);
    expect((await me(owner)).user.alsoCoordinator).toBe(true);
    expect((await call('GET', `/rfqs/${free}`, owner)).status).toBe(200);
    expect((await call('GET', `/rfqs/${theirs}`, owner)).status).toBe(404);   // never all
    expect((await call('POST', `/rfqs/${free}/claim`, owner, {})).status).toBe(200);
    const listed = (await call('GET', '/rfqs?tab=all', owner)).json.items.map((i: { id: string }) => i.id);
    expect(listed).toContain(free); expect(listed).not.toContain(theirs);
    expect((await call('POST', `/rfqs/${free}/pass-on`, owner, { toUserId: sara.id })).status).toBe(200);
    expect((await call('GET', '/team', sara)).json.users.some((u: { id: string }) => u.id === owner.id)).toBe(true);   // may be passed an RFQ
    // the flag is for an Owner only, and clearing it while holding an open RFQ is refused
    expect((await patch(admin, sara.id, { alsoCoordinator: true })).status).toBe(422);
    const mine = (await rfq(A, owner.id)).id;
    expect((await patch(admin, owner.id, { alsoCoordinator: false })).status).toBe(422);
    await q(A, `UPDATE rfq SET assignee_id = $2 WHERE id = $1`, [mine, sara.id]);
    expect((await patch(admin, owner.id, { alsoCoordinator: false })).status).toBe(200);
    expect((await call('GET', `/rfqs/${free}`, owner)).status).toBe(404);
    expect((await call('GET', '/team', sara)).json.users.some((u: { id: string }) => u.id === owner.id)).toBe(false);
    expect((await call('POST', `/rfqs/${mine}/pass-on`, sara, { toUserId: owner.id })).status).toBe(400);   // an Owner who is not marked cannot be passed one
  });
  it('an invitation can carry the mark for an Owner, and only for an Owner', async () => {
    expect((await call('POST', '/team/invites', admin, { email: 'also@roles.test', role: 'owner', alsoCoordinator: true })).status).toBe(201);
    expect((await call('POST', '/team/invites', admin, { email: 'also2@roles.test', role: 'coordinator', alsoCoordinator: true })).status).toBe(422);
    const invites = (await call('GET', '/team', admin)).json.invites as Array<{ email: string; role: string; alsoCoordinator: boolean }>;
    expect(invites.find((i) => i.email === 'also@roles.test')).toMatchObject({ role: 'owner', alsoCoordinator: true });
    for (const i of (await call('GET', '/team', admin)).json.invites as Array<{ id: string }>) await call('DELETE', `/team/invites/${i.id}`, admin);
  });
});

describe('Managers: the switch, the assignment and the manager\'s read-only view', () => {
  it('assignment follows the switch and the trigger rules: only a coordinator, only an active manager, one each; the Admin only', async () => {
    const set = (who: Who, id: string, managerId: string | null) => call('PUT', `/team/users/${id}/manager`, who, { managerId });
    expect((await set(sara, omar.id, mina.id)).status).toBe(403);
    expect((await set(owner, omar.id, mina.id)).status).toBe(403);
    expect((await set(admin, omar.id, sara.id)).status).toBe(422);          // not a manager
    expect((await set(admin, mina.id, mina.id)).status).toBe(422);          // a manager has no manager
    expect((await set(admin, omar.id, mina.id)).status).toBe(200);
    expect((await set(admin, omar.id, null)).status).toBe(200);              // a coordinator may have none
    await must(call('PATCH', '/settings/system', admin, { managersEnabled: false }));
    expect((await set(admin, omar.id, mina.id)).status).toBe(422);          // switched off: no new assignment
    expect((await set(admin, omar.id, null)).status).toBe(200);              // but one may always be removed
    await must(call('PATCH', '/settings/system', admin, { managersEnabled: true }));
  });

  it('while Managers is off a manager sees only that it is off; on, the RFQs of their coordinators (cost and markup included), read only', async () => {
    const mine = (await rfq(A, sara.id)).id, notMine = (await rfq(A, omar.id)).id;
    await q(A, `UPDATE company_setting SET managers_enabled = false`);
    const off = (await call('GET', '/rfqs', mina)).json;
    expect(off).toMatchObject({ items: [], managersOff: true });
    expect((await call('GET', `/rfqs/${mine}`, mina)).status).toBe(404);
    expect((await call('GET', '/me', mina)).json.settings.managersEnabled).toBe(false);
    await q(A, `UPDATE company_setting SET managers_enabled = true`);
    const list = (await call('GET', '/rfqs?tab=all', mina)).json.items.map((i: { id: string }) => i.id);
    expect(list).toContain(mine); expect(list).not.toContain(notMine);
    expect((await call('GET', `/rfqs/${mine}`, mina)).json.rfq).toMatchObject({ canEdit: false, canClaim: false, canPassOn: false });
    expect((await call('GET', `/rfqs/${mine}/quotation`, mina)).status).toBe(200);   // cost and markup are on this one
    expect((await call('GET', `/rfqs/${mine}/margin`, mina)).status).toBe(200);
    expect((await call('GET', `/rfqs/${notMine}`, mina)).status).toBe(404);
    // no edit, send, claim, pass on, price change, customer, partner, setting or mail
    for (const [method, path, body] of [['PATCH', `/rfqs/${mine}`, { goods: 'x' }], ['POST', `/rfqs/${mine}/claim`, {}], ['POST', `/rfqs/${mine}/pass-on`, { toUserId: omar.id }], ['POST', `/rfqs/${mine}/quotation`, { marginPct: 5, language: 'en' }],
      ['POST', '/rfqs', { lane: { mode: 'FCL' } }], ['POST', '/customers', { name: 'Mina Co' }], ['POST', '/partners', { name: 'Mina Lines', emails: ['m@mina.test'] }], ['PATCH', '/settings/policy', { defaultMarginPct: 9 }], ['GET', '/triage', undefined], ['GET', '/mailboxes', undefined]] as const) {
      const r = await call(method, path, mina, body);
      if (method === 'GET') expect(r.json.items, path).toEqual([]); else expect([403, 404], `${method} ${path}`).toContain(r.status);
    }
  });

  it('a manager who is deactivated, or changed to another role, releases their coordinators, audited one by one; a coordinator\'s own role change drops their manager', async () => {
    const m2 = (await (async () => { const inv = await must(call('POST', '/team/invites', admin, { email: 'mina2@roles.test', role: 'manager' })); return inv; })());
    expect(m2.token).toBeTruthy();
    await q(A, `UPDATE app_user SET manager_id = $1 WHERE id IN ($2, $3)`, [mina.id, sara.id, omar.id]);
    expect((await patch(admin, mina.id, { status: 'deactivated' })).status).toBe(200);
    expect((await q(A, `SELECT 1 FROM app_user WHERE manager_id = $1`, [mina.id])).length).toBe(0);
    expect((await q(A, `SELECT 1 FROM audit_entry WHERE action = 'user.manager_removed'`)).length).toBeGreaterThanOrEqual(2);
    await q(A, `UPDATE app_user SET status = 'active' WHERE id = $1`, [mina.id]);
    await q(A, `UPDATE app_user SET manager_id = $1 WHERE id = $2`, [mina.id, sara.id]);
    await q(A, `UPDATE rfq SET status = 'lost', stage = 'closed' WHERE assignee_id = $1`, [sara.id]);
    expect((await patch(admin, sara.id, { role: 'manager' })).status).toBe(200);
    expect((await q(A, `SELECT manager_id FROM app_user WHERE id = $1`, [sara.id]))[0]!.manager_id).toBeNull();
    expect((await patch(admin, sara.id, { role: 'coordinator' })).status).toBe(200);
    // the database refuses a manager on anyone but a coordinator, and a manager who is not active
    await expect(q(A, `UPDATE app_user SET manager_id = $1 WHERE id = $2`, [sara.id, omar.id])).rejects.toThrow(/manager_invalid/);
  });
});

describe('invitations and the last holders', () => {
  it('the Admin invites all four roles; the invite page tells the role; nobody else invites', async () => {
    for (const role of ['coordinator', 'manager', 'owner', 'admin']) expect((await call('POST', '/team/invites', admin, { email: `${role}-new@roles.test`, role })).status, role).toBe(201);
    expect((await call('POST', '/team/invites', admin, { email: 'x@roles.test', role: 'superuser' })).status).toBe(400);
    const t = await call('POST', '/team/invites', admin, { email: 'peek@roles.test', role: 'admin' });
    expect((await call('GET', `/invites/${t.json.token}`)).json).toMatchObject({ email: 'peek@roles.test', role: 'admin' });
    for (const who of [owner, sara]) expect((await call('POST', '/team/invites', who, { email: 'y@roles.test', role: 'coordinator' })).status).toBe(403);
  });
  it('one active Owner and one active Admin always remain (409); a second of each frees the first', async () => {
    const team = (await call('GET', '/team', admin)).json.users as Array<{ id: string; role: string }>;
    const lastAdmin = team.find((u) => u.role === 'admin')!, lastOwner = team.find((u) => u.role === 'owner')!;
    for (const [u, code] of [[lastAdmin, 'last_admin'], [lastOwner, 'last_owner']] as const) {
      for (const body of [{ status: 'deactivated' }, { role: 'coordinator' }]) {
        const r = await patch(admin, u.id, body);
        expect([r.status, r.json?.error?.code], JSON.stringify(body)).toEqual([409, code]);
      }
    }
    const a2 = await must(call('POST', '/team/invites', admin, { email: 'admin2@roles.test', role: 'admin' }));
    const { acceptInvite } = await import('@spot/access');
    await acceptInvite(appDb(), a2.token, 'Second Admin', 'correct-horse-battery');
    expect((await patch(admin, lastAdmin.id, { role: 'manager' })).status).toBe(200);
    await q(A, `UPDATE app_user SET role = 'admin', manager_id = NULL WHERE id = $1`, [lastAdmin.id]);
  });
  it('the Owner names sanctions reviewers among coordinators; the Admin cannot, and an Owner not marked cannot be named', async () => {
    const eligible = (await call('GET', '/sanctions/reviewers', owner)).json.items as Array<{ id: string; role: string }>;
    expect(eligible.every((p) => p.role === 'coordinator')).toBe(true);
    expect(eligible.map((p) => p.id)).toEqual(expect.arrayContaining([sara.id, omar.id, nadia.id]));
    expect(eligible.map((p) => p.id)).not.toContain(mina.id);
    expect((await call('PATCH', `/sanctions/reviewers/${owner.id}`, owner, { sanctionsReviewer: true })).status).toBe(422);
    expect((await call('PATCH', `/sanctions/reviewers/${mina.id}`, owner, { sanctionsReviewer: true })).status).toBe(422);
    expect((await call('PATCH', `/sanctions/reviewers/${sara.id}`, owner, { sanctionsReviewer: true })).status).toBe(200);
    expect((await q(A, `SELECT 1 FROM audit_entry WHERE action = 'user.sanctions_reviewer_granted' AND entity_id = $1`, [sara.id])).length).toBe(1);
    expect((await call('GET', '/me', sara)).json.user.sanctionsReviewer).toBe(true);
    // a role change away from a coordinator takes the naming away
    await q(A, `UPDATE rfq SET status = 'lost', stage = 'closed' WHERE assignee_id = $1`, [sara.id]);
    expect((await patch(admin, sara.id, { role: 'manager' })).status).toBe(200);
    expect((await q(A, `SELECT sanctions_reviewer FROM app_user WHERE id = $1`, [sara.id]))[0]!.sanctions_reviewer).toBe(false);
    await patch(admin, sara.id, { role: 'coordinator' });
  });
});

void ins;
