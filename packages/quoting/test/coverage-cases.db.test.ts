// Round 4.0 (batch 4), the coverage part: one test for each case of docs/records/COVERAGE-EFFECT.md (A to H), named "[coverage-case:X]", and the owner's order of round 4.0:
//   a "No" to the coverage question makes the option incomplete AT ONCE, adds the exclusion to the quotation, and the comparison is marked again;
//   "Lowest price" on an option whose coverage no person has confirmed reads "Lowest price, coverage not confirmed";
//   our tariff never fills a destination the partner's price already covers;
//   places match exactly or by a confirmed alias ("Dubai" is not "Dubai Industrial City").
// Round 5.0 (docs/records/DESTINATION-CHARGES.md), updated to the table with the main session's correction: a door reading alone does not settle the destination charges (row R1: our tariff fills
// them, the mark reads "coverage not confirmed" until a person's Yes), so A and E now carry our tariff; a No makes the rate stop short and our tariff STAYS for the destination's own charges (row S1:
// the cost never moves); the exclusion names exactly what nobody priced: "Delivery from Jebel Ali to Hamad not included" (no longer "Destination charges not included", which our tariff priced).
import { personSaysNotIncluded } from './dest-answer-kit.ts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Tx } from '@spot/db';
import type { Mode } from '@spot/sourcing';
import { MemoryObjectStore } from '@spot/storage';
import { addPlaces, appDb, cleanup, mkPartner, mkRfq, NOW, withTenant, world, type World } from '../../sourcing/test/service-kit.ts';
import { chooseOption, createTariffLine, draftQuotation, getComparison, runComparison } from '../src/service/index.ts';

const worlds: string[] = [];
beforeAll(async () => { await addPlaces(); });
afterAll(async () => {
  for (const t of worlds) await withTenant(appDb(), t, async (tx) => { await tx.query(`DELETE FROM lane_review`); await tx.query(`DELETE FROM destination_tariff`); }).catch((e) => console.error('CLEANUP', e.message));
  await cleanup(worlds);
});
const as = <T>(w: World, fn: (tx: Tx) => Promise<T>) => withTenant(appDb(), w.t, fn);
const actor = (w: World) => `user:${w.user}`;
const deps = { store: new MemoryObjectStore(), render: async () => new TextEncoder().encode('%PDF-1.4 test pdf'), now: NOW };
const thc = { locode: 'QAHMD', mode: 'FCL', label: 'Terminal handling', amount: 120, currency: 'USD', basis: 'per_container', validFrom: '2026-01-01', equipmentKey: '40HC' };

/** FOB, our customer the buyer: the destination is ours to price; 2 x 40HC to Hamad (a port). With our tariff of USD 120 per container at Hamad unless `tariff: false`. */
async function rfqAt(tx: Tx, w: World, o: { tariff?: boolean; mode?: Mode } = {}) {
  if (o.tariff !== false) await createTariffLine(tx, actor(w), thc);
  const rfq = await mkRfq(tx, w, o.mode ?? 'FCL', { extra: { incoterm: 'FOB', customerRole: 'buyer' } });
  await tx.query(`UPDATE rfq SET stage = 'sourcing' WHERE id = $1`, [rfq.id]);
  return rfq;
}
async function quote(tx: Tx, rfqId: string, name: string, total: number, coverage: unknown, o: { charges?: unknown[] } = {}) {
  const partnerId = await mkPartner(tx, { name });
  const lane = (await tx.query(`SELECT id FROM rfq_lane WHERE rfq_id = $1`, [rfqId])).rows[0]!.id;
  const id = (await tx.query(
    `INSERT INTO partner_quote (tenant_id, rfq_id, lane_id, partner_id, currency, unit_amount, unit, total_amount, transit_days, valid_until, routing, coverage, charges, status, source, confidence, received_at)
     VALUES (app_current_tenant(), $1, $2, $3, 'USD', $4, 'lump_sum', $4, 30, '2027-01-31', 'direct', $5, $6, 'received', 'read', 'likely', $7) RETURNING id`,
    [rfqId, lane, partnerId, total, coverage == null ? null : JSON.stringify(coverage), JSON.stringify(o.charges ?? []), new Date(NOW.getTime() - 3_600_000).toISOString()])).rows[0]!.id as string;
  // round 5.0 (W3 review): these cases are about the COVERAGE; the destination-charges question (rows R and Q) is answered as a person would ("Not included": our tariff) so the price is what they test
  await personSaysNotIncluded(tx, rfqId, id);
  return id;
}
const view = async (tx: Tx, rfqId: string, lang: 'en' | 'ar' = 'en') => getComparison(tx, rfqId, { lang });
const byPartner = async (tx: Tx, rfqId: string, name: string) => (await view(tx, rfqId)).options.find((o) => o.partners[0] === name)!;
const marked = async (tx: Tx, rfqId: string) => (await view(tx, rfqId)).options.filter((o) => o.suggested).map((o) => ({ partner: o.partners[0], mark: o.mark?.text }));
const draft = (tx: Tx, w: World, rfqId: string) => draftQuotation(tx, actor(w), rfqId, { validUntil: '2099-12-31', marginPct: 10, language: 'en', showRouting: false }, deps);

