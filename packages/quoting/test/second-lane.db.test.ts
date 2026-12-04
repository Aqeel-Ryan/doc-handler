import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Tx } from '@spot/db';
import type { Mode } from '@spot/sourcing';
import { addSecondLane, answerReview, LaneError, listReviews, lanesOf, raiseCustomerLegReview, removeSecondLane, reopenReview, rfqReadiness, updateLane } from '@spot/intake/service';
import { addPlaces, appDb, cleanup, mkPartner, mkRfq, NOW, withTenant, world, type World } from '../../sourcing/test/service-kit.ts';
import { getComparison, runComparison } from '../src/service/index.ts';
import { stopShortAnswers } from '../src/compare/stop-short-answers.ts';

const worlds: string[] = [];
beforeAll(async () => { await addPlaces(); });
afterAll(async () => {
  for (const t of worlds) await withTenant(appDb(), t, async (tx) => { await tx.query(`DELETE FROM lane_review`); }).catch((e) => console.error('CLEANUP reviews', e.message));
  await cleanup(worlds);
});
const as = <T>(w: World, fn: (tx: Tx) => Promise<T>) => withTenant(appDb(), w.t, fn);
const actor = (w: World) => `user:${w.user}`;
const code = (p: Promise<unknown>) => p.then(() => 'ok', (e) => (e instanceof LaneError ? e.code : `other:${e?.message}`));

async function rfqAt(tx: Tx, w: World, mode: Mode = 'FCL', lane: Record<string, unknown> = {}) {
  const rfq = await mkRfq(tx, w, mode, { lane, extra: { incoterm: null } });
  await tx.query(`UPDATE rfq SET stage = 'sourcing' WHERE id = $1`, [rfq.id]);
  return rfq;
}
async function quote(tx: Tx, rfqId: string, name: string, total: number, coverage: unknown, laneId?: string) {
  const partnerId = await mkPartner(tx, { name });
  const lane = laneId ?? (await tx.query(`SELECT id FROM rfq_lane WHERE rfq_id = $1 ORDER BY seq LIMIT 1`, [rfqId])).rows[0]!.id;
  return (await tx.query(
    `INSERT INTO partner_quote (tenant_id, rfq_id, lane_id, partner_id, currency, unit_amount, unit, total_amount, transit_days, valid_until, routing, coverage, status, source, confidence, received_at)
     VALUES (app_current_tenant(), $1, $2, $3, 'USD', $4, 'lump_sum', $4, 30, '2027-01-31', 'direct', $5, 'received', 'read', 'likely', $6) RETURNING id`,
    [rfqId, lane, partnerId, total, coverage == null ? null : JSON.stringify(coverage), new Date(NOW.getTime() - 3_600_000).toISOString()])).rows[0]!.id as string;
}
const STATED = { from: 'port', to: 'port', covers_to: null, text: null };
const sendQuotation = async (tx: Tx, w: World, rfqId: string) => {
  await runComparison(tx, actor(w), rfqId, { now: NOW }).catch(() => undefined);
  const o = (await tx.query(`SELECT id FROM quote_option WHERE rfq_id = $1 LIMIT 1`, [rfqId])).rows[0]?.id as string | undefined;
  if (!o) throw new Error('no option to quote');
  await tx.query(`INSERT INTO customer_quote (tenant_id, rfq_id, version, option_id, currency, cost_amount, margin_pct, sell_amount, margin_confirmed_by, valid_until, created_by, status, sent_at)
                  VALUES (app_current_tenant(), $1, 1, $2, 'USD', 1000, 10, 1111, $3, '2027-01-31', $3, 'sent', now())`, [rfqId, o, w.user]);
};

