import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Tx } from '@spot/db';
import { cleanCargoChecks, cleanCargoFacts, type CargoChecks, type CargoFacts } from '@spot/kernel/cargo';
import { appDb, closeDbs, makeCompany, makeUser, ownerDb } from '../../../tools/dev/testkit.ts';
import { cargoCheckViews, CargoCheckError, confirmCargoCheck, createRfq, removeCargoCheck, type NewLane } from '../src/service/index.ts';

// Round 3.3 (the owner's order; decisions 43, 44a, 49, 60): a cargo fact the model and the rules did not agree on is stored as a "check this" item, never as a fact. The person keeps one reading
// (it becomes the fact, confirmed_by_person) or removes the item; each answer is one review row (kind cargo_fact), a source row, a timeline and an audit entry. Asked once: an answered item is gone.
beforeAll(async () => {
  for (const [code, c, name] of [['CNSGH', 'CN', 'Shanghai'], ['AEJEA', 'AE', 'Jebel Ali']]) await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ($1,$2,$3,'1-------','test') ON CONFLICT DO NOTHING`, [code, c, name]);
});
const tenants: string[] = [];
afterAll(async () => {
  for (const t of tenants) await withTenant(appDb(), t, (tx) => tx.query(`DELETE FROM rfq_lane`)).catch(() => undefined);
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code IN ('CNSGH','AEJEA')`).catch(() => undefined);
  await closeDbs();
});
const fcl: NewLane = { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSGH', destText: 'Jebel Ali', destLocode: 'AEJEA', equipment: { containerType: '40HC', count: 1 } };
const agreed: CargoFacts = { stackable: { value: false, unit: null, evidence: 'Cargo is non-stackable.', how: 'agreed' } };
const checks: CargoChecks = {
  piece_weight: { why: 'differ', model: { value: 2300, unit: 'kg', evidence: 'Each crate weighs 3,200 kg.', how: 'read_by_model' }, rules: { value: 3200, unit: 'kg', evidence: 'Each crate weighs 3,200 kg.', how: 'read_by_rules' } },
  temperature: { why: 'model_only', model: { value: { min: null, max: null, mode: 'chilled' }, unit: null, evidence: 'Keep it cool.', how: 'read_by_model' } },
};
const column = async (tx: Tx, id: string) => (await tx.query(`SELECT cargo_facts FROM rfq WHERE id = $1`, [id])).rows[0].cargo_facts as Record<string, unknown>;
const reviews = async (tx: Tx, id: string) => (await tx.query(`SELECT kind, field, system_answer, person_answer, agreed, evidence FROM review_log WHERE rfq_id = $1 ORDER BY at, id`, [id])).rows;
const sources = async (tx: Tx, id: string, field: string) => (await tx.query(`SELECT how, model_task FROM rfq_field_source WHERE rfq_id = $1 AND field = $2 ORDER BY at, id`, [id, field])).rows;

async function make(tx: Tx, u: string): Promise<string> {
  return (await createRfq(tx, { source: 'common_mailbox', actor: 'system:intake', lane: fcl, cargoFacts: agreed, cargoChecks: checks, assignment: { assigneeId: u, how: null, note: null } })).id;
}

describe('cargo facts to check', () => {
  it('are stored apart from the facts: never a fact, never a flag; an agreed fact is a fact with two source rows', async () => {
    const t = await makeCompany(); tenants.push(t);
    await withTenant(appDb(), t, async (tx) => {
      const u = await makeUser(tx);
      const id = await make(tx, u);
      const c = await column(tx, id);
      expect(Object.keys(cleanCargoFacts(c))).toEqual(['stackable']);
      expect(cleanCargoFacts(c).stackable!.how).toBe('agreed');
      expect(Object.keys(cleanCargoChecks(c)).sort()).toEqual(['piece_weight', 'temperature']);
      expect(cargoCheckViews(c).map((v) => [v.key, v.why, v.readings.map((r) => r.source)])).toEqual([['piece_weight', 'differ', ['model', 'rules']], ['temperature', 'model_only', ['model']]]);
      expect((await sources(tx, id, 'cargo_stackable')).map((r) => `${r.how}/${r.model_task ?? ''}`).sort()).toEqual(['read_by_model/enquiry', 'read_by_rules/']);   // same transaction, same time: compared as a set
      expect(await sources(tx, id, 'cargo_piece_weight')).toEqual([]);   // nothing is a fact yet
    });
  });

  it('the person keeps one reading: it becomes the fact (confirmed_by_person), the item is gone, and the review is logged', async () => {
    const t = await makeCompany(); tenants.push(t);
    await withTenant(appDb(), t, async (tx) => {
      const u = await makeUser(tx);
      const id = await make(tx, u);
      await confirmCargoCheck(tx, { rfqId: id, key: 'piece_weight', source: 'rules', actor: `user:${u}` });
      const c = await column(tx, id);
      expect(cleanCargoFacts(c).piece_weight).toMatchObject({ value: 3200, unit: 'kg', how: 'confirmed_by_person' });
      expect(cleanCargoChecks(c).piece_weight).toBeUndefined();
      expect(cleanCargoChecks(c).temperature).toBeTruthy();
      expect((await sources(tx, id, 'cargo_piece_weight')).map((r) => r.how)).toEqual(['confirmed_by_person']);
      const r = await reviews(tx, id);
      expect(r).toHaveLength(1);
      expect(r[0]).toMatchObject({ kind: 'cargo_fact', field: 'piece_weight', agreed: null, person_answer: { kept: 'rules', value: 3200, unit: 'kg' } });
      expect(r[0].system_answer).toMatchObject({ why: 'differ', model: { value: 2300 }, rules: { value: 3200 } });
      // asked once (decision 43): the same item cannot be answered again
      await tx.query('SAVEPOINT s');
      await expect(confirmCargoCheck(tx, { rfqId: id, key: 'piece_weight', source: 'model', actor: `user:${u}` })).rejects.toBeInstanceOf(CargoCheckError);
      await tx.query('ROLLBACK TO s');
      expect((await tx.query(`SELECT kind FROM timeline_event WHERE rfq_id = $1 AND kind LIKE 'cargo.%'`, [id])).rows.map((x) => x.kind)).toEqual(['cargo.check_confirmed']);
    });
  });

  it('a reading that is not there cannot be kept (model only: no rules reading)', async () => {
    const t = await makeCompany(); tenants.push(t);
    await withTenant(appDb(), t, async (tx) => {
      const u = await makeUser(tx);
      const id = await make(tx, u);
      await tx.query('SAVEPOINT s');
      await expect(confirmCargoCheck(tx, { rfqId: id, key: 'temperature', source: 'rules', actor: `user:${u}` })).rejects.toMatchObject({ code: 'no_reading' });
      await tx.query('ROLLBACK TO s');
      expect(cleanCargoChecks(await column(tx, id)).temperature).toBeTruthy();
    });
  });

  it('the person removes an item: no reading becomes a fact; the review says removed; when the last one goes the key goes too', async () => {
    const t = await makeCompany(); tenants.push(t);
    await withTenant(appDb(), t, async (tx) => {
      const u = await makeUser(tx);
      const id = await make(tx, u);
      await removeCargoCheck(tx, { rfqId: id, key: 'temperature', actor: `user:${u}` });
      await removeCargoCheck(tx, { rfqId: id, key: 'piece_weight', actor: `user:${u}` });
      const c = await column(tx, id);
      expect(Object.keys(cleanCargoFacts(c))).toEqual(['stackable']);
      expect(c.to_check).toBeUndefined();
      const r = await reviews(tx, id);
      expect(r.map((x) => [x.kind, x.field, x.person_answer, x.agreed])).toEqual([['cargo_fact', 'temperature', 'removed', false], ['cargo_fact', 'piece_weight', 'removed', false]]);
      expect(r.map((x) => x.evidence)).toEqual([null, null]);   // a removed item keeps no mail sentence in the review log
      expect((await sources(tx, id, 'cargo_temperature')).map((x) => x.how)).toEqual(['typed']);
    });
  });
});
