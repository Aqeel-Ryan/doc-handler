import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '@spot/db';
import { appDb, closeDbs, makeCompany, makeUser, ownerDb } from '../../../tools/dev/testkit.ts';
import { answerCargoFlag, assertCanStartPartnerRequests, CargoFlagError, createRfq, NotReady, rfqReadiness, type NewLane } from '../src/service/index.ts';

/**
 * Round 5.0, the owner's order: "When the model and the rules disagree on dangerous goods or temperature, the person must answer on 'Check the request' before partners are asked." An open
 * `check_dangerous_goods` / `check_reefer` flag blocks partner requests (rfqReadiness) until answerCargoFlag; the answer sets rfq.dangerous_goods / reefer (and the temperature fact), and is recorded
 * like the other check answers (timeline, audit, review log).
 */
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
const DG_CHECK = { kind: 'check_dangerous_goods', text: 'Only the rules found dangerous goods in this mail (“UN 1950”); the model’s reading did not. Answer it on Check the request (dangerous goods or not): the partners are not asked until you do.' };
const RF_CHECK = { kind: 'check_reefer', text: 'Only the model found a temperature for the cargo in this mail (2 to 8 C); the rules did not. Answer it on Check the request (reefer with its temperature, or not): the partners are not asked until you do.' };
const OOG = { kind: 'out_of_gauge', text: 'Out-of-gauge or special equipment is mentioned (“flat rack”): standard rates will not apply.' };
const TEMP_MODEL = { value: { min: 2, max: 8, mode: 'range' }, unit: 'C', evidence: 'Keep at +2 to +8 C.', how: 'read_by_model' };
const DG_RULES = { value: { un: ['1950'], classes: [] }, unit: null, evidence: 'Aerosols UN1950.', how: 'read_by_rules' };

async function rfq(flags: Array<{ kind: string; text: string }>, cargoChecks: Record<string, unknown> = {}) {
  const t = await makeCompany(); tenants.push(t);
  return withTenant(appDb(), t, async (tx) => {
    const u = await makeUser(tx);
    const r = await createRfq(tx, { source: 'form', actor: 'system:test', lane: fcl, assignment: { assigneeId: u, how: null, note: null }, flags, cargoChecks: cargoChecks as never });
    return { t, id: r.id, actor: `user:${u}` };
  });
}
const row = (t: string, id: string) => withTenant(appDb(), t, async (tx) => (await tx.query(`SELECT flags, dangerous_goods, reefer, cargo_facts FROM rfq WHERE id = $1`, [id])).rows[0]);
const fields = async (t: string, id: string) => (await withTenant(appDb(), t, (tx) => rfqReadiness(tx, id))).partnerRequests.missing.map((m) => m.field);

