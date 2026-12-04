// Round 7, part B: sourcing across two lanes. One request per partner per RFQ (both lanes listed when the partner covers both), a reply to a two-lane request waits for a person to say which
// lane(s) it prices, and every quote records the lane(s). One-lane RFQs behave as before (the other service-*.db tests).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addSecondLane } from '@spot/intake/service';
import type { PartnerReplyRead } from '../src/contracts.ts';
import {
  assignQuoteLanes, correctQuote, enterQuoteByHand, listQuotes, pickReplyOption, quoteLaneIds, recordPartnerReply, reviseRequests, startSourcing, SourcingError, closeSourcing,
  type ReplyDeps, type ReplyInput,
} from '../src/service/index.ts';
import { addPlaces, appDb, cleanup, CUSTOMER_STRINGS, FakeStore, fakeScanner, markSent, mkPartner, mkRfq, NOW, quoteRead, readerReturning, route, totalFor, withTenant, world, type World } from './service-kit.ts';

const worlds: string[] = [];
beforeAll(addPlaces);
afterAll(() => cleanup(worlds));
const as = <T>(w: World, fn: Parameters<typeof withTenant<T>>[2]) => withTenant(appDb(), w.t, fn);
type Tx = Parameters<Parameters<typeof withTenant<unknown>>[2]>[0];
const actor = (w: World) => `user:${w.user}`;

/** A two-lane RFQ: lane 1 FCL Shanghai to Jebel Ali (2 x 40HC), lane 2 FTL Jebel Ali to Doha (1 truck). */
async function twoLanes(tx: Tx, w: World) {
  const rfq = await mkRfq(tx, w, 'FCL', { lane: { destText: 'Jebel Ali', destLocode: 'AEJEA' } });
  const l2 = await addSecondLane(tx, 'user:test', rfq.id, { mode: 'FTL', originText: 'Jebel Ali', originLocode: 'AEJEA', destText: 'Doha', destLocode: 'QADOH', equipment: { trucks: 1 } });
  const lane1 = (await tx.query(`SELECT id FROM rfq_lane WHERE rfq_id = $1 AND seq = 1`, [rfq.id])).rows[0]!.id as string;
  return { rfq, lane1, lane2: l2.laneId };
}
const ROUTES = { sea: route('CN', 'AE', 'FCL'), road: route('AE', 'QA', 'FTL') };
const input = (rfqId: string, partnerId: string, o: Partial<ReplyInput> = {}): ReplyInput => ({ rfqId, partnerId, from: null, subject: 'Re: rate', body: 'USD 1850 per 40HC, 28 days.', messageId: `<${Math.random()}@x>`, receivedAt: NOW, attachments: [], ...o });
const deps = (read: PartnerReplyRead | (() => PartnerReplyRead)): ReplyDeps => ({ readReply: readerReturning(read), store: new FakeStore(), scanner: fakeScanner, totalFor, reader: null, now: new Date(NOW.getTime() + 3_600_000) });
const ambiguous = (): PartnerReplyRead => ({
  kind: 'options', read_by: 'rules', reason: 'ambiguous_figure', why: 'two readings',
  options: [{ currency: 'USD', unit_amount: 3.7, unit: 'per_container', label: '3.700' }, { currency: 'USD', unit_amount: 3700, unit: 'per_container', label: '3,700' }],
} as PartnerReplyRead);

