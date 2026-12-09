import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '@spot/db';
import { appDb, closeDbs, makeCompany, makeUser, ownerDb } from '../../../tools/dev/testkit.ts';
import { answerCargoFlag, assertCanStartPartnerRequests, CargoFlagError, createRfq, NotReady, REEFER_BOX_ASK, rfqReadiness, withReeferBoxFlag, type NewLane } from '../src/service/index.ts';

/**
 * Round 6.4 (decision 72; CHECKS-INVENTORY "reefer_fields_set"): when the container is a reefer, its SET TEMPERATURE and its COMMODITY must be filled before any partner is asked. The gate names each missing
 * one; the temperature is answered in the same place as the other temperature question (answerCargoFlag), and the question is worked out from the lanes each time, so changing the container type removes it.
 */
beforeAll(async () => {
  for (const [code, c, name] of [['CNSGH', 'CN', 'Shanghai'], ['QAHMD', 'QA', 'BGN/PCGN1956 - HAMAD']]) await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ($1,$2,$3,'1-------','test') ON CONFLICT DO NOTHING`, [code, c, name]);
});
const tenants: string[] = [];
afterAll(async () => {
  for (const t of tenants) await withTenant(appDb(), t, (tx) => tx.query(`DELETE FROM rfq_lane`)).catch(() => undefined);
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code IN ('CNSHA','CNSGH','QAHMD')`).catch(() => undefined);
  await closeDbs();
});
const lane = (containerType: string): NewLane => ({ mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSGH', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType, count: 1 } });
async function rfq(containerType: string, goods: string | null, cargoFacts?: object) {
  const t = await makeCompany(); tenants.push(t);
  return withTenant(appDb(), t, async (tx) => {
    const u = await makeUser(tx);
    const r = await createRfq(tx, { source: 'form', actor: 'system:test', lane: lane(containerType), goods, assignment: { assigneeId: u, how: null, note: null }, ...(cargoFacts ? { cargoFacts: cargoFacts as never } : {}) });
    return { t, id: r.id, actor: `user:${u}` };
  });
}
const fields = async (t: string, id: string) => (await withTenant(appDb(), t, (tx) => rfqReadiness(tx, id))).partnerRequests.missing.map((m) => m.field);
const detailFlags = (t: string, id: string) => withTenant(appDb(), t, async (tx) => {
  const r = (await tx.query(`SELECT flags, cargo_facts FROM rfq WHERE id = $1`, [id])).rows[0];
  const lanes = (await tx.query(`SELECT equipment FROM rfq_lane WHERE rfq_id = $1`, [id])).rows;
  return withReeferBoxFlag(r.flags, lanes, r.cargo_facts).map((f) => f.kind);
});
const TEMP = { temperature: { value: { min: -18, max: -18, mode: 'controlled' }, unit: 'C', evidence: 'Keep at -18 C.', how: 'typed' } };

describe('a reefer container needs its set temperature and its commodity before the partners are asked', () => {
  it('[check:reefer_fields_set] a reefer with neither: the gate names both; a dry box (40HC) with the same gaps is not held for them', async () => {
    const { t, id } = await rfq('40RF', null);
    expect(await fields(t, id)).toEqual(['reefer_set_temperature', 'reefer_commodity']);
    await withTenant(appDb(), t, async (tx) => { await expect(assertCanStartPartnerRequests(tx, id)).rejects.toBeInstanceOf(NotReady); });
    const dry = await rfq('40HC', 'ceramic tiles');
    expect(await fields(dry.t, dry.id)).toEqual([]);
    const dryNoGoods = await rfq('40HC', null);
    expect(await fields(dryNoGoods.t, dryNoGoods.id)).not.toContain('reefer_commodity');   // the commodity is blocking only for a reefer (a dry RFQ's missing goods stays a quotation matter, as before)
  });

  it('each missing one is named alone: temperature given but no commodity, commodity given but no temperature', async () => {
    const a = await rfq('20RF', null, TEMP);
    expect(await fields(a.t, a.id)).toEqual(['reefer_commodity']);
    const b = await rfq('20RF', 'frozen chicken');
    expect(await fields(b.t, b.id)).toEqual(['reefer_set_temperature']);
    const ok = await rfq('20RF', 'frozen chicken', TEMP);
    expect(await fields(ok.t, ok.id)).toEqual([]);
    await withTenant(appDb(), ok.t, (tx) => assertCanStartPartnerRequests(tx, ok.id));
  });

  it('a mode with no figure ("chilled") is not a set temperature', async () => {
    const r = await rfq('40RF', 'dairy', { temperature: { value: { min: null, max: null, mode: 'chilled' }, unit: null, evidence: 'Keep chilled.', how: 'typed' } });
    expect(await fields(r.t, r.id)).toEqual(['reefer_set_temperature']);
  });

  it('the temperature question is open on the screen for a reefer box with no temperature, and answering it (a figure) opens the gate; "not a reefer" is not an answer to it', async () => {
    const { t, id, actor } = await rfq('40RF', 'frozen fish');
    expect(await detailFlags(t, id)).toContain('check_reefer');
    await withTenant(appDb(), t, async (tx) => {
      await expect(answerCargoFlag(tx, { rfqId: id, actor, kind: 'reefer', yes: false })).rejects.toMatchObject({ code: 'not_open' });
      await expect(answerCargoFlag(tx, { rfqId: id, actor, kind: 'reefer', yes: true, temperature: { min: null, max: null, unit: 'C' } })).rejects.toBeInstanceOf(CargoFlagError);
      await answerCargoFlag(tx, { rfqId: id, actor, kind: 'reefer', yes: true, temperature: { min: -18, max: -18, unit: 'C' } });
    });
    expect(await fields(t, id)).toEqual([]);
    expect(await detailFlags(t, id)).not.toContain('check_reefer');
    // answered once: it cannot be answered again as an open question
    await withTenant(appDb(), t, async (tx) => { await expect(answerCargoFlag(tx, { rfqId: id, actor, kind: 'reefer', yes: true, temperature: { min: 2, max: 8, unit: 'C' } })).rejects.toMatchObject({ code: 'not_open' }); });
  });

  it('a dry box raises no temperature question; changing a reefer box to a dry one removes it', async () => {
    const dry = await rfq('40HC', 'tiles');
    expect(await detailFlags(dry.t, dry.id)).not.toContain('check_reefer');
    const r = await rfq('40RF', 'fish');
    expect(await detailFlags(r.t, r.id)).toContain('check_reefer');
    await withTenant(appDb(), r.t, (tx) => tx.query(`UPDATE rfq_lane SET equipment = jsonb_set(equipment, '{containerType}', '"40HC"')`));
    expect(await detailFlags(r.t, r.id)).not.toContain('check_reefer');
    expect(REEFER_BOX_ASK).toBe('The container is a reefer: give its set temperature.');
  });
});
