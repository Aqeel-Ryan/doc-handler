import { personSaysNotIncluded } from './dest-answer-kit.ts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addPlaces, appDb, cleanup, mkPartner, mkRfq, NOW, withTenant, world, type World } from '../../sourcing/test/service-kit.ts';
import type { Mode } from '@spot/sourcing';
import type { Tx } from '@spot/db';
import { MemoryObjectStore } from '@spot/storage';
import { createTariffLine, deleteTariffLine, draftQuotation, listTariff, QuotingError, runComparison, tariffFor, updateTariffLine } from '../src/service/index.ts';
import { chooseWithCoverage as chooseOption } from './choose-kit.ts';
import type { QuotePdfData } from '../src/pdf/index.ts';

/** These tests are not about the coverage question (see coverage-confirm.db.test.ts): their quotes do not state where the rate stops, so they answer Yes. */


const worlds: string[] = [];
beforeAll(async () => { await addPlaces(); });
afterAll(async () => {
  for (const t of worlds) await withTenant(appDb(), t, (tx) => tx.query(`DELETE FROM destination_tariff`)).catch(() => {});
  await cleanup(worlds);
});
const as = <T>(w: World, fn: (tx: Tx) => Promise<T>) => withTenant(appDb(), w.t, fn);
const actor = (w: World) => `user:${w.user}`;
const thc = { locode: 'QAHMD', mode: 'FCL', label: 'Terminal handling', amount: 120, currency: 'USD', basis: 'per_container', validFrom: '2026-01-01' };

async function quote(tx: Tx, rfqId: string, partnerId: string, total: number, charges: unknown[] = []) {
  const lane = (await tx.query(`SELECT id FROM rfq_lane WHERE rfq_id = $1`, [rfqId])).rows[0]!.id;
  const id = (await tx.query(
    `INSERT INTO partner_quote (tenant_id, rfq_id, lane_id, partner_id, currency, unit_amount, unit, total_amount, transit_days, valid_until, charges, warnings, status, source, confidence, received_at)
     VALUES (app_current_tenant(), $1, $2, $3, 'USD', $4, 'lump_sum', $4, 30, '2027-01-31', $5, '[]', 'received', 'read', 'likely', $6) RETURNING id`, [rfqId, lane, partnerId, total, JSON.stringify(charges), new Date(NOW.getTime() - 3_600_000).toISOString()])).rows[0]!.id as string;
  await personSaysNotIncluded(tx, rfqId, id);   // round 5.0: our tariff fills a destination the person said is not in the partner's price (dest-answer-kit.ts)
}
async function rfqAt(tx: Tx, w: World, mode: Mode, extra: Record<string, unknown> = {}) {
  const rfq = await mkRfq(tx, w, mode, { extra: { incoterm: 'FOB', customerRole: 'buyer', ...extra } });
  await tx.query(`UPDATE rfq SET stage = 'sourcing' WHERE id = $1`, [rfq.id]);
  return rfq;
}
const dest = (rfqId: string, tx: Tx) => tx.query(`SELECT * FROM quote_option WHERE rfq_id = $1 AND status = 'current'`, [rfqId]).then((r) => r.rows[0]!);