describe('one request per partner per RFQ, across two lanes', () => {
  it('a partner matched to BOTH lanes gets ONE request listing both (en); a partner matched to lane 2 only gets lane 2 only; nothing of the customer; nothing sent', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const { rfq, lane1, lane2 } = await twoLanes(tx, w);
      const both = await mkPartner(tx, { name: 'Both Ways Logistics', language: 'en', routes: [ROUTES.sea, ROUTES.road] });
      const roadOnly = await mkPartner(tx, { name: 'Road Only Haulage', language: 'en', routes: [ROUTES.road] });
      const res = await startSourcing(tx, actor(w), rfq.id, { now: NOW });
      expect(res.drafted).toHaveLength(2);
      expect(res.matchByLane).toHaveLength(2);
      const rows = (await tx.query(`SELECT * FROM rfq_message WHERE rfq_id = $1 AND kind = 'partner_request' ORDER BY created_at, id`, [rfq.id])).rows;
      expect(rows).toHaveLength(2);
      const mBoth = rows.find((r) => r.partner_id === both)!, mRoad = rows.find((r) => r.partner_id === roadOnly)!;
      expect(mBoth.lane_ids).toEqual([lane1, lane2]);
      expect(mBoth.status).toBe('draft');
      expect(mBoth.body).toContain('Lane 1: Shanghai (CNSGH) to Jebel Ali (AEJEA) by sea, 2 x 40HC');
      expect(mBoth.body).toContain('Lane 2: Jebel Ali (AEJEA) to Doha (QADOH) by road, 1 truck');
      expect(mBoth.body).toMatch(/a rate per lane, or a through rate for both lanes \(say which\)/);
      expect(mBoth.body).toMatch(/covers delivery to Doha \(QADOH\)/);
      expect(mRoad.lane_ids).toEqual([lane2]);
      expect(mRoad.lane_id).toBe(lane2);
      expect(mRoad.body).not.toContain('Lane 1');
      expect(mRoad.body).toContain('QADOH');
      expect(mRoad.body).not.toContain('CNSGH');
      for (const r of rows) for (const s of CUSTOMER_STRINGS) expect(`${r.subject}\n${r.body}`.toLowerCase(), s).not.toContain(s.toLowerCase());
      // asked again: nobody is asked twice
      const again = await startSourcing(tx, actor(w), rfq.id, { now: NOW });
      expect(again.drafted).toHaveLength(0);
      expect(again.alreadyDrafted).toHaveLength(2);
    });
  });

  it('the Arabic partner gets the Arabic two-lane request', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const { rfq } = await twoLanes(tx, w);
      await mkPartner(tx, { name: 'شركة الخليج', language: 'ar', routes: [ROUTES.sea, ROUTES.road] });
      const res = await startSourcing(tx, actor(w), rfq.id, { now: NOW });
      const m = (await tx.query(`SELECT body, language FROM rfq_message WHERE id = $1`, [res.drafted[0]!.messageId])).rows[0]!;
      expect(m.language).toBe('ar');
      expect(m.body).toContain('المسار 1');
      expect(m.body).toContain('المسار 2');
      expect(m.body).toContain('شاحنة واحدة');
      for (const s of CUSTOMER_STRINGS) expect(m.body.toLowerCase(), s).not.toContain(s.toLowerCase());
    });
  });

  it('a one-lane RFQ: one request, lane_ids [lane], no lane numbering', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      await mkPartner(tx, { routes: [route('CN', 'QA', 'FCL')] });
      const res = await startSourcing(tx, actor(w), rfq.id, { now: NOW });
      const lane = (await tx.query(`SELECT id FROM rfq_lane WHERE rfq_id = $1`, [rfq.id])).rows[0]!.id;
      const m = (await tx.query(`SELECT lane_ids, lane_id, body FROM rfq_message WHERE id = $1`, [res.drafted[0]!.messageId])).rows[0]!;
      expect(m.lane_ids).toEqual([lane]);
      expect(m.lane_id).toBe(lane);
      expect(m.body).not.toContain('Lane 1');
    });
  });

  it('reviseRequests: unsent drafts are superseded and drafted again for the changed lane set; a request already sent stays and is listed; nothing is sent', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL', { lane: { destText: 'Jebel Ali', destLocode: 'AEJEA' } });
      const sentP = await mkPartner(tx, { name: 'Sent Already', routes: [ROUTES.sea] });
      const draftP = await mkPartner(tx, { name: 'Draft Only', routes: [ROUTES.sea, ROUTES.road] });
      const one = await startSourcing(tx, actor(w), rfq.id, { now: NOW });
      expect(one.drafted).toHaveLength(2);
      await markSent(tx, one.drafted.find((d) => d.partnerId === sentP)!.messageId, NOW);
      const { lane2 } = await (async () => ({ lane2: (await addSecondLane(tx, 'user:test', rfq.id, { mode: 'FTL', originText: 'Jebel Ali', originLocode: 'AEJEA', destText: 'Doha', destLocode: 'QADOH', equipment: { trucks: 1 } })).laneId }))();
      const lane1 = (await tx.query(`SELECT id FROM rfq_lane WHERE rfq_id = $1 AND seq = 1`, [rfq.id])).rows[0]!.id as string;
      const r = await reviseRequests(tx, actor(w), rfq.id, { now: NOW });
      expect(r.superseded.map((x) => x.partnerName)).toEqual(['Draft Only']);
      expect(r.drafted).toHaveLength(1);
      expect(r.drafted[0]).toMatchObject({ partnerId: draftP, laneIds: [lane1, lane2] });
      expect(r.alreadyAskedAboutOldLanes).toMatchObject([{ partnerId: sentP, partnerName: 'Sent Already', laneIds: [lane1] }]);
      const st = (await tx.query(`SELECT partner_id, status FROM rfq_message WHERE rfq_id = $1 AND kind = 'partner_request' ORDER BY created_at, id`, [rfq.id])).rows;
      expect(st.filter((x) => x.status === 'sent')).toHaveLength(1);
      expect(st.filter((x) => x.status === 'superseded')).toHaveLength(1);
      expect(st.filter((x) => x.status === 'draft')).toHaveLength(1);
      expect(st.some((x) => x.status === 'sending')).toBe(false);
      // an RFQ with no partner request: nothing happens
      const bare = await mkRfq(tx, w, 'FCL');
      expect(await reviseRequests(tx, actor(w), bare.id)).toEqual({ superseded: [], drafted: [], alreadyAskedAboutOldLanes: [] });
    });
  });
});

