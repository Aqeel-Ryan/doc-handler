import { personSaysNotIncluded } from './dest-answer-kit.ts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addPlaces, appDb, cleanup, mkPartner, mkRfq, NOW, withTenant, world, type World } from '../../sourcing/test/service-kit.ts';
import type { Mode } from '@spot/sourcing';
import type { Tx } from '@spot/db';
import { createTariffLine, getComparison, runComparison, QuotingError } from '../src/service/index.ts';
import { chooseWithCoverage as chooseOption } from './choose-kit.ts';

/** These tests are not about the coverage question (see coverage-confirm.db.test.ts): their quotes do not state where the rate stops, so they answer Yes. */


const worlds: string[] = [];
beforeAll(async () => { await addPlaces(); });
afterAll(async () => {
  for (const t of worlds) await withTenant(appDb(), t, (tx) => tx.query(`DELETE FROM destination_tariff`)).catch(() => {});
  await cleanup(worlds);
});
const as = <T>(w: World, fn: (tx: Tx) => Promise<T>) => withTenant(appDb(), w.t, fn);
const actor = (w: World) => `user:${w.user}`;

interface Q { total?: number | null; currency?: string; transit?: number | null; etd?: string | null; valid?: string | null; routing?: 'direct' | 'via_hub' | null; via?: string | null; coverage?: unknown; warnings?: string[]; charges?: unknown[]; status?: string; source?: 'read' | 'hand' | 'sheet'; received?: string; confidence?: string }
async function quote(tx: Tx, rfqId: string, partnerId: string, q: Q = {}): Promise<string> {
  const lane = (await tx.query(`SELECT id FROM rfq_lane WHERE rfq_id = $1`, [rfqId])).rows[0]!.id;
  const total = q.total === undefined ? 1000 : q.total;
  const id = (await tx.query(
    `INSERT INTO partner_quote (tenant_id, rfq_id, lane_id, partner_id, currency, unit_amount, unit, total_amount, transit_days, etd, valid_until, routing, via_port, coverage, charges, warnings, status, source, confidence, received_at)
     VALUES (app_current_tenant(), $1, $2, $3, $4, $5, 'lump_sum', $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17) RETURNING id`,
    [rfqId, lane, partnerId, q.currency ?? 'USD', total ?? 1, q.transit === undefined ? 30 : q.transit, q.etd ?? null, q.valid ?? '2027-01-31', q.routing ?? null, q.via ?? null, q.coverage ? JSON.stringify(q.coverage) : null,
      JSON.stringify(q.charges ?? []), JSON.stringify(q.warnings ?? []), q.status ?? 'received', q.source ?? 'read', q.confidence ?? 'likely', q.received ?? new Date(NOW.getTime() - 3_600_000).toISOString()])).rows[0].id as string;
  await personSaysNotIncluded(tx, rfqId, id);   // round 5.0: these tests are not about the destination-charges question (dest-answer-kit.ts)
  return id;
}
async function rfqAt(tx: Tx, w: World, mode: Mode, extra: Record<string, unknown> = {}) {
  const rfq = await mkRfq(tx, w, mode, { extra: { incoterm: null, ...extra } });
  await tx.query(`UPDATE rfq SET stage = 'sourcing' WHERE id = $1`, [rfq.id]);
  return rfq;
}
const options = (tx: Tx, rfqId: string, status = 'current') => tx.query(`SELECT * FROM quote_option WHERE rfq_id = $1 AND status = $2 ORDER BY price NULLS LAST, id`, [rfqId, status]).then((r) => r.rows);
const dest = (amount: number) => [{ section: 'destination', label: 'THC', currency: 'USD', amount, basis: 'flat', total: amount }];
const origin = (amount: number) => [{ section: 'origin', label: 'Origin THC', currency: 'USD', amount, basis: 'flat', total: amount }];