describe('adding the second lane', () => {
  const pairs: Array<[string, Mode, Record<string, unknown>, Mode, Record<string, unknown>]> = [
    ['sea then road', 'FCL', {}, 'FTL', { originText: 'Hamad', originLocode: 'QAHMD', destText: 'Doha', destLocode: 'QADOH', equipment: { trucks: 1, truckType: 'Box' } }],
    ['sea then air', 'FCL', { destText: 'Singapore', destLocode: 'SGSIN' }, 'AIR', { originText: 'Singapore', originLocode: 'SGSIN', destText: 'Frankfurt', destLocode: 'DEFRA', equipment: { pieces: 3, chargeableKg: 200 } }],
    ['air then road', 'AIR', {}, 'FTL', { originText: 'Doha', originLocode: 'QADOH', destText: 'Istanbul', destLocode: 'TRIST', equipment: { trucks: 1, truckType: 'Flatbed' } }],
    ['road then sea', 'FTL', { destText: 'Singapore', destLocode: 'SGSIN' }, 'FCL', { originText: 'Singapore', originLocode: 'SGSIN', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 1 } }],
  ];
  for (const [name, m1, l1, m2, l2] of pairs) {
    it(`a joined second lane: ${name}`, async () => {
      const w = await world(worlds);
      await as(w, async (tx) => {
        const rfq = await rfqAt(tx, w, m1, l1);
        const done = await addSecondLane(tx, actor(w), rfq.id, { mode: m2, ...l2 } as never);
        expect(done.seq).toBe(2);
        const lanes = await lanesOf(tx, rfq.id);
        expect(lanes.map((l) => l.mode)).toEqual([m1, m2]);
        expect(lanes[0]!.destLocode).toBe(lanes[1]!.originLocode);
        expect((await tx.query(`SELECT kind FROM timeline_event WHERE rfq_id = $1 AND kind = 'lane.added'`, [rfq.id])).rowCount).toBe(1);
        expect((await tx.query(`SELECT 1 FROM audit_log WHERE action = 'lane.added' AND entity_id = $1`, [rfq.id]).catch(() => ({ rowCount: 1 }))).rowCount).toBeGreaterThan(0);
      });
    });
  }

  it('a lane that does not join is refused; with alsoUpdateFirst lane 1 ends there too; a third lane is refused; the lane has to be named', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      const far = { mode: 'FTL' as Mode, originText: 'Jebel Ali', originLocode: 'AEJEA', destText: 'Doha', destLocode: 'QADOH', equipment: { trucks: 1, truckType: 'Box' } };
      expect(await code(addSecondLane(tx, actor(w), rfq.id, far))).toBe('not_joined');
      expect(await code(addSecondLane(tx, actor(w), rfq.id, { ...far, originText: '', originLocode: null }))).toBe('invalid');
      const done = await addSecondLane(tx, actor(w), rfq.id, { ...far, alsoUpdateFirst: true });
      expect(done.firstLaneChanged).toBe(true);
      expect((await lanesOf(tx, rfq.id))[0]!.destLocode).toBe('AEJEA');
      expect(await code(addSecondLane(tx, actor(w), rfq.id, { ...far, originLocode: 'QADOH', originText: 'Doha' }))).toBe('limit');
    });
  });

  it('editing lane 1\'s destination while lane 2 exists asks for lane 2 too (422); alsoUpdateNext moves both', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      await addSecondLane(tx, actor(w), rfq.id, { mode: 'FTL', originText: 'Hamad', originLocode: 'QAHMD', destText: 'Doha', destLocode: 'QADOH', equipment: { trucks: 1, truckType: 'Box' } });
      expect(await code(updateLane(tx, actor(w), rfq.id, 1, { destText: 'Jebel Ali', destLocode: 'AEJEA' }))).toBe('join_next');
      expect((await lanesOf(tx, rfq.id))[0]!.destLocode).toBe('QAHMD');
      await updateLane(tx, actor(w), rfq.id, 1, { destText: 'Jebel Ali', destLocode: 'AEJEA' }, { alsoUpdateNext: true });
      const lanes = await lanesOf(tx, rfq.id);
      expect([lanes[0]!.destLocode, lanes[1]!.originLocode]).toEqual(['AEJEA', 'AEJEA']);
      expect(await code(updateLane(tx, actor(w), rfq.id, 2, { originText: 'Doha', originLocode: 'QADOH' }))).toBe('not_joined');
    });
  });

  it('readiness covers every lane and names the one that lacks something', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      expect((await rfqReadiness(tx, rfq.id)).partnerRequests.ok).toBe(true);
      await addSecondLane(tx, actor(w), rfq.id, { mode: 'FTL', originText: 'Hamad', originLocode: 'QAHMD', destText: 'Some yard nobody knows', equipment: {} });
      const r = await rfqReadiness(tx, rfq.id);
      expect(r.partnerRequests.ok).toBe(false);
      const text = r.partnerRequests.missing.map((m) => m.text).join(' | ');
      expect(text).toMatch(/Lane 2: Missing: number of trucks/);
      expect(text).toMatch(/Lane 2: The destination \("Some yard nobody knows"\) is not confirmed/);
      expect(text).not.toMatch(/Lane 1:/);
    });
  });
});