const DOOR = { from: 'port', to: 'door', covers_to: 'Hamad', text: 'door delivery Hamad' };   // a reading that REACHES the destination
const P2P = { from: 'port', to: 'port', covers_to: null, text: 'port to port' };
const SHORT = { from: 'port', to: 'port', covers_to: 'Jebel Ali', text: 'up to Jebel Ali only', limited: true };   // a reading that stops short

/** The owner's order for a reading that is wrong in the dangerous direction: the mark says the coverage is not confirmed; the person's "No" makes it incomplete at once, the comparison is marked again and the quotation states the exclusion; no click is added (the No is the acknowledgement). */
/** What the quotation states after a No naming Jebel Ali (round 5.0, row S1): exactly what nobody priced, the delivery from the stop; our tariff keeps the destination's charges. */
const AFTER_NO = [{ component: 'destination', code: 'delivery_not_included', from: 'Jebel Ali', to: 'Hamad' }];
async function noFixes(tx: Tx, w: World, rfqId: string, cheap: string, honest: string) {
  expect(await marked(tx, rfqId)).toEqual([{ partner: cheap, mark: 'Lowest price, coverage not confirmed' }]);
  const o = await byPartner(tx, rfqId, cheap);
  const priceBefore = o.price;
  const res = await chooseOption(tx, actor(w), rfqId, o.id, [], { now: NOW, coverage: { answer: 'no', place: 'Jebel Ali' } });
  expect(res.price).toBe(priceBefore);   // the No never moves the price the person saw (round 5.0, row S1: our tariff stays for the destination's own charges)
  const after = await byPartner(tx, rfqId, cheap);
  expect(after).toMatchObject({ id: res.optionId, complete: false, suggested: false, chosen: true });
  expect(after.incompleteReasons.map((r) => r.code)).toContain('stops_short');
  expect(await marked(tx, rfqId)).toEqual([{ partner: honest, mark: 'Lowest price, coverage not confirmed' }]);   // the mark moved to the cheapest complete option
  const made = await draft(tx, w, rfqId);
  expect(made.quotation.exclusions).toEqual(AFTER_NO);
  expect(made.quotation.cost).toBe(res.price);
}