describe('each mode builds options from partner quotes and stores them', () => {
  for (const mode of ['FCL', 'LCL', 'AIR', 'FTL', 'LTL'] as Mode[]) {
    it(`${mode}: two quotes, one tick on the cheaper, a reason on the other, rows stored`, async () => {
      const w = await world(worlds);
      await as(w, async (tx) => {
        const rfq = await rfqAt(tx, w, mode);
        const [a, b] = [await mkPartner(tx, { name: 'Cheap Lines' }), await mkPartner(tx, { name: 'Dear Lines' })];
        await quote(tx, rfq.id, a, { total: 900, transit: 20 });
        await quote(tx, rfq.id, b, { total: 1100, transit: 12 });
        const res = await runComparison(tx, actor(w), rfq.id, { now: NOW });
        expect(res.options).toBe(2);
        const rows = await options(tx, rfq.id);
        expect(rows).toHaveLength(2);
        expect(rows.filter((r) => r.suggested)).toHaveLength(1);
        const [cheap, dear] = rows;
        expect(cheap).toMatchObject({ suggested: true, complete: true, eligible: true, rank: 1, partner_names: ['Cheap Lines'], currency: 'USD' });
        expect(Number(cheap.price)).toBe(900);
        expect(dear).toMatchObject({ suggested: false, rank: 2, not_suggested_reason: 'Dearer by USD 200.00.' });
        const r = (await tx.query(`SELECT stage, compared_at FROM rfq WHERE id = $1`, [rfq.id])).rows[0]!;
        expect(r.stage).toBe('compare');
        expect(r.compared_at).not.toBeNull();
        expect((await tx.query(`SELECT 1 FROM timeline_event WHERE rfq_id = $1 AND kind = 'compare.built'`, [rfq.id])).rowCount).toBe(1);
        const view = await getComparison(tx, rfq.id);
        expect(view.options.map((o) => o.partners[0])).toEqual(['Cheap Lines', 'Dear Lines']);
        expect(view.options.filter((o) => o.suggested)).toHaveLength(1);
      });
    });
  }
});