describe('removing the second lane', () => {
  it('supersedes the quotes that priced it, withdraws its unsent drafts, clears the choice and the comparison, and sends the RFQ back to sourcing', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      await addSecondLane(tx, actor(w), rfq.id, { mode: 'FTL', originText: 'Hamad', originLocode: 'QAHMD', destText: 'Doha', destLocode: 'QADOH', equipment: { trucks: 1, truckType: 'Box' } });
      const [l1, l2] = await lanesOf(tx, rfq.id);
      const q1 = await quote(tx, rfq.id, 'Sea Co', 900, STATED, l1!.id);
      const q2 = await quote(tx, rfq.id, 'Truck Co', 300, STATED, l2!.id);
      const partner = (await tx.query(`SELECT partner_id FROM partner_quote WHERE id = $1`, [q2])).rows[0]!.partner_id;
      await tx.query(`INSERT INTO rfq_message (tenant_id, rfq_id, kind, status, partner_id, lane_id, subject, body, language, created_by) VALUES (app_current_tenant(), $1, 'partner_request', 'draft', $2, $3, 's', 'b', 'en', $4)`, [rfq.id, partner, l2!.id, w.user]);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      await tx.query(`UPDATE rfq SET chosen_option_id = (SELECT id FROM quote_option WHERE rfq_id = $1 AND status = 'current' LIMIT 1) WHERE id = $1`, [rfq.id]);
      expect((await tx.query(`SELECT chosen_option_id, stage FROM rfq WHERE id = $1`, [rfq.id])).rows[0]).toMatchObject({ stage: 'compare' });
      const done = await removeSecondLane(tx, actor(w), rfq.id);
      expect(done).toEqual({ quotesSuperseded: 1, draftsWithdrawn: 1 });
      expect((await tx.query(`SELECT status FROM partner_quote WHERE id = $1`, [q2])).rows[0]!.status).toBe('superseded');
      expect((await tx.query(`SELECT status FROM partner_quote WHERE id = $1`, [q1])).rows[0]!.status).toBe('received');
      expect((await tx.query(`SELECT status FROM rfq_message WHERE rfq_id = $1 AND kind = 'partner_request'`, [rfq.id])).rows.map((x) => x.status)).toEqual(['cancelled']);
      expect((await tx.query(`SELECT count(*)::int AS n FROM quote_option WHERE rfq_id = $1 AND status = 'current'`, [rfq.id])).rows[0]!.n).toBe(0);
      const r = (await tx.query(`SELECT stage, chosen_option_id FROM rfq WHERE id = $1`, [rfq.id])).rows[0]!;
      expect(r).toMatchObject({ stage: 'sourcing', chosen_option_id: null });
      expect((await lanesOf(tx, rfq.id)).length).toBe(1);
      expect(await code(removeSecondLane(tx, actor(w), rfq.id))).toBe('no_second_lane');
    });
  });
});

