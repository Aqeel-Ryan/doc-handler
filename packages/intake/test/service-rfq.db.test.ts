import { afterAll, describe, expect, it } from 'vitest';
import { withTenant } from '@spot/db';
import { appDb, closeDbs, makeCompany, makeUser, ownerDb } from '../../../tools/dev/testkit.ts';
import * as intake from '../src/service/index.ts';
import { alertUnclaimed, claimRfq, createRfq, passOnRfq, RfqError, type NewRfq } from '../src/service/index.ts';

afterAll(closeDbs);
const lane = { mode: 'FCL' as const, originText: 'Shanghai', originLocode: null, destText: 'Hamad', destLocode: null, equipment: { container_type: '40HC', count: 2 } };
const mk = (o: Partial<NewRfq> = {}): NewRfq => ({ source: 'form', actor: 'system:test', lane, assignment: { assigneeId: null, how: null, note: null }, ...o });

describe('RFQ create, claim, pass on', () => {
  it('numbers RFQ-YYYY-NNNN per company, in order, with one lane and a timeline', async () => {
    const t = await makeCompany(), other = await makeCompany();
    const now = new Date('2026-12-03T10:00:00Z');
    const a = await withTenant(appDb(), t, (tx) => createRfq(tx, mk({ now })));
    const b = await withTenant(appDb(), t, (tx) => createRfq(tx, mk({ now })));
    const c = await withTenant(appDb(), other, (tx) => createRfq(tx, mk({ now })));
    expect([a.reference, b.reference, c.reference]).toEqual(['RFQ-2026-0001', 'RFQ-2026-0002', 'RFQ-2026-0001']);
    await withTenant(appDb(), t, async (tx) => {
      expect((await tx.query(`SELECT count(*)::int AS n FROM rfq_lane WHERE rfq_id = $1`, [a.id])).rows[0].n).toBe(1);
      const kinds = (await tx.query(`SELECT kind FROM timeline_event WHERE rfq_id = $1 ORDER BY id`, [a.id])).rows.map((r) => r.kind);
      expect(kinds).toEqual(['rfq.created', 'rfq.unassigned']);
    });
  });
  it('the customer is the buyer on an import and the seller on an export, from the company country; cross-trade stays unset', async () => {
    const t = await makeCompany();   // QA
    const owner = ownerDb();
    await owner.query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ('CNSHA','CN','Shanghai','1-------','test'), ('QAHMD','QA','Hamad','1-------','test'), ('DEHAM','DE','Hamburg','1-------','test') ON CONFLICT DO NOTHING`);
    try {
      const role = async (o: string, d: string) => withTenant(appDb(), t, async (tx) => {
        const r = await createRfq(tx, mk({ lane: { ...lane, originLocode: o, destLocode: d } }));
        return (await tx.query(`SELECT customer_role, customer_role_set_by FROM rfq WHERE id = $1`, [r.id])).rows[0];
      });
      expect(await role('CNSHA', 'QAHMD')).toEqual({ customer_role: 'buyer', customer_role_set_by: 'default' });
      expect(await role('QAHMD', 'DEHAM')).toEqual({ customer_role: 'seller', customer_role_set_by: 'default' });
      expect(await role('CNSHA', 'DEHAM')).toEqual({ customer_role: null, customer_role_set_by: null });
    } finally {
      // leave no shared reference rows behind (the lanes that point at them go first)
      await withTenant(appDb(), t, (tx) => tx.query(`DELETE FROM rfq_lane`));
      await owner.query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code IN ('CNSHA','QAHMD','DEHAM')`);
    }
  });
  it('two coordinators claiming at once: one wins, the other is told it is taken; both outcomes are audited or refused', async () => {
    const t = await makeCompany();
    const { rfq, a, b } = await withTenant(appDb(), t, async (tx) => ({ rfq: await createRfq(tx, mk()), a: await makeUser(tx), b: await makeUser(tx) }));
    const results = await Promise.allSettled([withTenant(appDb(), t, (tx) => claimRfq(tx, rfq.id, a)), withTenant(appDb(), t, (tx) => claimRfq(tx, rfq.id, b))]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const lost = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(lost.reason).toBeInstanceOf(RfqError); expect((lost.reason as RfqError).code).toBe('taken');
    await withTenant(appDb(), t, async (tx) => {
      const r = (await tx.query(`SELECT assignee_id, assigned_how FROM rfq WHERE id = $1`, [rfq.id])).rows[0];
      expect([a, b]).toContain(r.assignee_id); expect(r.assigned_how).toBe('claimed');
      expect((await tx.query(`SELECT count(*)::int AS n FROM audit_entry WHERE action = 'rfq.claimed'`)).rows[0].n).toBe(1);
    });
  });
  it('pass on: the assignee may; another coordinator may not; the Owner, a manager and the Admin may not; the former assignee becomes read-only (passed_from); there is no reassign', async () => {
    const t = await makeCompany();
    const x = await withTenant(appDb(), t, async (tx) => {
      const [sara, omar, nadia, owner, manager, admin] = [await makeUser(tx), await makeUser(tx), await makeUser(tx), await makeUser(tx, 'owner'), await makeUser(tx, 'manager'), await makeUser(tx, 'admin')];
      const rfq = await createRfq(tx, mk({ assignment: { assigneeId: sara, how: 'own_mailbox', note: null } }));
      return { sara, omar, nadia, owner, manager, admin, rfq };
    });
    const pass = (by: { id: string; role: string; alsoCoordinator?: boolean }, to: string) => withTenant(appDb(), t, (tx) => passOnRfq(tx, x.rfq.id, by, to));
    for (const by of [{ id: x.omar, role: 'coordinator' }, { id: x.owner, role: 'owner' }, { id: x.manager, role: 'manager' }, { id: x.admin, role: 'admin' }, { id: x.sara, role: 'owner' }]) await expect(pass(by, x.nadia), by.role).rejects.toMatchObject({ code: 'forbidden' });
    await expect(pass({ id: x.sara, role: 'coordinator' }, x.owner)).rejects.toMatchObject({ code: 'invalid' });   // only to a coordinator
    await expect(pass({ id: x.sara, role: 'coordinator' }, x.admin)).rejects.toMatchObject({ code: 'invalid' });
    await pass({ id: x.sara, role: 'coordinator' }, x.omar);
    await withTenant(appDb(), t, async (tx) => {
      const r = (await tx.query(`SELECT assignee_id, passed_from_id, assigned_how FROM rfq WHERE id = $1`, [x.rfq.id])).rows[0];
      expect(r).toEqual({ assignee_id: x.omar, passed_from_id: x.sara, assigned_how: 'passed_on' });
      expect((await tx.query(`SELECT kind FROM timeline_event WHERE rfq_id = $1 AND kind = 'rfq.passed_on'`, [x.rfq.id])).rowCount).toBe(1);
      expect((await tx.query(`SELECT count(*)::int AS n FROM audit_entry WHERE action = 'rfq.passed_on'`)).rows[0].n).toBe(1);
    });
    expect((intake as Record<string, unknown>).reassignRfq).toBeUndefined();
    // an Owner the Admin marked as also a coordinator may pass on, and be passed to, like a coordinator
    const flagged = await withTenant(appDb(), t, async (tx) => (await tx.query(`INSERT INTO app_user (tenant_id, email, display_name, role, also_coordinator) VALUES (app_current_tenant(), 'flag@x.test', 'Flag', 'owner', true) RETURNING id`)).rows[0].id as string);
    await pass({ id: x.omar, role: 'coordinator' }, flagged);
    await pass({ id: flagged, role: 'owner', alsoCoordinator: true }, x.nadia);
  });
});