describe('the destination tariff service', () => {
  it('a tariff line in RMB is stored as CNY, a bare "$" as USD (decision 64); "dollar" and a code that is not a currency are refused as before', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      expect(await createTariffLine(tx, actor(w), { ...thc, currency: 'RMB' })).toMatchObject({ currency: 'CNY' });
      expect(await createTariffLine(tx, actor(w), { ...thc, label: 'Terminal handling (dollar sign)', currency: '$' })).toMatchObject({ currency: 'USD' });
      for (const bad of ['dollar', 'XYZ']) await expect(createTariffLine(tx, actor(w), { ...thc, currency: bad }), bad).rejects.toMatchObject({ code: 'invalid' });
    });
  });
  it('creates, lists, updates and deletes a line, with an audit entry for each', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const a = await createTariffLine(tx, actor(w), { ...thc, equipmentKey: '40HC', note: 'agreed 2026' });
      expect(a).toMatchObject({ locode: 'QAHMD', mode: 'FCL', equipmentKey: '40HC', amount: 120, currency: 'USD', basis: 'per_container', validFrom: '2026-01-01', validTo: null, active: true, createdBy: actor(w) });
      expect((await listTariff(tx)).map((l) => l.id)).toEqual([a.id]);
      const b = await updateTariffLine(tx, actor(w), a.id, { amount: 135.5, validTo: '2026-12-31' });
      expect(b).toMatchObject({ amount: 135.5, validTo: '2026-12-31' });
      await deleteTariffLine(tx, actor(w), a.id);
      expect(await listTariff(tx)).toEqual([]);
      expect((await tx.query(`SELECT action FROM audit_entry WHERE action LIKE 'tariff.%' ORDER BY at`)).rows.map((r) => r.action)).toEqual(['tariff.created', 'tariff.updated', 'tariff.deleted']);
      await expect(deleteTariffLine(tx, actor(w), a.id)).rejects.toMatchObject({ code: 'not_found' });
    });
  });
  it('refuses nonsense: a place not in the table, a bad size, a negative amount, a last day before the first, the same line twice', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await expect(createTariffLine(tx, actor(w), { ...thc, locode: 'ZZZZZ' })).rejects.toBeInstanceOf(QuotingError);
      await expect(createTariffLine(tx, actor(w), { ...thc, equipmentKey: '45XX' })).rejects.toMatchObject({ code: 'invalid' });
      await expect(createTariffLine(tx, actor(w), { ...thc, amount: -1 })).rejects.toMatchObject({ code: 'invalid' });
      await expect(createTariffLine(tx, actor(w), { ...thc, validTo: '2025-12-31' })).rejects.toMatchObject({ code: 'invalid' });
      await createTariffLine(tx, actor(w), thc);
      await expect(createTariffLine(tx, actor(w), { ...thc, amount: 99 })).rejects.toMatchObject({ code: 'invalid' });
    });
  });
  it('tariffFor: valid dates are inclusive, an inactive line, a wrong mode, place or size match nothing; a line with no size fits every size', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await createTariffLine(tx, actor(w), { ...thc, label: 'Dated', validFrom: '2026-06-01', validTo: '2026-06-30' });
      await createTariffLine(tx, actor(w), { ...thc, label: 'Size 20', equipmentKey: '20GP' });
      await createTariffLine(tx, actor(w), { ...thc, label: 'Off', active: false });
      await createTariffLine(tx, actor(w), { ...thc, label: 'Any size' });
      const q = { locode: 'QAHMD', mode: 'FCL', equipmentKey: '40HC' as string | null, on: '2026-06-30' };
      expect((await tariffFor(tx, q)).map((l) => l.label)).toEqual(['Any size', 'Dated']);
      expect((await tariffFor(tx, { ...q, on: '2026-07-01' })).map((l) => l.label)).toEqual(['Any size']);
      expect((await tariffFor(tx, { ...q, on: '2026-05-31' })).map((l) => l.label)).toEqual(['Any size']);
      expect((await tariffFor(tx, { ...q, equipmentKey: '20GP' })).map((l) => l.label)).toEqual(['Any size', 'Dated', 'Size 20']);
      expect(await tariffFor(tx, { ...q, mode: 'LCL' })).toEqual([]);
      expect(await tariffFor(tx, { ...q, locode: 'QADOH' })).toEqual([]);
      expect(await tariffFor(tx, { ...q, locode: null })).toEqual([]);
    });
  });
  it('a newer price of the same charge replaces the older one on its first day, without deleting it', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await createTariffLine(tx, actor(w), { ...thc, amount: 100 });
      await createTariffLine(tx, actor(w), { ...thc, amount: 110, validFrom: '2026-10-01' });
      expect((await tariffFor(tx, { locode: 'QAHMD', mode: 'FCL', equipmentKey: null, on: '2026-09-30' })).map((l) => l.amount)).toEqual([100]);
      expect((await tariffFor(tx, { locode: 'QAHMD', mode: 'FCL', equipmentKey: null, on: '2026-10-01' })).map((l) => l.amount)).toEqual([110]);
    });
  });
  it("one company never sees another's tariff", async () => {
    const [a, b] = [await world(worlds, 'Company A'), await world(worlds, 'Company B')];
    const line = await as(a, (tx) => createTariffLine(tx, actor(a), thc));
    await as(b, async (tx) => {
      expect(await listTariff(tx)).toEqual([]);
      expect(await tariffFor(tx, { locode: 'QAHMD', mode: 'FCL', equipmentKey: null, on: '2026-06-01' })).toEqual([]);
      await expect(updateTariffLine(tx, actor(b), line.id, { amount: 1 })).rejects.toMatchObject({ code: 'not_found' });
      await expect(deleteTariffLine(tx, actor(b), line.id)).rejects.toMatchObject({ code: 'not_found' });
    });
    expect((await as(a, (tx) => listTariff(tx))).map((l) => l.id)).toEqual([line.id]);
  });
});

