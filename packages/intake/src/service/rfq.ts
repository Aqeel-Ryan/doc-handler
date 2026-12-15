import type { Tx } from '@spot/db';
import { addTimeline, audit, canPassOn, recordFieldSources, recordReview, assertNoPlaceholderIn } from '@spot/kernel';
import { cleanCargoFacts, type CargoChecks, type CargoFacts } from '@spot/kernel/cargo';
import { cargoFactsColumn } from './cargo-check.ts';
import { decideAssignment, type Assignment } from './assignment.ts';
import { nextReference } from './reference.ts';

export type Mode = 'FCL' | 'LCL' | 'AIR' | 'FTL' | 'LTL';
export type Source = 'common_mailbox' | 'own_mailbox' | 'inside_mail' | 'form' | 'paste' | 'whatsapp';
export type TransshipmentPref = 'direct_only' | 'acceptable' | 'via_hub';

export interface NewLane { mode: Mode | null; originText: string | null; originLocode: string | null; destText: string | null; destLocode: string | null; equipment: Record<string, unknown> }
export interface Note { field?: string; kind?: string; text: string; options?: unknown; /** A value the mail only hints at, offered for one press of Confirm (decision 80). */ suggest?: string }

/** Everything a new RFQ is made of. A value that was not read stays null: nothing is guessed. */
export interface NewRfq {
  source: Source;
  actor: string;                         // user:<id> or system:intake
  customerId?: string | null; contactId?: string | null;
  customerEmail?: string | null; customerNameRead?: string | null; customerRef?: string | null;
  customerPickNeeded?: 'customer' | 'contact' | null;
  goods?: string | null; weightKg?: number | null; volumeCbm?: number | null; pieces?: unknown[];
  dangerousGoods?: boolean; reefer?: boolean; outOfGauge?: boolean;
  /** What the customer stated about the pieces (decision 49), each with its sentence: the rules' facts, or (round 3.3) the facts the model and the rules agree on. Stored in rfq.cargo_facts, with a source row for each fact. */
  cargoFacts?: CargoFacts;
  /** The facts the model and the rules did not agree on: stored under rfq.cargo_facts.to_check (never as a fact), for a person to confirm or remove. */
  cargoChecks?: CargoChecks;
  incoterm?: string | null; customerRole?: 'buyer' | 'seller' | null;
  readyDate?: string | null; neededBy?: string | null;
  transshipmentPref?: TransshipmentPref; viaHubLocode?: string | null;
  lane: NewLane;
  /** Decision 7: the second lane the customer's words stated plainly. */
  secondLane?: NewLane | null;
  flags?: Note[]; assumptions?: Note[]; openQuestions?: Note[];
  heldReason?: string | null;
  requestedById?: string | null; requestedByEmail?: string | null; requestedByName?: string | null;
  forwardedById?: string | null; forwardedByEmail?: string | null;
  createdById?: string | null;
  assignment: Assignment;
  sourceMailboxId?: string | null; sourceLedgerId?: string | null;
  threadMessageId?: string | null; threadSubject?: string | null;
  unverifiedSender?: boolean;
  possibleDuplicateOf?: string | null;
  /** Where customerEmail came from. Only 'verified_sender' (the verified sender of the mail the RFQ is made from) is confirmed at once; every other source is "address not confirmed". */
  customerEmailSource?: CustomerEmailSource | null;
  /** Addresses written inside an instruction in the text: never the customer's, listed as "mentioned in the text, not used". */
  mentionedEmails?: string[];
  /** How the header values came: read by rules or by the model (modelTask names the task), or typed by a person. Written to rfq_field_source; nothing reads it back to decide. */
  fieldSource?: { how: 'read_by_model' | 'read_by_rules' | 'confirmed_by_person' | 'typed'; modelTask?: string | null; evidence?: string | null };
  now?: Date;
}
export type CustomerEmailSource = 'verified_sender' | 'unverified_sender' | 'forward_header' | 'forward_no_header' | 'inside_request' | 'pasted' | 'typed';

/** Each kept sentence (a note that may quote the customer's words, an image read's evidence) is at most this long: "the full text of customer mail is not stored; short sentences that support a value are". */
export const KEPT_SENTENCE_MAX = 300;
export const keptSentence = (s: string): string => s.slice(0, KEPT_SENTENCE_MAX);
const keptNotes = (notes: Note[] | undefined): Note[] => (notes ?? []).map((x) => ({ ...x, text: keptSentence(String(x.text ?? '')) }));

