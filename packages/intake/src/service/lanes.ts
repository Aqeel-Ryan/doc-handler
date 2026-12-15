import { createHash } from 'node:crypto';
import type { Tx } from '@spot/db';
import { addTimeline, aliasNorm, audit, endConfirmation, invalidateFor, laneReviewText, loadPortResolver, noteAppliedEdit, plainPlaceName, portModeOfLane, quotationStands, recordReview, rememberConfirmation } from '@spot/kernel';
import type { Mode } from './rfq.ts';

/**
 * The lanes of an RFQ. An RFQ starts with ONE lane and MARSA never splits it: a second lane exists only because a person added it (by hand, after a review or on their own).
 * Two lanes at most through this service (the data model allows more). Lanes JOIN: lane 1's destination is lane 2's origin (the same confirmed place). Any two modes combine.
 * Everything here refuses once a quotation was SENT (or accepted): the lanes are what the customer was quoted.
 */
export type LaneErrorCode = 'not_found' | 'quotation_sent' | 'closed' | 'limit' | 'not_joined' | 'join_next' | 'invalid' | 'place' | 'no_second_lane' | 'review_state';
export class LaneError extends Error {
  constructor(readonly code: LaneErrorCode, message: string, readonly extra: Record<string, unknown> = {}) { super(message); }
}

export const MAX_LANES_ON_SCREEN = 2;
const MODES: Mode[] = ['FCL', 'LCL', 'AIR', 'FTL', 'LTL'];
const SENT_MESSAGE = 'A quotation was already sent for this RFQ, so its lanes can no longer be changed. Replace the quotation instead.';

export interface LaneInput { mode: Mode; originText?: string | null; originLocode?: string | null; destText?: string | null; destLocode?: string | null; equipment?: Record<string, unknown> }
export interface LaneRow { id: string; seq: number; mode: Mode; originText: string | null; originLocode: string | null; destText: string | null; destLocode: string | null; equipment: Record<string, unknown> }

const rowOf = (l: Record<string, any>): LaneRow => ({ id: l.id, seq: Number(l.seq), mode: l.mode, originText: l.origin_text, originLocode: l.origin_locode, destText: l.dest_text, destLocode: l.dest_locode, equipment: l.equipment ?? {} });

/** A quotation that went out stands and locks the lanes (kernel quotationStands): not while a revision is open (decision 53). */
export const quotationSent = quotationStands;

/** The RFQ, locked, with its lanes; refuses a missing or closed RFQ and one whose quotation was sent. */
async function open(tx: Tx, rfqId: string): Promise<LaneRow[]> {
  const r = (await tx.query(`SELECT status FROM rfq WHERE id = $1 FOR UPDATE`, [rfqId])).rows[0];
  if (!r) throw new LaneError('not_found', 'That RFQ could not be found.');
  if (r.status !== 'open' && r.status !== 'paused') throw new LaneError('closed', 'This RFQ is closed, so its lanes cannot be changed.');
  if (await quotationSent(tx, rfqId)) throw new LaneError('quotation_sent', SENT_MESSAGE);
  return (await tx.query(`SELECT * FROM rfq_lane WHERE rfq_id = $1 ORDER BY seq`, [rfqId])).rows.map(rowOf);
}

export async function lanesOf(tx: Tx, rfqId: string): Promise<LaneRow[]> {
  return (await tx.query(`SELECT * FROM rfq_lane WHERE rfq_id = $1 ORDER BY seq`, [rfqId])).rows.map(rowOf);
}

/** A place a person typed: a confirmed code stands (it must be in the UN/LOCODE table); words alone go through the resolver, and only a SURE match (not an assumed one) becomes a code. Otherwise the words are kept, unconfirmed. */
async function settlePlace(tx: Tx, resolver: Awaited<ReturnType<typeof loadPortResolver>>, mode: Mode, text: string | null | undefined, code: string | null | undefined): Promise<{ text: string | null; locode: string | null }> {
  const t = (text ?? '').trim() || null;
  const c = (code ?? '').trim().toUpperCase() || null;
  if (c) {
    const known = (await tx.query(`SELECT name, name_ascii FROM ref_unlocode WHERE code = $1`, [c])).rows[0];
    if (!known) throw new LaneError('place', 'That is not a place in the UN/LOCODE table.', { code: c });
    return { text: t ?? plainPlaceName(known.name as string), locode: c };
  }
  if (!t) return { text: null, locode: null };
  const x = resolver.resolve(t, null, portModeOfLane(mode));
  return { text: t, locode: x.status === 'known' && !x.assumed ? x.code : null };
}