describe('the comparison uses our tariff for a destination gap', () => {
  it('FOB buyer, 2 x 40HC: 120.00 per container fills the destination with 240.00, the option is complete, the row stores it', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await createTariffLine(tx, actor(w), { ...thc, equipmentKey: '40HC' });
      const rfq = await rfqAt(tx, w, 'FCL');
      await quote(tx, rfq.id, await mkPartner(tx, { name: 'Freight Only' }), 800);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const o = await dest(rfq.id, tx);
      expect(o).toMatchObject({ complete: true, incomplete_reasons: [], suggested: true });
      expect(Number(o.price)).toBe(1040);
      expect(o.components.destination).toMatchObject({ state: 'filled', amount: 240, from: 'tariff', note: 'Destination charges: our tariff, USD 240.00' });
    });
  });
  it("a partner's own destination charges win: the tariff is not added", async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await createTariffLine(tx, actor(w), thc);
      const rfq = await rfqAt(tx, w, 'FCL');
      await quote(tx, rfq.id, await mkPartner(tx, { name: 'States Its Own' }), 800, [{ section: 'destination', label: 'THC', currency: 'USD', amount: 300, basis: 'flat', total: 300 }]);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const o = await dest(rfq.id, tx);
      expect(Number(o.price)).toBe(1100);
      expect(o.components.destination).toMatchObject({ state: 'priced', amount: 300, from: 'quote' });
    });
  });
  it('a wrong size, a wrong mode or an expired line leaves the gap, ending with the no-line sentence', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await createTariffLine(tx, actor(w), { ...thc, label: 'Size 20', equipmentKey: '20GP' });
      await createTariffLine(tx, actor(w), { ...thc, label: 'Wrong mode', mode: 'LCL', basis: 'per_cbm' });
      await createTariffLine(tx, actor(w), { ...thc, label: 'Old', validFrom: '2025-01-01', validTo: '2025-12-31' });
      const rfq = await rfqAt(tx, w, 'FCL');
      await quote(tx, rfq.id, await mkPartner(tx, { name: 'Freight Only' }), 800);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const o = await dest(rfq.id, tx);
      expect(o.complete).toBe(false);
      expect(o.incomplete_reasons[0]).toMatchObject({ code: 'part_missing', component: 'destination' });
      expect(o.incomplete_reasons[0].text.endsWith('No tariff line matches this port, mode and size.')).toBe(true);
    });
  });
  it('a tariff in a currency with no exchange rate does not fill; the reason says so', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await createTariffLine(tx, actor(w), { ...thc, currency: 'EUR' });
      const rfq = await rfqAt(tx, w, 'FCL');
      await quote(tx, rfq.id, await mkPartner(tx, { name: 'Freight Only' }), 800);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const o = await dest(rfq.id, tx);
      expect(o.complete).toBe(false);
      expect(o.incomplete_reasons).toEqual([expect.objectContaining({ code: 'no_rate', component: 'destination', params: expect.objectContaining({ from: 'EUR', source: 'tariff' }) })]);
    });
  });
  it('an LCL per-cbm line works on the RFQ\'s own volume and weight: 30 cbm vs 24 t -> 30 x 10 = 300.00', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await createTariffLine(tx, actor(w), { ...thc, mode: 'LCL', basis: 'per_cbm', amount: 10 });
      const rfq = await rfqAt(tx, w, 'LCL');
      await quote(tx, rfq.id, await mkPartner(tx, { name: 'Freight Only' }), 800);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      expect((await dest(rfq.id, tx)).components.destination).toMatchObject({ state: 'filled', amount: 300, from: 'tariff' });
    });
  });
});

describe('the quotation never states where a destination price came from', () => {
  it('choose the option filled from our tariff and draft the quotation: the PDF data and the mail say nothing of a tariff, and the total includes it', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      await createTariffLine(tx, actor(w), thc);
      const rfq = await rfqAt(tx, w, 'FCL');
      await quote(tx, rfq.id, await mkPartner(tx, { name: 'Zanzibar Lines' }), 800);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const o = await dest(rfq.id, tx);
      await chooseOption(tx, actor(w), rfq.id, o.id, [], { now: NOW });
      let seen: QuotePdfData | null = null;
      const render = async (d: QuotePdfData) => { seen = d; return new TextEncoder().encode('%PDF-1.4 test'); };
      const made = await draftQuotation(tx, actor(w), rfq.id, { validUntil: '2099-12-31', marginPct: 10, language: 'both', showRouting: false }, { store: new MemoryObjectStore(), render, now: NOW });
      expect(made.quotation.cost).toBe(1040);
      expect(seen).not.toBeNull();
      const everything = JSON.stringify({ seen, mail: (await tx.query(`SELECT subject, body FROM rfq_message WHERE id = $1`, [made.messageId])).rows[0], q: made.quotation });
      expect(everything).not.toMatch(/tariff|تعرف|Zanzibar/i);
      expect((seen as unknown as QuotePdfData).exclusions).toEqual([]);
    });
  });
});
