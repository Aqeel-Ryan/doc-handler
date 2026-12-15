import { personSaysNotIncluded } from './dest-answer-kit.ts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MemoryObjectStore } from '@spot/storage';
import type { Tx } from '@spot/db';
import { pasteReply } from '@spot/sourcing/service';
import { readPartnerReply } from '@spot/sourcing/quote';
import { FakeReader, modelAnswer } from '../../sourcing/test/model-kit.ts';
import { addPlaces, appDb, cleanup, FakeStore, fakeScanner, mkPartner, mkRfq, NOW, totalFor, withTenant, world, type World } from '../../sourcing/test/service-kit.ts';
import { chooseOption as chooseRaw, draftQuotation, getComparison, quotationHtml, runComparison, QuotingError } from '../src/service/index.ts';

const worlds: string[] = [];
beforeAll(async () => { await addPlaces(); });
afterAll(async () => { await cleanup(worlds); });
const as = <T>(w: World, fn: (tx: Tx) => Promise<T>) => withTenant(appDb(), w.t, fn);
const actor = (w: World) => `user:${w.user}`;
const store = new MemoryObjectStore();
const deps = { store, render: async () => new TextEncoder().encode('%PDF-1.4 test'), now: NOW };

interface Q { total?: number | null; currency?: string; transit?: number | null; etd?: string | null; valid?: string | null; routing?: 'direct' | 'via_hub' | null; via?: string | null; coverage?: unknown; warnings?: string[]; charges?: unknown[]; notes?: string[]; needsLane?: boolean; received?: string }
/** A two-lane RFQ: lane 1 FCL Shanghai to Jebel Ali (the join), lane 2 FTL Jebel Ali to Doha. */
async function rfq2(tx: Tx, w: World, extra: Record<string, unknown> = {}) {
  const rfq = await mkRfq(tx, w, 'FCL', { lane: { destText: 'Jebel Ali', destLocode: 'AEJEA' }, extra: { incoterm: null, ...extra } });
  await tx.query(`UPDATE rfq SET stage = 'sourcing' WHERE id = $1`, [rfq.id]);
  const l2 = (await tx.query(`INSERT INTO rfq_lane (tenant_id, rfq_id, seq, mode, origin_locode, origin_text, dest_locode, dest_text, equipment) VALUES (app_current_tenant(), $1, 2, 'FTL', 'AEJEA', 'Jebel Ali', 'QADOH', 'Doha', '{"trucks":1}') RETURNING id`, [rfq.id])).rows[0].id as string;
  const l1 = (await tx.query(`SELECT id FROM rfq_lane WHERE rfq_id = $1 AND seq = 1`, [rfq.id])).rows[0].id as string;
  return { id: rfq.id, reference: rfq.reference, l1, l2 };
}
async function quote(tx: Tx, rfqId: string, partnerId: string, lanes: string[] | null, q: Q = {}): Promise<string> {
  const total = q.total === undefined ? 1000 : q.total;
  const id = (await tx.query(
    `INSERT INTO partner_quote (tenant_id, rfq_id, lane_id, lane_ids, needs_lane, partner_id, currency, unit_amount, unit, total_amount, transit_days, etd, valid_until, routing, via_port, coverage, charges, warnings, status, source, confidence, received_at)
     VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, 'lump_sum', $7, $8, $9, $10, $11, $12, $13, $14, $15, 'received', 'read', 'likely', $16) RETURNING id`,
    [rfqId, lanes?.[0] ?? null, lanes, !!q.needsLane, partnerId, q.currency ?? 'USD', total ?? 1, q.transit === undefined ? 20 : q.transit, q.etd ?? null, q.valid ?? '2027-01-31', q.routing ?? null, q.via ?? null,
      q.coverage ? JSON.stringify(q.coverage) : null, JSON.stringify(q.charges ?? []), JSON.stringify(q.warnings ?? []), q.received ?? new Date(NOW.getTime() - 3_600_000).toISOString()])).rows[0].id as string;
  if (q.notes) await tx.query(`UPDATE partner_quote SET charge_notes = $2 WHERE id = $1`, [id, JSON.stringify(q.notes)]);
  await personSaysNotIncluded(tx, rfqId, id);   // round 5.0: not about the destination-charges question (dest-answer-kit.ts)
  return id;
}
const partner = (tx: Tx, name: string) => mkPartner(tx, { name });
const current = (tx: Tx, rfqId: string) => tx.query(`SELECT * FROM quote_option WHERE rfq_id = $1 AND status = 'current' ORDER BY price NULLS LAST, id`, [rfqId]).then((r) => r.rows);
const dest = (amount: number) => [{ section: 'destination', label: 'THC', currency: 'USD', amount, basis: 'flat', total: amount }];