describe('what the Incoterm makes ours is never left out of the price', () => {
  it('FOB buyer: a quote with no destination charges is INCOMPLETE and never cheaper; the reason is a row {code, component, text}', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w, 'FCL', { incoterm: 'FOB', customerRole: 'buyer' });
      const [a, b] = [await mkPartner(tx, { name: 'Freight Only' }), await mkPartner(tx, { name: 'Full Lines' })];
      await quote(tx, rfq.id, a, { total: 800 });
      await quote(tx, rfq.id, b, { total: 1000, charges: dest(300) });
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const rows = await options(tx, rfq.id);
      const inc = rows.find((r) => r.partner_names[0] === 'Freight Only')!, ok = rows.find((r) => r.partner_names[0] === 'Full Lines')!;
      expect(inc.complete).toBe(false);
      expect(inc.suggested).toBe(false);
      expect(inc.rank).toBeNull();
      expect(inc.incomplete_reasons).toEqual([expect.objectContaining({ code: 'part_missing', component: 'destination', text: expect.stringContaining('No tariff line matches this port, mode and size.') })]);
      for (const r of inc.incomplete_reasons) expect(Object.keys(r).sort()).toEqual(expect.arrayContaining(['code', 'component', 'text']));
      expect(ok).toMatchObject({ complete: true, suggested: true });
      expect(Number(ok.price)).toBe(1300);
      expect(ok.components.destination).toMatchObject({ state: 'priced', amount: 300, from: 'quote' });
      expect(ok.components.origin.state).toBe('not_needed');
    });
  });
  it('owner 2026-12-08: a charge line whose quantity the RFQ does not state is not priced for one, and the option is INCOMPLETE (a reason in the reader\'s language, never ranked or marked); the LCL minimum is said', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w, 'FCL', { incoterm: 'FOB', customerRole: 'buyer' });
      const b = await mkPartner(tx, { name: 'Pallet Lines' });
      await quote(tx, rfq.id, b, { total: 1000, charges: [...dest(300), { section: 'destination', label: 'Handling', currency: 'USD', amount: 8, basis: 'per_pallet' }] });
      const c = await mkPartner(tx, { name: 'Dearer Complete' });
      await quote(tx, rfq.id, c, { total: 1500, charges: dest(300) });
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const rows = await options(tx, rfq.id);
      const o = rows.find((r) => r.partner_names[0] === 'Pallet Lines')!;
      expect(o.components.destination).toMatchObject({ state: 'priced', amount: 300 });                    // never 300 + 8 x "1 pallet"
      expect(o).toMatchObject({ complete: false, rank: null, suggested: false, price: 1300 });
      expect(o.incomplete_reasons).toEqual([{ code: 'charge_qty_missing', component: 'destination', params: { label: 'Handling', what: 'pallet_count', section: 'destination' }, text: 'Handling: the RFQ has no pallet count, so this charge is not worked out: ask the customer or enter it.' }]);
      expect(o.warnings.some((x: { code: string }) => x.code === 'charge_qty_missing')).toBe(false);       // a reason, not also a warning
      // the cheapest COMPLETE option is marked (decision 57), even though it is dearer than the incomplete one
      expect(rows.find((r) => r.partner_names[0] === 'Dearer Complete')).toMatchObject({ complete: true, suggested: true, rank: 1 });
      const ar = await getComparison(tx, rfq.id, { lang: 'ar' });
      const arOpt = ar.options.find((x) => x.partners[0] === 'Pallet Lines')!;
      expect(arOpt.incompleteReasons[0]!.text).toContain('لا يذكر الطلب عدد المنصات');
      expect(arOpt.unpriced).toEqual([{ component: 'charges', codes: ['charge_qty_missing'], text: 'رسوم لا يذكر الطلب كميتها غير مسعّرة: Handling (الوجهة)', charges: [{ label: 'Handling', section: 'destination' }] }]);
      expect(arOpt.choosable).toBe(true);
    });
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w, 'LCL', { incoterm: 'FOB', customerRole: 'buyer', weightKg: 200, volumeCbm: 0.4 });
      const b = await mkPartner(tx, { name: 'Small LCL' });
      await quote(tx, rfq.id, b, { total: 1000, charges: [...dest(100), { section: 'destination', label: 'CFS', currency: 'USD', amount: 20, basis: 'per_cbm' }] });
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const o = (await options(tx, rfq.id))[0]!;
      expect(o.components.destination).toMatchObject({ state: 'priced', amount: 120 });                    // the W/M minimum of 1 cbm stays
      expect(o.warnings).toContainEqual(expect.objectContaining({ code: 'lcl_minimum', params: { label: 'CFS', wm: '0.4' }, text: 'CFS: charged as 1 cbm, the LCL minimum (the cargo is 0.4 cbm W/M).' }));
    });
    await as(w, async (tx) => {
      // the freight itself per cbm (W/M) on a cargo under 1 cbm: charged as 1, and said
      const rfq = await rfqAt(tx, w, 'LCL', { incoterm: 'FOB', customerRole: 'buyer', weightKg: 200, volumeCbm: 0.4 });
      const b = await mkPartner(tx, { name: 'Per cbm' });
      const id = await quote(tx, rfq.id, b, { total: 45, charges: dest(100) });
      await tx.query(`UPDATE partner_quote SET unit = 'per_cbm', unit_amount = 45 WHERE id = $1`, [id]);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const o = (await options(tx, rfq.id))[0]!;
      expect(o.warnings).toContainEqual(expect.objectContaining({ code: 'lcl_minimum', params: { part: 'freight', wm: '0.4' }, text: 'Freight: charged as 1 cbm, the LCL minimum (the cargo is 0.4 cbm W/M).' }));
    });
  });
  it('owner 2026-12-08: the missing-quantity reason is raised only for charges in sections the option prices', async () => {
    const w = await world(worlds);
    const pallet = (section: string, label: string) => ({ section, label, currency: 'USD', amount: 8, basis: 'per_pallet' });
    await as(w, async (tx) => {
      // FOB buyer: the origin is not ours (not needed), and a freight or other line read from a mail is shown, not added: none of them makes the option incomplete
      const rfq = await rfqAt(tx, w, 'FCL', { incoterm: 'FOB', customerRole: 'buyer' });
      await quote(tx, rfq.id, await mkPartner(tx, { name: 'Shown Only' }), { total: 1000, charges: [...dest(300), ...origin(50), pallet('origin', 'Origin handling'), pallet('freight', 'Freight pallet fee'), pallet('other', 'Pallet fee')] });
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const o = (await options(tx, rfq.id))[0]!;
      expect(o).toMatchObject({ complete: true, suggested: true });
      expect(o.incomplete_reasons).toEqual([]);
    });
    await as(w, async (tx) => {
      // a destination our own tariff fills: the partner's destination lines (all with no quantity) are not used, so no reason about them
      await createTariffLine(tx, actor(w), { locode: 'QAHMD', mode: 'FCL', label: 'THC', amount: 200, currency: 'USD', basis: 'per_bl', validFrom: '2026-01-01' });
      const rfq = await rfqAt(tx, w, 'FCL', { incoterm: 'FOB', customerRole: 'buyer' });
      await quote(tx, rfq.id, await mkPartner(tx, { name: 'Tariff Fills' }), { total: 1000, charges: [pallet('destination', 'Handling')] });
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const o = (await options(tx, rfq.id))[0]!;
      expect(o.components.destination).toMatchObject({ state: 'filled', from: 'tariff' });
      expect(o).toMatchObject({ complete: true });
      await tx.query(`DELETE FROM destination_tariff`);
    });
    await as(w, async (tx) => {
      // an origin that IS ours (EXW buyer) priced from the quote's lines: its line with no quantity counts
      const rfq = await rfqAt(tx, w, 'FCL', { incoterm: 'EXW', customerRole: 'buyer' });
      await quote(tx, rfq.id, await mkPartner(tx, { name: 'Origin Lines' }), { total: 1000, charges: [...dest(300), ...origin(50), pallet('origin', 'Origin handling')] });
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const o = (await options(tx, rfq.id))[0]!;
      expect(o.incomplete_reasons.map((r: { code: string; component: string }) => [r.code, r.component])).toEqual([['charge_qty_missing', 'origin']]);
    });
  });
  it('owner 2026-12-08: entering the missing figure on the RFQ (its pallet count) prices the line on the next comparison, and the option is complete', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w, 'FCL', { incoterm: 'FOB', customerRole: 'buyer' });
      await quote(tx, rfq.id, await mkPartner(tx, { name: 'Pallet Lines' }), { total: 1000, charges: [...dest(300), { section: 'destination', label: 'Handling', currency: 'USD', amount: 8, basis: 'per_pallet' }] });
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      expect((await options(tx, rfq.id))[0]).toMatchObject({ complete: false });
      await tx.query(`UPDATE rfq_lane SET equipment = equipment || '{"pallets": 5}'::jsonb WHERE rfq_id = $1`, [rfq.id]);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const o = (await options(tx, rfq.id))[0]!;
      expect(o).toMatchObject({ complete: true, suggested: true, price: 1340 });                      // 1000 + 300 + 8 x 5
      expect(o.components.destination).toMatchObject({ state: 'priced', amount: 340 });
    });
  });
  it('owner 2026-12-08: a W/M line on LCL with only the volume is asked (never charged on the volume alone)', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w, 'LCL', { incoterm: 'FOB', customerRole: 'buyer', volumeCbm: 3, weightKg: null });
      await tx.query(`UPDATE rfq_lane SET equipment = '{"cbm": 3}'::jsonb WHERE rfq_id = $1`, [rfq.id]);
      await quote(tx, rfq.id, await mkPartner(tx, { name: 'WM Lines' }), { total: 1000, charges: [...dest(100), { section: 'destination', label: 'CFS', currency: 'USD', amount: 20, basis: 'per_cbm', said: 'W/M' }] });
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const o = (await options(tx, rfq.id))[0]!;
      expect(o.components.destination).toMatchObject({ state: 'priced', amount: 100 });
      expect(o.incomplete_reasons).toEqual([expect.objectContaining({ code: 'charge_qty_missing', params: { label: 'CFS', what: 'weight', basis: 'wm', section: 'destination' }, text: 'CFS: the RFQ has no weight, and a W/M charge needs both the volume and the weight, so this charge is not worked out: ask the customer or enter it.' })]);
    });
  });
  it('round 3.0: the W/M minimum of 1 cbm on a rate-sheet step and on our own destination tariff reaches the comparison as Spot\'s sentence (en and ar)', async () => {
    const w = await world(worlds);
    const small = { incoterm: 'FOB', customerRole: 'buyer', weightKg: 100, volumeCbm: 0.4 };
    await as(w, async (tx) => {
      // a rate-sheet quote whose freight step was charged at the minimum (as packages/rates/src/price.ts stores it)
      const rfq = await rfqAt(tx, w, 'LCL', small);
      const step = { section: 'freight', label: 'Freight', currency: 'USD', amount: 38, basis: 'per_cbm', qty: null, stated_total: 38, total: 38, part: true, sheet: { line_no: 2, kind: 'rate', unit: 'cbm', quantity: 1, basis: 'per_cbm', note: 'lcl_minimum', note_params: { wm: 0.4 } } };
      await quote(tx, rfq.id, await mkPartner(tx, { name: 'Sheet' }), { total: 38, source: 'sheet', charges: [step, ...dest(100)] });
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const o = (await options(tx, rfq.id))[0]!;
      expect(o.warnings).toContainEqual(expect.objectContaining({ code: 'lcl_minimum', from: 'compare', params: expect.objectContaining({ part: 'freight', wm: '0.4', source: 'sheet' }), text: 'Freight: charged as 1 cbm, the LCL minimum (the cargo is 0.4 cbm W/M).' }));
      expect(o.warnings.filter((x: { code: string }) => x.code === 'lcl_minimum')).toHaveLength(1);       // said once (the sheet's note, not the read-quote rule too)
    });
    await as(w, async (tx) => {
      // our own destination tariff fills the destination: its per-cbm line on 0.4 cbm is charged as 1 and said
      await createTariffLine(tx, actor(w), { locode: 'QAHMD', mode: 'LCL', label: 'CFS handling', amount: 20, currency: 'USD', basis: 'per_cbm', validFrom: '2026-01-01' });
      const rfq = await rfqAt(tx, w, 'LCL', small);
      await tx.query(`UPDATE rfq_lane SET equipment = '{"cbm": 0.4, "kg": 100}'::jsonb WHERE rfq_id = $1`, [rfq.id]);
      await quote(tx, rfq.id, await mkPartner(tx, { name: 'Freight Only' }), { total: 300 });
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const o = (await options(tx, rfq.id))[0]!;
      expect(o.components.destination).toMatchObject({ state: 'filled', amount: 20, from: 'tariff' });
      expect(o.warnings).toContainEqual(expect.objectContaining({ code: 'lcl_minimum', params: { label: 'CFS handling', wm: '0.4', source: 'tariff' }, text: 'CFS handling: charged as 1 cbm, the LCL minimum (the cargo is 0.4 cbm W/M).' }));
      const ar = await getComparison(tx, rfq.id, { lang: 'ar' });
      expect(ar.options[0]!.warnings.find((x) => x.code === 'lcl_minimum')!.text).toContain('الحد الأدنى لشحن LCL');
    });
  });
  it('seller side: a customer who is the seller of FOB pays only the origin; EXW buyer needs the origin too', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w, 'FCL', { incoterm: 'FOB', customerRole: 'seller' });
      const p = await mkPartner(tx, {});
      await quote(tx, rfq.id, p, { total: 5000 });
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      let o = (await options(tx, rfq.id))[0];
      expect(o.complete).toBe(false);
      expect(o.incomplete_reasons[0]).toMatchObject({ code: 'part_missing', component: 'origin' });
      await tx.query(`UPDATE partner_quote SET charges = $2 WHERE rfq_id = $1`, [rfq.id, JSON.stringify(origin(220))]);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      o = (await options(tx, rfq.id))[0];
      expect(o.complete).toBe(true);
      expect(Number(o.price)).toBe(220);
    });
  });
});