describe('COVERAGE-EFFECT.md cases A to H (round 4.0)', () => {
  it('[coverage-case:A] stops short, read as reaching: the mark says coverage not confirmed; a No makes it incomplete at once, re-marks, states the exclusion; our tariff never filled it', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      await quote(tx, rfq.id, 'Reads Door', 800, DOOR);
      await quote(tx, rfq.id, 'Honest', 900, P2P);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const a = await byPartner(tx, rfq.id, 'Reads Door');
      expect(a.components.destination).toMatchObject({ state: 'filled', from: 'tariff', amount: 240 });   // round 5.0 (R1): a door reading does not say the charges are covered: our tariff prices them
      expect(a.price).toBe(1040);
      await noFixes(tx, w, rfq.id, 'Reads Door', 'Honest');
      const after = await byPartner(tx, rfq.id, 'Reads Door');
      expect(after.components.destination).toMatchObject({ state: 'filled', from: 'tariff', amount: 240 });   // after the No (S1): our tariff stays for the destination's charges; the delivery is stated
    });
  });

  it('[coverage-case:B] stops short, read as not stated: marked "coverage not confirmed"; a No makes it incomplete at once and states the exclusion', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      await quote(tx, rfq.id, 'Silent', 700, null);
      await quote(tx, rfq.id, 'Honest', 900, P2P);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      expect((await byPartner(tx, rfq.id, 'Silent')).warnings.map((x) => x.code)).toContain('coverage_not_stated');
      await noFixes(tx, w, rfq.id, 'Silent', 'Honest');
    });
  });

  it('[coverage-case:C] stops short with the limit only in a "not included" sentence, read with no limit: marked "coverage not confirmed"; a No makes it incomplete at once', async () => {
    // the reader side of C (the limit in the whole mail makes the reading limited) is packages/sourcing/test/quote-round34.unit.test.ts "[coverage-case:C]"
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      await quote(tx, rfq.id, 'Phrase Only', 750, { from: 'port', to: null, covers_to: null, text: 'ocean freight port of loading' });
      await quote(tx, rfq.id, 'Honest', 900, P2P);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      await noFixes(tx, w, rfq.id, 'Phrase Only', 'Honest');
    });
  });

  it('[coverage-case:D] port to port where the destination is a port: complete, our tariff fills the port charges, marked "coverage not confirmed"; a No makes it incomplete at once', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      await quote(tx, rfq.id, 'Port Only', 600, P2P);
      await quote(tx, rfq.id, 'Honest', 900, P2P);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      expect((await byPartner(tx, rfq.id, 'Port Only')).components.destination).toMatchObject({ state: 'filled', from: 'tariff', amount: 240 });   // a port end is not "reaching": the tariff fills
      await noFixes(tx, w, rfq.id, 'Port Only', 'Honest');
    });
  });

  it('[coverage-case:E] reaches, no destination lines: round 5.0 (R1), a door reading does not say the charges are covered, so our tariff fills them and the mark reads "coverage not confirmed"', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      await quote(tx, rfq.id, 'Door', 1000, DOOR);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const o = await byPartner(tx, rfq.id, 'Door');
      expect(o).toMatchObject({ complete: true, price: 1240, suggested: true, mark: { code: 'lowest_price_unconfirmed' } });
      expect(o.components.destination).toMatchObject({ state: 'filled', from: 'tariff', amount: 240 });
      // the partner's own destination lines still win, as before
      const rfq2 = await rfqAt(tx, w, { tariff: false });
      await quote(tx, rfq2.id, 'Door Lines', 1000, DOOR, { charges: [{ section: 'destination', label: 'DTHC', currency: 'USD', amount: 50, basis: 'flat', total: 50 }] });
      await runComparison(tx, actor(w), rfq2.id, { now: NOW });
      expect((await byPartner(tx, rfq2.id, 'Door Lines')).components.destination).toMatchObject({ state: 'priced', from: 'quote', amount: 50 });
    });
  });

  it('[coverage-case:F] reaches, read as stopping short: incomplete, never marked (safe; unchanged)', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      await quote(tx, rfq.id, 'Read Short', 500, SHORT);
      await quote(tx, rfq.id, 'Honest', 900, P2P);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const f = await byPartner(tx, rfq.id, 'Read Short');
      expect(f).toMatchObject({ complete: false, suggested: false, mark: null });
      expect(f.coverageQuestion.questions[0]).toMatchObject({ preAnswer: 'no', prePlace: 'Jebel Ali' });
      expect(await marked(tx, rfq.id)).toEqual([{ partner: 'Honest', mark: 'Lowest price, coverage not confirmed' }]);
    });
  });

  it('[coverage-case:G] reaches, read as not stated: marked "coverage not confirmed" until a PERSON says Yes, then "Lowest price"; a matched answer is not a person\'s, a carried one is', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      const qid = await quote(tx, rfq.id, 'Silent', 700, null);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      expect(await marked(tx, rfq.id)).toEqual([{ partner: 'Silent', mark: 'Lowest price, coverage not confirmed' }]);
      expect((await view(tx, rfq.id, 'ar')).options[0]!.mark).toEqual({ code: 'lowest_price_unconfirmed', text: 'أقل سعر، التغطية غير مؤكدة' });
      const o = await byPartner(tx, rfq.id, 'Silent');
      await chooseOption(tx, actor(w), rfq.id, o.id, [], { now: NOW, coverage: { answer: 'yes' } });
      expect(await marked(tx, rfq.id)).toEqual([{ partner: 'Silent', mark: 'Lowest price' }]);
      expect((await byPartner(tx, rfq.id, 'Silent')).coverageConfirmed).toBe(true);
      // which answers count as a person's: carried (a person's earlier answer on this RFQ) yes, matched (two mails agree) no
      for (const [basis, confirmed] of [['matched', false], ['carried', true], ['person', true]] as const) {
        await tx.query(`UPDATE rfq SET coverage_confirmed = $2::jsonb WHERE id = $1`, [rfq.id, JSON.stringify([{ option_id: o.id, quote_ids: [qid], answer: 'yes', by: actor(w), at: NOW.toISOString(), destination: 'Hamad', place: null, place_locode: null, basis }])]);
        expect((await byPartner(tx, rfq.id, 'Silent')).coverageConfirmed, basis).toBe(confirmed);
      }
    });
  });

  it('[coverage-case:H] stops short, read as stopping short: incomplete, never marked; chosen with the acknowledgement and a No, the exclusion is stated', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      await quote(tx, rfq.id, 'Short', 500, SHORT);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const h = await byPartner(tx, rfq.id, 'Short');
      expect(h).toMatchObject({ complete: false, suggested: false, mark: null });
      const res = await chooseOption(tx, actor(w), rfq.id, h.id, ['destination'], { now: NOW, coverage: { answer: 'no', place: 'Jebel Ali' } });
      expect(res.optionId).toBe(h.id);   // already incomplete for that quote: nothing to mark again
      expect(h.price).toBe(740);   // round 5.0 (row S1): our tariff keeps the destination's own charges on a rate that stops short; only the delivery is stated
      expect((await draft(tx, w, rfq.id)).quotation.exclusions).toEqual(AFTER_NO);
    });
  });
});