describe('an open dangerous-goods or temperature check blocks partner requests until a person answers it (round 5.0)', () => {
  it('open checks are named in the partner-request gate (not in the quotation gate); other flags block nothing', async () => {
    const { t, id } = await rfq([DG_CHECK, RF_CHECK, OOG]);
    expect(await fields(t, id)).toEqual(['cargo_dangerous_goods', 'cargo_reefer']);
    const r = await withTenant(appDb(), t, (tx) => rfqReadiness(tx, id));
    expect(r.quotation.missing.map((m) => m.field)).not.toContain('cargo_dangerous_goods');
    await withTenant(appDb(), t, async (tx) => { await expect(assertCanStartPartnerRequests(tx, id)).rejects.toBeInstanceOf(NotReady); });
    const plain = await rfq([OOG]);
    expect(await fields(plain.t, plain.id)).toEqual([]);
  });

  it('dangerous goods YES: the mark is set, the check becomes the settled flag, the gate opens; recorded (timeline, audit, review)', async () => {
    const { t, id, actor } = await rfq([DG_CHECK, OOG], { dangerous_goods: { why: 'rules_only', rules: DG_RULES } });
    await withTenant(appDb(), t, (tx) => answerCargoFlag(tx, { rfqId: id, actor, kind: 'dangerous_goods', yes: true }));
    const r = await row(t, id);
    expect(r.dangerous_goods).toBe(true);
    expect(r.flags.map((f: { kind: string }) => f.kind).sort()).toEqual(['dangerous_goods', 'out_of_gauge']);
    expect(r.cargo_facts.to_check.dangerous_goods.why).toBe('rules_only');   // the UN reading stays a "check this" item of its own
    expect(await fields(t, id)).toEqual([]);
    await withTenant(appDb(), t, async (tx) => {
      await assertCanStartPartnerRequests(tx, id);
      const a = (await tx.query(`SELECT data FROM audit_entry WHERE entity_id = $1 AND action = 'rfq.cargo_flag_answered'`, [id])).rows;
      expect(a).toHaveLength(1);
      expect(a[0].data).toMatchObject({ kind: 'dangerous_goods', why: 'rules_only', yes: true });
      expect((await tx.query(`SELECT 1 FROM timeline_event WHERE rfq_id = $1 AND kind = 'cargo.flag_answered'`, [id])).rowCount).toBe(1);
      const rv = (await tx.query(`SELECT kind, field, person_answer, evidence FROM review_log WHERE rfq_id = $1`, [id])).rows;
      expect(rv).toEqual([{ kind: 'cargo_fact', field: 'dangerous_goods', person_answer: { yes: true }, evidence: null }]);
    });
  });

  it('dangerous goods NO: the mark stays off, the check and the dangerous-goods "check this" item are gone', async () => {
    const { t, id, actor } = await rfq([DG_CHECK], { dangerous_goods: { why: 'rules_only', rules: DG_RULES } });
    await withTenant(appDb(), t, (tx) => answerCargoFlag(tx, { rfqId: id, actor, kind: 'dangerous_goods', yes: false }));
    const r = await row(t, id);
    expect(r.dangerous_goods).toBe(false);
    expect(r.flags).toEqual([]);
    expect(r.cargo_facts.to_check).toBeUndefined();
    expect(await fields(t, id)).toEqual([]);
  });

  it('reefer YES with the temperature the model read: the mark is set and the temperature becomes the fact, confirmed by the person with the customer\'s sentence', async () => {
    const { t, id, actor } = await rfq([RF_CHECK], { temperature: { why: 'model_only', model: TEMP_MODEL } });
    await withTenant(appDb(), t, (tx) => answerCargoFlag(tx, { rfqId: id, actor, kind: 'reefer', yes: true, temperature: { min: 2, max: 8, unit: 'C' } }));
    const r = await row(t, id);
    expect(r.reefer).toBe(true);
    expect(r.cargo_facts.temperature).toEqual({ value: { min: 2, max: 8, mode: 'range' }, unit: 'C', evidence: 'Keep at +2 to +8 C.', how: 'confirmed_by_person' });
    expect(r.cargo_facts.to_check).toBeUndefined();
    expect(r.flags).toEqual([{ kind: 'reefer', text: 'Temperature controlled (2 to 8 °C): a person confirmed it. The partner requests say so.' }]);
    expect(await fields(t, id)).toEqual([]);
  });

  it('reefer YES with another temperature: the person\'s own figure (typed, no customer sentence); a figure in F, the range put in order', async () => {
    const { t, id, actor } = await rfq([RF_CHECK], { temperature: { why: 'model_only', model: TEMP_MODEL } });
    await withTenant(appDb(), t, (tx) => answerCargoFlag(tx, { rfqId: id, actor, kind: 'reefer', yes: true, temperature: { min: 46, max: 36, unit: 'F' } }));
    expect((await row(t, id)).cargo_facts.temperature).toEqual({ value: { min: 36, max: 46, mode: 'range' }, unit: 'F', evidence: '', how: 'typed' });
  });

  it('reefer NO: the mark stays off; the temperature item is gone', async () => {
    const { t, id, actor } = await rfq([RF_CHECK, DG_CHECK], { temperature: { why: 'model_only', model: TEMP_MODEL } });
    await withTenant(appDb(), t, (tx) => answerCargoFlag(tx, { rfqId: id, actor, kind: 'reefer', yes: false }));
    const r = await row(t, id);
    expect(r.reefer).toBe(false);
    expect(r.cargo_facts.temperature).toBeUndefined();
    expect(r.cargo_facts.to_check).toBeUndefined();
    expect(await fields(t, id)).toEqual(['cargo_dangerous_goods']);   // the other question is still open
  });

  it('refused: a reefer "yes" with no usable temperature, and an answer when nothing is open (asked once)', async () => {
    const { t, id, actor } = await rfq([RF_CHECK]);
    for (const temperature of [{ min: null, max: null, unit: 'C' as const }, { min: 500, max: null, unit: 'C' as const }]) {
      await withTenant(appDb(), t, async (tx) => {
        const e = await answerCargoFlag(tx, { rfqId: id, actor, kind: 'reefer', yes: true, temperature }).catch((x) => x);
        expect(e).toBeInstanceOf(CargoFlagError); expect(e.code).toBe('temperature_needed');
      });
    }
    await withTenant(appDb(), t, async (tx) => {
      const e = await answerCargoFlag(tx, { rfqId: id, actor, kind: 'dangerous_goods', yes: true }).catch((x) => x);
      expect(e).toBeInstanceOf(CargoFlagError); expect(e.code).toBe('not_open');
    });
    await withTenant(appDb(), t, (tx) => answerCargoFlag(tx, { rfqId: id, actor, kind: 'reefer', yes: false }));
    await withTenant(appDb(), t, async (tx) => { expect((await answerCargoFlag(tx, { rfqId: id, actor, kind: 'reefer', yes: false }).catch((x) => x)).code).toBe('not_open'); });
  });
});