const placeName = async (tx: Tx, code: string | null, text: string | null) => { if (!code) return text ?? ''; const r = (await tx.query(`SELECT name, name_ascii FROM ref_unlocode WHERE code = $1`, [code])).rows[0]; return r ? plainPlaceName(r.name as string) : code; };

function checkEquipment(mode: Mode, equipment: unknown): Record<string, unknown> {
  if (equipment === undefined || equipment === null) return {};
  if (typeof equipment !== 'object' || Array.isArray(equipment)) throw new LaneError('invalid', 'The equipment must be a set of named values.');
  for (const [k, v] of Object.entries(equipment as Record<string, unknown>)) {
    if (typeof v === 'number' && (!Number.isFinite(v) || v < 0)) throw new LaneError('invalid', 'Every equipment value must be a number of zero or more, or words.', { field: k });
    if (typeof v !== 'number' && typeof v !== 'string') throw new LaneError('invalid', 'Every equipment value must be a number of zero or more, or words.', { field: k });
  }
  void mode;
  return equipment as Record<string, unknown>;
}

/**
 * A lane changed: partner prices were asked for or received for the old lanes, so the comparison is stale. The current comparison rows become superseded, the chosen option is cleared (they are rebuilt by a new
 * comparison), a draft quotation made from it is withdrawn, and the RFQ goes back to 'sourcing'. A new RFQ with nothing asked yet is left alone.
 */
export async function lanesChanged(tx: Tx, rfqId: string): Promise<{ reset: boolean }> {
  const had = (await tx.query(
    `SELECT (SELECT count(*) FROM rfq_message WHERE rfq_id = $1 AND kind = 'partner_request' AND status IN ('sending', 'sent'))::int AS asked,
            (SELECT count(*) FROM partner_quote WHERE rfq_id = $1 AND status IN ('received', 'selected'))::int AS quotes,
            (SELECT count(*) FROM quote_option WHERE rfq_id = $1 AND status = 'current')::int AS options,
            (SELECT stage FROM rfq WHERE id = $1) AS stage, (SELECT chosen_option_id FROM rfq WHERE id = $1) AS chosen`, [rfqId])).rows[0];
  if (!had.asked && !had.quotes && !had.options && !had.chosen && had.stage !== 'compare' && had.stage !== 'quote') return { reset: false };
  await tx.query(`UPDATE quote_option SET status = 'superseded' WHERE rfq_id = $1 AND status = 'current'`, [rfqId]);
  await tx.query(`UPDATE customer_quote SET status = 'withdrawn' WHERE rfq_id = $1 AND status = 'draft'`, [rfqId]);
  await tx.query(`UPDATE rfq SET chosen_option_id = NULL, chosen_ack = NULL, stage = CASE WHEN stage IN ('compare', 'quote') THEN 'sourcing' ELSE stage END, updated_at = now() WHERE id = $1`, [rfqId]);
  return { reset: true };
}

export interface AddLaneInput extends LaneInput {
  /** The new lane starts somewhere other than where lane 1 ends (a place a rate stopped at): lane 1's destination becomes that place too, so the two JOIN. Needs a confirmed place. */
  alsoUpdateFirst?: boolean;
}

