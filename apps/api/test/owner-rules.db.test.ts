import 'reflect-metadata';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptInvite } from '@spot/access';
import { withTenant } from '@spot/db';
import { appDb, closeDbs, ownerDb, bootCompany, inviteVia } from '../../../tools/dev/testkit.ts';
import { createApp } from '../src/app.module.ts';
import type { MailItem } from '@spot/mail';

// The product owner's answers of 5 Dec 2026: who changes a customer, what a duplicate note shows, and an RFQ the Owner makes from a colleague's own mailbox.
const fakeMail: Record<string, MailItem | null> = {};
let server: Server, base = '', tenant = '';
let admin = { cookie: '', csrf: '', id: '' }, owner = { cookie: '', csrf: '', id: '' }, sara = { cookie: '', csrf: '', id: '' }, omar = { cookie: '', csrf: '', id: '' };
type Who = typeof owner;
const PW = 'correct-horse-battery';
const cookieOf = (h: Headers) => (h.get('set-cookie') ?? '').split(';')[0]!;
async function call(method: string, path: string, who?: Who, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(who ? { cookie: who.cookie, 'x-csrf-token': who.csrf } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text();
  return { status: r.status, json: t ? JSON.parse(t) : null };
}
async function signIn(email: string) {
  const si = await fetch(`${base}/auth/sign-in`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PW }) });
  const cookie = cookieOf(si.headers);
  const me = (await call('GET', '/me', { cookie, csrf: '', id: '' })).json;
  return { cookie, csrf: me.csrf as string, id: me.user.id as string };
}
const q = <T,>(sql: string, p: unknown[] = []) => withTenant(appDb(), tenant, async (tx) => (await tx.query(sql, p)).rows as T[]);
const audits = async (action: string, entityId: string) => (await q<{ actor: string; data: Record<string, unknown> }>(`SELECT actor, data FROM audit_entry WHERE action = $1 AND entity_id = $2 ORDER BY id`, [action, entityId]));

beforeAll(async () => {
  await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ('CNSHA','CN','Shanghai','1-------','test'), ('QAHMD','QA','BGN/PCGN1956 - HAMAD','1-------','test') ON CONFLICT DO NOTHING`);
  const app = await createApp({ db: appDb(), now: () => new Date(), fetchOriginal: async (_db, _mb, ref) => fakeMail[ref] ?? null });
  await app.listen(0, '127.0.0.1');
  server = app.getHttpServer();
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const c = await bootCompany(appDb(), { name: 'Owner Rules Freight', country: 'QA', ownerEmail: 'owner@rules.test' });
  tenant = c.tenantId;
  await acceptInvite(appDb(), c.inviteToken, 'Olivia Owner', PW);
  owner = await signIn('owner@rules.test');
  admin = await signIn(c.adminEmail);
  for (const [email, name, key] of [['sara@rules.test', 'Sara Coordinator', 'sara'], ['omar@rules.test', 'Omar Coordinator', 'omar']] as const) {
    const inv = await inviteVia(appDb(), tenant, email, 'coordinator');
    await acceptInvite(appDb(), inv.token, name, PW);
    if (key === 'sara') sara = await signIn(email); else omar = await signIn(email);
  }
});
afterAll(async () => {
  server?.close();
  // the company's starter aliases point at the test places: they and the lanes go first, then the places (shared reference rows)
  await withTenant(appDb(), tenant, async (tx) => { await tx.query(`DELETE FROM rfq_lane`); await tx.query(`DELETE FROM company_port_alias`); }).catch((e) => console.error('CLEANUP-OWNER-RULES', e.message));
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code IN ('CNSHA','QAHMD')`).catch((e) => console.error('CLEANUP-OWNER-RULES', e.message));
  await closeDbs();
});

const READ_ONLY = 'Only this customer’s account owner can change it.';
const lane = { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 1 } };

