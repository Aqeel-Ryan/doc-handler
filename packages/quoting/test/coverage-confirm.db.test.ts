import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Tx } from '@spot/db';
import type { Mode } from '@spot/sourcing';
import { addPlaces, appDb, cleanup, mkPartner, mkRfq, NOW, withTenant, world, type World } from '../../sourcing/test/service-kit.ts';
import { chooseOption, getComparison, runComparison, QuotingError } from '../src/service/index.ts';
import { coverageNotStated } from '../src/compare/choose-coverage.ts';

const worlds: string[] = [];
beforeAll(async () => { await addPlaces(); });
afterAll(async () => {
  for (const t of worlds) await withTenant(appDb(), t, async (tx) => { await tx.query(`DELETE FROM lane_review`); }).catch((e) => console.error('CLEANUP reviews', e.message));   // they point at the shared test places
  await cleanup(worlds);
});
const as = <T>(w: World, fn: (tx: Tx) => Promise<T>) => withTenant(appDb(), w.t, fn);
const actor = (w: World) => `user:${w.user}`;

async function rfqAt(tx: Tx, w: World, mode: Mode = 'FCL') {
  const rfq = await mkRfq(tx, w, mode, { extra: { incoterm: null } });
  await tx.query(`UPDATE rfq SET stage = 'sourcing' WHERE id = $1`, [rfq.id]);
  return rfq;
}
async function quote(tx: Tx, rfqId: string, name: string, total: number, coverage: unknown) {
  const partnerId = await mkPartner(tx, { name });
  const lane = (await tx.query(`SELECT id FROM rfq_lane WHERE rfq_id = $1`, [rfqId])).rows[0]!.id;
  return (await tx.query(
    `INSERT INTO partner_quote (tenant_id, rfq_id, lane_id, partner_id, currency, unit_amount, unit, total_amount, transit_days, valid_until, routing, coverage, status, source, confidence, received_at)
     VALUES (app_current_tenant(), $1, $2, $3, 'USD', $4, 'lump_sum', $4, 30, '2027-01-31', 'direct', $5, 'received', 'read', 'likely', $6) RETURNING id`,
    [rfqId, lane, partnerId, total, coverage == null ? null : JSON.stringify(coverage), new Date(NOW.getTime() - 3_600_000).toISOString()])).rows[0]!.id as string;
}
const current = (tx: Tx, rfqId: string) => tx.query(`SELECT * FROM quote_option WHERE rfq_id = $1 AND status = 'current' ORDER BY partner_names`, [rfqId]).then((r) => r.rows);
const reviews = (tx: Tx, rfqId: string) => tx.query(`SELECT * FROM lane_review WHERE rfq_id = $1 ORDER BY created_at, id`, [rfqId]).then((r) => r.rows);
const STATED = { from: 'port', to: 'port', covers_to: null, text: null };

describe('coverage not stated', () => {
  it('what counts as not stated', () => {
    expect(coverageNotStated(null)).toBe(true);
    expect(coverageNotStated({ from: null, to: null, covers_to: null, text: null })).toBe(true);
    expect(coverageNotStated({ from: null, to: null, covers_to: null, text: null, limited: false })).toBe(true);
    expect(coverageNotStated({ from: 'port', to: null, covers_to: null, text: null })).toBe(false);
    expect(coverageNotStated({ from: null, to: null, covers_to: null, text: 'door to door' })).toBe(false);
    expect(coverageNotStated({ from: null, to: null, covers_to: null, text: null, limited: true })).toBe(false);
  });
});