describe('options on a two-lane RFQ', () => {
  it('a through quote and a lane-1 + lane-2 pair: the pair is the sum, the through quote stands alone; ranked by price, the tick on the cheapest', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const r = await rfq2(tx, w);
      const [han, gulf, thru] = [await partner(tx, 'Han River'), await partner(tx, 'Gulf Haulage'), await partner(tx, 'Global Through')];
      const a = await quote(tx, r.id, han, [r.l1], { total: 1200, transit: 21, valid: '2027-02-10' });
      const b = await quote(tx, r.id, gulf, [r.l2], { total: 400, transit: 6, valid: '2027-01-20' });
      const t = await quote(tx, r.id, thru, [r.l1, r.l2], { total: 1900, transit: 30 });
      const res = await runComparison(tx, actor(w), r.id, { now: NOW });
      expect(res.options).toBe(2);
      const rows = await current(tx, r.id);
      const pair = rows.find((x) => x.partner_quote_ids.length === 2)!, through = rows.find((x) => x.partner_quote_ids.length === 1)!;
      expect(pair.partner_quote_ids).toEqual([a, b]);                       // lane order
      expect(pair.partner_names).toEqual(['Han River', 'Gulf Haulage']);
      expect(Number(pair.price)).toBe(1600);
      expect(pair).toMatchObject({ suggested: true, rank: 1, complete: true, eligible: true, transit_days: 27 });
      expect((await getComparison(tx, r.id)).options.find((o) => o.id === pair.id)!.validUntil).toBe('2027-01-20');   // the EARLIEST validity
      expect(pair.components.through).toBe(false);
      expect(pair.components.legs.map((l: { partner: string; price: number; lanes: number[] }) => [l.partner, l.price, l.lanes])).toEqual([['Han River', 1200, [1]], ['Gulf Haulage', 400, [2]]]);
      expect(pair.warnings).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'transfer_not_included', from: 'compare' })]));
      expect(through.partner_quote_ids).toEqual([t]);
      expect(Number(through.price)).toBe(1900);
      expect(through).toMatchObject({ suggested: false, rank: 2, transit_days: 30 });
      expect(through.components.through).toBe(true);
      expect(through.warnings.map((x: { code: string }) => x.code)).not.toContain('transfer_not_included');
      expect(through.not_suggested_reason).toBe('Dearer by USD 300.00.');
      const view = await getComparison(tx, r.id, { lang: 'ar' });
      expect(view.lanes.map((l) => l.seq)).toEqual([1, 2]);
      expect(view.options.find((o) => o.through)!.legs).toHaveLength(1);
      expect(view.options.find((o) => !o.through)!.warnings.find((x) => x.code === 'transfer_not_included')!.text).toBe('مدة الانتقال بين المسارين غير مشمولة.');
    });
  });

  it('sum with conversion: a EUR lane-2 quote at 1.10 is added in USD; no rate means not priced (no_rate, lane 2) and not ranked', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const r = await rfq2(tx, w);
      await quote(tx, r.id, await partner(tx, 'Han River'), [r.l1], { total: 1200 });
      await quote(tx, r.id, await partner(tx, 'Euro Haulage'), [r.l2], { total: 400, currency: 'EUR' });
      await runComparison(tx, actor(w), r.id, { now: NOW });
      let [o] = await current(tx, r.id);
      expect(o).toMatchObject({ complete: false, rank: null, suggested: false });
      expect(o.incomplete_reasons).toEqual([expect.objectContaining({ code: 'no_rate', component: 'freight', params: expect.objectContaining({ from: 'EUR', to: 'USD', leg: '2' }) })]);
      await tx.query(`INSERT INTO fx_rate (tenant_id, base, quote, rate, as_of, entered_by, entered_at) VALUES (app_current_tenant(), 'EUR', 'USD', 1.1, '2026-11-10', $1, '2026-11-10T00:00:00Z')`, [w.user]);
      await runComparison(tx, actor(w), r.id, { now: NOW });
      [o] = await current(tx, r.id);
      expect(o).toMatchObject({ complete: true, suggested: true });
      expect(Number(o.price)).toBe(1640);   // 1,200 + 400 * 1.10
      expect(o.components.fx).toEqual([expect.objectContaining({ base: 'EUR', quote: 'USD', rate: 1.1 })]);
    });
  });

  it('lane 2 leaving before lane 1 arrives is ineligible (lanes_do_not_connect with both dates); on or after, it connects', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const r = await rfq2(tx, w);
      const [h, g, g2] = [await partner(tx, 'Han River'), await partner(tx, 'Early Haulage'), await partner(tx, 'Later Haulage')];
      await quote(tx, r.id, h, [r.l1], { total: 1200, transit: 21, etd: '2027-01-01' });
      await quote(tx, r.id, g, [r.l2], { total: 300, transit: 6, etd: '2027-01-20' });
      await quote(tx, r.id, g2, [r.l2], { total: 400, transit: 6, etd: '2027-01-22' });
      await runComparison(tx, actor(w), r.id, { now: NOW });
      const rows = await current(tx, r.id);
      const bad = rows.find((x) => x.partner_names[1] === 'Early Haulage')!, ok = rows.find((x) => x.partner_names[1] === 'Later Haulage')!;
      expect(bad.eligible).toBe(false);
      expect(bad.components.why.ineligible).toEqual([{ code: 'lanes_do_not_connect', params: { arrives: '2027-01-22', departs: '2027-01-20' } }]);
      expect(ok).toMatchObject({ eligible: true, suggested: true });
      const view = await getComparison(tx, r.id, { lang: 'ar' });
      expect(view.options.find((o) => o.id === bad.id)!.ineligibleReason).toBe('يغادر المسار 2 في 2027-01-20، قبل وصول المسار 1 في 2027-01-22.');
    });
  });

  it('a lane with no quote builds no option (and says which lane); quotes waiting for a lane are left out and counted', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const r = await rfq2(tx, w);
      await quote(tx, r.id, await partner(tx, 'Han River'), [r.l1], { total: 1200 });
      const res = await runComparison(tx, actor(w), r.id, { now: NOW });
      expect(res.options).toBe(0);
      expect(res.notes).toEqual([expect.objectContaining({ code: 'lane_not_priced', params: { lane: '2' } })]);
      await quote(tx, r.id, await partner(tx, 'Unsorted A'), null, { total: 100, needsLane: true });
      await quote(tx, r.id, await partner(tx, 'Unsorted B'), null, { total: 100 });
      await quote(tx, r.id, await partner(tx, 'Gulf Haulage'), [r.l2], { total: 400 });
      const res2 = await runComparison(tx, actor(w), r.id, { now: NOW });
      expect(res2.options).toBe(1);
      expect(res2.notes).toEqual([expect.objectContaining({ code: 'waiting_lane', text: '2 quotes wait for a lane assignment.', params: { n: '2' } })]);
      const view = await getComparison(tx, r.id);
      expect(view.notes).toEqual([expect.objectContaining({ code: 'waiting_lane', text: '2 quotes wait for a lane assignment.' })]);
      expect((await getComparison(tx, r.id, { lang: 'ar' })).notes[0]!.text).toContain('عرضا سعر بانتظار تحديد المسار');
      expect(view.options[0]!.partners).toEqual(['Han River', 'Gulf Haulage']);
    });
  });

  it('caps the options at 12 and says so', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const r = await rfq2(tx, w);
      for (let i = 0; i < 4; i++) await quote(tx, r.id, await partner(tx, `One ${i}`), [r.l1], { total: 1000 + i });
      for (let i = 0; i < 4; i++) await quote(tx, r.id, await partner(tx, `Two ${i}`), [r.l2], { total: 300 + i });
      const res = await runComparison(tx, actor(w), r.id, { now: NOW });
      expect(res.options).toBe(12);
      expect(res.notes).toEqual([expect.objectContaining({ code: 'capped', text: 'Only 12 options are compared; 4 more were left out.', params: { max: '12', left: '4', what: 'options' } })]);
      const view = await getComparison(tx, r.id);
      expect(view.notes.find((n) => n.code === 'capped')!.text).toBe('Only 12 options are compared; 4 more were left out.');
    });
  });

  it('the Incoterm across lanes: FOB buyer needs the destination of the LAST lane; a lane-1 destination line fills nothing, and the lane-2 quote with it is complete', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const r = await rfq2(tx, w, { incoterm: 'FOB', customerRole: 'buyer' });
      await quote(tx, r.id, await partner(tx, 'Han River'), [r.l1], { total: 1200, charges: dest(80) });
      await quote(tx, r.id, await partner(tx, 'No Dest Haulage'), [r.l2], { total: 400 });
      await quote(tx, r.id, await partner(tx, 'Dest Haulage'), [r.l2], { total: 410, charges: dest(90) });
      await runComparison(tx, actor(w), r.id, { now: NOW });
      const rows = await current(tx, r.id);
      const gap = rows.find((x) => x.partner_names[1] === 'No Dest Haulage')!, full = rows.find((x) => x.partner_names[1] === 'Dest Haulage')!;
      expect(gap).toMatchObject({ complete: false, rank: null, suggested: false });
      expect(gap.incomplete_reasons).toEqual([expect.objectContaining({ code: 'part_missing', component: 'destination', params: expect.objectContaining({ leg: '2' }) })]);
      expect(full).toMatchObject({ complete: true, suggested: true });
      expect(Number(full.price)).toBe(1780);   // 1,200 + 410 + 90, plus the lane-1 destination 80 charged at the join (decision 84)
    });
  });

  it('charges at the join a partner says are NOT included, priced by nobody: incomplete and said (decision 84)', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const r = await rfq2(tx, w, { incoterm: 'FOB', customerRole: 'buyer' });
      await quote(tx, r.id, await partner(tx, 'Han River'), [r.l1], { total: 1200, notes: ['Destination charges are NOT included.'] });
      await quote(tx, r.id, await partner(tx, 'Dest Haulage'), [r.l2], { total: 410, charges: dest(90) });
      await runComparison(tx, actor(w), r.id, { now: NOW });
      const [row] = await current(tx, r.id);
      expect(row).toMatchObject({ complete: false });
      expect(row!.incomplete_reasons).toContainEqual(expect.objectContaining({ code: 'stop_charges_excluded', params: expect.objectContaining({ leg: '1' }) }));
    });
  });

  it('a transfer fee the partner files under "other" is counted at the join, and the same fee on both sides is said (decision 84)', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const r = await rfq2(tx, w, { incoterm: 'FOB', customerRole: 'buyer' });
      await quote(tx, r.id, await partner(tx, 'Han River'), [r.l1], { total: 1200, charges: [{ section: 'other', label: 'Border transfer fee', currency: 'USD', amount: 55, basis: 'flat', total: 55 }, { section: 'destination', label: 'THC', currency: 'USD', amount: 80, basis: 'flat', total: 80 }] });
      await quote(tx, r.id, await partner(tx, 'Dest Haulage'), [r.l2], { total: 410, charges: [{ section: 'origin', label: 'THC', currency: 'USD', amount: 60, basis: 'flat', total: 60 }, { section: 'destination', label: 'Unloading', currency: 'USD', amount: 90, basis: 'flat', total: 90 }] });
      await runComparison(tx, actor(w), r.id, { now: NOW });
      const [row] = await current(tx, r.id);
      expect(Number(row!.price)).toBe(1200 + 410 + 90 + 55 + 80 + 60);
      expect((row!.warnings as Array<{ code: string }>).map((x) => x.code)).toContain('join_fee_twice');
    });
  });

  it('a quote that stops short of ITS lane makes the option incomplete; stopping at the lane join is fine', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const r = await rfq2(tx, w);
      const atJoin = { from: 'port', to: 'port', covers_to: 'Jebel Ali', text: null, limited: false };
      const shortOfDoha = { from: 'port', to: 'port', covers_to: 'Dubai Customs Yard', text: null, limited: false };
      await quote(tx, r.id, await partner(tx, 'Han River'), [r.l1], { total: 1200, coverage: atJoin });
      await quote(tx, r.id, await partner(tx, 'Stops Short'), [r.l2], { total: 400, coverage: shortOfDoha });
      await quote(tx, r.id, await partner(tx, 'Reaches Doha'), [r.l2], { total: 420, coverage: { from: 'port', to: 'door', covers_to: 'Doha', text: null, limited: false } });
      await runComparison(tx, actor(w), r.id, { now: NOW });
      const rows = await current(tx, r.id);
      const bad = rows.find((x) => x.partner_names[1] === 'Stops Short')!, ok = rows.find((x) => x.partner_names[1] === 'Reaches Doha')!;
      expect(bad.complete).toBe(false);
      expect(bad.incomplete_reasons).toEqual([expect.objectContaining({ code: 'stops_short', params: expect.objectContaining({ stops: 'Dubai Customs Yard', leg: '2' }) })]);
      expect(ok).toMatchObject({ complete: true, suggested: true });
      expect((await tx.query(`SELECT 1 FROM lane_review WHERE rfq_id = $1`, [r.id])).rowCount).toBe(0);   // a two-lane RFQ has its second lane: no review is raised
    });
  });

  it('"up to Jebel Ali only" on a lane 1 that ends at Jebel Ali is complete for that lane; limiting words with another place, or with no place, still stop short', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const r = await rfq2(tx, w);
      const reaches = { from: 'port', to: 'door', covers_to: 'Doha', text: null, limited: false };
      const limitedAtJoin = { from: 'port', to: 'port', covers_to: 'Jebel Ali', text: 'up to Jebel Ali only', limited: true };
      const limitedElsewhere = { from: 'port', to: 'port', covers_to: 'Salalah', text: 'up to Salalah only', limited: true };
      const limitedNoPlace = { from: 'port', to: 'port', covers_to: null, text: 'CY only', limited: true };
      await quote(tx, r.id, await partner(tx, 'Join Only Lines'), [r.l1], { total: 1200, coverage: limitedAtJoin });
      await quote(tx, r.id, await partner(tx, 'Salalah Only Lines'), [r.l1], { total: 1100, coverage: limitedElsewhere });
      await quote(tx, r.id, await partner(tx, 'No Place Lines'), [r.l1], { total: 1000, coverage: limitedNoPlace });
      await quote(tx, r.id, await partner(tx, 'Reaches Doha'), [r.l2], { total: 420, coverage: reaches });
      await runComparison(tx, actor(w), r.id, { now: NOW });
      const rows = await current(tx, r.id);
      const by = (n: string) => rows.find((x) => x.partner_names[0] === n)!;
      expect(by('Join Only Lines')).toMatchObject({ complete: true, suggested: true });
      expect(by('Join Only Lines').incomplete_reasons).toEqual([]);
      expect(by('Salalah Only Lines').incomplete_reasons).toEqual([expect.objectContaining({ code: 'stops_short', params: expect.objectContaining({ stops: 'Salalah', leg: '1' }) })]);
      expect(by('No Place Lines').incomplete_reasons).toEqual([expect.objectContaining({ code: 'stops_short', params: expect.objectContaining({ limited: '1', leg: '1' }) })]);
      expect(by('Salalah Only Lines').complete).toBe(false);
      expect(by('No Place Lines').complete).toBe(false);
    });
  });

  it('[B2, round 4.0 W3] a TEXT reply about lane 1 that says "port to port, Jebel Ali only" stays a stop short: proposal C never names the lane\'s own end, so it is not complete nor marked Lowest price', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const r = await rfq2(tx, w);
      const only = await partner(tx, 'Jebel Ali Only Lines');
      // the product's reader with a model that reads the rate as limited and names no place (the fresh set's fr-01): the service gives the reader lane 1's places, so proposal C never
      // takes the end of lane 1 as where the limited rate ends (that reading would be complete for lane 1: stopsShort's limitsAtOwnEnd)
      const text = 'Our best rate is USD 400 per 40HC ocean freight, port to port, Jebel Ali only. Excl. inland haulage. Transit 24 days.';
      const reader = new FakeReader(modelAnswer({ unit: 'per_container', unit_amount: 400, unit_said: 'per 40HC', transit_days: 24, coverage_from: 'port', coverage_to: 'port', coverage_text: 'port to port, Jebel Ali only' }));
      const deps = { readReply: readPartnerReply, store: new FakeStore(), scanner: fakeScanner, totalFor, reader, now: new Date(NOW.getTime() - 3_600_000) };
      const res = await pasteReply(tx, actor(w), r.id, only, text, deps, { laneIds: [r.l1] });
      expect(res.outcome).toBe('quote');
      const cov = (await tx.query(`SELECT coverage, lane_ids FROM partner_quote WHERE id = $1`, [res.quoteId])).rows[0]!;
      expect(cov.lane_ids).toEqual([r.l1]);
      expect(cov.coverage).toMatchObject({ limited: true });
      expect(cov.coverage.covers_to ?? null).toBeNull();
      await quote(tx, r.id, await partner(tx, 'Stated Lines'), [r.l1], { total: 1300, coverage: { from: 'port', to: 'port', covers_to: 'Jebel Ali', text: null } });
      await quote(tx, r.id, await partner(tx, 'Reaches Doha'), [r.l2], { total: 420, coverage: { from: 'port', to: 'door', covers_to: 'Doha', text: null, limited: false } });
      await runComparison(tx, actor(w), r.id, { now: NOW });
      const rows = await current(tx, r.id);
      const short = rows.find((x) => x.partner_names[0] === 'Jebel Ali Only Lines')!, stated = rows.find((x) => x.partner_names[0] === 'Stated Lines')!;
      expect(short.complete).toBe(false);
      expect(short.suggested).toBe(false);
      expect(short.incomplete_reasons).toEqual([expect.objectContaining({ code: 'stops_short', params: expect.objectContaining({ limited: '1', leg: '1' }) })]);
      expect(Number(short.price)).toBeLessThan(Number(stated.price));   // the cheaper one, yet never the Lowest price mark
      expect(stated).toMatchObject({ complete: true, suggested: true });
    });
  });

  it('[4.0 W3] the place proposal C supplies is stored marked (partner_quote.coverage.covers_to_from = limit_words) and the option stays a stop short', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const r = await rfq2(tx, w);
      const only = await partner(tx, 'Salalah Only C Lines');
      const text = 'Our best rate is USD 380 per 40HC ocean freight, port to port, Salalah only. Excl. inland haulage. Transit 22 days.';
      const reader = new FakeReader(modelAnswer({ unit: 'per_container', unit_amount: 380, unit_said: 'per 40HC', transit_days: 22, coverage_from: 'port', coverage_to: 'port', coverage_text: 'port to port, Salalah only' }));
      const deps = { readReply: readPartnerReply, store: new FakeStore(), scanner: fakeScanner, totalFor, reader, now: new Date(NOW.getTime() - 3_600_000) };
      const res = await pasteReply(tx, actor(w), r.id, only, text, deps, { laneIds: [r.l1] });
      expect(res.outcome).toBe('quote');
      const cov = (await tx.query(`SELECT coverage FROM partner_quote WHERE id = $1`, [res.quoteId])).rows[0]!.coverage;
      expect(cov).toMatchObject({ covers_to: 'Salalah', limited: true, covers_to_from: 'limit_words' });
      await quote(tx, r.id, await partner(tx, 'Reaches Doha C'), [r.l2], { total: 420, coverage: { from: 'port', to: 'door', covers_to: 'Doha', text: null, limited: false } });
      await runComparison(tx, actor(w), r.id, { now: NOW });
      const row = (await current(tx, r.id)).find((x) => x.partner_names[0] === 'Salalah Only C Lines')!;
      expect(row.complete).toBe(false);
      expect(row.incomplete_reasons).toEqual([expect.objectContaining({ code: 'stops_short', params: expect.objectContaining({ leg: '1' }) })]);
    });
  });

  it('direct only: a via-hub leg makes the option ineligible; an unstated routing too; direct on both legs is fine', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const r = await rfq2(tx, w, { transshipmentPref: 'direct_only' });
      const direct = 'direct' as const;
      await quote(tx, r.id, await partner(tx, 'Han River'), [r.l1], { total: 1200, routing: direct });
      await quote(tx, r.id, await partner(tx, 'Via Haulage'), [r.l2], { total: 300, routing: 'via_hub', via: 'Salalah' });
      await quote(tx, r.id, await partner(tx, 'Unsaid Haulage'), [r.l2], { total: 350, routing: null });
      await quote(tx, r.id, await partner(tx, 'Direct Haulage'), [r.l2], { total: 400, routing: direct });
      await runComparison(tx, actor(w), r.id, { now: NOW });
      const rows = await current(tx, r.id);
      const by = (n: string) => rows.find((x) => x.partner_names[1] === n)!;
      expect(by('Via Haulage').eligible).toBe(false);
      expect(by('Via Haulage').components.why.ineligible).toEqual([{ code: 'via_hub_direct_only', params: { port: 'Salalah' } }]);
      expect(by('Via Haulage')).toMatchObject({ routing: 'via_hub', via_port: 'Salalah' });
      expect(by('Unsaid Haulage').components.why.ineligible[0].code).toBe('routing_not_stated');
      expect(by('Direct Haulage')).toMatchObject({ eligible: true, suggested: true, routing: 'direct' });
    });
  });

  it('a warning from the sender of ONE leg means the option is never the suggestion', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const r = await rfq2(tx, w);
      await quote(tx, r.id, await partner(tx, 'Han River'), [r.l1], { total: 1200 });
      await quote(tx, r.id, await partner(tx, 'Warning Haulage'), [r.l2], { total: 300, warnings: ['subject to space'] });
      await quote(tx, r.id, await partner(tx, 'Plain Haulage'), [r.l2], { total: 500 });
      await runComparison(tx, actor(w), r.id, { now: NOW });
      const rows = await current(tx, r.id);
      const warned = rows.find((x) => x.partner_names[1] === 'Warning Haulage')!, plain = rows.find((x) => x.partner_names[1] === 'Plain Haulage')!;
      expect(warned).toMatchObject({ suggested: false, rank: 1 });
      expect(plain).toMatchObject({ suggested: true, rank: 2 });
      expect(warned.components.why.not_suggested.code).toBe('sender_warning');
    });
  });

  it('one-lane RFQs are unchanged: no legs on the options, one quote each', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL', { extra: { incoterm: null } });
      await tx.query(`UPDATE rfq SET stage = 'sourcing' WHERE id = $1`, [rfq.id]);
      const lane = (await tx.query(`SELECT id FROM rfq_lane WHERE rfq_id = $1`, [rfq.id])).rows[0].id as string;
      await quote(tx, rfq.id, await partner(tx, 'Solo Lines'), [lane], { total: 900 });
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const [o] = await current(tx, rfq.id);
      expect(o.components.legs).toBeUndefined();
      expect(o.partner_quote_ids).toHaveLength(1);
      const view = await getComparison(tx, rfq.id);
      expect(view.options[0]).toMatchObject({ legs: [], through: false });
    });
  });
});

