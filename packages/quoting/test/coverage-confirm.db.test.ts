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
async function quote(tx: Tx, rfqId: string, name: string, total: number, coverage: unknown, sentence?: string) {
  const partnerId = await mkPartner(tx, { name });
  const lane = (await tx.query(`SELECT id FROM rfq_lane WHERE rfq_id = $1`, [rfqId])).rows[0]!.id;
  return (await tx.query(
    `INSERT INTO partner_quote (tenant_id, rfq_id, lane_id, partner_id, currency, unit_amount, unit, total_amount, transit_days, valid_until, routing, coverage, status, source, confidence, received_at, evidence)
     VALUES (app_current_tenant(), $1, $2, $3, 'USD', $4, 'lump_sum', $4, 30, '2027-01-31', 'direct', $5, 'received', 'read', 'likely', $6, $7) RETURNING id`,
    [rfqId, lane, partnerId, total, coverage == null ? null : JSON.stringify(coverage), new Date(NOW.getTime() - 3_600_000).toISOString(), JSON.stringify(sentence ? { coverage: sentence } : {})])).rows[0]!.id as string;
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
  it('is needed for EVERY chosen quote, stated or not: the comparison says so, naming the destination, with the reading and the pre-answer', async () => {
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
      expect(says.coverageQuestion).toMatchObject({ needed: true, questions: [{ read: STATED, sentence: null, preAnswer: 'yes', prePlace: '' }] });
      expect(silent.coverageQuestion.questions).toMatchObject([{ read: null, sentence: null, preAnswer: 'yes' }]);
      await expect(chooseOption(tx, actor(w), rfq.id, says.id, [], { now: NOW })).rejects.toMatchObject({ code: 'coverage_question' });   // stated coverage is confirmed by a person too
      await chooseOption(tx, actor(w), rfq.id, says.id, [], { now: NOW, coverage: { answer: 'yes' } });
      expect((await tx.query(`SELECT coverage_confirmed FROM rfq WHERE id = $1`, [rfq.id])).rows[0]!.coverage_confirmed).toHaveLength(1);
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

  it('NO opens exactly one second-lane review with the typed place resolved, and does not block the choice (round 4.0: the option is incomplete at once, the No is its acknowledgement); asking twice does not make a second review', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      const qid = await quote(tx, rfq.id, 'Silent', 900, null);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const [o] = await current(tx, rfq.id);
      const res = await chooseOption(tx, actor(w), rfq.id, o.id, [], { now: NOW, coverage: { answer: 'no', place: 'Jebel Ali' } });
      expect(res.coverage).toMatchObject({ answer: 'no', place: 'Jebel Ali', place_locode: 'AEJEA' });
      // [4.0 W3] "changed" is judged on the option that was really chosen (the rebuilt one), not the id the person clicked
      expect(res.optionId).not.toBe(o.id);
      expect(res).toMatchObject({ previousOptionId: null, changed: true });
      // the choice stands, on the comparison marked again: the same quote, now incomplete (it stops short at the place the person named), the destination acknowledged by the No
      const chosen = (await tx.query(`SELECT r.chosen_option_id, r.chosen_ack, o.partner_quote_ids, o.complete, o.incomplete_reasons FROM rfq r JOIN quote_option o ON o.id = r.chosen_option_id WHERE r.id = $1`, [rfq.id])).rows[0]!;
      expect(chosen.chosen_option_id).toBe(res.optionId);
      expect(chosen).toMatchObject({ partner_quote_ids: [qid], complete: false, chosen_ack: { components: ['destination'], from_coverage_no: true } });
      expect(chosen.incomplete_reasons).toMatchObject([{ code: 'stops_short', params: { stops: 'Jebel Ali', by: 'coordinator' } }]);
      const rows = await reviews(tx, rfq.id);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ kind: 'price_stops_short', evidence_key: `coverage-no:${o.id}`, partner_quote_id: qid, stops_at_locode: 'AEJEA', state: 'open' });
      expect(rows[0].evidence_text).toMatch(/^The coordinator says this rate does not cover delivery to .*hamad/i);
      expect(await chooseOption(tx, actor(w), rfq.id, res.optionId, ['destination'], { now: NOW, coverage: { answer: 'no', place: 'Jebel Ali' } })).toMatchObject({ coverage: null, previousOptionId: res.optionId, changed: false });
      expect(await reviews(tx, rfq.id)).toHaveLength(1);
      const view = await getComparison(tx, rfq.id);
      expect(view.openReviews).toMatchObject([{ kind: 'price_stops_short', place: 'AEJEA', placeName: 'Jebel Ali', state: 'open' }]);
      expect((await tx.query(`SELECT data FROM timeline_event WHERE rfq_id = $1 AND kind = 'compare.coverage_confirmed'`, [rfq.id])).rows[0]!.data).toMatchObject({ answer: 'no', place_locode: 'AEJEA' });
    });
  });

  it('[N3, round 4.0 W3] after a No rebuilds the options, the timeline entry and the answer carry the REBUILT option\'s price, currency and partner names', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      const qid = await quote(tx, rfq.id, 'Silent', 900, null);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const [o] = await current(tx, rfq.id);
      expect(Number(o.price)).toBe(900);
      // the quote's figures and the partner's name change after the comparison the person looks at (the rebuild reads them as they are now)
      await tx.query(`UPDATE partner_quote SET unit_amount = 950, total_amount = 950 WHERE id = $1`, [qid]);
      await tx.query(`UPDATE freight_partner SET name = 'Silent Renamed' WHERE id = (SELECT partner_id FROM partner_quote WHERE id = $1)`, [qid]);
      // round 5.0 (main session): the quotation is never made on a price other than the one the person saw (the markup preview): a rebuilt price that differs is refused, nothing saved
      await tx.query('SAVEPOINT n3');
      await expect(chooseOption(tx, actor(w), rfq.id, o.id, [], { now: NOW, coverage: { answer: 'no', place: 'Jebel Ali' } })).rejects.toMatchObject({ code: 'conflict', params: { price_before: '900', price_after: '950' } });
      await tx.query('ROLLBACK TO SAVEPOINT n3');
      await tx.query(`UPDATE partner_quote SET unit_amount = 900, total_amount = 900 WHERE id = $1`, [qid]);
      const res = await chooseOption(tx, actor(w), rfq.id, o.id, [], { now: NOW, coverage: { answer: 'no', place: 'Jebel Ali' } });
      expect(res.optionId).not.toBe(o.id);
      const rebuilt = (await tx.query(`SELECT price, currency, partner_names FROM quote_option WHERE id = $1`, [res.optionId])).rows[0]!;
      expect(res).toMatchObject({ price: Number(rebuilt.price), currency: String(rebuilt.currency).trim(), partnerNames: rebuilt.partner_names, partnerQuoteIds: [qid] });
      expect(res.partnerNames).toEqual(['Silent Renamed']);
      expect(res.price).toBe(900);
      const chosen = (await tx.query(`SELECT data FROM timeline_event WHERE rfq_id = $1 AND kind = 'compare.chosen'`, [rfq.id])).rows[0]!.data;
      expect(chosen).toMatchObject({ option_id: res.optionId, partners: ['Silent Renamed'], price: res.price, currency: res.currency });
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
      // the person still confirms it when choosing: the reading says it stops at Jebel Ali, so the pre-answer is No with that place; a No adds no second review (the early one stands)
      const q = (await getComparison(tx, rfq.id)).options.find((o) => o.partners[0] === 'Short')!.coverageQuestion;
      expect(q).toMatchObject({ needed: true, questions: [{ quoteId: qid, preAnswer: 'no', prePlace: 'Jebel Ali', sentence: null }] });
      const now = (await current(tx, rfq.id)).find((o) => o.partner_names[0] === 'Short')!;
      await chooseOption(tx, actor(w), rfq.id, now.id, ['destination'], { now: NOW, coverage: { answer: 'no', place: 'Jebel Ali' } });
      expect(await reviews(tx, rfq.id)).toHaveLength(1);
      expect((await tx.query(`SELECT coverage_confirmed FROM rfq WHERE id = $1`, [rfq.id])).rows[0]!.coverage_confirmed[0]).toMatchObject({ answer: 'no', preAnswer: 'no', place_locode: 'AEJEA' });
      expect((await tx.query(`SELECT coverage_confirmed FROM rfq WHERE id = $1`, [rfq.id])).rows[0]!.coverage_confirmed[0].flags).toBeUndefined();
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

describe('the pre-answer comes from the reading; the recorded answer is the person\'s', () => {
  const CASES: Array<[string, unknown, 'yes' | 'no' | null, string]> = [
    ['not stated', null, 'yes', ''],
    ['an empty reading', { from: null, to: null, covers_to: null, text: null }, 'yes', ''],
    ['from port to port, nothing said in words', STATED, 'yes', ''],
    ['port to port in the partner\'s words: unanswered', { from: 'port', to: 'port', covers_to: null, text: 'port to port' }, null, ''],
    ['THC excluded: unanswered', { from: 'door', to: 'door', covers_to: null, text: 'ocean freight, THC excluded' }, null, ''],
    ['door to door', { from: 'door', to: 'door', covers_to: null, text: 'door to door' }, 'yes', ''],
    ['covers to the destination itself', { from: 'port', to: 'door', covers_to: 'Hamad Port', text: 'delivery to Hamad Port' }, 'yes', ''],
    ['covers to another place', { from: 'port', to: 'port', covers_to: 'Jebel Ali', text: 'up to Jebel Ali' }, 'no', 'Jebel Ali'],
    ['limited with a place', { from: 'port', to: 'port', covers_to: 'Jebel Ali', text: 'rate valid up to Jebel Ali only', limited: true }, 'no', 'Jebel Ali'],
    ['limited with no place', { from: 'port', to: 'port', covers_to: null, text: 'port to port only', limited: true }, 'no', ''],
    ['delivery excluded', { from: null, to: null, covers_to: null, text: 'delivery not included' }, 'no', ''],
  ];
  for (const [name, coverage, pre, place] of CASES) {
    it(`${name}: pre-answer ${pre}`, async () => {
      const w = await world(worlds);
      await as(w, async (tx) => {
        const rfq = await rfqAt(tx, w);
        await quote(tx, rfq.id, 'P', 900, coverage, coverage ? 'the partner\'s sentence' : undefined);
        await runComparison(tx, actor(w), rfq.id, { now: NOW });
        const [o] = (await getComparison(tx, rfq.id)).options;
        expect(o!.coverageQuestion.needed).toBe(true);
        expect(o!.coverageQuestion.questions[0]).toMatchObject({ read: coverage, sentence: coverage ? 'the partner\'s sentence' : null, preAnswer: pre, prePlace: place });
      });
    });
  }

  it('records who, when, the pre-answer and the reading; an answer that differs from the suggestion is flagged coverage_override on the entry and the timeline', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      const qid = await quote(tx, rfq.id, 'Says', 900, STATED, 'Our rates reach you.');
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const [o] = await current(tx, rfq.id);
      const res = await chooseOption(tx, actor(w), rfq.id, o.id, [], { now: NOW, coverage: { answer: 'no', place: 'Jebel Ali' } });   // the reading said Yes: the person overrides it
      const e = (await tx.query(`SELECT coverage_confirmed FROM rfq WHERE id = $1`, [rfq.id])).rows[0]!.coverage_confirmed[0];
      expect(e).toMatchObject({ option_id: o.id, quote_ids: [qid], answer: 'no', preAnswer: 'yes', read: STATED, by: actor(w), at: NOW.toISOString(), flags: ['coverage_override'], place_locode: 'AEJEA' });
      const tl = (await tx.query(`SELECT data FROM timeline_event WHERE rfq_id = $1 AND kind = 'compare.coverage_confirmed'`, [rfq.id])).rows;
      expect(tl[0]!.data).toMatchObject({ answer: 'no', preAnswer: 'yes', read: STATED, flags: ['coverage_override'] });
      expect(await reviews(tx, rfq.id)).toHaveLength(1);   // a No opens one review and still chooses (round 4.0: the same quote's option of the comparison marked again)
      expect((await tx.query(`SELECT chosen_option_id FROM rfq WHERE id = $1`, [rfq.id])).rows[0]!.chosen_option_id).toBe(res.optionId);
    });
  });

  for (const [lang, sentence] of [['en', 'The rate is port-to-port.'], ['ar', 'السعر لغاية الميناء.']] as const) for (const answer of ['yes', 'no'] as const) {
    it(`unanswered (${lang}): the question carries preAnswer null and the sentence; a ${answer} is recorded with preAnswer null and no coverage_override`, async () => {
      const w = await world(worlds);
      await as(w, async (tx) => {
        const rfq = await rfqAt(tx, w);
        await quote(tx, rfq.id, 'Says', 900, STATED, sentence);
        await runComparison(tx, actor(w), rfq.id, { now: NOW });
        expect((await getComparison(tx, rfq.id)).options[0]!.coverageQuestion.questions[0]).toMatchObject({ preAnswer: null, prePlace: '', sentence });
        const [o] = await current(tx, rfq.id);
        await chooseOption(tx, actor(w), rfq.id, o.id, [], { now: NOW, coverage: answer === 'yes' ? { answer } : { answer, place: 'Jebel Ali' } });
        const e = (await tx.query(`SELECT coverage_confirmed FROM rfq WHERE id = $1`, [rfq.id])).rows[0]!.coverage_confirmed[0];
        expect(e).toMatchObject({ answer, preAnswer: null });
        expect(e.flags).toBeUndefined();
        expect((await tx.query(`SELECT data FROM timeline_event WHERE rfq_id = $1 AND kind = 'compare.coverage_confirmed'`, [rfq.id])).rows[0]!.data).toMatchObject({ preAnswer: null });
      });
    });
  }

  it('agreeing with the suggestion carries no flag; a stated stop-short answered Yes is an override of a No', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      await quote(tx, rfq.id, 'Says', 900, STATED);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const [o] = await current(tx, rfq.id);
      await chooseOption(tx, actor(w), rfq.id, o.id, [], { now: NOW, coverage: { answer: 'yes' } });
      const e = (await tx.query(`SELECT coverage_confirmed FROM rfq WHERE id = $1`, [rfq.id])).rows[0]!.coverage_confirmed[0];
      expect(e).toMatchObject({ answer: 'yes', preAnswer: 'yes' });
      expect(e.flags).toBeUndefined();
      expect((await tx.query(`SELECT data FROM timeline_event WHERE rfq_id = $1 AND kind = 'compare.coverage_confirmed'`, [rfq.id])).rows[0]!.data.flags).toBeUndefined();
    });
  });

  it('the 422 carries, per quote, the reading, the sentence and the pre-answer; nothing is chosen', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      const qid = await quote(tx, rfq.id, 'Short', 900, { from: 'port', to: 'port', covers_to: 'Jebel Ali', text: 'up to Jebel Ali only', limited: true }, 'Rate valid up to Jebel Ali only.');
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const [o] = await current(tx, rfq.id);
      const err = await chooseOption(tx, actor(w), rfq.id, o.id, ['destination'], { now: NOW }).catch((e) => e);
      expect(err).toMatchObject({ code: 'coverage_question', params: { quoteIds: [qid], questions: [{ quoteId: qid, sentence: 'Rate valid up to Jebel Ali only.', preAnswer: 'no', prePlace: 'Jebel Ali', read: { covers_to: 'Jebel Ali' } }] } });
      expect(String(err.params.questions[0].destination)).toMatch(/hamad/i);
      expect((await tx.query(`SELECT chosen_option_id FROM rfq WHERE id = $1`, [rfq.id])).rows[0]!.chosen_option_id).toBeNull();
    });
  });

  it('asked once per quote: a new comparison of the same quotes is not asked again, a new quote is', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      await quote(tx, rfq.id, 'A', 900, STATED);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const [o] = await current(tx, rfq.id);
      await chooseOption(tx, actor(w), rfq.id, o.id, [], { now: NOW, coverage: { answer: 'yes' } });
      await quote(tx, rfq.id, 'B', 800, STATED);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const view = await getComparison(tx, rfq.id);
      expect(view.options.find((x) => x.partners[0] === 'A')!.coverageQuestion).toMatchObject({ needed: false, questions: [] });
      expect(view.options.find((x) => x.partners[0] === 'B')!.coverageQuestion.needed).toBe(true);
    });
  });

  it('a stated stop-short answered No does not open a second review next to the one raised early; answered Yes it stays the one', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      await quote(tx, rfq.id, 'Short', 900, { from: 'port', to: 'port', covers_to: 'Jebel Ali', text: 'up to Jebel Ali only', limited: true });
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      expect(await reviews(tx, rfq.id)).toHaveLength(1);
      const [o] = await current(tx, rfq.id);
      await chooseOption(tx, actor(w), rfq.id, o.id, ['destination'], { now: NOW, coverage: { answer: 'yes' } });
      expect(await reviews(tx, rfq.id)).toHaveLength(1);
      expect((await tx.query(`SELECT coverage_confirmed FROM rfq WHERE id = $1`, [rfq.id])).rows[0]!.coverage_confirmed[0]).toMatchObject({ answer: 'yes', preAnswer: 'no', flags: ['coverage_override'] });
    });
  });
});

