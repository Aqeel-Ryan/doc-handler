import type { Tx } from '@spot/db';
import { addTimeline, audit, factsOf, invalidateFor, loadPortResolver, openRevision, portModeOfLane, recordFieldSources, recordReview } from '@spot/kernel';
import { NotReady, upsertQuestionsDraft } from '@spot/intake/service';
import { screenRfq } from '@spot/sanctions/service';
import { discardRequestDraft, startSourcing } from '@spot/sourcing/service';
import { loadCurrent, type Change, type Changes } from './current.ts';
import { AnswerError } from './errors.ts';
import type { OutcomePorts } from './ports.ts';

const INCOTERMS = ['EXW', 'FCA', 'FAS', 'FOB', 'CFR', 'CIF', 'CPT', 'CIP', 'DAP', 'DPU', 'DDP'];
const PARTNER_KINDS = ['partner_request', 'partner_reminder', 'partner_followup'];

interface Proposal { id: string; rfq_id: string; kind: 'change' | 'cancel'; status: string; changes: Changes }
async function openProposal(tx: Tx, rfqId: string, proposalId: string, kind: 'change' | 'cancel'): Promise<Proposal> {
  const p = (await tx.query(`SELECT id, rfq_id, kind, status, changes FROM amendment_proposal WHERE id = $1 AND rfq_id = $2 FOR UPDATE`, [proposalId, rfqId])).rows[0] as Proposal | undefined;
  if (!p || p.kind !== kind) throw new AnswerError('not_found', 'That request could not be found.');
  if (p.status !== 'open') throw new AnswerError('conflict', p.status === 'applied' ? 'This has already been decided.' : `This was already ${p.status}.`);
  return p;
}

export interface ApplyResult { applied: string[]; supersededQuotes: number; draftsDiscarded: number; newDrafts: number; draftsNotMade: string[] | null; needsNewComparison: true; quotationStays: boolean;
  /** Decision 53: the version the customer holds when a quotation had been SENT: the RFQ is now in "revision open" and a new version may be made (null: no sent quotation, nothing to revise). */
  revisionOpened: number | null;
  /** Decision 44c: the confirmations that rested on what the customer changed (asked again) and the ones that did not (they stand, and answer again when the same words come back). From the dependency map in @spot/kernel. */
  reasked: string[]; standing: string[] }

/**
 * A person's click: the changes become the RFQ's values (through the same columns the RFQ edit writes; a place must resolve through the place resolver, else nothing is applied and the
 * person is told which place and what it may be), then the RFQ is REVISED: partner quotes set aside, unsent partner drafts thrown away, new drafts written (never sent), the comparison
 * marked as run again, the choice cleared, the stage back to sourcing, the sanctions screen run again. The sent quotation is NOT touched here (decision 53): the RFQ goes into "revision open" (the comparison, the choice and a NEW VERSION are allowed), the customer keeps holding the earlier version until the new one is SENT, and it is then marked replaced.
 */