describe('a quote that stops short of the destination', () => {
  it('is incomplete with code stops_short and never cheaper; null coverage is no judgement, with a warning', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w, 'FCL');
      const [a, b, c] = [await mkPartner(tx, { name: 'Stops' }), await mkPartner(tx, { name: 'Reaches' }), await mkPartner(tx, { name: 'Silent' })];
      await quote(tx, rfq.id, a, { total: 700, coverage: { from: 'port', to: 'port', covers_to: 'Dammam', text: null } });
      await quote(tx, rfq.id, b, { total: 1000, coverage: { from: 'port', to: 'port', covers_to: 'Hamad Port', text: null } });
      await quote(tx, rfq.id, c, { total: 1200, coverage: null });
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const rows = await options(tx, rfq.id);
      const by = (n: string) => rows.find((r) => r.partner_names[0] === n)!;
      expect(by('Stops')).toMatchObject({ complete: false, suggested: false });
      expect(by('Stops').incomplete_reasons[0]).toMatchObject({ code: 'stops_short', component: 'destination' });
      expect(by('Reaches')).toMatchObject({ complete: true, suggested: true });
      expect(by('Silent')).toMatchObject({ complete: true, coverage: null });
      expect(by('Silent').warnings).toEqual([expect.objectContaining({ text: 'Coverage not stated (taken as the lane asked)', from: 'compare' })]);
    });
  });
});