describe('customers and contacts: coordinators read; the account owner changes; nobody owns it: any coordinator; the Owner changes only standing terms', () => {
  it('a customer Sara owns: coordinators read it, Omar is refused every change with a plain 403 and nothing changes; Sara changes it and may hand it on; all audited', async () => {
    const id = (await call('POST', '/customers', omar, { name: 'Owned Trading', contacts: [{ name: 'Ali', email: 'ali@owned.test' }] })).json.id as string;   // anyone may create
    expect((await call('PATCH', `/customers/${id}`, owner, { accountOwnerId: sara.id })).status).toBe(403);   // the Owner does not set an account owner
    expect((await call('PATCH', `/customers/${id}`, sara, { accountOwnerId: sara.id })).status).toBe(200);   // a coordinator takes an unowned customer for themselves
    for (const who of [owner, sara, omar]) expect((await call('GET', `/customers/${id}`, who)).json).toMatchObject({ name: 'Owned Trading', accountOwner: { id: sara.id } });
    expect((await call('GET', `/customers/${id}`, omar)).json).toMatchObject({ canEdit: false, canTakeOwnership: false });
    expect((await call('GET', `/customers/${id}`, sara)).json).toMatchObject({ canEdit: true });
    expect((await call('GET', `/customers/${id}`, owner)).json).toMatchObject({ canEdit: false, canSetTerms: true });   // the Owner (here also a coordinator) is not the account owner
    expect((await call('GET', '/customers?q=owned', omar)).json[0]).toMatchObject({ id, canEdit: false });

    for (const [method, path, body] of [['PATCH', `/customers/${id}`, { country: 'QA' }], ['PATCH', `/customers/${id}`, { accountOwnerId: omar.id }], ['POST', `/customers/${id}/contacts`, { name: 'Sneaky' }]] as const) {
      const r = await call(method, path, omar, body);
      expect(r.status, `${method} ${path}`).toBe(403);
      expect(r.json.error.message).toBe(READ_ONLY);
    }
    expect((await call('GET', `/customers/${id}`, owner)).json).toMatchObject({ country: null, accountOwner: { id: sara.id }, contacts: [{ name: 'Ali' }] });

    expect((await call('PATCH', `/customers/${id}`, sara, { country: 'AE' })).status).toBe(200);
    expect((await call('POST', `/customers/${id}/contacts`, sara, { name: 'Bushra', email: 'bushra@owned.test' })).status).toBe(201);
    // the account owner hands the customer on or drops it; the Owner does not, and the Admin cannot even read it
    expect((await call('PATCH', `/customers/${id}`, owner, { accountOwnerId: omar.id })).status).toBe(403);
    expect((await call('GET', `/customers/${id}`, admin)).status).toBe(403);
    expect((await call('PATCH', `/customers/${id}`, sara, { accountOwnerId: sara.id, language: 'ar' })).status).toBe(200);   // unchanged owner: just a change
    expect((await call('PATCH', `/customers/${id}`, sara, { accountOwnerId: '00000000-0000-4000-8000-000000000000' })).status).toBe(422);
    expect((await call('PATCH', `/customers/${id}`, sara, { accountOwnerId: omar.id })).status).toBe(200);
    expect((await call('PATCH', `/customers/${id}`, sara, { country: 'QA' })).status).toBe(403);   // Sara is no longer its account owner
    expect((await call('PATCH', `/customers/${id}`, omar, { country: 'QA' })).status).toBe(200);

    expect((await audits('customer.changed', id)).length).toBeGreaterThanOrEqual(4);
    expect((await audits('customer.account_owner_changed', id)).map((a) => a.data)).toEqual([{ from: null, to: sara.id }, { from: sara.id, to: omar.id }]);
    expect((await audits('customer.contact_added', id)).map((a) => a.data.name)).toEqual(['Bushra']);
  });

  it('a customer nobody owns: any coordinator changes it and may make themselves its account owner (not someone else); then it is theirs; the Owner never does, and a customer whose owner left is free again', async () => {
    const id = (await call('POST', '/customers', sara, { name: 'Unowned Trading' })).json.id as string;
    expect((await call('GET', `/customers/${id}`, omar)).json).toMatchObject({ canEdit: true, canTakeOwnership: true, accountOwner: null });
    expect((await call('GET', `/customers/${id}`, owner)).json).toMatchObject({ canEdit: true, canTakeOwnership: true });   // an Owner marked also a coordinator is one, here
    expect((await call('PATCH', `/customers/${id}`, omar, { country: 'QA' })).status).toBe(200);
    expect((await call('POST', `/customers/${id}/contacts`, omar, { name: 'Omar Added' })).status).toBe(201);
    const other = await call('PATCH', `/customers/${id}`, omar, { accountOwnerId: sara.id });
    expect(other.status).toBe(403);
    expect(other.json.error.message).toBe('Only the account owner hands the account to another coordinator. A coordinator can make themselves the account owner of a customer that has none.');
    expect((await call('PATCH', `/customers/${id}`, omar, { accountOwnerId: omar.id })).status).toBe(200);
    expect((await call('GET', `/customers/${id}`, sara)).json).toMatchObject({ canEdit: false, canTakeOwnership: false, accountOwner: { id: omar.id } });
    expect((await call('PATCH', `/customers/${id}`, sara, { accountOwnerId: sara.id })).status).toBe(403);
    expect((await audits('customer.account_owner_changed', id)).map((a) => [a.actor, a.data.to])).toEqual([[`user:${omar.id}`, omar.id]]);
    // the account owner leaves (the Admin deactivates them): the customer is nobody's, and any coordinator may change it and take it
    await q(`UPDATE app_user SET status = 'deactivated' WHERE id = $1`, [omar.id]);   // as the Admin's deactivation does (the deactivation route is tested in roles.db.test.ts)
    expect((await call('GET', `/customers/${id}`, sara)).json).toMatchObject({ canEdit: true, canTakeOwnership: true, accountOwner: null });
    expect((await call('PATCH', `/customers/${id}`, sara, { accountOwnerId: sara.id })).status).toBe(200);
    await q(`UPDATE app_user SET status = 'active' WHERE id = $1`, [omar.id]);
    // payment terms stay the Owner's alone, even for the account owner
    expect((await call('PATCH', `/customers/${id}`, omar, { paymentTerms: { kind: 'advance' } })).status).toBe(403);
  });

  it('on an RFQ: confirming the name as it is stays with the RFQ\'s person; changing the name is a change to the customer; a new contact from a new RFQ is audited', async () => {
    const cid = (await call('POST', '/customers', sara, { name: 'Named Co' })).json.id as string;
    await call('PATCH', `/customers/${cid}`, sara, { accountOwnerId: sara.id });
    const rfq = (await call('POST', '/rfqs', omar, { customer: { id: cid, email: 'new.person@named.test', contactName: 'New Person' }, lane, source: 'form' }));
    expect(rfq.status).toBe(201);   // anyone may make an RFQ for any customer; the sender becomes a contact, audited
    expect((await audits('customer.contact_added', cid)).map((a) => a.data)).toEqual([expect.objectContaining({ email: 'new.person@named.test', via: 'new_rfq' })]);
    const renamed = await call('POST', `/rfqs/${rfq.json.id}/customer-name`, omar, { name: 'Named Company LLC' });
    expect(renamed.status).toBe(403); expect(renamed.json.error.message).toBe(READ_ONLY);
    expect((await call('GET', `/customers/${cid}`, omar)).json.name).toBe('Named Co');
    expect((await call('POST', `/rfqs/${rfq.json.id}/customer-name`, omar, {})).status).toBe(200);
    expect((await call('POST', `/rfqs/${rfq.json.id}/customer-name`, omar, { name: 'Named Co' })).status).toBe(200);   // the same name: a confirmation
  });
});