export async function applyAmendment(tx: Tx, actor: string, rfqId: string, proposalId: string, now = new Date()): Promise<ApplyResult> {
  const p = await openProposal(tx, rfqId, proposalId, 'change');
  const cur = await loadCurrent(tx, rfqId, true);
  if (cur.status !== 'open') throw new AnswerError('conflict', cur.status === 'paused' ? 'This RFQ is paused. Resume it first.' : 'This RFQ is closed.');
  const ch = p.changes;
  const keys = Object.keys(ch) as Array<keyof Changes>;
  if (!keys.length) throw new AnswerError('invalid', 'There is nothing to apply.');
  const to = (k: keyof Changes): Change['to'] => ch[k]!.to;
  const rfqSet: Record<string, unknown> = {};
  const laneSet: Record<string, unknown> = {};
  const equipment: Record<string, unknown> = { ...cur.equipment };
  let equipmentChanged = false;
  const resolver = await loadPortResolver(tx);
  for (const k of keys) {
    const v = to(k);
    switch (k) {
      case 'containers': case 'trucks': case 'pallets': {
        const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > 10000) throw new AnswerError('invalid', 'That quantity is not a whole number above zero.');
        equipment[k === 'containers' ? 'count' : k] = n; equipmentChanged = true; break;
      }
      case 'weight_kg': case 'volume_cbm': { const n = Number(v); if (!Number.isFinite(n) || n < 0) throw new AnswerError('invalid', 'That figure is not valid.'); rfqSet[k] = n; break; }
      case 'goods': rfqSet.goods = String(v).slice(0, 2000); break;
      case 'incoterm': { const c = String(v).toUpperCase(); if (!INCOTERMS.includes(c)) throw new AnswerError('invalid', `${c} is not an Incoterm.`); rfqSet.incoterm = c; break; }
      case 'ready_date': case 'needed_by': { if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v))) throw new AnswerError('invalid', 'That date is not valid.'); rfqSet[k] = v; break; }
      case 'transshipment': rfqSet.transshipment_pref = v === 'direct_only' ? 'direct_only' : 'acceptable'; if (v === 'direct_only' || v === 'acceptable') rfqSet.via_hub_locode = null; break;
      case 'origin': case 'destination': {
        const mode = (cur.mode ?? 'FCL') as 'FCL' | 'LCL' | 'AIR' | 'FTL' | 'LTL';
        const x = resolver.resolve(String(v), null, portModeOfLane(mode));
        if (x.status !== 'known') throw new AnswerError('needs_person', `Spot cannot tell which place “${String(v)}” is. Choose it by hand on the RFQ, then dismiss this.`, { field: k, text: String(v), suggestions: x.status === 'uncertain' ? x.suggestions : [] });
        if (k === 'origin') { laneSet.origin_text = String(v); laneSet.origin_locode = x.code; } else { laneSet.dest_text = String(v); laneSet.dest_locode = x.code; }
        break;
      }
    }
  }
  if (equipmentChanged) laneSet.equipment = JSON.stringify(equipment);
  const rk = Object.keys(rfqSet);
  if (rk.length) await tx.query(`UPDATE rfq SET ${rk.map((c, i) => `${c} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1`, [rfqId, ...rk.map((c) => rfqSet[c])]);
  const lk = Object.keys(laneSet);
  await recordFieldSources(tx, { rfqId, fields: [...rk, ...(lk.includes('origin_text') || lk.includes('origin_locode') ? ['origin'] : []), ...(lk.includes('dest_text') || lk.includes('dest_locode') ? ['destination'] : []), ...(lk.includes('mode') ? ['mode'] : [])], how: 'confirmed_by_person', actor, evidence: 'The customer asked for this change; a person applied it.' });
  if (lk.length) await tx.query(`UPDATE rfq_lane SET ${lk.map((c, i) => `${c} = $${i + 2}`).join(', ')} WHERE id = $1`, [cur.laneId, ...lk.map((c) => laneSet[c])]);
  await tx.query(`UPDATE amendment_proposal SET status = 'applied', decided_by = $2, decided_at = $3 WHERE id = $1`, [proposalId, actor, now]);
  await tx.query(`UPDATE customer_answer SET handled_by = $2, handled_at = $3 WHERE id = (SELECT answer_id FROM amendment_proposal WHERE id = $1) AND handled_at IS NULL`, [proposalId, actor, now]);
  // asked once (decisions 43, 44c): only what rests on the changed facts stops carrying; every other confirmation of this RFQ stands
  const closure = await invalidateFor(tx, rfqId, factsOf(keys as string[]), actor, 'revision');
  await addTimeline(tx, { rfqId, actor, kind: 'amendment.applied', data: { fields: keys, asked_again: closure.confirmations } });
  await audit(tx, { actor, action: 'amendment.applied', entity: 'rfq', entityId: rfqId, data: { fields: keys, changes: ch } });
  await recordReview(tx, { kind: 'customer_answer', actor, field: 'amend_apply', rfqId, systemAnswer: 'proposed_change', personAnswer: 'applied', agreed: true });

  // ── revise ──
  const sq = (await tx.query(`UPDATE partner_quote SET status = 'superseded' WHERE rfq_id = $1 AND status IN ('received', 'selected') RETURNING id`, [rfqId])).rowCount ?? 0;
  const drafts = (await tx.query(`SELECT id FROM rfq_message WHERE rfq_id = $1 AND kind = ANY($2) AND status = 'draft'`, [rfqId, PARTNER_KINDS])).rows as Array<{ id: string }>;
  for (const d of drafts) await discardRequestDraft(tx, actor, d.id);
  await tx.query(`UPDATE rfq_message SET status = 'superseded', updated_at = now() WHERE rfq_id = $1 AND kind = 'partner_request' AND status = 'sent'`, [rfqId]);
  await tx.query(`UPDATE quote_option SET status = 'superseded' WHERE rfq_id = $1 AND status = 'current'`, [rfqId]);
  await tx.query(`UPDATE rfq SET chosen_option_id = NULL, selected_quote_id = NULL, chosen_ack = NULL, compared_at = NULL, updated_at = now() WHERE id = $1`, [rfqId]);
  let newDrafts = 0, notMade: string[] | null = null;
  try { newDrafts = (await startSourcing(tx, actor, rfqId, { now })).drafted.length; }
  catch (e) { if (e instanceof NotReady) notMade = e.missing.map((m) => m.text); else throw e; }
  await tx.query(`UPDATE rfq SET stage = 'sourcing', updated_at = now() WHERE id = $1`, [rfqId]);
  const quotationStays = !!(await tx.query(`SELECT 1 FROM customer_quote WHERE rfq_id = $1 AND status IN ('draft', 'sent')`, [rfqId])).rowCount;
  const revisionOpened = await openRevision(tx, actor, rfqId, now, 'amendment');
  await addTimeline(tx, { rfqId, actor, kind: 'amendment.revised', data: { partner_quotes_set_aside: sq, drafts_discarded: drafts.length, new_drafts: newDrafts, quotation_still_current: quotationStays, revision_opened: revisionOpened != null } });
  await upsertQuestionsDraft(tx, rfqId, actor);
  await screenRfq(tx, actor, rfqId, 'rfq_change');
  return { applied: keys as string[], supersededQuotes: sq, draftsDiscarded: drafts.length, newDrafts, draftsNotMade: notMade, needsNewComparison: true, quotationStays, revisionOpened, reasked: closure.confirmations, standing: closure.standing };
}

export async function dismissAmendment(tx: Tx, actor: string, rfqId: string, proposalId: string, now = new Date()): Promise<void> {
  await openProposal(tx, rfqId, proposalId, 'change');
  await tx.query(`UPDATE amendment_proposal SET status = 'dismissed', decided_by = $2, decided_at = $3 WHERE id = $1`, [proposalId, actor, now]);
  await tx.query(`UPDATE customer_answer SET handled_by = $2, handled_at = $3 WHERE id = (SELECT answer_id FROM amendment_proposal WHERE id = $1) AND handled_at IS NULL`, [proposalId, actor, now]);
  await addTimeline(tx, { rfqId, actor, kind: 'amendment.dismissed', data: {} });
  await recordReview(tx, { kind: 'customer_answer', actor, field: 'amend_dismiss', rfqId, systemAnswer: 'proposed_change', personAnswer: 'dismissed', agreed: false });
}

/** A person confirms the customer's cancellation: the RFQ ends as cancelled (the outcome port records it). */
export async function confirmCancellation(tx: Tx, actor: string, rfqId: string, proposalId: string, ports: OutcomePorts, now = new Date()): Promise<void> {
  await openProposal(tx, rfqId, proposalId, 'cancel');
  await ports.recordOutcome(tx, actor, rfqId, { outcome: 'cancelled', how: 'hand', reasonCode: 'customer_cancelled' });
  await tx.query(`UPDATE amendment_proposal SET status = 'applied', decided_by = $2, decided_at = $3 WHERE id = $1`, [proposalId, actor, now]);
  await tx.query(`UPDATE customer_answer SET handled_by = $2, handled_at = $3 WHERE id = (SELECT answer_id FROM amendment_proposal WHERE id = $1) AND handled_at IS NULL`, [proposalId, actor, now]);
  await addTimeline(tx, { rfqId, actor, kind: 'cancellation.confirmed', data: {} });
  await recordReview(tx, { kind: 'customer_answer', actor, field: 'cancel_confirm', rfqId, systemAnswer: 'cancellation_read', personAnswer: 'confirmed', agreed: true });
}

/** A person decides the customer did not mean to cancel: the RFQ is open again. */
export async function resumeAfterCancellation(tx: Tx, actor: string, rfqId: string, proposalId: string, ports: OutcomePorts, now = new Date()): Promise<void> {
  await openProposal(tx, rfqId, proposalId, 'cancel');
  const st = (await tx.query(`SELECT status FROM rfq WHERE id = $1`, [rfqId])).rows[0]?.status as string | undefined;
  if (st === 'paused') await ports.resumeRfq(tx, actor, rfqId);
  await tx.query(`UPDATE amendment_proposal SET status = 'dismissed', decided_by = $2, decided_at = $3 WHERE id = $1`, [proposalId, actor, now]);
  await tx.query(`UPDATE customer_answer SET handled_by = $2, handled_at = $3 WHERE id = (SELECT answer_id FROM amendment_proposal WHERE id = $1) AND handled_at IS NULL`, [proposalId, actor, now]);
  await addTimeline(tx, { rfqId, actor, kind: 'cancellation.resumed', data: {} });
  await recordReview(tx, { kind: 'customer_answer', actor, field: 'cancel_resume', rfqId, systemAnswer: 'cancellation_read', personAnswer: 'resumed', agreed: false });
}

/** A person looked at an answer that needed them. */
export async function markHandled(tx: Tx, actor: string, rfqId: string, answerId: string): Promise<void> {
  const r = await tx.query(`UPDATE customer_answer SET handled_by = $3, handled_at = now() WHERE id = $1 AND rfq_id = $2 AND handled_at IS NULL RETURNING id`, [answerId, rfqId, actor]);
  if (!r.rowCount) {
    if (!(await tx.query(`SELECT 1 FROM customer_answer WHERE id = $1 AND rfq_id = $2`, [answerId, rfqId])).rowCount) throw new AnswerError('not_found', 'That answer could not be found.');
    throw new AnswerError('conflict', 'This answer was already looked at.');
  }
  await addTimeline(tx, { rfqId, actor, kind: 'customer.answer_handled', data: {} });
  await recordReview(tx, { kind: 'customer_answer', actor, field: 'handled', rfqId, systemAnswer: null, personAnswer: 'handled' });
}