describe('a coverage the partner called limited stops short, whatever else it says', () => {
  it('limited: true is incomplete with code stops_short (covers_to naming the destination does not save it); no mark means no judgement', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w, 'FCL');
      const [a, b] = [await mkPartner(tx, { name: 'Limited' }), await mkPartner(tx, { name: 'Open' })];
      await quote(tx, rfq.id, a, { total: 700, coverage: { from: 'port', to: 'port', covers_to: 'Hamad Port', text: 'CY only', limited: true } });
      await quote(tx, rfq.id, b, { total: 1000, coverage: { from: 'port', to: 'port', covers_to: 'Hamad Port', text: 'port to port' } });
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const rows = await options(tx, rfq.id);
      const by = (n: string) => rows.find((r) => r.partner_names[0] === n)!;
      expect(by('Limited')).toMatchObject({ complete: false, suggested: false });
      expect(by('Limited').incomplete_reasons).toEqual([expect.objectContaining({ code: 'stops_short', component: 'destination', params: expect.objectContaining({ limited: '1', said: 'CY only' }) })]);
      expect(by('Open')).toMatchObject({ complete: true, suggested: true });
    });
  });
});

describe('eligibility', () => {
  it('direct only excludes a via-hub quote and one whose routing is not stated, with the reason', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w, 'FCL', { transshipmentPref: 'direct_only' });
      const ps = [await mkPartner(tx, { name: 'Hub' }), await mkPartner(tx, { name: 'Unstated' }), await mkPartner(tx, { name: 'Direct' })];
      await quote(tx, rfq.id, ps[0]!, { total: 500, routing: 'via_hub', via: 'Jebel Ali' });
      await quote(tx, rfq.id, ps[1]!, { total: 600, routing: null });
      await quote(tx, rfq.id, ps[2]!, { total: 900, routing: 'direct' });
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const rows = await options(tx, rfq.id);
      const by = (n: string) => rows.find((r) => r.partner_names[0] === n)!;
      expect(by('Hub')).toMatchObject({ eligible: false, routing: 'via_hub', via_port: 'Jebel Ali' });
      expect(by('Hub').ineligible_reason).toContain('via Jebel Ali');
      expect(by('Unstated').ineligible_reason).toContain('did not say whether it is direct');
      expect(by('Direct')).toMatchObject({ eligible: true, suggested: true });
    });
  });
  it('expired, leaves before the cargo is ready, arrives after the needed-by date', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w, 'FCL', { readyDate: '2026-12-20', neededBy: '2027-01-15' });
      const ps = [await mkPartner(tx, { name: 'Old' }), await mkPartner(tx, { name: 'Early' }), await mkPartner(tx, { name: 'Late' }), await mkPartner(tx, { name: 'Fine' })];
      await quote(tx, rfq.id, ps[0]!, { total: 500, valid: '2026-11-01' });
      await quote(tx, rfq.id, ps[1]!, { total: 510, etd: '2026-12-10', transit: 20 });
      await quote(tx, rfq.id, ps[2]!, { total: 520, etd: '2026-12-28', transit: 30 });
      await quote(tx, rfq.id, ps[3]!, { total: 900, etd: '2026-12-25', transit: 20 });
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const by = (n: string, rows: Record<string, any>[]) => rows.find((r) => r.partner_names[0] === n)!;
      const rows = await options(tx, rfq.id);
      expect(by('Old', rows)).toMatchObject({ eligible: false, ineligible_reason: expect.stringContaining('expired on 2026-11-01') });
      expect(by('Early', rows).ineligible_reason).toContain('before the cargo is ready on 2026-12-20');
      expect(by('Late', rows).ineligible_reason).toContain('after the 2027-01-15');
      expect(by('Fine', rows)).toMatchObject({ eligible: true, suggested: true });
      expect(by('Old', rows).components.why.ineligible[0].code).toBe('expired');
    });
  });
});

