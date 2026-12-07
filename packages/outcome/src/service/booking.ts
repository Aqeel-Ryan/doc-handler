import { createHash } from 'node:crypto';
import type { Tx } from '@spot/db';
import { addTimeline, audit, bookingBlocked, choiceValue, footerOwner, movePassedOn, recordReview, savedChoice, stampFooter, stateOfRow, type LegRow, type LegState, assertNoPlaceholder } from '@spot/kernel';
import { approvalContext, requestApproval } from '@spot/quoting/approval';
import {
  assertNoCustomer, assertNoCustomerBooking, bookingParties, companyInfo, loadRfqLanes, partnerBookingMessage, partnerProtectionMessage, SourcingError,
  type PartyDetail, type PartyLine,
} from '@spot/sourcing/service';
import { PROTECTION_DECLINE_REASONS, PROTECTION_SKIP_REASONS, DECLINE_REASONS } from '@spot/db';
import { handoverMails } from './handover.ts';

/**
 * AFTER WON (round 2.3; decisions 16, 38, 43, 44, 47; docs/plans/AFTER-WON.md as reconciled). When an RFQ is WON, one LEG per chosen partner is made on the accepted option (`booking_leg`).
 * A leg walks: [the partner protection document, optional] -> the booking confirmation -> confirmed. Everything here is a person's act or a fact stored by one; NOTHING here sends mail: a draft is
 * made by a person's click and sent by a person through the ONE Send route with every check. The state of a leg is WORKED OUT from stored facts (legStateOf), never stored, so it cannot drift.
 *
 *   asking               a protection case applies and the coordinator has not answered "send the protection document first?"
 *   protection_drafted   Yes: a draft to the partner carries the company document; a person reads it and sends it
 *   protection_sent      sent; waiting for the partner
 *   reply_in             the partner's reply is on the RFQ; the coordinator reads it and ticks "I have read it"
 *   skip_pending         No, with a manager: waiting for the manager's approval to skip (the existing approval engine, kind protection_skip)
 *   ready                the protection step is over (no case, skipped, or the reply was read): the booking confirmation can be written and sent
 *   confirmed            a person sent the booking confirmation (or recorded having sent it from their own mail)
 *   protection_declined  a person recorded that the partner declined the document: blocked until "book anyway" (a skip, with the approval rules)
 *   booking_declined     a person recorded that the partner declined the booking
 *   cancelled            the RFQ was reopened
 */
export const BOOKING_ACTOR = 'system:booking';
export type { LegState };
export type ProtectionCase = 'new_customer' | 'new_partner';

const isPerson = (actor: string): boolean => /^user:[0-9a-f-]{36}$/i.test(actor);
const userId = (actor: string): string => /^user:([0-9a-f-]{36})$/i.exec(actor)![1]!;
const day = (d: unknown): string | null => (d ? new Date(d as string).toISOString().slice(0, 10) : null);
const clip = (s: string | null | undefined, n: number): string | null => { const t = (s ?? '').split('\u0000').join('').trim(); return t ? Array.from(t).slice(0, n).join('') : null; };
export const SKIP_CODES = PROTECTION_SKIP_REASONS.map((x) => x.code);
export const PROTECTION_DECLINE_CODES = PROTECTION_DECLINE_REASONS.map((x) => x.code);
export const BOOKING_DECLINE_CODES = DECLINE_REASONS.map((x) => x.code);

const currentLegsSql = `SELECT *, to_char(sailing_date, 'YYYY-MM-DD') AS sailing_str FROM booking_leg WHERE rfq_id = $1 AND cancelled_at IS NULL AND generation = (SELECT max(generation) FROM booking_leg WHERE rfq_id = $1) ORDER BY created_at, id`;

async function lockLeg(tx: Tx, legId: string): Promise<LegRow> {
  const l = (await tx.query(`SELECT * FROM booking_leg WHERE id = $1 FOR UPDATE`, [legId])).rows[0] as LegRow | undefined;
  if (!l) throw new SourcingError('not_found', 'That booking step could not be found.');
  if (l.cancelled_at) throw new SourcingError('conflict', 'This RFQ was reopened, so this booking step no longer applies.');
  return l;
}
async function rfqOf(tx: Tx, rfqId: string): Promise<{ reference: string; status: string; assignee_id: string | null; customer_id: string | null; source_mailbox_id: string | null; handover_moment: string | null }> {
  const r = (await tx.query(`SELECT reference, status, assignee_id, customer_id, source_mailbox_id, handover_moment FROM rfq WHERE id = $1`, [rfqId])).rows[0];
  if (!r) throw new SourcingError('not_found', 'That RFQ could not be found.');
  return r;
}
const wonOnly = (s: string) => { if (s !== 'won') throw new SourcingError('conflict', 'The booking steps are only for an RFQ that was won.'); };

// ───────────────────────── the cases (decision 16: the Admin's two) ─────────────────────────
/** Which of the Admin's two cases apply to this partner on this RFQ now (frozen on the leg at Won). Pure of side effects: it reads. */
export async function evaluateCases(tx: Tx, rfqId: string, customerId: string | null, partnerId: string): Promise<ProtectionCase[]> {
  const s = (await tx.query(`SELECT partner_protection_enabled AS enabled, protection_case_new_customer AS c1, protection_case_new_partner AS c2 FROM company_setting`)).rows[0];
  if (!s?.enabled) return [];
  // a customer is new until one of their RFQs had every booking confirmation sent; an RFQ with no customer record counts as new (the safe side)
  const customerNew = !customerId || !(await tx.query(`SELECT 1 FROM rfq WHERE customer_id = $1 AND id <> $2 AND booking_confirmed_at IS NOT NULL LIMIT 1`, [customerId, rfqId])).rowCount;
  // a partner is new until the company has a reply to a protection document from them, or a confirmed booking with them
  const partnerNew = !(await tx.query(
    `SELECT 1 WHERE EXISTS (SELECT 1 FROM partner_reply WHERE partner_id = $1 AND purpose = 'protection') OR EXISTS (SELECT 1 FROM booking_leg WHERE partner_id = $1 AND confirmed_at IS NOT NULL AND booking_declined_at IS NULL)`, [partnerId])).rowCount;
  const out: ProtectionCase[] = [];
  if (customerNew && s.c1) out.push('new_customer');
  else if (!customerNew && partnerNew && s.c2) out.push('new_partner');   // case 2 applies only to a customer who is not new
  return out;
}