describe('choosing and quoting a two-lane option', () => {
  it('the coverage question is asked per quote about the destination of the lane it prices; then the quotation lists both legs without a cost, partner or markup', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const r = await rfq2(tx, w, { transshipmentPref: null });
      await quote(tx, r.id, await partner(tx, 'Han River Secret Lines'), [r.l1], { total: 1200, transit: 21, etd: '2027-01-01', routing: 'direct', valid: '2027-02-10' });
      await quote(tx, r.id, await partner(tx, 'Gulf Haulage Secret'), [r.l2], { total: 400, transit: 6, etd: '2027-01-22', routing: 'via_hub', via: 'Salalah', valid: '2027-01-20' });
      await runComparison(tx, actor(w), r.id, { now: NOW });
      const [o] = await current(tx, r.id);
      let q1: QuotingError | null = null;
      try { await chooseRaw(tx, actor(w), r.id, o.id, [], {}); } catch (e) { q1 = e as QuotingError; }
      expect(q1?.code).toBe('coverage_question');
      // one question for each quote that does not say where its rate stops, each about the destination of the lane it prices: lane 1's (the join), then lane 2's (the final destination)
      expect(q1?.params).toMatchObject({ destination: 'Jebel Ali', questions: [{ quoteId: o.partner_quote_ids[0], destination: 'Jebel Ali' }, { quoteId: o.partner_quote_ids[1], destination: 'Doha' }] });
      let q2: QuotingError | null = null;
      try { await chooseRaw(tx, actor(w), r.id, o.id, [], { coverage: { answer: 'yes' } }); } catch (e) { q2 = e as QuotingError; }
      expect(q2?.code).toBe('coverage_question');   // one answer is not enough for two questions
      const chosen = await chooseRaw(tx, actor(w), r.id, o.id, [], { coverage: [{ answer: 'yes' }, { answer: 'yes' }] });
      expect((await tx.query(`SELECT coverage_confirmed FROM rfq WHERE id = $1`, [r.id])).rows[0].coverage_confirmed.filter((c: { field?: string }) => c.field !== 'dest_charges').map((c: { destination: string; quote_ids: string[] }) => [c.destination, c.quote_ids])).toEqual([['Jebel Ali', [o.partner_quote_ids[0]]], ['Doha', [o.partner_quote_ids[1]]]]);
      expect(chosen).toMatchObject({ price: 1600, transitDays: 27 });
      expect(chosen.partnerNames).toEqual(['Han River Secret Lines', 'Gulf Haulage Secret']);

      const made = await draftQuotation(tx, actor(w), r.id, { validUntil: '2026-11-19', marginPct: 25, language: 'both', showRouting: true }, deps);
      expect(made.quotation).toMatchObject({ cost: 1600, sell: 2000, validUntil: '2026-11-19' });
      const html = (await quotationHtml(tx, made.quotation.id)).replace(/<style>[\s\S]*?<\/style>/, '');
      expect(html).toContain('Service 1');
      expect(html).toContain('Service 2');
      expect(html).toContain('Jebel Ali');
      expect(html).toContain('Doha');
      expect(html).toContain('21 days');
      expect(html).toContain('6 days');
      expect(html).toContain('27 days');
      expect(html).toContain('Total transit time');
      expect(html).toContain('Via transshipment');
      expect(html).toContain('Transfer time between lanes is not included');
      for (const secret of ['Han River', 'Gulf Haulage', 'Secret', '1,200', '1,600', '400.00', 'markup', 'margin', 'Salalah']) expect(html).not.toContain(secret);
      const m = (await tx.query(`SELECT body FROM rfq_message WHERE id = $1`, [made.messageId])).rows[0];
      expect(m.body).toContain('Lane 1: Shanghai → Jebel Ali');
      expect(m.body).toContain('Lane 2: Jebel Ali → Doha');
      expect(m.body).toContain('المسار 1');
      expect(m.body).toContain('المسار 2');
      expect(m.body).toContain('Via transshipment');
      expect(m.body).toContain('USD 2,000.00');
      for (const secret of ['Han River', 'Gulf Haulage', 'Secret', '1,600', '1,200', 'Salalah']) expect(m.body).not.toContain(secret);
    });
  });

  it('Arabic PDF data: both legs with Arabic mode names; routing only when ticked; a through quote shows no per-leg transit', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const r = await rfq2(tx, w);
      await quote(tx, r.id, await partner(tx, 'Thru Secret'), [r.l1, r.l2], { total: 1900, transit: 30, routing: 'direct' });
      await runComparison(tx, actor(w), r.id, { now: NOW });
      const [o] = await current(tx, r.id);
      await chooseRaw(tx, actor(w), r.id, o.id, [], { coverage: [{ answer: 'yes' }] });
      const hidden = await draftQuotation(tx, actor(w), r.id, { validUntil: '2099-12-31', marginPct: 10, language: 'ar', showRouting: false }, deps);
      const h1 = await quotationHtml(tx, hidden.quotation.id);
      expect(h1).toContain('نوع الشحن 1');
      expect(h1).toContain('نوع الشحن 2');
      expect(h1).toContain('إجمالي مدة العبور');
      expect(h1).not.toContain('مباشر');
      expect(h1).not.toContain('Thru Secret');
      expect(h1).not.toContain('مدة الانتقال');   // a through quote: no transfer note
      const shown = await draftQuotation(tx, actor(w), r.id, { validUntil: '2099-12-31', marginPct: 10, language: 'ar', showRouting: true }, deps);
      expect(await quotationHtml(tx, shown.quotation.id)).toContain('مباشر');
    });
  });
});