/**
 * Our customer is the buyer on an import and the seller on an export (the company's country against the lane's ends). Cross-trade: unknown, the coordinator is asked.
 * Returns null when it cannot tell (a place not confirmed, or neither end in the company's country).
 */
export function defaultCustomerRole(companyCountry: string, originCountry: string | null, destCountry: string | null): 'buyer' | 'seller' | null {
  const c = companyCountry.toUpperCase();
  if (destCountry?.toUpperCase() === c && originCountry?.toUpperCase() !== c) return 'buyer';
  if (originCountry?.toUpperCase() === c && destCountry?.toUpperCase() !== c) return 'seller';
  return null;
}

export async function createRfq(tx: Tx, n: NewRfq): Promise<{ id: string; reference: string }> {
  const now = n.now ?? new Date();
  const reference = await nextReference(tx, now);
  const company = (await tx.query(`SELECT trim(country) AS country FROM company`)).rows[0];
  const ctry = async (code: string | null) => (code ? ((await tx.query(`SELECT trim(country) AS c FROM ref_unlocode WHERE code = $1`, [code])).rows[0]?.c as string | undefined) ?? null : null);
  const role = n.customerRole === undefined ? defaultCustomerRole(company.country, await ctry(n.lane.originLocode), await ctry((n.secondLane ?? n.lane).destLocode)) : n.customerRole;
  // name shield (decision 28): what was read from the mail (by the rules or by the model through the gateway) holds no placeholder; the evidence sentences of the cargo facts too
  assertNoPlaceholderIn('an RFQ', { name: n.customerNameRead, requestedBy: n.requestedByName, goods: n.goods, facts: n.cargoFacts, flags: n.flags, assumptions: n.assumptions, questions: n.openQuestions });
  const a = n.assignment;
  const row = (await tx.query(
    `INSERT INTO rfq (tenant_id, reference, customer_id, contact_id, goods, weight_kg, volume_cbm, pieces, dangerous_goods, reefer, out_of_gauge, incoterm,
        customer_role, customer_role_set_by, ready_date, needed_by, transshipment_pref, via_hub_locode, assignee_id, assigned_how, assigned_note, assigned_at,
        created_by_id, forwarded_by_id, forwarded_by_email, requested_by_id, requested_by_email, requested_by_name, source, source_mailbox_id, source_ledger_id,
        thread_message_id, thread_subject, flags, assumptions, open_questions, held_reason, customer_pick_needed, customer_email, customer_name_read, customer_ref,
        unverified_sender, possible_duplicate_of, customer_email_source, customer_email_confirmed_at, mentioned_emails, cargo_facts)
     VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29, $30,
        $31, $32, $33, $34, $35, $36, $37, $38, $39, $40, $41, $42, $43, $44, $45, $46)
     RETURNING id`,
    [reference, n.customerId ?? null, n.contactId ?? null, n.goods ?? null, n.weightKg ?? null, n.volumeCbm ?? null, JSON.stringify(n.pieces ?? []), !!n.dangerousGoods, !!n.reefer, !!n.outOfGauge,
      n.incoterm ?? null, role, role ? 'default' : null, n.readyDate ?? null, n.neededBy ?? null, n.transshipmentPref ?? 'acceptable', n.viaHubLocode ?? null,
      a.assigneeId, a.how ?? (n.source === 'form' || n.source === 'paste' ? 'created' : null), a.note, a.assigneeId ? now : null,
      n.createdById ?? null, n.forwardedById ?? null, n.forwardedByEmail ?? null, n.requestedById ?? null, n.requestedByEmail ?? null, n.requestedByName ?? null,
      n.source, n.sourceMailboxId ?? null, n.sourceLedgerId ?? null, n.threadMessageId ?? null, n.threadSubject?.slice(0, 300) ?? null,
      JSON.stringify(keptNotes(n.flags)), JSON.stringify(keptNotes(n.assumptions)), JSON.stringify(keptNotes(n.openQuestions)), n.heldReason ?? null, n.customerPickNeeded ?? null,
      n.customerEmail ?? null, n.customerNameRead ?? null, n.customerRef ?? null, !!n.unverifiedSender, n.possibleDuplicateOf ?? null,
      n.customerEmail ? (n.customerEmailSource ?? 'typed') : null, n.customerEmail && n.customerEmailSource === 'verified_sender' ? now : null,
      [...new Set((n.mentionedEmails ?? []).map((x) => x.toLowerCase()))].filter((x) => x !== n.customerEmail?.toLowerCase()).slice(0, 10), JSON.stringify(cargoFactsColumn(n.cargoFacts ?? {}, n.cargoChecks ?? {}))])).rows[0];
  await tx.query(
    `INSERT INTO rfq_lane (tenant_id, rfq_id, seq, mode, origin_locode, origin_text, dest_locode, dest_text, equipment, added_by) VALUES (app_current_tenant(), $1, 1, $2, $3, $4, $5, $6, $7, $8)`,
    [row.id, n.lane.mode, n.lane.originLocode, n.lane.originText, n.lane.destLocode, n.lane.destText, JSON.stringify(n.lane.equipment), n.actor]);
  if (n.secondLane) {
    const l = n.secondLane;
    await tx.query(
      `INSERT INTO rfq_lane (tenant_id, rfq_id, seq, mode, origin_locode, origin_text, dest_locode, dest_text, equipment, added_by) VALUES (app_current_tenant(), $1, 2, $2, $3, $4, $5, $6, $7, $8)`,
      [row.id, l.mode, n.lane.destLocode, n.lane.destText, l.destLocode, l.destText, JSON.stringify(l.equipment), 'system:spot']);   // lanes join by construction: lane 2 starts where lane 1 ends
    await addTimeline(tx, { rfqId: row.id, actor: n.actor, kind: 'lane.added', data: { seq: 2, mode: l.mode, from: n.lane.destLocode ?? n.lane.destText, to: l.destLocode ?? l.destText } });
  }
  if (n.fieldSource) {
    const set: string[] = [];
    if (n.goods) set.push('goods'); if (n.weightKg != null) set.push('weight_kg'); if (n.volumeCbm != null) set.push('volume_cbm'); if (n.incoterm) set.push('incoterm'); if (n.readyDate) set.push('ready_date'); if (n.neededBy) set.push('needed_by');
    if (n.lane.originText || n.lane.originLocode) set.push('origin'); if (n.lane.destText || n.lane.destLocode) set.push('destination'); if (n.lane.mode) set.push('mode');
    await recordFieldSources(tx, { rfqId: row.id, fields: set, how: n.fieldSource.how, actor: n.actor, evidence: n.fieldSource.evidence, modelTask: n.fieldSource.modelTask });
  }
  // the cargo facts the customer stated: one source row each, with the customer's sentence (decision 47 and 49)
  // an agreed fact (model and rules read the same) is two rows: the rules' and the model's (append-only provenance, migration 0056)
  for (const [key, fact] of Object.entries(cleanCargoFacts(n.cargoFacts ?? {}))) {
    await recordFieldSources(tx, { rfqId: row.id, fields: [`cargo_${key}`], how: fact.how === 'typed' ? 'typed' : fact.how === 'confirmed_by_person' ? 'confirmed_by_person' : 'read_by_rules', actor: n.actor, evidence: fact.evidence });
    if (fact.how === 'agreed') await recordFieldSources(tx, { rfqId: row.id, fields: [`cargo_${key}`], how: 'read_by_model', actor: n.actor, evidence: fact.evidence, modelTask: 'enquiry' });
  }
  await addTimeline(tx, { rfqId: row.id, actor: n.actor, kind: 'rfq.created', data: { reference, source: n.source, mode: n.lane.mode } });
  if (a.assigneeId) await addTimeline(tx, { rfqId: row.id, actor: n.actor, kind: 'rfq.assigned', data: { to: a.assigneeId, how: a.how ?? 'created' } });
  else await addTimeline(tx, { rfqId: row.id, actor: n.actor, kind: 'rfq.unassigned', data: { note: a.note } });
  if (n.possibleDuplicateOf) await addTimeline(tx, { rfqId: row.id, actor: n.actor, kind: 'rfq.possible_duplicate', data: { of: n.possibleDuplicateOf } });
  await audit(tx, { actor: n.actor, action: 'rfq.created', entity: 'rfq', entityId: row.id, data: { reference, source: n.source } });
  return { id: row.id, reference };
}