describe('the coverage question when choosing', () => {
  it('is needed only when coverage is not stated: the comparison says so, naming the destination; stated coverage is never asked', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      await quote(tx, rfq.id, 'Silent', 900, null);
      await quote(tx, rfq.id, 'Says', 1000, STATED);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const view = await getComparison(tx, rfq.id);
      const silent = view.options.find((o) => o.partners[0] === 'Silent')!, says = view.options.find((o) => o.partners[0] === 'Says')!;
      expect(silent.coverageQuestion).toMatchObject({ needed: true });
      expect(silent.coverageQuestion.destination).toMatch(/hamad/i);
      expect(says.coverageQuestion.needed).toBe(false);
      await chooseOption(tx, actor(w), rfq.id, says.id, [], { now: NOW });   // no answer needed
      expect((await tx.query(`SELECT coverage_confirmed FROM rfq WHERE id = $1`, [rfq.id])).rows[0]!.coverage_confirmed).toEqual([]);
    });
  });

  it('without the answer choosing is 422 coverage_question with the destination and the quote ids; nothing is chosen', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      const qid = await quote(tx, rfq.id, 'Silent', 900, null);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const [o] = await current(tx, rfq.id);
      const err = await chooseOption(tx, actor(w), rfq.id, o.id, [], { now: NOW }).catch((e) => e);
      expect(err).toBeInstanceOf(QuotingError);
      expect(err).toMatchObject({ code: 'coverage_question', params: { quoteIds: [qid] } });
      expect(String(err.params.destination)).toMatch(/hamad/i);
      expect((await tx.query(`SELECT chosen_option_id FROM rfq WHERE id = $1`, [rfq.id])).rows[0]!.chosen_option_id).toBeNull();
    });
  });

  it('YES is recorded (who, when, option, destination) with a timeline entry, and the question is not asked again for that option, even after a new comparison', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      const qid = await quote(tx, rfq.id, 'Silent', 900, null);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const [o] = await current(tx, rfq.id);
      const res = await chooseOption(tx, actor(w), rfq.id, o.id, [], { now: NOW, coverage: { answer: 'yes' } });
      expect(res.coverage).toMatchObject({ answer: 'yes', by: actor(w), at: NOW.toISOString(), option_id: o.id });
      const stored = (await tx.query(`SELECT coverage_confirmed FROM rfq WHERE id = $1`, [rfq.id])).rows[0]!.coverage_confirmed;
      expect(stored).toHaveLength(1);
      expect(stored[0]).toMatchObject({ option_id: o.id, quote_ids: [qid], answer: 'yes', by: actor(w), at: NOW.toISOString(), place: null });
      expect(stored[0].destination).toMatch(/hamad/i);
      const tl = (await tx.query(`SELECT actor, data FROM timeline_event WHERE rfq_id = $1 AND kind = 'compare.coverage_confirmed'`, [rfq.id])).rows;
      expect(tl).toHaveLength(1);
      expect(tl[0]).toMatchObject({ actor: actor(w), data: { option_id: o.id, answer: 'yes' } });
      expect(await reviews(tx, rfq.id)).toEqual([]);
      // choosing it again: not asked
      await chooseOption(tx, actor(w), rfq.id, o.id, [], { now: NOW });
      // a new comparison makes a new option id for the same quote: still not asked
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const [o2] = await current(tx, rfq.id);
      expect(o2.id).not.toBe(o.id);
      expect((await getComparison(tx, rfq.id)).options[0]!.coverageQuestion.needed).toBe(false);
      await chooseOption(tx, actor(w), rfq.id, o2.id, [], { now: NOW });
      expect((await tx.query(`SELECT count(*)::int AS n FROM timeline_event WHERE rfq_id = $1 AND kind = 'compare.coverage_confirmed'`, [rfq.id])).rows[0]!.n).toBe(1);
    });
  });

  it('NO opens exactly one second-lane review with the typed place resolved, and does not block the choice; asking twice does not make a second review', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      const qid = await quote(tx, rfq.id, 'Silent', 900, null);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const [o] = await current(tx, rfq.id);
      const res = await chooseOption(tx, actor(w), rfq.id, o.id, [], { now: NOW, coverage: { answer: 'no', place: 'Jebel Ali' } });
      expect(res.coverage).toMatchObject({ answer: 'no', place: 'Jebel Ali', place_locode: 'AEJEA' });
      expect((await tx.query(`SELECT chosen_option_id FROM rfq WHERE id = $1`, [rfq.id])).rows[0]!.chosen_option_id).toBe(o.id);   // the choice stands
      const rows = await reviews(tx, rfq.id);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ kind: 'price_stops_short', evidence_key: `coverage-no:${o.id}`, partner_quote_id: qid, stops_at_locode: 'AEJEA', state: 'open' });
      expect(rows[0].evidence_text).toMatch(/^The coordinator says this rate does not cover delivery to .*hamad/i);
      expect(await chooseOption(tx, actor(w), rfq.id, o.id, [], { now: NOW, coverage: { answer: 'no', place: 'Jebel Ali' } })).toMatchObject({ coverage: null });
      expect(await reviews(tx, rfq.id)).toHaveLength(1);
      const view = await getComparison(tx, rfq.id);
      expect(view.openReviews).toMatchObject([{ kind: 'price_stops_short', place: 'AEJEA', placeName: 'Jebel Ali', state: 'open' }]);
      expect((await tx.query(`SELECT data FROM timeline_event WHERE rfq_id = $1 AND kind = 'compare.coverage_confirmed'`, [rfq.id])).rows[0]!.data).toMatchObject({ answer: 'no', place_locode: 'AEJEA' });
    });
  });

  it('a place that is not one known place is 422 place_unresolved (with suggestions where there are some); nothing is recorded or opened', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      await quote(tx, rfq.id, 'Silent', 900, null);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const [o] = await current(tx, rfq.id);
      for (const place of ['Zzyzx nowhere', 'Jebl Ali']) {
        const err = await chooseOption(tx, actor(w), rfq.id, o.id, [], { now: NOW, coverage: { answer: 'no', place } }).catch((e) => e);
        expect(err).toMatchObject({ code: 'place_unresolved', message: 'Pick the place from the list.' });
        expect(Array.isArray(err.params.suggestions)).toBe(true);
      }
      const near = await chooseOption(tx, actor(w), rfq.id, o.id, [], { now: NOW, coverage: { answer: 'no', place: 'Jebl Ali' } }).catch((e) => e);
      expect(near.params.suggestions.map((s: { code: string }) => s.code)).toContain('AEJEA');
      expect(await reviews(tx, rfq.id)).toEqual([]);
      expect((await tx.query(`SELECT coverage_confirmed, chosen_option_id FROM rfq WHERE id = $1`, [rfq.id])).rows[0]).toEqual({ coverage_confirmed: [], chosen_option_id: null });
    });
  });
});