describe('two lanes: a question per quote about the destination of the lane it prices', () => {
  async function rfq2(tx: Tx, w: World) {
    const rfq = await mkRfq(tx, w, 'FCL', { lane: { destText: 'Jebel Ali', destLocode: 'AEJEA' }, extra: { incoterm: null } });
    await tx.query(`UPDATE rfq SET stage = 'sourcing' WHERE id = $1`, [rfq.id]);
    const l2 = (await tx.query(`INSERT INTO rfq_lane (tenant_id, rfq_id, seq, mode, origin_locode, origin_text, dest_locode, dest_text, equipment) VALUES (app_current_tenant(), $1, 2, 'FTL', 'AEJEA', 'Jebel Ali', 'QADOH', 'Doha', '{"trucks":1}') RETURNING id`, [rfq.id])).rows[0].id as string;
    const l1 = (await tx.query(`SELECT id FROM rfq_lane WHERE rfq_id = $1 AND seq = 1`, [rfq.id])).rows[0].id as string;
    return { id: rfq.id, l1, l2 };
  }
  const q2 = async (tx: Tx, rfqId: string, name: string, lane: string, total: number, coverage: unknown) => (await tx.query(
    `INSERT INTO partner_quote (tenant_id, rfq_id, lane_id, lane_ids, partner_id, currency, unit_amount, unit, total_amount, transit_days, valid_until, coverage, status, source, confidence, received_at)
     VALUES (app_current_tenant(), $1, $2, $3, $4, 'USD', $5, 'lump_sum', $5, 20, '2027-01-31', $6, 'received', 'read', 'likely', $7) RETURNING id`,
    [rfqId, lane, [lane], await mkPartner(tx, { name }), total, coverage == null ? null : JSON.stringify(coverage), new Date(NOW.getTime() - 3_600_000).toISOString()])).rows[0].id as string;

  it('each quote is asked about its own lane\'s destination, with its own reading and pre-answer; the answers are recorded per quote', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const r = await rfq2(tx, w);
      const a = await q2(tx, r.id, 'Sea', r.l1, 1200, STATED);
      const b = await q2(tx, r.id, 'Road', r.l2, 400, null);
      await runComparison(tx, actor(w), r.id, { now: NOW });
      const [o] = await current(tx, r.id);
      const view = (await getComparison(tx, r.id)).options[0]!;
      expect(view.coverageQuestion.questions).toMatchObject([{ quoteId: a, destination: 'Jebel Ali', read: STATED, preAnswer: 'yes' }, { quoteId: b, destination: 'Doha', read: null, preAnswer: 'yes' }]);
      await expect(chooseOption(tx, actor(w), r.id, o.id, [], { now: NOW, coverage: { answer: 'yes' } })).rejects.toMatchObject({ code: 'coverage_question' });   // one answer for two questions
      await chooseOption(tx, actor(w), r.id, o.id, [], { now: NOW, coverage: [{ answer: 'yes' }, { answer: 'no', place: 'Jebel Ali' }] });
      const rows = (await tx.query(`SELECT coverage_confirmed FROM rfq WHERE id = $1`, [r.id])).rows[0]!.coverage_confirmed;
      expect(rows.map((c: { quote_ids: string[]; destination: string; answer: string; preAnswer: string; flags?: string[] }) => [c.quote_ids, c.destination, c.answer, c.preAnswer, c.flags ?? null]))
        .toEqual([[[a], 'Jebel Ali', 'yes', 'yes', null], [[b], 'Doha', 'no', 'yes', ['coverage_override']]]);
      expect(await reviews(tx, r.id)).toMatchObject([{ partner_quote_id: b, evidence_key: `coverage-no:${o.id}:${b}` }]);
    });
  });
});