/** A person adds the second lane. Seq 2; it must join lane 1; two lanes at most; refused after a quotation was sent. */
export async function addSecondLane(tx: Tx, actor: string, rfqId: string, i: AddLaneInput): Promise<{ laneId: string; seq: number; firstLaneChanged: boolean }> {
  const lanes = await open(tx, rfqId);
  if (!lanes.length) throw new LaneError('invalid', 'This RFQ has no first lane yet.');
  if (lanes.length >= MAX_LANES_ON_SCREEN) throw new LaneError('limit', 'An RFQ has two lanes at most.');
  if (!MODES.includes(i.mode)) throw new LaneError('invalid', 'Choose the mode of the second lane.', { field: 'mode' });
  const equipment = checkEquipment(i.mode, i.equipment);
  const resolver = await loadPortResolver(tx, { rfqId });
  const from = await settlePlace(tx, resolver, i.mode, i.originText, i.originLocode);
  const to = await settlePlace(tx, resolver, i.mode, i.destText, i.destLocode);
  if (!from.text) throw new LaneError('invalid', 'Say where the second lane starts.', { field: 'origin' });
  if (!to.text) throw new LaneError('invalid', 'Say where the second lane ends.', { field: 'destination' });
  const first = lanes[0]!;
  let firstLaneChanged = false;
  if (first.destLocode && from.locode && first.destLocode !== from.locode) {
    if (!i.alsoUpdateFirst) {
      throw new LaneError('not_joined', 'The lanes must join: lane 2 must start where lane 1 ends. To start it somewhere else, change where lane 1 ends too.', { lane1Ends: first.destLocode, lane2Starts: from.locode });
    }
    await tx.query(`UPDATE rfq_lane SET dest_text = $2, dest_locode = $3 WHERE id = $1`, [first.id, from.text, from.locode]);
    firstLaneChanged = true;
  } else if (!first.destLocode && i.alsoUpdateFirst && from.locode) {
    await tx.query(`UPDATE rfq_lane SET dest_text = $2, dest_locode = $3 WHERE id = $1`, [first.id, from.text, from.locode]);
    firstLaneChanged = true;
  }
  const row = (await tx.query(
    `INSERT INTO rfq_lane (tenant_id, rfq_id, seq, mode, origin_locode, origin_text, dest_locode, dest_text, equipment, added_by) VALUES (app_current_tenant(), $1, 2, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [rfqId, i.mode, from.locode, from.text, to.locode, to.text, JSON.stringify(equipment), actor])).rows[0];
  const reset = await lanesChanged(tx, rfqId);
  await invalidateFor(tx, rfqId, ['mode', 'origin', 'destination'], actor, 'edit');   // the lanes the earlier answers rested on are not these lanes
  const data = { seq: 2, mode: i.mode, from: from.locode ?? from.text, to: to.locode ?? to.text, first_lane_changed: firstLaneChanged, comparison_reset: reset.reset };
  await addTimeline(tx, { rfqId, actor, kind: 'lane.added', data });
  await audit(tx, { actor, action: 'lane.added', entity: 'rfq', entityId: rfqId, data });
  return { laneId: row.id as string, seq: 2, firstLaneChanged };
}

/** A person removes the second lane (never the first). Quotes that priced it are marked superseded, its unsent partner drafts are withdrawn, and the chosen option and the comparison are cleared (a new comparison is needed). */
export async function removeSecondLane(tx: Tx, actor: string, rfqId: string): Promise<{ quotesSuperseded: number; draftsWithdrawn: number }> {
  const lanes = await open(tx, rfqId);
  const second = lanes.find((l) => l.seq === 2);
  if (!second) throw new LaneError('no_second_lane', 'This RFQ has no second lane to remove.');
  // a lane Spot made from the customer's words was a split of one journey: taking it away puts lane 1 back to where the whole journey ends (nobody has to retype it)
  const madeBySpot = (await tx.query(`SELECT added_by FROM rfq_lane WHERE id = $1`, [second.id])).rows[0]?.added_by === 'system:spot';
  if (madeBySpot && (second.destLocode || second.destText)) await tx.query(`UPDATE rfq_lane SET dest_text = $2, dest_locode = $3 WHERE rfq_id = $1 AND seq = 1`, [rfqId, second.destText, second.destLocode]);
  // before the row goes: a quote's lane link would otherwise be set to null and read as the first lane's
  const q = await tx.query(`UPDATE partner_quote SET status = 'superseded' WHERE lane_id = $1 AND status IN ('received', 'selected') RETURNING id`, [second.id]);
  const d = await tx.query(`UPDATE rfq_message SET status = 'cancelled', updated_at = now() WHERE lane_id = $1 AND kind = 'partner_request' AND status = 'draft' RETURNING id`, [second.id]);
  await tx.query(`DELETE FROM rfq_lane WHERE id = $1`, [second.id]);
  const reset = await lanesChanged(tx, rfqId);
  await invalidateFor(tx, rfqId, ['mode', 'origin', 'destination'], actor, 'edit');
  const data = { seq: 2, quotes_superseded: q.rowCount ?? 0, drafts_withdrawn: d.rowCount ?? 0, comparison_reset: reset.reset };
  await addTimeline(tx, { rfqId, actor, kind: 'lane.removed', data });
  await audit(tx, { actor, action: 'lane.removed', entity: 'rfq', entityId: rfqId, data });
  return { quotesSuperseded: q.rowCount ?? 0, draftsWithdrawn: d.rowCount ?? 0 };
}

export interface LanePatch { mode?: Mode; originText?: string | null; originLocode?: string | null; destText?: string | null; destLocode?: string | null; equipment?: Record<string, unknown> }

/**
 * Edits one lane (by seq). The join rule holds: changing lane 1's destination while lane 2 starts somewhere else is refused (422 `join_next`) unless `alsoUpdateNext` is true, which moves lane 2's
 * origin to the same place. Lane 2's origin cannot be changed away from lane 1's destination (change lane 1's destination instead). A field left out (undefined) is not touched.
 */
export async function updateLane(tx: Tx, actor: string, rfqId: string, seq: number, p: LanePatch, o: { alsoUpdateNext?: boolean } = {}): Promise<{ changed: string[] }> {
  const lanes = await open(tx, rfqId);
  const cur = lanes.find((l) => l.seq === seq);
  if (!cur) throw new LaneError('not_found', 'That lane could not be found.');
  if (p.mode !== undefined && !MODES.includes(p.mode)) throw new LaneError('invalid', 'Choose a mode.', { field: 'mode' });
  const mode = p.mode ?? cur.mode;
  const resolver = await loadPortResolver(tx, { rfqId });
  const next: LaneRow = { ...cur, mode };
  if (p.equipment !== undefined) next.equipment = checkEquipment(mode, p.equipment);
  const side = async (curText: string | null, curCode: string | null, t: string | null | undefined, c: string | null | undefined) => {
    if (t === undefined && c === undefined) return { text: curText, locode: curCode };
    const text = t === undefined ? curText : t?.trim() || null;
    if (c !== undefined) return c ? settlePlace(tx, resolver, mode, text, c) : { text, locode: null };
    if (text === curText) return { text, locode: curCode };
    return settlePlace(tx, resolver, mode, text, null);   // new words with no code: only a sure match becomes a code
  };
  const o1 = await side(cur.originText, cur.originLocode, p.originText, p.originLocode);
  const d1 = await side(cur.destText, cur.destLocode, p.destText, p.destLocode);
  next.originText = o1.text; next.originLocode = o1.locode; next.destText = d1.text; next.destLocode = d1.locode;
  const other = lanes.find((l) => l.seq === (seq === 1 ? 2 : 1));
  let cascade = false;
  if (other && seq === 1 && other.originLocode && next.destLocode && other.originLocode !== next.destLocode) {
    if (!o.alsoUpdateNext) throw new LaneError('join_next', "Lane 2 starts where lane 1 ends. Change where lane 2 starts too (the lanes must join), or leave lane 1's destination as it is.", { lane2Starts: other.originLocode, lane1Ends: next.destLocode });
    cascade = true;
  } else if (other && seq === 1 && o.alsoUpdateNext && (p.destText !== undefined || p.destLocode !== undefined) && other.originLocode !== next.destLocode) cascade = true;
  if (other && seq === 2 && other.destLocode && next.originLocode && other.destLocode !== next.originLocode) {
    throw new LaneError('not_joined', 'The lanes must join: lane 2 starts where lane 1 ends. Change where lane 1 ends to move the join.', { lane1Ends: other.destLocode, lane2Starts: next.originLocode });
  }
  const changed: string[] = [];
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  if (next.mode !== cur.mode) changed.push('mode');
  if (next.originText !== cur.originText || next.originLocode !== cur.originLocode) changed.push('origin');
  if (next.destText !== cur.destText || next.destLocode !== cur.destLocode) changed.push('destination');
  if (!same(next.equipment, cur.equipment)) changed.push('equipment');
  if (!changed.length && !cascade) return { changed };
  await tx.query(`UPDATE rfq_lane SET mode = $2, origin_text = $3, origin_locode = $4, dest_text = $5, dest_locode = $6, equipment = $7 WHERE id = $1`, [cur.id, next.mode, next.originText, next.originLocode, next.destText, next.destLocode, JSON.stringify(next.equipment)]);
  if (cascade && other) {
    await tx.query(`UPDATE rfq_lane SET origin_text = $2, origin_locode = $3 WHERE id = $1`, [other.id, next.destText, next.destLocode]);
    changed.push('next_lane_origin');
  }
  // editing, on the RFQ, a value that a recommendation put there (a place with the same words, another place; the container type) corrects what was learned (decision 46)
  for (const [sd, was, now] of [['origin', cur.originLocode, next.originLocode], ['dest', cur.destLocode, next.destLocode]] as const) {
    const wasText = sd === 'origin' ? cur.originText : cur.destText, nowText = sd === 'origin' ? next.originText : next.destText;
    if (was && now && was !== now && wasText && nowText && aliasNorm(wasText) === aliasNorm(nowText)) await noteAppliedEdit(tx, { actor, rfqId, target: `lane${seq}.${sd}`, value: now });
  }
  const ct = (e: Record<string, unknown>) => (typeof e.containerType === 'string' ? e.containerType : typeof e.container_type === 'string' ? e.container_type : null);
  if (seq === 1 && ct(next.equipment) && ct(next.equipment) !== ct(cur.equipment)) await noteAppliedEdit(tx, { actor, rfqId, target: 'image.container_type', value: ct(next.equipment) });
  const reset = await lanesChanged(tx, rfqId);
  await invalidateFor(tx, rfqId, [...changed.filter((c) => c !== 'next_lane_origin'), ...(cascade ? ['origin'] : [])], actor, 'edit');   // what a changed fact decided stops carrying (decision 43: "or the fact is edited")
  const data = { seq, fields: changed, comparison_reset: reset.reset };
  await addTimeline(tx, { rfqId, actor, kind: 'lane.edited', data });
  await audit(tx, { actor, action: 'lane.edited', entity: 'rfq', entityId: rfqId, data });
  return { changed };
}

// ───────────────────────── the second-lane review ─────────────────────────

export interface ReviewView {
  id: string; kind: 'price_stops_short' | 'customer_named_second_leg'; state: 'open' | 'answered'; answer: 'one_lane_enough' | 'add_lane' | null;
  evidence: string | null; stopsAt: { locode: string; name: string } | null;
  quote: { id: string; partnerName: string | null; status: string } | null;
  answeredBy: string | null; answeredByName: string | null; answeredAt: string | null; note: string | null; createdAt: string;
  /** 'carried': answered by an earlier answer of this RFQ with the same words (decision 43); the page tags it and offers an Undo. */
  basis: 'person' | 'carried';
}

/** The reviews of an RFQ (open first, then the answered, oldest first), with the partner's own words as the evidence and who answered, when. */
export async function listReviews(tx: Tx, rfqId: string): Promise<ReviewView[]> {
  const rows = (await tx.query(
    `SELECT v.id, v.kind, v.state, v.answer, v.evidence_text, v.basis, v.stops_at_locode, u.name AS place_name, v.partner_quote_id, v.answered_by, v.answered_at, v.created_at,
            q.status AS quote_status, p.name AS partner_name, a.display_name AS answered_name,
            (SELECT t.data->>'note' FROM timeline_event t WHERE t.rfq_id = v.rfq_id AND t.kind = 'review.answered' AND t.data->>'review_id' = v.id::text ORDER BY t.id DESC LIMIT 1) AS note
     FROM lane_review v LEFT JOIN ref_unlocode u ON u.code = v.stops_at_locode
          LEFT JOIN partner_quote q ON q.id = v.partner_quote_id LEFT JOIN freight_partner p ON p.id = q.partner_id AND p.tenant_id = v.tenant_id
          LEFT JOIN app_user a ON a.id::text = replace(v.answered_by, 'user:', '') AND a.tenant_id = v.tenant_id
     WHERE v.rfq_id = $1 ORDER BY (v.state = 'open') DESC, v.created_at, v.id`, [rfqId])).rows;
  return rows.map((x) => ({
    id: x.id, kind: x.kind, state: x.state, answer: x.answer, evidence: x.evidence_text,
    stopsAt: x.stops_at_locode ? { locode: x.stops_at_locode, name: x.place_name ?? x.stops_at_locode } : null,
    quote: x.partner_quote_id ? { id: x.partner_quote_id, partnerName: x.partner_name ?? null, status: x.quote_status ?? 'received' } : null,
    answeredBy: x.answered_by, answeredByName: x.answered_name ?? null, answeredAt: x.answered_at ? new Date(x.answered_at).toISOString() : null, note: x.state === 'answered' ? x.note ?? null : null, createdAt: new Date(x.created_at).toISOString(), basis: x.basis === 'carried' ? 'carried' : 'person',
  }));
}

export interface ReviewAnswerResult {
  review: ReviewView;
  /** 'add_lane' only: where the second lane starts (the place the first rate stops at), to pre-fill the add-lane form. Nothing was created. */
  prefill: { from: { locode: string; name: string } | null; suggestedFromLocode: string | null } | null;
}

async function loadReview(tx: Tx, reviewId: string, rfqId?: string) {
  const v = (await tx.query(`SELECT * FROM lane_review WHERE id = $1 ${rfqId ? 'AND rfq_id = $2' : ''} FOR UPDATE`, rfqId ? [reviewId, rfqId] : [reviewId])).rows[0];
  if (!v) throw new LaneError('not_found', 'That review could not be found.');
  if (await quotationSent(tx, v.rfq_id)) throw new LaneError('quotation_sent', 'A quotation was already sent for this RFQ, so the review can no longer be answered or changed.');
  return v as Record<string, any>;
}

/**
 * "No, one lane is enough" or "Yes, add a lane". Recorded with who and when. One lane is enough marks the quote as NOT reaching the destination for good (read through stopShortAnswers by the comparison:
 * incomplete, never cheaper, never suggested). Add a lane returns the pre-fill and creates NOTHING: the lane is made only by addSecondLane, from the form.
 */
export async function answerReview(tx: Tx, actor: string, reviewId: string, a: { answer: 'one_lane_enough' | 'add_lane'; note?: string | null }, rfqId?: string): Promise<ReviewAnswerResult> {
  if (a.answer !== 'one_lane_enough' && a.answer !== 'add_lane') throw new LaneError('invalid', 'Answer "one lane is enough" or "add a lane".');
  const v = await loadReview(tx, reviewId, rfqId);
  if (v.state !== 'open') throw new LaneError('review_state', 'This review was already answered. Change the answer first.');
  const note = a.note?.trim().slice(0, 300) || null;
  await tx.query(`UPDATE lane_review SET state = 'answered', answer = $2, answered_by = $3, answered_at = now() WHERE id = $1`, [reviewId, a.answer, actor]);
  const data = { review_id: reviewId, kind: v.kind, answer: a.answer, note, quote_id: v.partner_quote_id };
  await addTimeline(tx, { rfqId: v.rfq_id, actor, kind: 'review.answered', data });
  await audit(tx, { actor, action: 'review.answered', entity: 'rfq', entityId: v.rfq_id, data });
  const review = (await listReviews(tx, v.rfq_id)).find((x) => x.id === reviewId)!;
  // review log R14: the system offers no answer; the person says whether one lane is enough or a lane is to be added
  const partnerId = v.partner_quote_id ? ((await tx.query(`SELECT partner_id FROM partner_quote WHERE id = $1`, [v.partner_quote_id])).rows[0]?.partner_id as string | null | undefined) ?? null : null;
  await recordReview(tx, { kind: 'second_lane', actor, field: v.kind, rfqId: v.rfq_id, ctx: partnerId ? { type: 'partner', id: partnerId } : null, systemAnswer: null, personAnswer: a.answer });
  // asked once (decision 43): the same words on this RFQ are answered the same way, once a person has answered
  await rememberConfirmation(tx, { rfqId: v.rfq_id, field: 'second_lane', targetKey: reviewId, text: await laneReviewText(tx, v.rfq_id, v.kind, v.evidence_text), answer: { answer: a.answer }, basis: 'person', actor });
  let prefill: ReviewAnswerResult['prefill'] = null;
  if (a.answer === 'add_lane') {
    // the place the first rate stops at; a review with no such place (the customer's own words) starts from where lane 1 ends
    const code = (v.stops_at_locode as string | null) ?? (await lanesOf(tx, v.rfq_id))[0]?.destLocode ?? null;
    prefill = { from: code ? { locode: code, name: await placeName(tx, code, null) } : null, suggestedFromLocode: code };
  }
  return { review, prefill };
}

/** A person changes their mind: the review is open again (the answer is cleared; the earlier answer, who and when stay in the timeline). Refused once a quotation was sent. */
export async function reopenReview(tx: Tx, actor: string, reviewId: string, a: { note?: string | null } = {}, rfqId?: string): Promise<{ review: ReviewView; previous: { answer: string | null; by: string | null; at: string | null } }> {
  const v = await loadReview(tx, reviewId, rfqId);
  if (v.state !== 'answered') throw new LaneError('review_state', 'This review is not answered, so there is nothing to change.');
  const previous = { answer: v.answer as string | null, by: v.answered_by as string | null, at: v.answered_at ? new Date(v.answered_at).toISOString() : null };
  await tx.query(`UPDATE lane_review SET state = 'open', answer = NULL, answered_by = NULL, answered_at = NULL, basis = 'person', source_confirmation_id = NULL WHERE id = $1`, [reviewId]);
  await endConfirmation(tx, { rfqId: v.rfq_id, field: 'second_lane', targetKey: reviewId, actor, reason: 'reopened' });   // a changed mind carries nowhere
  const data = { review_id: reviewId, kind: v.kind, previous_answer: previous.answer, previous_by: previous.by, previous_at: previous.at, note: a.note?.trim().slice(0, 300) || null, quote_id: v.partner_quote_id };
  await addTimeline(tx, { rfqId: v.rfq_id, actor, kind: 'review.reopened', data });
  await audit(tx, { actor, action: 'review.reopened', entity: 'rfq', entityId: v.rfq_id, data });
  return { review: (await listReviews(tx, v.rfq_id)).find((x) => x.id === reviewId)!, previous };
}

/**
 * The customer's own mail (or pasted text) names two modes, or an inland place beyond a port: ONE review is raised for it (once per RFQ and phrase) and the assignee gets one alert. The lane is never created:
 * the coordinator confirms and adds it. The evidence is only the short phrase the reader already shows on the RFQ (200 characters at most); no mail text is kept.
 */
export async function raiseCustomerLegReview(tx: Tx, rfqId: string, evidence: string, actor = 'system:intake'): Promise<boolean> {
  const phrase = evidence.replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!phrase) return false;
  const key = createHash('sha256').update(phrase.toLowerCase()).digest('hex').slice(0, 32);
  const ins = await tx.query(
    `INSERT INTO lane_review (tenant_id, rfq_id, kind, evidence_key, evidence_text, state) VALUES (app_current_tenant(), $1, 'customer_named_second_leg', $2, $3, 'open') ON CONFLICT (rfq_id, kind, evidence_key) DO NOTHING RETURNING id`, [rfqId, key, phrase]);
  if (!ins.rowCount) return false;
  const r = (await tx.query(`SELECT reference, assignee_id FROM rfq WHERE id = $1`, [rfqId])).rows[0] as { reference: string; assignee_id: string | null };
  await addTimeline(tx, { rfqId, actor, kind: 'review.raised', data: { review_id: ins.rows[0].id, kind: 'customer_named_second_leg' } });
  if (r.assignee_id) await tx.query(`INSERT INTO alert (tenant_id, user_id, kind, rfq_id, text) VALUES (app_current_tenant(), $1, 'review_open', $2, $3)`, [r.assignee_id, rfqId, `${r.reference}: the customer's mail names a second leg; a second-lane review is open.`]);
  return true;
}