describe('a stated stop-short raises the review by itself', () => {
  it('one review per quote with the partner\'s own words and the place; a second comparison does not raise it again; the assignee gets one review_open alert', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      const qid = await quote(tx, rfq.id, 'Short', 900, { from: 'port', to: 'port', covers_to: 'Jebel Ali', text: 'rate valid up to Jebel Ali only' });
      await quote(tx, rfq.id, 'Fine', 1000, STATED);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const short = (await current(tx, rfq.id)).find((o) => o.partner_names[0] === 'Short')!;
      expect(short.incomplete_reasons.map((r: { code: string }) => r.code)).toContain('stops_short');
      let rows = await reviews(tx, rfq.id);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ kind: 'price_stops_short', evidence_key: qid, partner_quote_id: qid, stops_at_locode: 'AEJEA', evidence_text: 'rate valid up to Jebel Ali only', state: 'open' });
      const alerts = () => tx.query(`SELECT user_id, text FROM alert WHERE rfq_id = $1 AND kind = 'review_open'`, [rfq.id]).then((r) => r.rows);
      expect(await alerts()).toMatchObject([{ user_id: w.user }]);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      rows = await reviews(tx, rfq.id);
      expect(rows).toHaveLength(1);
      expect(await alerts()).toHaveLength(1);
      expect((await getComparison(tx, rfq.id)).openReviews).toHaveLength(1);
      // a stated coverage is never asked, even for the option that stops short
      expect((await getComparison(tx, rfq.id)).options.find((o) => o.partners[0] === 'Short')!.coverageQuestion.needed).toBe(false);
    });
  });

  it('a stop-short place that does not resolve is still raised, with no place; a quote that stops nowhere raises nothing', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      const qid = await quote(tx, rfq.id, 'Vague', 900, { from: null, to: null, covers_to: null, text: 'delivery not included', limited: false });
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      expect(await reviews(tx, rfq.id)).toMatchObject([{ evidence_key: qid, stops_at_locode: null, evidence_text: 'delivery not included' }]);
      const w2 = await world(worlds);
      await as(w2, async (tx2) => {
        const r2 = await rfqAt(tx2, w2);
        await quote(tx2, r2.id, 'Fine', 1000, STATED);
        await runComparison(tx2, actor(w2), r2.id, { now: NOW });
        expect(await reviews(tx2, r2.id)).toEqual([]);
        expect((await tx2.query(`SELECT 1 FROM alert WHERE rfq_id = $1 AND kind = 'review_open'`, [r2.id])).rowCount).toBe(0);
      });
    });
  });
});
