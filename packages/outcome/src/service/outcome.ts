import type { Tx } from '@spot/db';
import { addTimeline, audit, closeRevision, recordReview } from '@spot/kernel';
import { closePartnerQuotes, partnersStillHolding, reopenPartnerQuotes, SourcingError, withdrawPartnerDrafts, type HoldingPartner } from '@spot/sourcing/service';
import { cancelLegs, startBooking } from './booking.ts';
import { isOutcome, isReasonCode, type LostReasonCode, type Outcome } from '../reasons.ts';

/**
 * How an RFQ ends, and how it is paused. A person decides every one of these (the worker closes an RFQ only when the quotation's own validity ran out with no answer: how 'system').
 *   won        the customer accepted: the sent quotation becomes 'accepted', the RFQ 'won' / stage 'closed'.
 *   lost       needs a reason from the list; expired is the system's (reason 'no_response'); cancelled may carry one.
 *   lost, expired, cancelled and paused WITHDRAW every unsent draft to a partner or the customer and stop the chase. What was already sent cannot be recalled:
 *   the partners still holding a request are returned so the person can tell them.
 *   reopen     a person only; the outcome row stays as history with who reopened it and when.
 * Everything writes a timeline line and an audit row. Nothing here sends mail.
 */
export const OUTCOME_ACTOR = 'system:outcome';
export type How = 'hand' | 'mail' | 'system' | 'whatsapp';   // 'whatsapp': a customer's tapped Accept (decision 68), recorded as a plain yes is
export interface OutcomeInput { outcome: Outcome; reasonCode?: LostReasonCode | null; reasonNote?: string | null; how: How; quoteId?: string | null; now?: Date }
export interface OutcomeResult {
  rfqId: string; reference: string; outcome: Outcome; status: Outcome; outcomeId: string; quoteId: string | null;
  withdrawn: { partner: number; customer: number };
  /** Partners who were asked and have not answered: their requests cannot be recalled, so the person tells them. */
  partnersStillHolding: HoldingPartner[];
}

const CLOSED = ['won', 'lost', 'expired', 'cancelled'];
const CUSTOMER_DRAFT_KINDS = `('customer_questions', 'customer_reply', 'quotation', 'customer_reminder')`;
const isPerson = (actor: string): boolean => /^user:[0-9a-f-]{36}$/i.test(actor);
export const clipNote = (s: string | null | undefined, max: number): string | null => { const t = (s ?? '').split('\u0000').join('').trim(); return t ? Array.from(t).slice(0, max).join('') : null; };

interface RfqLock { id: string; reference: string; status: string; stage: string; assignee_id: string | null; closed_at: Date | null; paused_at: Date | null; chosen_option_id: string | null; compared_at: Date | null; sourcing_started_at: Date | null }
async function lockRfq(tx: Tx, rfqId: string): Promise<RfqLock> {
  const r = (await tx.query(`SELECT id, reference, status, stage, assignee_id, closed_at, paused_at, chosen_option_id, compared_at, sourcing_started_at FROM rfq WHERE id = $1 FOR UPDATE`, [rfqId])).rows[0];
  if (!r) throw new SourcingError('not_found', 'That RFQ could not be found.');
  return r as RfqLock;
}

/** Every unsent mail to the customer is cancelled and a quotation that was only a draft is withdrawn. Returns how many mails. */
async function withdrawCustomerDrafts(tx: Tx, rfqId: string): Promise<number> {
  const n = (await tx.query(`UPDATE rfq_message SET status = 'cancelled', updated_at = now() WHERE rfq_id = $1 AND status = 'draft' AND kind IN ${CUSTOMER_DRAFT_KINDS}`, [rfqId])).rowCount ?? 0;
  await tx.query(`UPDATE customer_quote SET status = 'withdrawn' WHERE rfq_id = $1 AND status = 'draft'`, [rfqId]);
  return n;
}
/** The chase for partners stops: the time is the one written on the RFQ, so resuming clears exactly these and not a chase that ended for its own reason. */
const stopChasing = (tx: Tx, rfqId: string, at: Date) =>
  tx.query(`UPDATE rfq_message SET chase_stopped_at = $2, updated_at = now() WHERE rfq_id = $1 AND kind = 'partner_request' AND status = 'sent' AND chase_stopped_at IS NULL`, [rfqId, at]);
const resumeChasing = (tx: Tx, rfqId: string, at: Date | null) => (at
  ? tx.query(`UPDATE rfq_message SET chase_stopped_at = NULL, updated_at = now() WHERE rfq_id = $1 AND kind = 'partner_request' AND chase_stopped_at = $2`, [rfqId, at])
  : Promise.resolve());