describe('the suggestion', () => {
  it('a quote carrying its sender’s warning is never the suggestion, and says why; with no warned quote the cheapest wins', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w, 'FCL');
      const [a, b] = [await mkPartner(tx, { name: 'Warned' }), await mkPartner(tx, { name: 'Clean' })];
      await quote(tx, rfq.id, a, { total: 500, warnings: ['Subject to space and equipment'] });
      await quote(tx, rfq.id, b, { total: 900 });
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const rows = await options(tx, rfq.id);
      const warned = rows.find((r) => r.partner_names[0] === 'Warned')!;
      expect(warned).toMatchObject({ suggested: false, complete: true, eligible: true });
      expect(warned.not_suggested_reason).toContain('Subject to space');
      expect(rows.find((r) => r.partner_names[0] === 'Clean')!.suggested).toBe(true);
    });
  });
  it('nothing is suggested when every option that fits carries a warning', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w, 'FCL');
      await quote(tx, rfq.id, await mkPartner(tx, {}), { total: 500, warnings: ['Schedule not guaranteed'] });
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const rows = await options(tx, rfq.id);
      expect(rows.filter((r) => r.suggested)).toHaveLength(0);
    });
  });
  it('ties on price go to the shorter transit', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w, 'FCL');
      const [a, b] = [await mkPartner(tx, { name: 'Slow' }), await mkPartner(tx, { name: 'Quick' })];
      await quote(tx, rfq.id, a, { total: 1000, transit: 35 });
      await quote(tx, rfq.id, b, { total: 1000, transit: 21 });
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const rows = await options(tx, rfq.id);
      expect(rows.find((r) => r.suggested)!.partner_names[0]).toBe('Quick');
      expect(rows.find((r) => !r.suggested)!.not_suggested_reason).toMatch(/same price/i);
    });
  });
});

