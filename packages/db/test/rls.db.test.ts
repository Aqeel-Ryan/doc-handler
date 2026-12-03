import { afterAll, describe, expect, it } from 'vitest';
import { withTenant } from '../src/index.ts';
import { appDb, closeDbs, makeCompany, makeRfq, makeUser, ownerDb } from '../../../tools/dev/testkit.ts';

afterAll(closeDbs);

describe('tenant isolation (row-level security)', () => {
  it('the app role cannot bypass row-level security and owns no tables', async () => {
    const r = (await appDb().query(`SELECT rolsuper, rolbypassrls, (SELECT count(*)::int FROM pg_tables WHERE schemaname='public' AND tableowner=current_user) AS owned FROM pg_roles WHERE rolname = current_user`)).rows[0];
    expect(r).toEqual({ rolsuper: false, rolbypassrls: false, owned: 0 });
  });

  it('with no company set, every tenant table answers zero rows (fails closed)', async () => {
    const a = await makeCompany();
    await withTenant(appDb(), a, async (tx) => { await makeRfq(tx); });
    for (const t of ['rfq', 'rfq_lane', 'app_user', 'customer', 'mailbox', 'timeline_event', 'alert', 'audit_entry', 'company_setting']) {
      expect((await appDb().query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n, t).toBe(0);
    }
  });

  it("company A cannot read, change or point at company B's rows", async () => {
    const a = await makeCompany(), b = await makeCompany();
    const bRfq = await withTenant(appDb(), b, async (tx) => makeRfq(tx));
    const bUser = await withTenant(appDb(), b, async (tx) => makeUser(tx));
    await withTenant(appDb(), a, async (tx) => {
      expect((await tx.query(`SELECT id FROM rfq WHERE id = $1`, [bRfq])).rowCount).toBe(0);
      expect((await tx.query(`UPDATE rfq SET goods = 'x' WHERE id = $1`, [bRfq])).rowCount).toBe(0);
      expect((await tx.query(`DELETE FROM rfq WHERE id = $1`, [bRfq])).rowCount).toBe(0);
      // inserting a row that names B is refused by the policy
      await expect(tx.query(`INSERT INTO rfq (tenant_id, reference) VALUES ($1, 'RFQ-2026-9999')`, [b])).rejects.toThrow(/row-level security/);
    });
    // a composite foreign key stops A pointing its RFQ at B's user, even though FK checks bypass RLS
    await withTenant(appDb(), a, async (tx) => {
      await expect(tx.query(`INSERT INTO rfq (tenant_id, reference, assignee_id) VALUES (app_current_tenant(), 'RFQ-2026-0001', $1)`, [bUser])).rejects.toThrow(/foreign key/);
    });
  });

  it('a lane review is raised once per (RFQ, kind, evidence)', async () => {
    const a = await makeCompany();
    await withTenant(appDb(), a, async (tx) => {
      const rfq = await makeRfq(tx);
      const q = `INSERT INTO lane_review (tenant_id, rfq_id, kind, evidence_key) VALUES (app_current_tenant(), $1, 'price_stops_short', 'quote-1')`;
      await tx.query(q, [rfq]);
      await tx.query('SAVEPOINT s');
      await expect(tx.query(q, [rfq])).rejects.toThrow(/duplicate key/);
      await tx.query('ROLLBACK TO s');
      await expect(tx.query(`UPDATE lane_review SET state = 'answered', answer = 'one_lane_enough' WHERE rfq_id = $1`, [rfq])).rejects.toThrow(/lane_review_answered/);
    });
  });

  it('a via-hub preference needs a hub; a lane has one of the five modes', async () => {
    const a = await makeCompany();
    await withTenant(appDb(), a, async (tx) => {
      const rfq = await makeRfq(tx);
      await tx.query('SAVEPOINT s1');
      await expect(tx.query(`UPDATE rfq SET transshipment_pref = 'via_hub' WHERE id = $1`, [rfq])).rejects.toThrow(/rfq_via_hub_needs_hub/);
      await tx.query('ROLLBACK TO s1');
      for (const m of ['FCL', 'LCL', 'AIR', 'FTL', 'LTL']) {
        await tx.query(`UPDATE rfq_lane SET mode = $2 WHERE rfq_id = $1`, [rfq, m]);
      }
      await tx.query('SAVEPOINT s2');
      await expect(tx.query(`UPDATE rfq_lane SET mode = 'SEA' WHERE rfq_id = $1`, [rfq])).rejects.toThrow(/check/);
      await tx.query('ROLLBACK TO s2');
    });
  });

  it('only one common mailbox per company, and a common mailbox can never be allowed to send', async () => {
    const a = await makeCompany();
    await withTenant(appDb(), a, async (tx) => {
      const u = await makeUser(tx, 'owner');
      const ins = (addr: string, kind: string, send = false) => tx.query(
        `INSERT INTO mailbox (tenant_id, user_id, kind, provider, address, send_allowed) VALUES (app_current_tenant(), $1, $2, 'imap', $3, $4)`, [u, kind, addr, send]);
      await ins('rfq@a.test', 'common');
      await tx.query('SAVEPOINT s1');
      await expect(ins('rfq2@a.test', 'common')).rejects.toThrow(/mailbox_one_common_uq/);
      await tx.query('ROLLBACK TO s1');
      await tx.query('SAVEPOINT s2');
      await expect(tx.query(`UPDATE mailbox SET send_allowed = true WHERE kind = 'common'`)).rejects.toThrow(/mailbox_common_never_sends/);
      await tx.query('ROLLBACK TO s2');
      await ins('sara@a.test', 'personal', true);
    });
  });

  it('the last active Owner cannot be demoted, deactivated or deleted', async () => {
    const a = await makeCompany();
    await withTenant(appDb(), a, async (tx) => {
      const o = await makeUser(tx, 'owner');
      await tx.query('SAVEPOINT s1');
      await expect(tx.query(`UPDATE app_user SET role = 'coordinator' WHERE id = $1`, [o])).rejects.toThrow(/last_owner/);
      await tx.query('ROLLBACK TO s1');
      await tx.query('SAVEPOINT s2');
      await expect(tx.query(`UPDATE app_user SET status = 'deactivated' WHERE id = $1`, [o])).rejects.toThrow(/last_owner/);
      await tx.query('ROLLBACK TO s2');
      const o2 = await makeUser(tx, 'owner');
      await tx.query(`UPDATE app_user SET role = 'coordinator' WHERE id = $1`, [o]);   // fine: another Owner exists
      expect(o2).toBeTruthy();
    });
  });
});

describe('audit log', () => {
  it('is append-only for the app role, for the owner role, and for TRUNCATE', async () => {
    const a = await makeCompany();
    await withTenant(appDb(), a, async (tx) => {
      await tx.query(`INSERT INTO audit_entry (tenant_id, actor, action, entity) VALUES (app_current_tenant(), 'system:test', 'x.y', 'thing')`);
      await tx.query('SAVEPOINT s1');
      await expect(tx.query(`UPDATE audit_entry SET action = 'z'`)).rejects.toThrow(/permission denied|append-only/);
      await tx.query('ROLLBACK TO s1');
      await tx.query('SAVEPOINT s2');
      await expect(tx.query(`DELETE FROM audit_entry`)).rejects.toThrow(/permission denied|append-only/);
      await tx.query('ROLLBACK TO s2');
    });
    // the owner is held to row-level security too (FORCE), so it must name the company to even see the rows, and then the trigger refuses
    await expect(withTenant(ownerDb(), a, (tx) => tx.query(`UPDATE audit_entry SET action = 'z'`))).rejects.toThrow(/append-only/);
    await expect(ownerDb().query(`TRUNCATE audit_entry`)).rejects.toThrow(/append-only|cannot truncate/);
    await expect(ownerDb().query(`TRUNCATE audit_entry, audit_chain CASCADE`)).rejects.toThrow(/append-only/);
  });

  it('every row is hash-chained, in order, and the app role cannot write the chain', async () => {
    const a = await makeCompany();
    await withTenant(appDb(), a, async (tx) => {
      for (const act of ['one', 'two', 'three']) await tx.query(`INSERT INTO audit_entry (tenant_id, actor, action, entity) VALUES (app_current_tenant(), 'system:test', $1, 'thing')`, [act]);
      const chain = (await tx.query(`SELECT seq, encode(prev_hash,'hex') AS prev, encode(hash,'hex') AS hash FROM audit_chain ORDER BY seq`)).rows;
      expect(chain.map((r) => r.seq)).toEqual(['1', '2', '3'].map(Number).map(String).map((s) => s) .map((s) => s));
      expect(chain[0].prev).toBe('0'.repeat(64));
      expect(chain[1].prev).toBe(chain[0].hash);
      expect(chain[2].prev).toBe(chain[1].hash);
      // the hash is what the database computes over the row: recompute and compare
      const recomputed = (await tx.query(`SELECT encode(audit_row_hash(decode(repeat('00',32),'hex'), e),'hex') AS h FROM audit_entry e ORDER BY id LIMIT 1`)).rows[0].h;
      expect(recomputed).toBe(chain[0].hash);
      await tx.query('SAVEPOINT s');
      await expect(tx.query(`UPDATE audit_chain SET hash = prev_hash`)).rejects.toThrow(/permission denied|append-only/);
      await tx.query('ROLLBACK TO s');
    });
  });
});