export async function recordOutcome(tx: Tx, actor: string, rfqId: string, input: OutcomeInput): Promise<OutcomeResult> {
  const now = input.now ?? new Date();
  if (!isOutcome(input.outcome)) throw new SourcingError('invalid', 'Choose how this RFQ ended: won, lost, expired or cancelled.');
  if (!['hand', 'mail', 'system', 'whatsapp'].includes(input.how)) throw new SourcingError('invalid', 'Say how the outcome was learned: by hand, by mail, on WhatsApp or by the system.');
  if (input.how === 'hand' && !isPerson(actor)) throw new SourcingError('invalid', 'A person has to record this by hand.');
  if (input.how === 'system' && input.outcome !== 'expired') throw new SourcingError('invalid', 'Only an expired quotation is closed by the system. A person records the rest.');
  if (input.outcome === 'expired' && input.how !== 'system' && !isPerson(actor)) throw new SourcingError('invalid', 'Only a person or the system can close an RFQ as expired.');
  let reason: LostReasonCode | null = input.reasonCode ?? null;
  if (reason !== null && !isReasonCode(reason)) throw new SourcingError('invalid', 'Choose a reason from the list.');
  if (input.outcome === 'lost' && !reason) throw new SourcingError('invalid', 'Say why it was lost: choose a reason from the list.');
  if (input.outcome === 'expired') reason ??= 'no_response';
  if (input.outcome === 'cancelled') reason ??= 'other';   // a closed RFQ always carries a reason code (decision 47); a person who gave none is recorded as 'other'
  if (input.outcome === 'won') reason = null;
  if ((input.reasonNote ?? '').trim().length > 500) throw new SourcingError('invalid', 'The note is too long (500 characters at most).');
  const note = clipNote(input.reasonNote, 500);

  const r = await lockRfq(tx, rfqId);
  if (CLOSED.includes(r.status)) throw new SourcingError('conflict', `This RFQ is already closed as ${r.status}. If that was a mistake, reopen it first.`);
  const quotes = (await tx.query(`SELECT id, status, version, sent_at FROM customer_quote WHERE rfq_id = $1 ORDER BY version DESC`, [rfqId])).rows;
  let quoteId: string | null = null;
  if (input.outcome === 'won') {
    const pick = input.quoteId ? quotes.find((q) => q.id === input.quoteId) : quotes.find((q) => q.status === 'sent');
    if (input.quoteId && (!pick || !pick.sent_at || !['sent', 'superseded', 'accepted'].includes(pick.status))) throw new SourcingError('invalid', 'That quotation was not sent to the customer, so it cannot be the one they accepted.');
    quoteId = pick?.id ?? null;
  } else quoteId = quotes.find((q) => q.status === 'sent')?.id ?? null;

  // the quotations: the accepted one is final; on any other ending the quotation that stood goes with the RFQ
  if (input.outcome === 'won') {
    if (quoteId) await tx.query(`UPDATE customer_quote SET status = 'accepted' WHERE id = $1`, [quoteId]);
    await tx.query(`UPDATE customer_quote SET status = 'superseded' WHERE rfq_id = $1 AND status = 'sent' AND id <> coalesce($2::uuid, '00000000-0000-0000-0000-000000000000')`, [rfqId, quoteId]);
  } else {
    const to = input.outcome === 'lost' ? 'rejected' : input.outcome === 'expired' ? 'expired' : 'withdrawn';
    await tx.query(`UPDATE customer_quote SET status = $2, lost_reason = $3, outcome_reason = $4 WHERE rfq_id = $1 AND status = 'sent'`, [rfqId, to, input.outcome === 'lost' ? reason : null, reason]);
  }
  const withdrawn = { partner: 0, customer: 0 };
  if (input.outcome !== 'won') {
    withdrawn.partner = await withdrawPartnerDrafts(tx, rfqId, actor);
    withdrawn.customer = await withdrawCustomerDrafts(tx, rfqId);
  }
  await tx.query(
    `UPDATE rfq SET status = $2, stage = 'closed', closed_at = $3, won_at = CASE WHEN $2 = 'won' THEN $3::timestamptz END, lost_at = CASE WHEN $2 = 'lost' THEN $3::timestamptz END,
            lost_reason = CASE WHEN $2 = 'lost' THEN $4 END, paused_by = NULL, paused_at = NULL, pause_reason = NULL, updated_at = now() WHERE id = $1`, [rfqId, input.outcome, now, reason]);
  await closeRevision(tx, rfqId);   // decision 53: a revision that was open ends with the RFQ; the outcome is against the LATEST sent version (the earlier ones keep their 'replaced' mark)
  await stopChasing(tx, rfqId, now);
  const labelled = await closePartnerQuotes(tx, rfqId, input.outcome, now);   // the partners' quotes get their own outcome (won, lost, expired)
  const outcomeId = (await tx.query(
    `INSERT INTO rfq_outcome (tenant_id, rfq_id, outcome, reason_code, reason_note, quote_id, how, recorded_by, recorded_at) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [rfqId, input.outcome, reason, note, quoteId, input.how, actor, now])).rows[0].id as string;
  if (input.outcome === 'won') await startBooking(tx, actor, rfqId, { now });   // one leg per chosen partner; it drafts and sends nothing (round 2.3)
  const holding = await partnersStillHolding(tx, rfqId);
  const data = { how: input.how, reason, quote_id: quoteId, withdrawn_drafts: withdrawn.partner + withdrawn.customer, still_holding: holding.map((h) => h.name), partner_quotes_labelled: labelled };
  await addTimeline(tx, { rfqId, actor, kind: `rfq.${input.outcome}`, data });
  await audit(tx, { actor, action: `rfq.${input.outcome}`, entity: 'rfq', entityId: rfqId, data: { ...data, note } });
  await recordReview(tx, { kind: 'outcome', actor, field: input.outcome, rfqId, systemAnswer: null, personAnswer: reason ? { outcome: input.outcome, reason } : input.outcome });
  return { rfqId, reference: r.reference, outcome: input.outcome, status: input.outcome, outcomeId, quoteId, withdrawn, partnersStillHolding: holding };
}

/** Cancelled by a person: the same as recording the outcome 'cancelled'. */
export const cancelRfq = (tx: Tx, actor: string, rfqId: string, o: { reasonCode?: LostReasonCode | null; reasonNote?: string | null; now?: Date } = {}) =>
  recordOutcome(tx, actor, rfqId, { outcome: 'cancelled', how: 'hand', ...o });

export interface PauseResult { rfqId: string; status: 'paused'; alreadyPaused: boolean; withdrawn: { partner: number; customer: number }; partnersStillHolding: HoldingPartner[] }
/**
 * Pauses an RFQ: nothing more goes to partners or the customer and no timer touches it. `source: 'customer_cancellation'` is what the reading of the customer's mail calls when the
 * customer asks to cancel: the RFQ waits for a PERSON to confirm the cancellation or to resume it (the system never cancels on a mail).
 */
export async function pauseRfq(tx: Tx, actor: string, rfqId: string, o: { reason?: string | null; source?: 'person' | 'customer_cancellation'; now?: Date } = {}): Promise<PauseResult> {
  const now = o.now ?? new Date();
  const source = o.source ?? 'person';
  if (source === 'person' && !isPerson(actor)) throw new SourcingError('invalid', 'A person has to pause an RFQ by hand.');
  if ((o.reason ?? '').trim().length > 300) throw new SourcingError('invalid', 'The reason is too long (300 characters at most).');
  const r = await lockRfq(tx, rfqId);
  if (CLOSED.includes(r.status)) throw new SourcingError('conflict', `This RFQ is already closed as ${r.status}, so it cannot be paused.`);
  if (r.status === 'paused') return { rfqId, status: 'paused', alreadyPaused: true, withdrawn: { partner: 0, customer: 0 }, partnersStillHolding: await partnersStillHolding(tx, rfqId) };
  const reason = clipNote(o.reason, 300) ?? (source === 'customer_cancellation' ? 'The customer asked to cancel.' : null);
  const withdrawn = { partner: await withdrawPartnerDrafts(tx, rfqId, actor), customer: await withdrawCustomerDrafts(tx, rfqId) };
  await tx.query(`UPDATE rfq SET status = 'paused', paused_by = $2, paused_at = $3, pause_reason = $4, updated_at = now() WHERE id = $1`, [rfqId, actor, now, reason]);
  await stopChasing(tx, rfqId, now);
  const holding = await partnersStillHolding(tx, rfqId);
  const data = { source, reason, withdrawn_drafts: withdrawn.partner + withdrawn.customer, still_holding: holding.map((h) => h.name) };
  await addTimeline(tx, { rfqId, actor, kind: 'rfq.paused', data });
  await audit(tx, { actor, action: 'rfq.paused', entity: 'rfq', entityId: rfqId, data });
  await recordReview(tx, { kind: 'outcome', actor, field: 'pause', rfqId, systemAnswer: null, personAnswer: 'paused' });
  return { rfqId, status: 'paused', alreadyPaused: false, withdrawn, partnersStillHolding: holding };
}

/** A person: the customer did not mean to cancel (or the pause is over). The unsent drafts that were withdrawn stay withdrawn: they are written again. */
export async function resumeRfq(tx: Tx, actor: string, rfqId: string): Promise<{ rfqId: string; status: 'open' }> {
  if (!isPerson(actor)) throw new SourcingError('invalid', 'A person has to resume an RFQ.');
  const r = await lockRfq(tx, rfqId);
  if (r.status !== 'paused') throw new SourcingError('conflict', 'This RFQ is not paused.');
  await tx.query(`UPDATE rfq SET status = 'open', paused_by = NULL, paused_at = NULL, pause_reason = NULL, updated_at = now() WHERE id = $1`, [rfqId]);
  await resumeChasing(tx, rfqId, r.paused_at);
  await addTimeline(tx, { rfqId, actor, kind: 'rfq.resumed', data: {} });
  await audit(tx, { actor, action: 'rfq.resumed', entity: 'rfq', entityId: rfqId, data: {} });
  await recordReview(tx, { kind: 'outcome', actor, field: 'resume', rfqId, systemAnswer: null, personAnswer: 'resumed' });
  return { rfqId, status: 'open' };
}

/** The stage an open RFQ goes back to, from what it has. */
const stageFor = (r: RfqLock, hasSent: boolean): string => (hasSent ? 'awaiting' : r.chosen_option_id ? 'quote' : r.compared_at ? 'compare' : r.sourcing_started_at ? 'sourcing' : 'new');

/**
 * A person reopens a closed RFQ (a mistake, or the customer came back). The outcome row stays as history with who reopened it and when. A quotation that was marked accepted, rejected or
 * expired stands as SENT again when its validity has not passed. A won RFQ whose hand-over documents were already made can still be reopened, and the timeline says so.
 */
export async function reopenRfq(tx: Tx, actor: string, rfqId: string, o: { note?: string | null; now?: Date } = {}): Promise<{ rfqId: string; status: 'open'; stage: string; handoverMade: boolean; wasOutcome: Outcome }> {
  const now = o.now ?? new Date();
  if (!isPerson(actor)) throw new SourcingError('invalid', 'A person has to reopen an RFQ.');
  if ((o.note ?? '').trim().length > 500) throw new SourcingError('invalid', 'The note is too long (500 characters at most).');
  const r = await lockRfq(tx, rfqId);
  if (!CLOSED.includes(r.status)) throw new SourcingError('conflict', 'This RFQ is not closed, so there is nothing to reopen.');
  const was = r.status as Outcome;
  const handoverMade = was === 'won' && ((await tx.query(`SELECT 1 FROM timeline_event WHERE rfq_id = $1 AND kind LIKE 'handover.%' LIMIT 1`, [rfqId])).rowCount ?? 0) > 0;
  await tx.query(`UPDATE rfq_outcome SET reopened_at = $2, reopened_by = $3 WHERE id = (SELECT id FROM rfq_outcome WHERE rfq_id = $1 AND reopened_at IS NULL ORDER BY recorded_at DESC, id DESC LIMIT 1)`, [rfqId, now, actor]);
  const live = (await tx.query(`SELECT 1 FROM customer_quote WHERE rfq_id = $1 AND status IN ('draft', 'sent')`, [rfqId])).rowCount;
  if (!live) {
    await tx.query(
      `UPDATE customer_quote SET status = 'sent', lost_reason = NULL, lost_reason_text = NULL, outcome_reason = NULL WHERE id = (SELECT id FROM customer_quote WHERE rfq_id = $1 AND sent_at IS NOT NULL AND status IN ('accepted', 'rejected', 'expired', 'withdrawn', 'superseded') AND replaced_by_version IS NULL AND valid_until >= (now() AT TIME ZONE 'UTC')::date ORDER BY version DESC LIMIT 1)`, [rfqId]);
  }
  const hasSent = ((await tx.query(`SELECT 1 FROM customer_quote WHERE rfq_id = $1 AND status = 'sent'`, [rfqId])).rowCount ?? 0) > 0;
  const stage = stageFor(r, hasSent);
  await tx.query(`UPDATE rfq SET status = 'open', stage = $2, won_at = NULL, lost_at = NULL, closed_at = NULL, lost_reason = NULL, lost_reason_text = NULL, updated_at = now() WHERE id = $1`, [rfqId, stage]);
  await resumeChasing(tx, rfqId, r.closed_at);
  await reopenPartnerQuotes(tx, rfqId);
  if (was === 'won') await cancelLegs(tx, actor, rfqId, now);   // what was sent stays sent; unsent drafts are cancelled; "Booking confirmed" and "Passed on" are cleared
  const data = { was, note: clipNote(o.note, 500), handover_made: handoverMade };
  await addTimeline(tx, { rfqId, actor, kind: 'rfq.reopened', data });
  await audit(tx, { actor, action: 'rfq.reopened', entity: 'rfq', entityId: rfqId, data });
  await recordReview(tx, { kind: 'outcome', actor, field: 'reopen', rfqId, systemAnswer: null, personAnswer: { reopened: was } });
  return { rfqId, status: 'open', stage, handoverMade, wasOutcome: was };
}

export interface OutcomeRow { id: string; outcome: Outcome; reasonCode: string | null; reasonNote: string | null; how: How; quoteId: string | null; recordedBy: string; recordedByName: string | null; recordedAt: Date; reopenedAt: Date | null; reopenedByName: string | null }
export interface OutcomeState {
  status: string; stage: string; closedAt: Date | null; pausedAt: Date | null; pauseReason: string | null; pausedByName: string | null; pausedBySystem: boolean;
  /** The outcome standing now (null while open or paused), and every outcome the RFQ ever had. */
  current: OutcomeRow | null; history: OutcomeRow[];
  partnersStillHolding: HoldingPartner[];
  quote: { id: string; version: number; status: string; currency: string; sell: number; validUntil: string; sentAt: Date | null; remindersSent: number } | null;
  handoverAvailable: boolean;
}
const nameOf = `CASE WHEN o.recorded_by LIKE 'user:%' THEN (SELECT display_name FROM app_user u WHERE 'user:' || u.id::text = o.recorded_by) END`;
/** What the Outcome card shows: stored rows only. */
export async function outcomeState(tx: Tx, rfqId: string): Promise<OutcomeState> {
  const r = (await tx.query(
    `SELECT r.status, r.stage, r.closed_at, r.paused_at, r.paused_by, r.pause_reason, (SELECT display_name FROM app_user u WHERE 'user:' || u.id::text = r.paused_by) AS paused_name FROM rfq r WHERE r.id = $1`, [rfqId])).rows[0];
  if (!r) throw new SourcingError('not_found', 'That RFQ could not be found.');
  const rows = (await tx.query(
    `SELECT o.*, ${nameOf} AS recorded_name, (SELECT display_name FROM app_user u WHERE 'user:' || u.id::text = o.reopened_by) AS reopened_name FROM rfq_outcome o WHERE o.rfq_id = $1 ORDER BY o.recorded_at DESC, o.id DESC`, [rfqId])).rows;
  const history: OutcomeRow[] = rows.map((o) => ({ id: o.id, outcome: o.outcome, reasonCode: o.reason_code, reasonNote: o.reason_note, how: o.how, quoteId: o.quote_id, recordedBy: o.recorded_by, recordedByName: o.recorded_name, recordedAt: o.recorded_at, reopenedAt: o.reopened_at, reopenedByName: o.reopened_name }));
  const closed = CLOSED.includes(r.status);
  const q = (await tx.query(
    `SELECT id, version, status, currency, sell_amount, to_char(valid_until, 'YYYY-MM-DD') AS valid_until, sent_at, reminders_sent FROM customer_quote WHERE rfq_id = $1 AND status <> 'withdrawn' ORDER BY (status IN ('accepted', 'sent')) DESC, version DESC LIMIT 1`, [rfqId])).rows[0];
  return {
    status: r.status, stage: r.stage, closedAt: r.closed_at, pausedAt: r.paused_at, pauseReason: r.pause_reason, pausedByName: r.paused_name ?? null, pausedBySystem: typeof r.paused_by === 'string' && r.paused_by.startsWith('system:'),
    current: closed ? (history.find((h) => !h.reopenedAt) ?? null) : null, history,
    partnersStillHolding: r.status === 'open' ? [] : await partnersStillHolding(tx, rfqId),
    quote: q ? { id: q.id, version: q.version, status: q.status, currency: String(q.currency).trim(), sell: Number(q.sell_amount), validUntil: q.valid_until, sentAt: q.sent_at, remindersSent: q.reminders_sent } : null,
    handoverAvailable: r.status === 'won' && (await tx.query(`SELECT 1 FROM booking_leg WHERE rfq_id = $1 AND cancelled_at IS NULL AND confirmed_at IS NOT NULL AND booking_declined_at IS NULL LIMIT 1`, [rfqId])).rowCount! > 0,
  };
}