describe('exchange rates', () => {
  it('no rate: not ranked, with a reason; a rate in force on the day is used, a later one is not', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w, 'FCL');
      const [a, b] = [await mkPartner(tx, { name: 'Swiss' }), await mkPartner(tx, { name: 'Swede' })];
      await quote(tx, rfq.id, a, { total: 900, currency: 'CHF' });
      await quote(tx, rfq.id, b, { total: 10_000, currency: 'SEK' });
      await tx.query(`INSERT INTO fx_rate (tenant_id, base, quote, rate, as_of, entered_by) VALUES (app_current_tenant(),'SEK','USD',0.10,'2026-01-01',$1), (app_current_tenant(),'SEK','USD',0.50,'2026-06-01',$1), (app_current_tenant(),'SEK','USD',9,'2027-01-01',$1)`, [w.user]);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const rows = await options(tx, rfq.id);
      const swiss = rows.find((r) => r.partner_names[0] === 'Swiss')!, swede = rows.find((r) => r.partner_names[0] === 'Swede')!;
      expect(swiss).toMatchObject({ complete: false, rank: null, suggested: false });
      expect(swiss.price).toBeNull();
      expect(swiss.incomplete_reasons[0]).toMatchObject({ code: 'no_rate', component: 'freight' });
      expect(Number(swede.price)).toBe(5000);   // 10,000 SEK at the 2026-06-01 rate
      expect(swede.suggested).toBe(true);
    });
  });
});

describe('which quotes count', () => {
  it('the latest of each partner; superseded and rejected do not; a quote entered by hand does; a cap of 12 is said', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w, 'LCL');
      const p = await mkPartner(tx, { name: 'Twice' }), r = await mkPartner(tx, { name: 'Rejected' }), h = await mkPartner(tx, { name: 'Hand' });
      await quote(tx, rfq.id, p, { total: 100, status: 'superseded', received: '2026-11-10T00:00:00Z' });
      await quote(tx, rfq.id, p, { total: 700, received: '2026-11-11T00:00:00Z' });
      await quote(tx, rfq.id, r, { total: 50, status: 'rejected' });
      await quote(tx, rfq.id, h, { total: 800, source: 'hand' });
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const rows = await options(tx, rfq.id);
      expect(rows.map((x) => x.partner_names[0]).sort()).toEqual(['Hand', 'Twice']);
      expect(Number(rows.find((x) => x.partner_names[0] === 'Twice')!.price)).toBe(700);
    });
    const w2 = await world(worlds);
    await as(w2, async (tx) => {
      const rfq = await rfqAt(tx, w2, 'LCL');
      for (let i = 0; i < 13; i++) await quote(tx, rfq.id, await mkPartner(tx, { name: `P${i}` }), { total: 1000 + i });
      const res = await runComparison(tx, actor(w2), rfq.id, { now: NOW });
      expect(res.options).toBe(12);
      expect(res.notes).toEqual([expect.objectContaining({ code: 'capped', text: expect.stringContaining('12') })]);
      expect((await getComparison(tx, rfq.id)).notes[0]).toMatchObject({ code: 'capped' });
    });
  });
});

