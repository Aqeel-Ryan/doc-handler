import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '@spot/db';
import { appDb, closeDbs, makeCompany, makeUser, ownerDb } from '../../../tools/dev/testkit.ts';
import { assertCanStartPartnerRequests, createRfq, NotReady, releaseHold, rfqReadiness, type NewLane } from '../src/service/index.ts';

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
async function rfq(lane: NewLane, extra: Record<string, unknown> = {}) {
  const t = await makeCompany(); tenants.push(t);
  return withTenant(appDb(), t, async (tx) => {
    const u = await makeUser(tx);
    const r = await createRfq(tx, { source: 'form', actor: 'system:test', lane, assignment: { assigneeId: u, how: null, note: null }, ...extra });
    return { t, id: r.id };
  });
}
const check = async (t: string, id: string) => withTenant(appDb(), t, (tx) => rfqReadiness(tx, id));

describe('an RFQ cannot start partner requests until its lane is known, and the page says which field is missing', () => {
  it('a complete lane is ready (the quotation is not: there is no customer yet)', async () => {
    const { t, id } = await rfq(fcl);
    const r = await check(t, id);
    expect(r.partnerRequests).toEqual({ ok: true, missing: [] });
    expect(r.quotation.missing.map((m) => m.field)).toEqual(['customer']);
  });

  it('a BLANK lane: no mode, no places, no equipment: each missing field is named', async () => {
    const { t, id } = await rfq({ mode: null, originText: null, originLocode: null, destText: null, destLocode: null, equipment: {} });
    const r = await check(t, id);
    expect(r.partnerRequests.ok).toBe(false);
    expect(r.partnerRequests.missing.map((m) => m.field)).toEqual(expect.arrayContaining(['origin', 'destination', 'mode']));
    expect(r.partnerRequests.missing.map((m) => m.text).join(' ')).toMatch(/where it ships from/);
    await withTenant(appDb(), t, async (tx) => { await expect(assertCanStartPartnerRequests(tx, id)).rejects.toBeInstanceOf(NotReady); });
  });

  it('an UNKNOWN lane: places written but not confirmed: it says the place is not confirmed, by name', async () => {
    const { t, id } = await rfq({ ...fcl, originLocode: null, destLocode: null, originText: 'Shanghai', destText: 'Doha port' });
    const r = await check(t, id);
    expect(r.partnerRequests.ok).toBe(false);
    expect(r.partnerRequests.missing.map((m) => m.text)).toEqual(expect.arrayContaining(['The origin ("Shanghai") is not confirmed: pick the place.', 'The destination ("Doha port") is not confirmed: pick the place.']));
  });

  it('the mode\'s own equipment is needed: FCL without a container type or count, FTL without trucks, LCL with neither weight nor volume', async () => {
    expect((await check(...(await rfq({ ...fcl, equipment: {} }).then((x) => [x.t, x.id] as const)))).partnerRequests.missing.map((m) => m.field)).toEqual(expect.arrayContaining(['container_type', 'count']));
    expect((await check(...(await rfq({ ...fcl, mode: 'FTL', equipment: {} }).then((x) => [x.t, x.id] as const)))).partnerRequests.missing.map((m) => m.field)).toContain('trucks');
    expect((await check(...(await rfq({ ...fcl, mode: 'LCL', equipment: {} }).then((x) => [x.t, x.id] as const)))).partnerRequests.missing.map((m) => m.field)).toContain('cbm');
    expect((await check(...(await rfq({ ...fcl, mode: 'LCL', equipment: { cbm: 7.5, kg: 3000 } }).then((x) => [x.t, x.id] as const)))).partnerRequests.ok).toBe(true);
  });

  it('a customer still to be picked holds partner requests; the other facts (goods, dates, incoterm) never do', async () => {
    const { t, id } = await rfq(fcl, { customerPickNeeded: 'customer' });
    expect((await check(t, id)).partnerRequests.missing.map((m) => m.field)).toEqual(['customer']);
  });

  it('a possible duplicate holds partner requests until a person releases it with a note, recorded', async () => {
    const t = await makeCompany(); tenants.push(t);
    await withTenant(appDb(), t, async (tx) => {
      const u = await makeUser(tx);
      const first = await createRfq(tx, { source: 'form', actor: 'system:test', lane: fcl, assignment: { assigneeId: u, how: null, note: null } });
      const dup = await createRfq(tx, { source: 'form', actor: 'system:test', lane: fcl, assignment: { assigneeId: u, how: null, note: null }, possibleDuplicateOf: first.id });
      expect((await rfqReadiness(tx, dup.id)).partnerRequests.missing.map((m) => m.field)).toEqual(['duplicate']);
      await expect(releaseHold(tx, first.id, `user:${u}`, 'x')).rejects.toThrow(/no hold/);
      await releaseHold(tx, dup.id, `user:${u}`, 'A different shipment: another ship-to.');
      expect((await rfqReadiness(tx, dup.id)).partnerRequests.ok).toBe(true);
      const row = (await tx.query(`SELECT hold_released_by, hold_release_note FROM rfq WHERE id = $1`, [dup.id])).rows[0];
      expect(row).toEqual({ hold_released_by: `user:${u}`, hold_release_note: 'A different shipment: another ship-to.' });
      await expect(releaseHold(tx, dup.id, `user:${u}`, 'again')).rejects.toThrow(/no hold/);
    });
  });
});