export class RfqError extends Error { constructor(readonly code: 'not_found' | 'taken' | 'forbidden' | 'invalid' | 'closed', message: string) { super(message); } }

/** Any coordinator (or an Owner marked also a coordinator) takes an unassigned RFQ. Two at once: one wins, the other gets `taken`. */
export async function claimRfq(tx: Tx, rfqId: string, userId: string): Promise<void> {
  const how = ((await tx.query(`SELECT assigned_how FROM rfq WHERE id = $1`, [rfqId])).rows[0]?.assigned_how as string | null | undefined) ?? null;
  const r = await tx.query(`UPDATE rfq SET assignee_id = $2, assigned_how = 'claimed', assigned_note = NULL, assigned_at = now(), updated_at = now() WHERE id = $1 AND assignee_id IS NULL AND status IN ('open', 'paused') RETURNING reference`, [rfqId, userId]);
  if (!r.rowCount) {
    const exists = (await tx.query(`SELECT assignee_id, status FROM rfq WHERE id = $1`, [rfqId])).rows[0];
    if (!exists) throw new RfqError('not_found', 'That RFQ could not be found.');
    if (exists.status !== 'open' && exists.status !== 'paused') throw new RfqError('closed', 'This RFQ is closed, so it cannot be claimed.');   // not a lost race: nobody else took it
    throw new RfqError('taken', 'Someone else has just claimed this RFQ.');
  }
  await addTimeline(tx, { rfqId, actor: `user:${userId}`, kind: 'rfq.claimed', data: { by: userId } });
  await audit(tx, { actor: `user:${userId}`, action: 'rfq.claimed', entity: 'rfq', entityId: rfqId });
  await recordReview(tx, { kind: 'assignment', actor: `user:${userId}`, field: 'claim', rfqId, systemAnswer: how ?? 'unassigned', personAnswer: 'claimed', agreed: null });
}

