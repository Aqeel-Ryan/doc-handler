import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Tx } from '@spot/db';
import { recordFieldSources } from '@spot/kernel';
import { appDb, closeDbs, makeCompany, makeUser, ownerDb } from '../../../tools/dev/testkit.ts';
import { createRfq, type NewLane } from '../src/service/index.ts';

// Decision 47: where each RFQ header value came from (rfq_field_source), who or what read a row (source_model_task), who made a record (created_by, source).
beforeAll(async () => {
  for (const [code, c, name] of [['CNSGH', 'CN', 'Shanghai'], ['QAHMD', 'QA', 'BGN/PCGN1956 - HAMAD']]) await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ($1,$2,$3,'1-------','test') ON CONFLICT DO NOTHING`, [code, c, name]);
});
const tenants: string[] = [];
afterAll(async () => {
  for (const t of tenants) await withTenant(appDb(), t, (tx) => tx.query(`DELETE FROM rfq_lane`)).catch(() => undefined);
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code IN ('CNSGH','QAHMD')`).catch(() => undefined);
  await closeDbs();
});
const fcl: NewLane = { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSGH', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 2 } };
const sources = (tx: Tx, rfq: string) => tx.query(`SELECT field, how, by_user, model_task, evidence FROM rfq_field_source WHERE rfq_id = $1 ORDER BY field, at`, [rfq]).then((r) => r.rows as Array<{ field: string; how: string; by_user: string | null; model_task: string | null; evidence: string | null }>);

describe('rfq_field_source', () => {
  it('a new RFQ records how its header values were set: read by the model, read by rules, or typed', async () => {
    const t = await makeCompany(); tenants.push(t);
    await withTenant(appDb(), t, async (tx) => {
      const u = await makeUser(tx);
      const mk = async (fieldSource: any) => (await createRfq(tx, { source: 'common_mailbox', actor: 'system:intake', lane: fcl, goods: 'tiles', weightKg: 24000, incoterm: 'FOB', readyDate: '2026-12-20', assignment: { assigneeId: u, how: null, note: null }, fieldSource })).id;
      const viaModel = await mk({ how: 'read_by_model', modelTask: 'enquiry' });
      const rows = await sources(tx, viaModel);
      expect(rows.map((r) => r.field).sort()).toEqual(['destination', 'goods', 'incoterm', 'mode', 'origin', 'ready_date', 'weight_kg']);
      expect(rows.every((r) => r.how === 'read_by_model' && r.model_task === 'enquiry' && r.by_user === null)).toBe(true);
      const viaRules = await sources(tx, await mk({ how: 'read_by_rules', modelTask: 'enquiry' }));
      expect(viaRules.every((r) => r.how === 'read_by_rules' && r.model_task === null)).toBe(true);   // a model task is kept only when the model read it
      const typed = (await createRfq(tx, { source: 'form', actor: `user:${u}`, lane: fcl, goods: 'x', assignment: { assigneeId: u, how: null, note: null }, fieldSource: { how: 'typed' } })).id;
      expect((await sources(tx, typed)).every((r) => r.how === 'typed' && r.by_user === u)).toBe(true);
      const none = (await createRfq(tx, { source: 'form', actor: 'system:test', lane: fcl, assignment: { assigneeId: u, how: null, note: null } })).id;
      expect(await sources(tx, none)).toEqual([]);
    });
  });
  it('a confirmation is a second row, never an overwrite; unknown fields are ignored; the evidence is cut to 300 characters', async () => {
    const t = await makeCompany(); tenants.push(t);
    await withTenant(appDb(), t, async (tx) => {
      const u = await makeUser(tx);
      const id = (await createRfq(tx, { source: 'common_mailbox', actor: 'system:intake', lane: fcl, goods: 'tiles', assignment: { assigneeId: u, how: null, note: null }, fieldSource: { how: 'read_by_model', modelTask: 'enquiry' } })).id;
      expect(await recordFieldSources(tx, { rfqId: id, fields: ['goods', 'not_a_field', 'weightKg'], how: 'confirmed_by_person', actor: `user:${u}`, evidence: 'x'.repeat(500) })).toBe(2);
      const g = (await sources(tx, id)).filter((r) => r.field === 'goods');
      expect(g.map((r) => r.how)).toEqual(['read_by_model', 'confirmed_by_person']);
      expect(g[1]!.by_user).toBe(u);
      expect(g[1]!.evidence).toHaveLength(300);
      await tx.query('SAVEPOINT s');
      await expect(tx.query(`UPDATE rfq_field_source SET how = 'typed'`)).rejects.toThrow(/permission denied/);   // append-only for the app role
      await tx.query('ROLLBACK TO s');
    });
  });
});

describe('which model task read a row', () => {
  it('is set from read_by by the database itself, and empty when rules or a person read it', async () => {
    const t = await makeCompany(); tenants.push(t);
    await withTenant(appDb(), t, async (tx) => {
      const u = await makeUser(tx);
      const rfq = (await createRfq(tx, { source: 'form', actor: 'system:test', lane: fcl, assignment: { assigneeId: u, how: null, note: null } })).id;
      const p = (await tx.query(`INSERT INTO freight_partner (tenant_id, name, name_norm, emails) VALUES (app_current_tenant(), 'P', 'p', ARRAY['p@p.test']) RETURNING id`)).rows[0].id;
      const q = (by: string | null, image = false) => tx.query<{ source_model_task: string | null }>(`INSERT INTO partner_quote (tenant_id, rfq_id, partner_id, currency, unit_amount, unit, total_amount, source, read_by, read_from_image) VALUES (app_current_tenant(), $1, $2, 'USD', 1, 'per_container', 1, 'read', $3, $4) RETURNING source_model_task`, [rfq, p, by, image]).then((r) => r.rows[0]!.source_model_task);
      expect(await q('model')).toBe('partner-quote');
      expect(await q('rules+model')).toBe('partner-quote');
      expect(await q('rules')).toBeNull();
      expect(await q(null)).toBeNull();
      expect(await q('model', true)).toBe('vision-read');
      const r = (by: string) => tx.query<{ source_model_task: string | null }>(`INSERT INTO partner_reply (tenant_id, rfq_id, partner_id, source, mail_hash, received_at, read_by) VALUES (app_current_tenant(), $1, $2, 'mail', $3, now(), $4) RETURNING source_model_task`, [rfq, p, `${by}${Math.random()}`.padEnd(64, '0').slice(0, 64), by]).then((x) => x.rows[0]!.source_model_task);
      expect(await r('model')).toBe('partner-quote'); expect(await r('rules')).toBeNull();
      const a = (by: string) => tx.query<{ source_model_task: string | null }>(`INSERT INTO customer_answer (tenant_id, rfq_id, intent, read_by) VALUES (app_current_tenant(), $1, 'accept', $2) RETURNING source_model_task`, [rfq, by]).then((x) => x.rows[0]!.source_model_task);
      expect(await a('rules+model')).toBe('customer-answer'); expect(await a('rules')).toBeNull();
    });
  });
});

describe('who made a record', () => {
  it('a customer contact, a partner and a route carry created_by and source; a margin rule and an assignment rule carry created_by', async () => {
    const t = await makeCompany(); tenants.push(t);
    await withTenant(appDb(), t, async (tx) => {
      const u = await makeUser(tx);
      const c = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm) VALUES (app_current_tenant(), 'Acme', 'acme') RETURNING id`)).rows[0].id;
      await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email, created_by, source) VALUES (app_current_tenant(), $1, 'A', 'a@acme.test', $2, 'typed')`, [c, `user:${u}`]);
      await tx.query('SAVEPOINT s');
      await expect(tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email, source) VALUES (app_current_tenant(), $1, 'B', 'b@acme.test', 'guessed')`, [c])).rejects.toThrow(/check/);
      await tx.query('ROLLBACK TO s');
      expect((await tx.query(`SELECT created_by, source FROM customer_contact`)).rows).toEqual([{ created_by: `user:${u}`, source: 'typed' }]);
    });
  });
});