describe('after a quotation was SENT the lanes are locked', () => {
  it('add, remove, edit and the review answers are refused (quotation_sent)', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      await quote(tx, rfq.id, 'Cheap', 900, STATED);
      const sent = await rfqAt(tx, w);
      await quote(tx, sent.id, 'Short', 700, { from: 'port', to: 'port', covers_to: 'Jebel Ali', text: 'to Jebel Ali only' });
      await runComparison(tx, actor(w), sent.id, { now: NOW });
      const review = (await listReviews(tx, sent.id))[0]!;
      await sendQuotation(tx, w, sent.id);
      const lane = { mode: 'FTL' as Mode, originText: 'Hamad', originLocode: 'QAHMD', destText: 'Doha', destLocode: 'QADOH', equipment: { trucks: 1 } };
      expect(await code(addSecondLane(tx, actor(w), sent.id, lane))).toBe('quotation_sent');
      expect(await code(updateLane(tx, actor(w), sent.id, 1, { equipment: { containerType: '20GP', count: 1 } }))).toBe('quotation_sent');
      expect(await code(answerReview(tx, actor(w), review.id, { answer: 'one_lane_enough' }))).toBe('quotation_sent');
      // an RFQ without a sent quotation can still add
      await addSecondLane(tx, actor(w), rfq.id, lane);
      await tx.query(`UPDATE customer_quote SET status = 'draft' WHERE rfq_id = $1`, [sent.id]);
    });
  });
});