/** The current company protection document (the one not replaced), or null. */
export async function currentProtectionDocument(tx: Tx): Promise<{ id: string; version: number; filename: string; sha256: string; uploadedAt: Date } | null> {
  const d = (await tx.query(`SELECT id, version, filename, sha256, uploaded_at FROM company_document WHERE kind = 'partner_protection' AND replaced_at IS NULL`)).rows[0];
  return d ? { id: d.id, version: d.version, filename: d.filename, sha256: String(d.sha256).trim(), uploadedAt: d.uploaded_at } : null;
}

// ───────────────────────── Won: the legs ─────────────────────────
/**
 * Called by recordOutcome (won) in the same transaction: one leg per chosen partner of the accepted option, with the cases that applied frozen on it. It creates NOTHING else: no draft, no message, no alert
 * (a Won recorded by the customer's mail has no person present). An answer to the protection question that a person already gave on the same partner and the same document version in an earlier win of this RFQ
 * is carried (decision 43: asked once per RFQ), only when that same person still holds the RFQ. A rate-sheet quote has no partner to book with: it makes no leg.
 */
export async function startBooking(tx: Tx, actor: string, rfqId: string, o: { now?: Date } = {}): Promise<{ legs: number }> {
  const now = o.now ?? new Date();
  const rfq = await rfqOf(tx, rfqId);
  if (rfq.status !== 'won') return { legs: 0 };
  if ((await tx.query(currentLegsSql, [rfqId])).rowCount) return { legs: 0 };
  const q = (await tx.query(`SELECT id, version, option_id FROM customer_quote WHERE rfq_id = $1 AND status = 'accepted' ORDER BY version DESC LIMIT 1`, [rfqId])).rows[0];
  if (!q) return { legs: 0 };
  const opt = (await tx.query(`SELECT partner_quote_ids, components FROM quote_option WHERE id = $1`, [q.option_id])).rows[0];
  if (!opt) return { legs: 0 };
  const lanes = await loadRfqLanes(tx, rfqId);
  const quotes = (await tx.query(`SELECT id, partner_id, lane_id FROM partner_quote WHERE id = ANY($1) AND partner_id IS NOT NULL ORDER BY array_position($1::uuid[], id)`, [opt.partner_quote_ids])).rows;
  const laneOfSeq = (n: number) => lanes.find((l) => l.seq === n)?.id;
  const byPartner = new Map<string, { quoteId: string; laneIds: Set<string> }>();
  for (const pq of quotes) {
    const comp = ((opt.components?.legs ?? []) as Array<{ quote_id: string; lanes: number[] }>).find((x) => x.quote_id === pq.id);
    const ids = comp ? comp.lanes.map(laneOfSeq).filter((x): x is string => !!x) : pq.lane_id ? [pq.lane_id as string] : lanes.map((l) => l.id);
    const e = byPartner.get(pq.partner_id) ?? { quoteId: pq.id as string, laneIds: new Set<string>() };
    ids.forEach((i) => e.laneIds.add(i));
    byPartner.set(pq.partner_id, e);
  }
  const generation = Number((await tx.query(`SELECT coalesce(max(generation), 0) + 1 AS g FROM booking_leg WHERE rfq_id = $1`, [rfqId])).rows[0].g);
  const doc = await currentProtectionDocument(tx);
  let made = 0;
  const summary: Array<{ partner_id: string; cases: string[]; carried: boolean }> = [];
  for (const [partnerId, e] of byPartner) {
    const cases = await evaluateCases(tx, rfqId, rfq.customer_id, partnerId);
    // decision 43: the same person's earlier answer for the same partner and the same document version stands for this win too
    const before = cases.length && doc ? (await tx.query(
      `SELECT * FROM booking_leg WHERE rfq_id = $1 AND partner_id = $2 AND generation < $3 AND protection_answer IS NOT NULL AND protection_document_id = $4 AND answered_by = $5 AND protection_declined_at IS NULL ORDER BY generation DESC LIMIT 1`,
      [rfqId, partnerId, generation, doc.id, rfq.assignee_id])).rows[0] : null;
    const id = (await tx.query(
      `INSERT INTO booking_leg (tenant_id, rfq_id, generation, partner_id, lane_ids, customer_quote_id, quote_version, partner_quote_id, cases) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [rfqId, generation, partnerId, [...e.laneIds], q.id, q.version, e.quoteId, cases])).rows[0].id as string;
    if (before) {
      const msg = before.protection_message_id ? (await tx.query(`SELECT status FROM rfq_message WHERE id = $1`, [before.protection_message_id])).rows[0]?.status : null;
      if (before.protection_answer === 'no' ? !before.skip_approval_id : msg === 'sent') {
        await tx.query(
          `UPDATE booking_leg SET protection_answer = $2, answered_by = $3, answered_at = $4, skip_reason_code = $5, skip_note = $6, skip_approval_id = $7, protection_message_id = $8, protection_document_id = $9, reply_read_by = $10, reply_read_at = $11 WHERE id = $1`,
          [id, before.protection_answer, before.answered_by, before.answered_at, before.skip_reason_code, before.skip_note, before.skip_approval_id, before.protection_message_id, before.protection_document_id, before.reply_read_by, before.reply_read_at]);
      }
    }
    summary.push({ partner_id: partnerId, cases, carried: !!before });
    made++;
  }
  // the person's ask-once choice 1, copied now so a later change applies to later RFQs only (decision 38)
  const moment = rfq.assignee_id ? await savedChoice(tx, rfq.assignee_id, 'passed_on_moment') : null;
  if (moment) await tx.query(`UPDATE rfq SET handover_moment = $2 WHERE id = $1`, [rfqId, moment]);
  await addTimeline(tx, { rfqId, actor, kind: 'booking.cases', data: { legs: made, generation, cases: summary } });
  await audit(tx, { actor, action: 'booking.started', entity: 'rfq', entityId: rfqId, data: { legs: made, generation, cases: summary, quote_version: q.version } });
  if (made) await movePassedOn(tx, rfqId, 'partner_reply', now);
  return { legs: made };
}

/** The RFQ was reopened: the legs of this win are cancelled (what was SENT stays sent; unsent drafts are cancelled), "Booking confirmed" and "Passed on" are cleared, a pending skip request is cancelled. */
export async function cancelLegs(tx: Tx, actor: string, rfqId: string, now: Date = new Date()): Promise<number> {
  const legs = (await tx.query(`SELECT id, protection_message_id, confirmation_message_id, skip_approval_id FROM booking_leg WHERE rfq_id = $1 AND cancelled_at IS NULL`, [rfqId])).rows;
  // an unsent hand-over mail (decision 66) is for the win that is now undone: cancelled (a sent one stays on record); its PDF is deleted after the commit (purgeCancelledHandoverFiles, then the sweep)
  await tx.query(`UPDATE rfq_message SET status = 'cancelled', updated_at = now() WHERE rfq_id = $1 AND kind = 'handover' AND status = 'draft'`, [rfqId]);
  for (const l of legs) {
    for (const m of [l.protection_message_id, l.confirmation_message_id]) if (m) await tx.query(`UPDATE rfq_message SET status = 'cancelled', updated_at = now() WHERE id = $1 AND status = 'draft'`, [m]);
    if (l.skip_approval_id) await tx.query(`UPDATE approval_request SET status = 'cancelled', cancelled_why = 'quotation withdrawn' WHERE id = $1 AND status IN ('pending', 'approved')`, [l.skip_approval_id]);
  }
  await tx.query(`UPDATE booking_leg SET cancelled_at = $2 WHERE rfq_id = $1 AND cancelled_at IS NULL`, [rfqId, now]);
  await tx.query(`UPDATE rfq SET booking_confirmed_at = NULL, passed_on_at = NULL, handover_moment = NULL WHERE id = $1`, [rfqId]);
  if (legs.length) {
    await addTimeline(tx, { rfqId, actor, kind: 'booking.cancelled', data: { legs: legs.length } });
    await audit(tx, { actor, action: 'booking.cancelled', entity: 'rfq', entityId: rfqId, data: { legs: legs.length } });
  }
  return legs.length;
}

// ───────────────────────── reading (a GET writes nothing) ─────────────────────────
export interface PartyView { role: string; name: string; country: string | null; address: string | null; source: 'mail' | 'person' }
export interface LegView {
  id: string; partnerId: string; partner: string; hasAddress: boolean; lane: string | null; state: LegState; cases: string[];
  protection: { answer: 'yes' | 'no' | null; skipReason: string | null; document: { version: number; filename: string } | null; messageId: string | null; messageStatus: string | null; declined: string | null; approval: { id: string | null; status: string | null; manager: string | null; reason: string | null } };
  replies: Array<{ id: string; purpose: string; receivedAt: Date; body: string; files: Array<{ id: string; filename: string; status: string }> }>;
  replyRead: boolean;
  confirmation: { messageId: string | null; messageStatus: string | null; confirmedAt: Date | null; how: string | null; declined: string | null };
  details: { bookingNumber: string | null; vesselVoyage: string | null; sailingDate: string | null; cutoffNote: string | null };
  warnings: Array<{ code: string; text: string }>;
  documentReplaced: boolean;
}
export interface BookingView {
  rfqStatus: string; assigneeId: string | null; protectionOn: boolean; document: { id: string; version: number; filename: string } | null;
  legs: LegView[]; parties: PartyView[]; partiesConfirmed: boolean; missing: string[];
  bookingConfirmedAt: Date | null; passedOnAt: Date | null; handoverMoment: string | null; allConfirmed: boolean; anyConfirmed: boolean; manager: string | null; detail: PartyDetail;
  /** The hand-over mails made so far (decision 66): the newest draft or sent mail of each document. */
  handoverMails: Awaited<ReturnType<typeof handoverMails>>;
}

/** What the Booking card shows. Stored rows only: it writes nothing and sends nothing. `viewerId` picks the choice 2 answer for the partner text. */
export async function bookingState(tx: Tx, rfqId: string, viewerId: string | null): Promise<BookingView> {
  const rfq = (await tx.query(`SELECT status, assignee_id, booking_confirmed_at, passed_on_at, handover_moment FROM rfq WHERE id = $1`, [rfqId])).rows[0];
  if (!rfq) throw new SourcingError('not_found', 'That RFQ could not be found.');
  const on = !!(await tx.query(`SELECT partner_protection_enabled AS enabled FROM company_setting`)).rows[0]?.enabled;
  const doc = await currentProtectionDocument(tx);
  const rows = rfq.status === 'won' ? (await tx.query(currentLegsSql, [rfqId])).rows as LegRow[] : [];
  const lanes = await loadRfqLanes(tx, rfqId);
  const ctx = await approvalContext(tx, rfqId);
  const parties = (await tx.query(`SELECT role, name, country, address_text, source FROM rfq_party WHERE rfq_id = $1 ORDER BY role`, [rfqId])).rows
    .map((x) => ({ role: x.role, name: x.name, country: x.country ?? null, address: x.address_text ?? null, source: x.source })) as PartyView[];
  const today = new Date().toISOString().slice(0, 10);
  const legs: LegView[] = [];
  for (const l of rows) {
    const { state, facts } = await stateOfRow(tx, l);
    const partner = (await tx.query(`SELECT name, emails FROM freight_partner WHERE id = $1`, [l.partner_id])).rows[0];
    const replies = (await tx.query(`SELECT id, purpose, received_at, body FROM partner_reply WHERE rfq_id = $1 AND partner_id = $2 AND purpose <> 'quote' ORDER BY received_at`, [rfqId, l.partner_id])).rows;
    const out: LegView['replies'] = [];
    for (const r of replies) {
      const files = (await tx.query(`SELECT id, filename, status FROM partner_reply_file WHERE reply_id = $1 ORDER BY filename`, [r.id])).rows;
      out.push({ id: r.id, purpose: r.purpose, receivedAt: r.received_at, body: String(r.body ?? '').slice(0, 2000), files: files.map((f) => ({ id: f.id, filename: f.filename, status: f.status })) });
    }
    const pdoc = l.protection_document_id ? (await tx.query(`SELECT version, filename FROM company_document WHERE id = $1`, [l.protection_document_id])).rows[0] : null;
    const ap = l.skip_approval_id ? (await tx.query(`SELECT a.id, a.status, a.decision_reason, u.display_name FROM approval_request a LEFT JOIN app_user u ON u.tenant_id = a.tenant_id AND u.id = a.manager_id WHERE a.id = $1`, [l.skip_approval_id])).rows[0] : null;
    const laneIds = (l.lane_ids as string[]) ?? [];
    const lane = lanes.length > 1 && laneIds.length ? (laneIds.length > 1 ? 'Lanes 1 and 2' : `Lane ${lanes.find((x) => x.id === laneIds[0])?.seq ?? ''}`.trim()) : null;
    const warnings: LegView['warnings'] = [];
    const pq = l.partner_quote_id ? (await tx.query(`SELECT valid_until FROM partner_quote WHERE id = $1`, [l.partner_quote_id])).rows[0] : null;
    if (pq?.valid_until && day(pq.valid_until)! < today && state !== 'confirmed') warnings.push({ code: 'rate_expired', text: `The partner's rate was valid until ${day(pq.valid_until)}.` });
    const draftDoc = l.protection_message_id && doc ? (await tx.query(`SELECT company_document_id FROM message_file WHERE message_id = $1`, [l.protection_message_id])).rows[0] : null;
    const msgStatus = facts.protectionMessage;
    legs.push({
      id: l.id, partnerId: l.partner_id, partner: partner.name, hasAddress: (partner.emails as string[]).length > 0, lane, state, cases: l.cases ?? [],
      protection: { answer: l.protection_answer ?? null, skipReason: l.skip_reason_code ?? null, document: pdoc ? { version: pdoc.version, filename: pdoc.filename } : null, messageId: l.protection_message_id, messageStatus: msgStatus, declined: l.protection_decline_code ?? null, approval: { id: ap?.id ?? null, status: ap?.status ?? null, manager: ap?.display_name ?? null, reason: ap?.decision_reason ?? null } },
      replies: out, replyRead: !!l.reply_read_at,
      confirmation: { messageId: l.confirmation_message_id, messageStatus: facts.confirmationDraft, confirmedAt: l.confirmed_at, how: l.confirmed_how, declined: l.booking_decline_code ?? null },
      details: { bookingNumber: l.booking_number, vesselVoyage: l.vessel_voyage, sailingDate: l.sailing_str ?? null, cutoffNote: l.cutoff_note },
      warnings, documentReplaced: !!(msgStatus === 'draft' && doc && draftDoc && draftDoc.company_document_id !== doc.id),
    });
  }
  const need = (role: string) => parties.find((p) => p.role === role && p.name.trim());
  const missing = ['shipper', 'consignee'].filter((r) => !need(r));
  const named = parties.filter((p) => p.name.trim());
  const detail: PartyDetail = (viewerId ? await choiceValue({ tx }, viewerId, 'shipper_details_in_booking') : 'with_contact') as PartyDetail;
  return {
    rfqStatus: rfq.status, assigneeId: rfq.assignee_id, protectionOn: on, document: doc ? { id: doc.id, version: doc.version, filename: doc.filename } : null,
    legs, parties, partiesConfirmed: missing.length === 0 && named.every((p) => p.source === 'person'), missing,
    bookingConfirmedAt: rfq.booking_confirmed_at, passedOnAt: rfq.passed_on_at, handoverMoment: rfq.handover_moment,
    allConfirmed: legs.length > 0 && legs.every((x) => x.state === 'confirmed'), anyConfirmed: legs.some((x) => x.state === 'confirmed'), manager: ctx?.manager?.name ?? null, detail,
    handoverMails: rfq.status === 'won' ? await handoverMails(tx, rfqId) : [],
  };
}

// ───────────────────────── the protection step ─────────────────────────
/** The file name goes to the partner with the document: it must not name the customer (the Owner renames the document). */
async function documentNameClean(tx: Tx, rfqId: string, filename: string): Promise<void> {
  try { await assertNoCustomer(tx, rfqId, [filename]); } catch (e) {
    if (e instanceof SourcingError) throw new SourcingError('refused', 'The file name of the company’s protection document names this RFQ’s customer, so it cannot go to a partner. Ask the Owner to rename the document and upload it again.');
    throw e;
  }
}
const NO_DOCUMENT = 'The company has no partner protection document yet. Ask the Owner to upload it. You can answer No.';
export const legTermsHash = (legId: string, documentId: string | null, attempt: number): string => createHash('sha256').update(JSON.stringify({ leg: legId, document: documentId, attempt })).digest('hex');

/** The coordinator's answer to "send the protection document to <partner> first?". Yes makes a DRAFT with the document attached; No skips it (with a manager: asks the manager; without: records a coded reason). */
export async function answerProtection(tx: Tx, actor: string, legId: string, a: { answer: 'yes' | 'no'; reasonCode?: string | null; note?: string | null; now?: Date }): Promise<{ state: LegState; messageId: string | null; approvalId: string | null }> {
  if (!isPerson(actor)) throw new SourcingError('invalid', 'A person answers this.');
  if (a.answer !== 'yes' && a.answer !== 'no') throw new SourcingError('invalid', 'Answer yes or no.');
  const now = a.now ?? new Date();
  const l = await lockLeg(tx, legId);
  const rfq = await rfqOf(tx, l.rfq_id);
  wonOnly(rfq.status);
  const cur = await stateOfRow(tx, l);
  if (cur.state !== 'asking' && cur.state !== 'protection_declined') throw new SourcingError('conflict', 'This question has been answered already.');
  const doc = await currentProtectionDocument(tx);
  const reset = `protection_declined_at = NULL, protection_decline_code = NULL, reply_read_by = NULL, reply_read_at = NULL`;
  if (a.answer === 'yes') {
    if (!doc) throw new SourcingError('refused', NO_DOCUMENT);
    if (cur.state === 'protection_declined') throw new SourcingError('conflict', 'The partner declined the document. You can book anyway (skip it), or reopen the RFQ.');
    const partner = (await tx.query(`SELECT name, emails FROM freight_partner WHERE id = $1`, [l.partner_id])).rows[0];
    if (!(partner.emails as string[]).length) throw new SourcingError('invalid', `${partner.name} has no email address on file. Add one on the Partners page first.`);
    const company = await companyInfo(tx);
    await documentNameClean(tx, l.rfq_id, doc.filename);
    const m = partnerProtectionMessage({ reference: rfq.reference, partner: { name: partner.name }, company: company.name, documentName: doc.filename });
    await assertNoCustomer(tx, l.rfq_id, [m.subject, m.body], partner.emails);
    assertNoPlaceholder('a draft', [m.subject, m.body]);   // name shield (decision 28)
    const id = (await tx.query(
      `INSERT INTO rfq_message (tenant_id, rfq_id, kind, recipient_basis, to_addrs, subject, body, language, in_reply_to, mailbox_id, partner_id, leg_id, lane_ids, created_by)
       VALUES (app_current_tenant(), $1, 'partner_protection', 'partner', $2, $3, $4, 'en', NULL, $5, $6, $7, $8, $9) RETURNING id`,
      [l.rfq_id, partner.emails, m.subject, m.body, rfq.source_mailbox_id, l.partner_id, l.id, (l.lane_ids as string[]).length ? l.lane_ids : null, actor])).rows[0].id as string;
    await tx.query(`INSERT INTO message_file (message_id, tenant_id, company_document_id, filename, sha256) VALUES ($1, app_current_tenant(), $2, $3, $4)`, [id, doc.id, doc.filename, doc.sha256]);
    await stampFooter(tx, id, 'rfq.partner_protection', await footerOwner(tx, actor, l.rfq_id));
    await tx.query(`UPDATE booking_leg SET ${reset}, protection_answer = 'yes', answered_by = $2, answered_at = $3, protection_message_id = $4, protection_document_id = $5, skip_reason_code = NULL, skip_note = NULL, skip_approval_id = NULL WHERE id = $1`, [l.id, userId(actor), now, id, doc.id]);
    await addTimeline(tx, { rfqId: l.rfq_id, actor, kind: 'booking.protection_yes', data: { partner_id: l.partner_id, message_id: id, document_version: doc.version } });
    await audit(tx, { actor, action: 'protection.drafted', entity: 'booking_leg', entityId: l.id, data: { rfq: l.rfq_id, partner_id: l.partner_id, message_id: id, document_id: doc.id, document_version: doc.version, sha256: doc.sha256 } });
    await recordReview(tx, { kind: 'protection_choice', actor, field: 'send_document', rfqId: l.rfq_id, systemAnswer: { cases: l.cases }, personAnswer: 'yes' });
    return { state: 'protection_drafted', messageId: id, approvalId: null };
  }
  // no: a coded reason, the manager's approval where there is one
  const code = a.reasonCode ?? '';
  if (!SKIP_CODES.includes(code)) throw new SourcingError('invalid', 'Choose why the protection document is skipped, from the list.');
  if ((a.note ?? '').trim().length > 300) throw new SourcingError('invalid', 'The note is too long (300 characters at most).');
  const ctx = await approvalContext(tx, l.rfq_id);
  let approvalId: string | null = null;
  await tx.query(`UPDATE booking_leg SET ${reset}, protection_message_id = NULL, protection_document_id = NULL, skip_approval_id = NULL, protection_answer = 'no', answered_by = $2, answered_at = $3, skip_reason_code = $4, skip_note = $5 WHERE id = $1`, [l.id, userId(actor), now, code, clip(a.note, 300)]);
  if (ctx?.manager) {
    const attempt = Number((await tx.query(`SELECT count(*)::int AS n FROM approval_request WHERE subject_id = $1 AND kind = 'protection_skip'`, [l.id])).rows[0].n) + 1;
    const hash = legTermsHash(l.id, doc?.id ?? null, attempt);
    const r = await requestApproval(tx, { rfqId: l.rfq_id, kind: 'protection_skip', subjectId: l.id, hash, snapshot: { reasonCode: code, partnerId: l.partner_id, documentVersion: doc?.version ?? null, attempt }, actor, now, explicit: true });
    if (r.kind === 'requested' || r.kind === 'kept') { approvalId = r.id; await tx.query(`UPDATE booking_leg SET skip_approval_id = $2 WHERE id = $1`, [l.id, r.id]); }
  }
  await addTimeline(tx, { rfqId: l.rfq_id, actor, kind: approvalId ? 'booking.protection_skip_asked' : 'booking.protection_skipped', data: { partner_id: l.partner_id, reason: code, approval: approvalId } });
  await audit(tx, { actor, action: 'protection.skipped', entity: 'booking_leg', entityId: l.id, data: { rfq: l.rfq_id, partner_id: l.partner_id, reason: code, approval: approvalId, note: clip(a.note, 300) } });
  await recordReview(tx, { kind: 'protection_choice', actor, field: 'skip', rfqId: l.rfq_id, systemAnswer: { cases: l.cases }, personAnswer: { answer: 'no', reason: code } });
  if (!approvalId) await movePassedOn(tx, l.rfq_id, 'partner_reply', now);
  return { state: approvalId ? 'skip_pending' : 'ready', messageId: null, approvalId };
}

/** The Owner replaced the document after a draft was made: the draft is brought to the current version (a new hash, so the person reads it again). Only a draft, only the leg's own. */
export async function refreshProtectionDraft(tx: Tx, actor: string, legId: string): Promise<{ messageId: string; version: number }> {
  if (!isPerson(actor)) throw new SourcingError('invalid', 'A person refreshes this.');
  const l = await lockLeg(tx, legId);
  const doc = await currentProtectionDocument(tx);
  if (!doc) throw new SourcingError('refused', NO_DOCUMENT);
  const m = l.protection_message_id ? (await tx.query(`SELECT id, status FROM rfq_message WHERE id = $1 FOR UPDATE`, [l.protection_message_id])).rows[0] : null;
  if (!m || m.status !== 'draft') throw new SourcingError('conflict', 'Only a draft that was not sent can be brought to the current document.');
  const partner = (await tx.query(`SELECT name FROM freight_partner WHERE id = $1`, [l.partner_id])).rows[0];
  const rfq = await rfqOf(tx, l.rfq_id);
  const company = await companyInfo(tx);
  await documentNameClean(tx, l.rfq_id, doc.filename);
  const text = partnerProtectionMessage({ reference: rfq.reference, partner: { name: partner.name }, company: company.name, documentName: doc.filename });
  await assertNoCustomer(tx, l.rfq_id, [text.subject, text.body]);
  await tx.query(`UPDATE rfq_message SET subject = $2, body = $3, updated_at = now() WHERE id = $1 AND status = 'draft'`, [m.id, text.subject, text.body]);
  await tx.query(`UPDATE message_file SET company_document_id = $2, filename = $3, sha256 = $4 WHERE message_id = $1`, [m.id, doc.id, doc.filename, doc.sha256]);
  await tx.query(`UPDATE booking_leg SET protection_document_id = $2 WHERE id = $1`, [l.id, doc.id]);
  await addTimeline(tx, { rfqId: l.rfq_id, actor, kind: 'booking.protection_refreshed', data: { partner_id: l.partner_id, document_version: doc.version } });
  await audit(tx, { actor, action: 'protection.refreshed', entity: 'booking_leg', entityId: l.id, data: { rfq: l.rfq_id, message_id: m.id, document_id: doc.id, document_version: doc.version, sha256: doc.sha256 } });
  return { messageId: m.id, version: doc.version };
}

/** A person: "I have read the partner's reply". Once per reply; it opens the booking confirmation. */
export async function markReplyRead(tx: Tx, actor: string, legId: string, now: Date = new Date()): Promise<void> {
  if (!isPerson(actor)) throw new SourcingError('invalid', 'A person reads the reply.');
  const l = await lockLeg(tx, legId);
  const { state } = await stateOfRow(tx, l);
  if (state !== 'reply_in') throw new SourcingError('conflict', 'There is no partner reply waiting to be read.');
  await tx.query(`UPDATE booking_leg SET reply_read_by = $2, reply_read_at = $3 WHERE id = $1`, [l.id, userId(actor), now]);
  await addTimeline(tx, { rfqId: l.rfq_id, actor, kind: 'booking.reply_read', data: { partner_id: l.partner_id } });
  await audit(tx, { actor, action: 'booking.reply_read', entity: 'booking_leg', entityId: l.id, data: { rfq: l.rfq_id, partner_id: l.partner_id } });
  await recordReview(tx, { kind: 'booking', actor, field: 'reply_read', rfqId: l.rfq_id, systemAnswer: null, personAnswer: 'read' });
}

/** A person records that the partner refused the document, with a reason from the list. The confirmation stays blocked. */
export async function recordProtectionDeclined(tx: Tx, actor: string, legId: string, code: string, now: Date = new Date()): Promise<void> {
  if (!isPerson(actor)) throw new SourcingError('invalid', 'A person records this.');
  if (!PROTECTION_DECLINE_CODES.includes(code)) throw new SourcingError('invalid', 'Choose why the partner declined, from the list.');
  const l = await lockLeg(tx, legId);
  const { state } = await stateOfRow(tx, l);
  if (state !== 'protection_sent' && state !== 'reply_in') throw new SourcingError('conflict', 'The protection document has not been sent, or the step is already over.');
  await tx.query(`UPDATE booking_leg SET protection_declined_at = $2, protection_decline_code = $3 WHERE id = $1`, [l.id, now, code]);
  await tx.query(`UPDATE rfq_message SET status = 'cancelled', updated_at = now() WHERE id = $1 AND status = 'draft'`, [l.confirmation_message_id]);
  await addTimeline(tx, { rfqId: l.rfq_id, actor, kind: 'booking.protection_declined', data: { partner_id: l.partner_id, reason: code } });
  await audit(tx, { actor, action: 'protection.declined', entity: 'booking_leg', entityId: l.id, data: { rfq: l.rfq_id, partner_id: l.partner_id, reason: code } });
  await recordReview(tx, { kind: 'booking', actor, field: 'document_declined', rfqId: l.rfq_id, systemAnswer: null, personAnswer: code });
}

// ───────────────────────── the booking confirmation ─────────────────────────
/** A person writes the booking confirmation to this partner: a DRAFT (nothing is sent). The partner's own rate and words, our reference, the route, the cargo and the parties under ask-once choice 2. One per leg. */
export async function draftBooking(tx: Tx, actor: string, legId: string, o: { now?: Date } = {}): Promise<{ messageId: string; created: boolean }> {
  if (!isPerson(actor)) throw new SourcingError('invalid', 'A person writes this.');
  const l = await lockLeg(tx, legId);
  const rfq = await rfqOf(tx, l.rfq_id);
  wonOnly(rfq.status);
  if (l.confirmation_message_id) {
    const m = (await tx.query(`SELECT status FROM rfq_message WHERE id = $1`, [l.confirmation_message_id])).rows[0];
    if (m && m.status !== 'cancelled' && m.status !== 'failed') return { messageId: l.confirmation_message_id, created: false };
  }
  const why = await bookingBlocked(tx, l);
  if (why) throw new SourcingError('conflict', why);
  const partner = (await tx.query(`SELECT name, emails FROM freight_partner WHERE id = $1`, [l.partner_id])).rows[0];
  if (!(partner.emails as string[]).length) throw new SourcingError('invalid', `${partner.name} has no email address on file. Add one on the Partners page first.`);
  const lanes = (await loadRfqLanes(tx, l.rfq_id)).filter((x) => !(l.lane_ids as string[]).length || (l.lane_ids as string[]).includes(x.id));
  const pq = (await tx.query(
    `SELECT q.currency, q.unit_amount, q.unit, q.carrier, to_char(q.etd, 'YYYY-MM-DD') AS etd_str, q.received_at, rp.subject AS their_subject FROM partner_quote q LEFT JOIN partner_reply rp ON rp.id = q.reply_id AND rp.tenant_id = q.tenant_id WHERE q.id = $1`, [l.partner_quote_id])).rows[0];
  if (!pq) throw new SourcingError('conflict', 'The partner quote this booking rests on could not be found.');
  const r = (await tx.query(`SELECT goods, weight_kg, volume_cbm, incoterm, dangerous_goods, reefer, out_of_gauge, to_char(ready_date, 'YYYY-MM-DD') AS ready FROM rfq WHERE id = $1`, [l.rfq_id])).rows[0];
  const parties: PartyLine[] = await bookingParties(tx, l.rfq_id);
  const detail = (rfq.assignee_id ? await choiceValue({ tx }, rfq.assignee_id, 'shipper_details_in_booking') : 'with_contact') as PartyDetail;
  const company = await companyInfo(tx);
  const m = partnerBookingMessage({
    reference: rfq.reference, partner: { name: partner.name }, company: company.name,
    lanes: lanes.map((x) => ({ mode: x.mode, origin: { name: x.originName, locode: x.originLocode ?? '' }, destination: { name: x.destName, locode: x.destLocode ?? '' }, equipment: x.equipment })),
    quote: { currency: String(pq.currency).trim(), unitAmount: Number(pq.unit_amount), unit: pq.unit, carrier: pq.carrier, etd: pq.etd_str, receivedOn: day(pq.received_at), theirSubject: pq.their_subject },
    cargo: { goods: r.goods, weightKg: r.weight_kg == null ? null : Number(r.weight_kg), volumeCbm: r.volume_cbm == null ? null : Number(r.volume_cbm), incoterm: r.incoterm, readyDate: r.ready, dangerousGoods: r.dangerous_goods, reefer: r.reefer, outOfGauge: r.out_of_gauge },
    parties, detail,
  });
  await assertNoCustomerBooking(tx, l.rfq_id, { subject: m.subject, body: m.body }, partner.emails);
  assertNoPlaceholder('a draft', [m.subject, m.body]);   // name shield (decision 28)
  const id = (await tx.query(
    `INSERT INTO rfq_message (tenant_id, rfq_id, kind, recipient_basis, to_addrs, subject, body, language, in_reply_to, mailbox_id, partner_id, leg_id, lane_ids, created_by)
     VALUES (app_current_tenant(), $1, 'partner_booking', 'partner', $2, $3, $4, 'en', NULL, $5, $6, $7, $8, $9) RETURNING id`,
    [l.rfq_id, partner.emails, m.subject, m.body, rfq.source_mailbox_id, l.partner_id, l.id, (l.lane_ids as string[]).length ? l.lane_ids : null, actor])).rows[0].id as string;
  await stampFooter(tx, id, 'rfq.partner_booking', await footerOwner(tx, actor, l.rfq_id));
  await tx.query(`UPDATE booking_leg SET confirmation_message_id = $2 WHERE id = $1`, [l.id, id]);
  await addTimeline(tx, { rfqId: l.rfq_id, actor, kind: 'booking.drafted', data: { partner_id: l.partner_id, message_id: id, detail } });
  await audit(tx, { actor, action: 'booking.drafted', entity: 'booking_leg', entityId: l.id, data: { rfq: l.rfq_id, partner_id: l.partner_id, message_id: id } });
  void o;
  return { messageId: id, created: true };
}

/** A person says they sent the booking confirmation from their own mail (decision 42): recorded as confirmed `by_hand`; no mail is made and any unsent draft is cancelled. */
export async function markBookingSentByHand(tx: Tx, actor: string, legId: string, now: Date = new Date()): Promise<void> {
  if (!isPerson(actor)) throw new SourcingError('invalid', 'A person records this.');
  const l = await lockLeg(tx, legId);
  const rfq = await rfqOf(tx, l.rfq_id);
  wonOnly(rfq.status);
  const { state, facts } = await stateOfRow(tx, l);
  if (state !== 'ready') throw new SourcingError('conflict', state === 'confirmed' ? 'This booking is already confirmed.' : 'The booking confirmation cannot be recorded yet: finish the earlier step first.');
  if (facts.confirmationDraft === 'sending') throw new SourcingError('conflict', 'The booking confirmation is being sent right now.');   // a draft that WAS sent but whose leg was not confirmed (the hook failed) can be recorded here
  if (l.confirmation_message_id) await tx.query(`UPDATE rfq_message SET status = 'cancelled', updated_at = now() WHERE id = $1 AND status IN ('draft', 'failed')`, [l.confirmation_message_id]);
  await tx.query(`UPDATE booking_leg SET confirmed_at = $2, confirmed_by = $3, confirmed_how = 'by_hand' WHERE id = $1`, [l.id, now, userId(actor)]);
  await afterConfirmed(tx, actor, l.rfq_id, l.id, 'by_hand', now);
  await recordReview(tx, { kind: 'booking', actor, field: 'sent_by_hand', rfqId: l.rfq_id, systemAnswer: null, personAnswer: 'sent_by_hand' });
}

async function afterConfirmed(tx: Tx, actor: string, rfqId: string, legId: string, how: 'sent' | 'by_hand', now: Date): Promise<void> {
  const legs = (await tx.query(currentLegsSql, [rfqId])).rows as LegRow[];
  const all = legs.length > 0 && legs.every((x) => x.confirmed_at && !x.booking_declined_at);
  if (all) await tx.query(`UPDATE rfq SET booking_confirmed_at = $2, updated_at = now() WHERE id = $1 AND booking_confirmed_at IS NULL`, [rfqId, now]);
  await addTimeline(tx, { rfqId, actor, kind: 'booking.confirmed', data: { leg: legId, how, all_confirmed: all } });
  await audit(tx, { actor, action: 'booking.confirmed', entity: 'booking_leg', entityId: legId, data: { rfq: rfqId, how, all_confirmed: all } });
  await movePassedOn(tx, rfqId, 'confirmation_sent', now);
}

/** The Send route's record step calls this in the SAME transaction as recordSent: a booking confirmation that went out confirms its leg. Any other kind is ignored. */
export async function onMessageSent(tx: Tx, a: { messageId: string; rfqId: string; userId: string; kind: string; now?: Date }): Promise<void> {
  if (a.kind !== 'partner_booking') return;
  const now = a.now ?? new Date();
  // The mail is already on its way when this runs (the Send route's record step): a failure here must NEVER leave a SENT mail unrecorded. The work runs inside a savepoint; on failure it is undone, an audit row
  // 'booking.hook_failed' says so (ids and a short reason, never text), and recordSent still commits. The coordinator then records the leg with "I sent it myself" (allowed for a draft that was sent).
  await tx.query('SAVEPOINT booking_on_sent');
  try {
    const l = (await tx.query(`SELECT * FROM booking_leg WHERE confirmation_message_id = $1 AND cancelled_at IS NULL FOR UPDATE`, [a.messageId])).rows[0] as LegRow | undefined;
    if (!l || l.confirmed_at) { await tx.query('RELEASE SAVEPOINT booking_on_sent'); return; }
    await tx.query(`UPDATE booking_leg SET confirmed_at = $2, confirmed_by = $3, confirmed_how = 'sent' WHERE id = $1`, [l.id, now, a.userId]);
    await afterConfirmed(tx, `user:${a.userId}`, a.rfqId, l.id, 'sent', now);
    await tx.query('RELEASE SAVEPOINT booking_on_sent');
  } catch (e) {
    await tx.query('ROLLBACK TO SAVEPOINT booking_on_sent');
    console.error(`[booking] the hook after message ${a.messageId} failed: ${e instanceof Error ? e.message : 'error'}`);
    await audit(tx, { actor: `user:${a.userId}`, action: 'booking.hook_failed', entity: 'rfq_message', entityId: a.messageId, data: { rfq: a.rfqId, reason: (e instanceof Error ? e.message : 'error').slice(0, 200) } });
  }
}

/** A person records that the partner refused the booking, with a reason from the list. "Booking confirmed" is removed; the partner's won quote is labelled withdrawn (decision 47). */
export async function recordBookingDeclined(tx: Tx, actor: string, legId: string, code: string, now: Date = new Date()): Promise<void> {
  if (!isPerson(actor)) throw new SourcingError('invalid', 'A person records this.');
  if (!BOOKING_DECLINE_CODES.includes(code)) throw new SourcingError('invalid', 'Choose why the partner declined, from the list.');
  const l = await lockLeg(tx, legId);
  const { state } = await stateOfRow(tx, l);
  if (state !== 'confirmed') throw new SourcingError('conflict', 'Only a booking whose confirmation was sent can be recorded as declined.');
  await tx.query(`UPDATE booking_leg SET booking_declined_at = $2, booking_decline_code = $3 WHERE id = $1`, [l.id, now, code]);
  await tx.query(`UPDATE rfq SET booking_confirmed_at = NULL, updated_at = now() WHERE id = $1`, [l.rfq_id]);
  if (l.partner_quote_id) await tx.query(`UPDATE partner_quote SET outcome = 'withdrawn', reason_code = 'partner_withdrew' WHERE id = $1`, [l.partner_quote_id]);
  await addTimeline(tx, { rfqId: l.rfq_id, actor, kind: 'booking.declined', data: { partner_id: l.partner_id, reason: code } });
  await audit(tx, { actor, action: 'booking.declined', entity: 'booking_leg', entityId: l.id, data: { rfq: l.rfq_id, partner_id: l.partner_id, reason: code } });
  await recordReview(tx, { kind: 'booking', actor, field: 'booking_declined', rfqId: l.rfq_id, systemAnswer: null, personAnswer: code });
}

/** What a person types after the partner's reply: the booking number, vessel and voyage, sailing date and cut-offs (their own words, short; nothing is copied from the partner's mail). */
export async function saveBookingDetails(tx: Tx, actor: string, legId: string, d: { bookingNumber?: string | null; vesselVoyage?: string | null; sailingDate?: string | null; cutoffNote?: string | null }): Promise<void> {
  if (!isPerson(actor)) throw new SourcingError('invalid', 'A person types these.');
  const cap = (v: string | null | undefined, n: number, what: string) => { if ((v ?? '').trim().length > n) throw new SourcingError('invalid', `${what} is too long (${n} characters at most).`); return clip(v, n); };
  const bn = cap(d.bookingNumber, 60, 'The booking number'), vv = cap(d.vesselVoyage, 120, 'The vessel and voyage'), co = cap(d.cutoffNote, 300, 'The cut-off note');
  if (d.sailingDate && !/^\d{4}-\d{2}-\d{2}$/.test(d.sailingDate)) throw new SourcingError('invalid', 'Give the sailing date as year-month-day.');
  const l = await lockLeg(tx, legId);
  const { state } = await stateOfRow(tx, l);
  if (state !== 'confirmed') throw new SourcingError('conflict', 'These are typed after the booking confirmation was sent.');
  await tx.query(`UPDATE booking_leg SET booking_number = $2, vessel_voyage = $3, sailing_date = $4, cutoff_note = $5 WHERE id = $1`, [l.id, bn, vv, d.sailingDate ?? null, co]);
  await addTimeline(tx, { rfqId: l.rfq_id, actor, kind: 'booking.details', data: { partner_id: l.partner_id } });
  await audit(tx, { actor, action: 'booking.details', entity: 'booking_leg', entityId: l.id, data: { rfq: l.rfq_id, partner_id: l.partner_id } });
}

/** "Looks right": the shipper and the consignee (and the notify party, if any) on the RFQ are confirmed by a person once (decision 43). */
export async function confirmParties(tx: Tx, actor: string, rfqId: string): Promise<{ confirmed: number }> {
  if (!isPerson(actor)) throw new SourcingError('invalid', 'A person confirms the parties.');
  const rows = (await tx.query(`SELECT role FROM rfq_party WHERE rfq_id = $1 AND source = 'mail' AND trim(name) <> ''`, [rfqId])).rows;
  const names = (await tx.query(`SELECT role FROM rfq_party WHERE rfq_id = $1 AND trim(name) <> ''`, [rfqId])).rows.map((x) => x.role as string);
  if (!names.includes('shipper') || !names.includes('consignee')) throw new SourcingError('conflict', 'Name the shipper and the consignee on the RFQ first.');
  await tx.query(`UPDATE rfq_party SET source = 'person' WHERE rfq_id = $1 AND source = 'mail'`, [rfqId]);
  await addTimeline(tx, { rfqId, actor, kind: 'booking.parties_confirmed', data: { roles: rows.map((x) => x.role) } });
  await audit(tx, { actor, action: 'booking.parties_confirmed', entity: 'rfq', entityId: rfqId, data: { roles: rows.map((x) => x.role) } });
  await recordReview(tx, { kind: 'parties', actor, field: 'confirm', rfqId, systemAnswer: names, personAnswer: 'looks_right' });
  return { confirmed: rows.length };
}

/**
 * The person's FIRST answer to ask-once choice 1 (decision 38), given inline on the Booking card of a won RFQ: the won RFQs they hold that have no moment yet (the one that made the question come up) take it, so the
 * question governs the RFQ that asked it; a LATER change (through Aqeel or "My choices") applies to later RFQs only and never touches these. Returns how many RFQs took it.
 */
export async function applyFirstPassedOnAnswer(tx: Tx, userIdOf: string, value: string, now: Date = new Date()): Promise<number> {
  if (value !== 'partner_reply' && value !== 'confirmation_sent') return 0;
  const rows = (await tx.query(`UPDATE rfq SET handover_moment = $2 WHERE assignee_id = $1 AND status = 'won' AND handover_moment IS NULL AND passed_on_at IS NULL RETURNING id`, [userIdOf, value])).rows;
  for (const r of rows) await movePassedOn(tx, r.id, value, now);
  return rows.length;
}