describe('places match exactly or by a confirmed alias (round 4.0)', () => {
  it('a covers_to that is only part of the destination\'s name stops short; the company\'s CONFIRMED alias matches, the shipped starter list does not', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w, { tariff: false });
      await quote(tx, rfq.id, 'Part Name', 800, { from: 'port', to: 'door', covers_to: 'Hamad Industrial Area', text: 'delivered Hamad Industrial Area' });
      await quote(tx, rfq.id, 'Alias', 850, { from: 'port', to: 'door', covers_to: 'HIP Doha', text: 'delivered HIP Doha' });
      await tx.query(`INSERT INTO company_port_alias (tenant_id, alias_norm, locode, source, confirmed_by) VALUES (app_current_tenant(), 'hip doha', 'QAHMD', 'starter', 'system:starter')`);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      expect((await byPartner(tx, rfq.id, 'Part Name')).incompleteReasons.map((r) => r.code)).toContain('stops_short');   // not "Hamad" by a part of its words
      expect((await byPartner(tx, rfq.id, 'Alias')).incompleteReasons.map((r) => r.code)).toContain('stops_short');      // a starter alias is no person's confirmation
      await tx.query(`UPDATE company_port_alias SET source = 'confirmed', confirmed_by = $1 WHERE alias_norm = 'hip doha'`, [actor(w)]);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      expect((await byPartner(tx, rfq.id, 'Alias')).incompleteReasons.map((r) => r.code)).not.toContain('stops_short');
    });
  });
});