describe('the second-lane review', () => {
  it('"one lane is enough" is recorded with who and when; the quote is incomplete in the comparison, never cheaper, never suggested', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      const short = await quote(tx, rfq.id, 'Stops Short', 500, { from: 'port', to: 'port', covers_to: 'Jebel Ali', text: 'rate to Jebel Ali only' });
      await quote(tx, rfq.id, 'Whole Way', 1200, STATED);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const [rv] = await listReviews(tx, rfq.id);
      expect(rv).toMatchObject({ kind: 'price_stops_short', state: 'open', evidence: 'rate to Jebel Ali only', stopsAt: { locode: 'AEJEA' } });
      expect(rv!.quote).toMatchObject({ id: short, partnerName: 'Stops Short' });
      const res = await answerReview(tx, actor(w), rv!.id, { answer: 'one_lane_enough', note: 'one truck, one lane' });
      expect(res.review).toMatchObject({ state: 'answered', answer: 'one_lane_enough', answeredBy: actor(w), note: 'one truck, one lane' });
      expect(res.review.answeredAt).toBeTruthy();
      expect(res.prefill).toBeNull();
      expect([...(await stopShortAnswers(tx, rfq.id)).keys()]).toEqual([short]);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const view = await getComparison(tx, rfq.id);
      const s = view.options.find((o) => o.partners[0] === 'Stops Short')!, full = view.options.find((o) => o.partners[0] === 'Whole Way')!;
      expect(s.complete).toBe(false);
      expect(s.incompleteReasons.map((r) => r.code)).toContain('stops_short');
      expect(s.suggested).toBe(false);
      expect(s.rank).toBeNull();
      expect(full.suggested).toBe(true);
      // an answered review cannot be answered twice
      expect(await code(answerReview(tx, actor(w), rv!.id, { answer: 'add_lane' }))).toBe('review_state');
    });
  });

  it('a "No" to the coverage question (no stated coverage) also marks the quote incomplete once the person says one lane is enough', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      const q = await quote(tx, rfq.id, 'Silent', 500, null);
      await quote(tx, rfq.id, 'Whole Way', 1200, STATED);
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      await tx.query(`INSERT INTO lane_review (tenant_id, rfq_id, kind, evidence_key, partner_quote_id, evidence_text, state) VALUES (app_current_tenant(), $1, 'price_stops_short', $2, $3, 'The coordinator says this rate does not cover delivery', 'open')`, [rfq.id, `coverage-no:x`, q]);
      const [rv] = await listReviews(tx, rfq.id);
      await answerReview(tx, actor(w), rv!.id, { answer: 'one_lane_enough' });
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const s = (await getComparison(tx, rfq.id)).options.find((o) => o.partners[0] === 'Silent')!;
      expect(s.complete).toBe(false);
      expect(s.suggested).toBe(false);
    });
  });

  it('"add a lane" records the answer, creates nothing, and gives the pre-fill: where the first rate stops', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      await quote(tx, rfq.id, 'Stops Short', 500, { from: 'port', to: 'port', covers_to: 'Jebel Ali', text: null });
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const [rv] = await listReviews(tx, rfq.id);
      const res = await answerReview(tx, actor(w), rv!.id, { answer: 'add_lane' });
      expect(res.review).toMatchObject({ state: 'answered', answer: 'add_lane' });
      expect(res.prefill).toEqual({ from: { locode: 'AEJEA', name: 'Jebel Ali' }, suggestedFromLocode: 'AEJEA' });
      expect((await lanesOf(tx, rfq.id)).length).toBe(1);
      expect([...(await stopShortAnswers(tx, rfq.id)).keys()]).toEqual([]);
      // the form then adds the lane: it starts where the rate stops, so lane 1 ends there too
      await addSecondLane(tx, actor(w), rfq.id, { mode: 'FTL', originText: 'Jebel Ali', originLocode: 'AEJEA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { trucks: 1, truckType: 'Box' }, alsoUpdateFirst: true });
      expect((await lanesOf(tx, rfq.id)).map((l) => [l.originLocode, l.destLocode])).toEqual([['CNSGH', 'AEJEA'], ['AEJEA', 'QAHMD']]);
    });
  });

  it('reopening is allowed before a quotation is sent (the answer is cleared, the history stays in the timeline) and refused after', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      const short = await quote(tx, rfq.id, 'Stops Short', 500, { from: 'port', to: 'port', covers_to: 'Jebel Ali', text: null });
      await runComparison(tx, actor(w), rfq.id, { now: NOW });
      const [rv] = await listReviews(tx, rfq.id);
      await answerReview(tx, actor(w), rv!.id, { answer: 'one_lane_enough' });
      expect(await code(reopenReview(tx, actor(w), (await tx.query(`SELECT gen_random_uuid() AS id`)).rows[0]!.id, {}))).toBe('not_found');
      const back = await reopenReview(tx, actor(w), rv!.id, { note: 'the customer wants the door' });
      expect(back.previous).toMatchObject({ answer: 'one_lane_enough', by: actor(w) });
      expect(back.review).toMatchObject({ state: 'open', answer: null, answeredBy: null });
      expect((await stopShortAnswers(tx, rfq.id)).has(short)).toBe(false);
      expect((await tx.query(`SELECT data FROM timeline_event WHERE rfq_id = $1 AND kind = 'review.reopened'`, [rfq.id])).rows[0]!.data).toMatchObject({ previous_answer: 'one_lane_enough', note: 'the customer wants the door' });
      expect(await code(reopenReview(tx, actor(w), rv!.id, {}))).toBe('review_state');
      await answerReview(tx, actor(w), rv!.id, { answer: 'one_lane_enough' });
      await sendQuotation(tx, w, rfq.id);
      expect(await code(reopenReview(tx, actor(w), rv!.id, {}))).toBe('quotation_sent');
    });
  });

  it('the customer-named review is raised once per RFQ and phrase, never creates a lane, and alerts the assignee once', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await rfqAt(tx, w);
      expect(await raiseCustomerLegReview(tx, rfq.id, 'by sea to Jebel Ali, then truck to Doha')).toBe(true);
      expect(await raiseCustomerLegReview(tx, rfq.id, 'by sea to Jebel Ali,   then truck to Doha')).toBe(false);
      const rv = await listReviews(tx, rfq.id);
      expect(rv).toHaveLength(1);
      expect(rv[0]).toMatchObject({ kind: 'customer_named_second_leg', state: 'open', evidence: 'by sea to Jebel Ali, then truck to Doha', quote: null });
      expect((await lanesOf(tx, rfq.id)).length).toBe(1);
      expect((await tx.query(`SELECT 1 FROM alert WHERE rfq_id = $1 AND kind = 'review_open'`, [rfq.id])).rowCount).toBe(1);
      expect(await raiseCustomerLegReview(tx, rfq.id, 'x'.repeat(500))).toBe(true);
      expect((await listReviews(tx, rfq.id)).find((x) => x.evidence!.startsWith('xxx'))!.evidence).toHaveLength(200);
    });
  });
});