describe('replies on two lanes', () => {
  async function asked(tx: Tx, w: World, partnerRoutes = [ROUTES.sea, ROUTES.road]) {
    const t = await twoLanes(tx, w);
    const partner = await mkPartner(tx, { name: 'Both Ways', routes: partnerRoutes });
    const { drafted } = await startSourcing(tx, actor(w), t.rfq.id, { now: NOW });
    await markSent(tx, drafted[0]!.messageId, NOW);
    return { ...t, partner, requestId: drafted[0]!.messageId };
  }

  it('a reply to a request that listed ONE lane stores that lane; the helper returns it', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await asked(tx, w, [ROUTES.road]);
      const r = await recordPartnerReply(tx, input(s.rfq.id, s.partner), deps(quoteRead({ unit: 'per_truck', unit_amount: 900 })));
      expect(r).toMatchObject({ outcome: 'quote', needsLane: false });
      const q = (await tx.query(`SELECT lane_id, lane_ids, needs_lane FROM partner_quote WHERE id = $1`, [r.quoteId])).rows[0]!;
      expect(q).toMatchObject({ lane_id: s.lane2, lane_ids: [s.lane2], needs_lane: false });
      expect(quoteLaneIds(q, [s.lane1, s.lane2])).toEqual([s.lane2]);
    });
  });

  it('a reply to a two-lane request is a quote that NEEDS a lane: needs_lane, no lane, [] from the helper, an alert, and it does not count for closing sourcing', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await asked(tx, w);
      const r = await recordPartnerReply(tx, input(s.rfq.id, s.partner), deps(quoteRead()));
      expect(r).toMatchObject({ outcome: 'quote', needsLane: true });
      const q = (await tx.query(`SELECT lane_id, lane_ids, needs_lane, status FROM partner_quote WHERE id = $1`, [r.quoteId])).rows[0]!;
      expect(q).toMatchObject({ lane_id: null, lane_ids: null, needs_lane: true, status: 'received' });
      expect(quoteLaneIds(q, [s.lane1, s.lane2])).toEqual([]);
      // the selection compare uses: received quotes that are not waiting for a lane
      const forCompare = (await tx.query(`SELECT id FROM partner_quote WHERE rfq_id = $1 AND status = 'received' AND NOT needs_lane`, [s.rfq.id])).rows;
      expect(forCompare).toHaveLength(0);
      const alert = (await tx.query(`SELECT kind, text FROM alert WHERE rfq_id = $1 AND kind = 'review_open'`, [s.rfq.id])).rows;
      expect(alert).toHaveLength(1);
      expect(alert[0]!.text).toMatch(/which lane/);
      await expect(closeSourcing(tx, actor(w), s.rfq.id, { now: NOW })).rejects.toMatchObject({ code: 'not_ready' });
      const v = (await listQuotes(tx, s.rfq.id))[0]!;
      expect(v).toMatchObject({ needs_lane: true, lane_ids: null });
    });
  });

  it('assignQuoteLanes: one lane, or both (a through quote); it leaves the waiting state, recomputes the total, replaces the partner\'s earlier quote for the same lanes; a second assignment is refused', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await asked(tx, w);
      const r1 = await recordPartnerReply(tx, input(s.rfq.id, s.partner), deps(quoteRead()));
      const a1 = await assignQuoteLanes(tx, actor(w), r1.quoteId!, [s.lane1], { totalFor, rfqId: s.rfq.id });
      expect(a1).toMatchObject({ laneIds: [s.lane1], total: 3700 });
      expect((await tx.query(`SELECT lane_id, lane_ids, needs_lane FROM partner_quote WHERE id = $1`, [r1.quoteId])).rows[0]).toMatchObject({ lane_id: s.lane1, lane_ids: [s.lane1], needs_lane: false });
      await expect(assignQuoteLanes(tx, actor(w), r1.quoteId!, [s.lane2], { totalFor })).rejects.toMatchObject({ code: 'conflict' });
      // a new reply for the same lane replaces the first
      const r2 = await recordPartnerReply(tx, input(s.rfq.id, s.partner), deps(quoteRead({ unit_amount: 1700 })));
      await assignQuoteLanes(tx, actor(w), r2.quoteId!, [s.lane1], { totalFor });
      expect((await tx.query(`SELECT status FROM partner_quote WHERE id = $1`, [r1.quoteId])).rows[0]!.status).toBe('superseded');
      // a through quote: both lanes, in lane order whatever the order given
      const r3 = await recordPartnerReply(tx, input(s.rfq.id, s.partner), deps(quoteRead({ unit: 'lump_sum', unit_amount: 5200 })));
      const a3 = await assignQuoteLanes(tx, actor(w), r3.quoteId!, [s.lane2, s.lane1], { totalFor });
      expect(a3.laneIds).toEqual([s.lane1, s.lane2]);
      const q3 = (await tx.query(`SELECT lane_id, lane_ids, needs_lane FROM partner_quote WHERE id = $1`, [r3.quoteId])).rows[0]!;
      expect(q3).toMatchObject({ lane_id: null, lane_ids: [s.lane1, s.lane2], needs_lane: false });
      expect(quoteLaneIds(q3, [s.lane1, s.lane2])).toEqual([s.lane1, s.lane2]);
      expect((await tx.query(`SELECT status FROM partner_quote WHERE id = $1`, [r2.quoteId])).rows[0]!.status).toBe('received');   // different lane set: it stays
      // a lane that is not the RFQ's is refused
      const r4 = await recordPartnerReply(tx, input(s.rfq.id, s.partner), deps(quoteRead()));
      await expect(assignQuoteLanes(tx, actor(w), r4.quoteId!, ['00000000-0000-4000-8000-000000000000'], { totalFor })).rejects.toBeInstanceOf(SourcingError);
      await expect(assignQuoteLanes(tx, actor(w), r4.quoteId!, [], { totalFor })).rejects.toMatchObject({ code: 'invalid' });
    });
  });

  it('options on a two-lane request: picking needs the lane ids, then the quote carries them', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await asked(tx, w);
      const r = await recordPartnerReply(tx, input(s.rfq.id, s.partner), deps(ambiguous));
      expect(r.outcome).toBe('options');
      await expect(pickReplyOption(tx, actor(w), r.replyId, 1, { totalFor, rfqId: s.rfq.id })).rejects.toMatchObject({ code: 'invalid' });
      const p = await pickReplyOption(tx, actor(w), r.replyId, 1, { totalFor, rfqId: s.rfq.id, laneIds: [s.lane1] });
      expect(p.total).toBe(7400);
      expect((await tx.query(`SELECT lane_ids, needs_lane FROM partner_quote WHERE id = $1`, [p.quoteId])).rows[0]).toMatchObject({ lane_ids: [s.lane1], needs_lane: false });
    });
  });

  it('hand entry on a two-lane RFQ needs the lane ids (or a one-lane request); it stores them', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await asked(tx, w);
      const fields = { currency: 'USD', unit_amount: 950, unit: 'per_truck' as const };
      await expect(enterQuoteByHand(tx, actor(w), s.rfq.id, s.partner, fields, { totalFor })).rejects.toMatchObject({ code: 'invalid' });
      const e = await enterQuoteByHand(tx, actor(w), s.rfq.id, s.partner, { ...fields, laneIds: [s.lane2] }, { totalFor });
      expect(e.total).toBe(950);
      expect((await tx.query(`SELECT lane_id, lane_ids, needs_lane, source FROM partner_quote WHERE id = $1`, [e.quoteId])).rows[0]).toMatchObject({ lane_id: s.lane2, lane_ids: [s.lane2], needs_lane: false, source: 'hand' });
    });
  });

  it('correctQuote can change the lanes (and recomputes the total)', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await asked(tx, w);
      const e = await enterQuoteByHand(tx, actor(w), s.rfq.id, s.partner, { currency: 'USD', unit_amount: 900, unit: 'per_truck', laneIds: [s.lane2] }, { totalFor });
      const c = await correctQuote(tx, actor(w), e.quoteId, { laneIds: [s.lane1, s.lane2] }, { totalFor });
      expect(c.changed).toContain('lane_ids');
      expect((await tx.query(`SELECT lane_id, lane_ids FROM partner_quote WHERE id = $1`, [e.quoteId])).rows[0]).toMatchObject({ lane_id: null, lane_ids: [s.lane1, s.lane2] });
      const tl = (await tx.query(`SELECT data FROM timeline_event WHERE rfq_id = $1 AND kind = 'quote.corrected'`, [s.rfq.id])).rows;
      expect(tl[0]!.data.now.lane_ids).toEqual([s.lane1, s.lane2]);
    });
  });

  it('a reply pasted with the lane(s) named stores them at once (no waiting)', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const s = await asked(tx, w);
      const r = await recordPartnerReply(tx, input(s.rfq.id, s.partner, { laneIds: [s.lane2] }), deps(quoteRead({ unit: 'per_truck', unit_amount: 900 })));
      expect(r.needsLane).toBe(false);
      expect((await tx.query(`SELECT lane_ids, needs_lane FROM partner_quote WHERE id = $1`, [r.quoteId])).rows[0]).toMatchObject({ lane_ids: [s.lane2], needs_lane: false });
    });
  });

  it('a one-lane RFQ asks nothing: the quote gets its only lane, hand entry needs no lane ids', async () => {
    const w = await world(worlds);
    await as(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      const partner = await mkPartner(tx, { routes: [route('CN', 'QA')] });
      const { drafted } = await startSourcing(tx, actor(w), rfq.id, { now: NOW });
      await markSent(tx, drafted[0]!.messageId, NOW);
      const lane = (await tx.query(`SELECT id FROM rfq_lane WHERE rfq_id = $1`, [rfq.id])).rows[0]!.id as string;
      const r = await recordPartnerReply(tx, input(rfq.id, partner), deps(quoteRead()));
      expect(r.needsLane).toBe(false);
      expect((await tx.query(`SELECT lane_ids, needs_lane FROM partner_quote WHERE id = $1`, [r.quoteId])).rows[0]).toMatchObject({ lane_ids: [lane], needs_lane: false });
      const e = await enterQuoteByHand(tx, actor(w), rfq.id, partner, { currency: 'USD', unit_amount: 1000, unit: 'per_container' }, { totalFor });
      expect((await tx.query(`SELECT lane_ids FROM partner_quote WHERE id = $1`, [e.quoteId])).rows[0]!.lane_ids).toEqual([lane]);
    });
  });

  it('another company never sees or touches these quotes', async () => {
    const w = await world(worlds), other = await world(worlds, 'Other Forwarding');
    let quoteId = '', rfqId = '';
    await as(w, async (tx) => {
      const s = await asked(tx, w);
      quoteId = (await recordPartnerReply(tx, input(s.rfq.id, s.partner), deps(quoteRead()))).quoteId!;
      rfqId = s.rfq.id;
    });
    await as(other, async (tx) => {
      expect((await tx.query(`SELECT 1 FROM partner_quote WHERE id = $1`, [quoteId])).rowCount).toBe(0);
      await expect(assignQuoteLanes(tx, actor(other), quoteId, ['00000000-0000-4000-8000-000000000000'], { totalFor })).rejects.toMatchObject({ code: 'not_found' });
      expect((await reviseRequests(tx, actor(other), rfqId).catch((e) => e))).toBeInstanceOf(SourcingError);
    });
  });
});

describe('quoteLaneIds (pure)', () => {
  const L = ['a', 'b'];
  it('lane_ids win, in lane order; a quote that needs a lane prices none; the only lane of a one-lane RFQ is the default', () => {
    expect(quoteLaneIds({ lane_ids: ['b', 'a'] }, L)).toEqual(['a', 'b']);
    expect(quoteLaneIds({ lane_ids: ['b'] }, L)).toEqual(['b']);
    expect(quoteLaneIds({ lane_ids: null, needs_lane: true }, L)).toEqual([]);
    expect(quoteLaneIds({ lane_id: 'a' }, L)).toEqual(['a']);
    expect(quoteLaneIds({}, ['only'])).toEqual(['only']);
    expect(quoteLaneIds({ lane_ids: null, lane_id: null }, L)).toEqual([]);
  });
});