describe('the duplicate note shows the other RFQ\'s reference and its person\'s name, nothing else', () => {
  it('Omar, who cannot open the first RFQ, sees exactly { reference, assigneeName } and no id or other field of it anywhere on the page', async () => {
    const first = (await call('POST', '/rfqs', sara, { customer: { name: 'Dup Trading', email: 'd@dup.test' }, lane, cargo: { goods: 'Secret goods' }, source: 'form' })).json as { id: string; reference: string };
    const second = (await call('POST', '/rfqs', omar, { customer: { name: 'Dup Trading', email: 'd@dup.test' }, lane, source: 'form' })).json as { id: string; reference: string };
    await q(`UPDATE rfq SET possible_duplicate_of = $2 WHERE id = $1`, [second.id, first.id]);
    await q(`INSERT INTO timeline_event (tenant_id, rfq_id, actor, kind, data) VALUES (app_current_tenant(), $1, 'system:test', 'rfq.possible_duplicate', $2)`, [second.id, JSON.stringify({ of: first.id })]);
    expect((await call('GET', `/rfqs/${first.id}`, omar)).status).toBe(404);
    const page = (await call('GET', `/rfqs/${second.id}`, omar)).json;
    expect(page.rfq.possibleDuplicateOf).toEqual({ reference: first.reference, assigneeName: 'Sara Coordinator' });
    expect(Object.keys(page.rfq.possibleDuplicateOf).sort()).toEqual(['assigneeName', 'reference']);
    const text = JSON.stringify(page);
    expect(text).not.toContain(first.id);
    expect(text).not.toContain('Secret goods');
    expect(page.timeline.find((t: { kind: string }) => t.kind === 'rfq.possible_duplicate').data).toEqual({});
    expect(JSON.stringify((await call('GET', `/rfqs/${second.id}/timeline`, omar)).json)).not.toContain(first.id);
    // nobody has the first one: the name is null
    await q(`UPDATE rfq SET assignee_id = NULL WHERE id = $1`, [first.id]);
    expect((await call('GET', `/rfqs/${second.id}`, omar)).json.rfq.possibleDuplicateOf).toEqual({ reference: first.reference, assigneeName: null });
  });
});