describe('running again, and choosing', () => {
  it('a second run supersedes the first (rows kept); the chosen option follows its quote into the new run', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w, 'FCL');
      const [a, b] = [await mkPartner(tx, { name: 'A' }), await mkPartner(tx, { name: 'B' })];
      await quote(tx, rfq.id, a, { total: 900 });
      await quote(tx, rfq.id, b, { total: 1000 });
      const first = await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const opt = (await options(tx, rfq.id)).find((r) => r.partner_names[0] === 'B')!;
      await chooseOption(tx, actor(w), rfq.id, opt.id);
      const second = await runComparison(tx, actor(w), rfq.id, { now: NOW });
      expect(second.runId).not.toBe(first.runId);
      expect(await options(tx, rfq.id, 'superseded')).toHaveLength(2);
      const cur = await options(tx, rfq.id);
      expect(cur).toHaveLength(2);
      expect(cur.every((r) => r.run_id === second.runId)).toBe(true);
      const chosen = (await tx.query(`SELECT chosen_option_id FROM rfq WHERE id = $1`, [rfq.id])).rows[0]!.chosen_option_id;
      expect(chosen).toBe(cur.find((r) => r.partner_names[0] === 'B')!.id);
      // a choice from the old run is refused
      await expect(chooseOption(tx, actor(w), rfq.id, opt.id)).rejects.toThrow(/compared again/);
    });
  });
  it('choose refuses an incomplete or ineligible option with the stored reason, allows a complete one, allows re-choosing, refuses once a quotation was sent', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w, 'FCL', { incoterm: 'FOB', customerRole: 'buyer', readyDate: '2026-12-20' });
      const [a, b, c, d] = [await mkPartner(tx, { name: 'Incomplete' }), await mkPartner(tx, { name: 'Expired' }), await mkPartner(tx, { name: 'Good1' }), await mkPartner(tx, { name: 'Good2' })];
      await quote(tx, rfq.id, a, { total: 800 });
      await quote(tx, rfq.id, b, { total: 900, charges: dest(100), valid: '2026-11-01' });
      await quote(tx, rfq.id, c, { total: 1000, charges: dest(100) });
      await quote(tx, rfq.id, d, { total: 1100, charges: dest(100) });
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const rows = await options(tx, rfq.id);
      const id = (n: string) => rows.find((r) => r.partner_names[0] === n)!.id as string;
      await expect(chooseOption(tx, actor(w), rfq.id, id('Incomplete'))).rejects.toThrow(/incomplete.*acknowledge.*destination charges are not priced/is);
      await expect(chooseOption(tx, actor(w), rfq.id, id('Expired'))).rejects.toThrow(/not eligible.*expired on 2026-11-01/s);
      await expect(chooseOption(tx, actor(w), rfq.id, id('Incomplete'))).rejects.toBeInstanceOf(QuotingError);
      const first = await chooseOption(tx, actor(w), rfq.id, id('Good1'));
      expect(first).toMatchObject({ price: 1100, currency: 'USD', partnerNames: ['Good1'], mode: 'FCL', incoterm: 'FOB', changed: true, previousOptionId: null });
      const row = (await tx.query(`SELECT chosen_option_id, stage FROM rfq WHERE id = $1`, [rfq.id])).rows[0]!;
      expect(row).toMatchObject({ chosen_option_id: id('Good1'), stage: 'quote' });
      const again = await chooseOption(tx, actor(w), rfq.id, id('Good2'));   // re-choosing is allowed before a send
      expect(again).toMatchObject({ previousOptionId: id('Good1'), changed: true });
      expect((await tx.query(`SELECT count(*)::int AS n FROM timeline_event WHERE rfq_id = $1 AND kind = 'compare.chosen'`, [rfq.id])).rows[0]!.n).toBe(2);
      // a quotation that was SENT closes the choice
      await tx.query(
        `INSERT INTO customer_quote (tenant_id, rfq_id, version, option_id, currency, cost_amount, margin_pct, sell_amount, margin_confirmed_by, valid_until, status, created_by, sent_at)
         VALUES (app_current_tenant(), $1, 1, $2, 'USD', 1200, 12, 1344, $3, '2027-01-01', 'sent', $3, now())`, [rfq.id, id('Good2'), w.user]);
      await expect(chooseOption(tx, actor(w), rfq.id, id('Good1'))).rejects.toThrow(/already sent/);
      await expect(runComparison(tx, actor(w), rfq.id, { now: NOW })).rejects.toThrow(/already sent/);
    });
  });
  it('the comparison needs an open RFQ at sourcing, compare or quote', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w, 'FCL');
      await tx.query(`UPDATE rfq SET stage = 'new' WHERE id = $1`, [rfq.id]);
      await expect(runComparison(tx, actor(w), rfq.id, { now: NOW })).rejects.toThrow(/first/);
      await tx.query(`UPDATE rfq SET stage = 'sourcing', status = 'paused' WHERE id = $1`, [rfq.id]);
      await expect(runComparison(tx, actor(w), rfq.id, { now: NOW })).rejects.toThrow(/not open/);
    });
  });
});

describe('isolation between companies', () => {
  it('another company cannot read, build or choose', async () => {
    const w1 = await world(worlds, 'Company One'), w2 = await world(worlds, 'Company Two');
    let rfqId = '', optionId = '';
    await as(w1, async (tx) => {
      const rfq = await rfqAt(tx, w1, 'FCL');
      rfqId = rfq.id;
      await quote(tx, rfq.id, await mkPartner(tx, {}), { total: 900 });
      await runComparison(tx, actor(w1), rfq.id, { now: NOW });
      optionId = (await options(tx, rfq.id))[0]!.id;
    });
    await as(w2, async (tx) => {
      expect((await tx.query(`SELECT 1 FROM quote_option`)).rowCount).toBe(0);
      await expect(getComparison(tx, rfqId)).rejects.toThrow(/could not be found/);
      await expect(chooseOption(tx, actor(w2), rfqId, optionId)).rejects.toThrow(/could not be found/);
      await expect(runComparison(tx, actor(w2), rfqId, { now: NOW })).rejects.toThrow(/could not be found/);
    });
  });
});