describe('the unclaimed alert fires once, in working hours', () => {
  it('alerts every coordinator (and an Owner who is also a coordinator) after the set working hours, once, never the Owner, a manager or the Admin, never for an assigned RFQ, and not before', async () => {
    const t = await makeCompany();
    // Thursday 3 Dec 2026 08:00 local (Qatar, UTC+3) = 05:00 UTC. Default: 4 working hours.
    const created = new Date('2026-12-03T05:00:00Z');
    const ids = await withTenant(appDb(), t, async (tx) => {
      const [owner, sara] = [await makeUser(tx, 'coordinator'), await makeUser(tx)];
      for (const role of ['owner', 'manager', 'admin'] as const) await makeUser(tx, role);   // do not work RFQs: never alerted
      const open = await createRfq(tx, mk({ now: created }));
      const taken = await createRfq(tx, mk({ now: created, assignment: { assigneeId: sara, how: 'own_mailbox', note: null } }));
      await tx.query(`UPDATE rfq SET created_at = $1`, [created]);
      return { owner, sara, open, taken };
    });
    const run = (now: string) => withTenant(appDb(), t, (tx) => alertUnclaimed(tx, new Date(now)));
    expect(await run('2026-12-03T08:59:00Z')).toBe(0);            // 11:59 local: 3h59 of working time
    expect(await run('2026-12-03T09:00:00Z')).toBe(1);            // 12:00 local: four working hours
    expect(await run('2026-12-03T09:05:00Z')).toBe(0);            // never twice
    expect(await run('2026-12-06T09:00:00Z')).toBe(0);
    await withTenant(appDb(), t, async (tx) => {
      const alerts = (await tx.query(`SELECT user_id, kind, rfq_id FROM alert ORDER BY user_id`)).rows;
      expect(alerts).toHaveLength(2);
      expect(alerts.every((a) => a.kind === 'rfq_unclaimed' && a.rfq_id === ids.open.id)).toBe(true);
      expect(alerts.map((a) => a.user_id).sort()).toEqual([ids.owner, ids.sara].sort());
      expect((await tx.query(`SELECT unclaimed_alerted_at FROM rfq WHERE id = $1`, [ids.taken.id])).rows[0].unclaimed_alerted_at).toBeNull();
    });
  });
  it('does not count Friday, Saturday or a holiday; two passes at once alert once', async () => {
    const t = await makeCompany();
    // created Thursday 16:00 local (13:00 UTC): 1 working hour left that day; then Fri/Sat off; Sunday 08:00-11:00 gives the other 3
    const created = new Date('2026-12-03T13:00:00Z');
    await withTenant(appDb(), t, async (tx) => { await makeUser(tx, 'owner'); await createRfq(tx, mk({ now: created })); await tx.query(`UPDATE rfq SET created_at = $1`, [created]); await tx.query(`INSERT INTO company_holiday (tenant_id, day) VALUES (app_current_tenant(), '2026-12-06')`); });
    const run = (now: string) => withTenant(appDb(), t, (tx) => alertUnclaimed(tx, new Date(now)));
    expect(await run('2026-12-06T20:00:00Z')).toBe(0);            // Sunday is a holiday: nothing counted
    const [x, y] = await Promise.all([run('2026-12-07T09:00:00Z'), run('2026-12-07T09:00:00Z')]);   // Monday 12:00 local: 1h Thu + 4h Mon
    expect(x + y).toBe(1);
  });
});