/**
 * The assignee passes their own RFQ to another coordinator, and nobody else does: not the Owner, not a Manager, not the Admin. The former assignee reads it afterwards, and cannot edit.
 * (An RFQ is released to "unassigned" only when the Admin deactivates its holder: packages/access/src/team.ts.) The person it goes to must be an active coordinator.
 */
export async function passOnRfq(tx: Tx, rfqId: string, by: { id: string; role: string; alsoCoordinator?: boolean }, toUserId: string): Promise<void> {
  const r = (await tx.query(`SELECT assignee_id, assigned_how FROM rfq WHERE id = $1 FOR UPDATE`, [rfqId])).rows[0];
  if (!r) throw new RfqError('not_found', 'That RFQ could not be found.');
  if (!canPassOn({ userId: by.id, role: by.role as 'owner', alsoCoordinator: by.alsoCoordinator }, r)) throw new RfqError('forbidden', 'You can pass on only an RFQ that is yours.');
  const u = (await tx.query(`SELECT 1 FROM app_user WHERE id = $1 AND status = 'active' AND (role = 'coordinator' OR (role = 'owner' AND also_coordinator))`, [toUserId])).rows[0];
  if (!u) throw new RfqError('invalid', 'Choose an active coordinator.');
  if (r.assignee_id === toUserId) throw new RfqError('invalid', 'That person already has this RFQ.');
  await tx.query(`UPDATE rfq SET assignee_id = $2, assigned_how = 'passed_on', assigned_note = NULL, assigned_at = now(), passed_from_id = $3, updated_at = now() WHERE id = $1`, [rfqId, toUserId, r.assignee_id]);
  await addTimeline(tx, { rfqId, actor: `user:${by.id}`, kind: 'rfq.passed_on', data: { from: r.assignee_id, to: toUserId } });
  await audit(tx, { actor: `user:${by.id}`, action: 'rfq.passed_on', entity: 'rfq', entityId: rfqId, data: { from: r.assignee_id, to: toUserId } });
  await recordReview(tx, { kind: 'assignment', actor: `user:${by.id}`, field: 'pass_on', rfqId, systemAnswer: r.assigned_how ?? 'unknown', personAnswer: 'passed_on', agreed: false });
}

export { decideAssignment };
