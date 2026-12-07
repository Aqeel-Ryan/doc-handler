import { createHash } from 'node:crypto';
import type { Tx } from '@spot/db';
import { addTimeline } from './timeline.ts';
import { recordReviewRow, type ReviewKind } from './review-log.ts';

/**
 * ASKED ONCE (decisions 43 and 44). What a person confirmed on an RFQ answers every later review ON THE SAME RFQ that asks the same thing: same RFQ, same field, same text, nothing wider.
 * THE SERVER decides what is carried (this module, called by the services); the web only shows it, tagged, with an Undo that asks again.
 *
 * Three parts:
 *   1. DEPENDENCY_MAP: ONE typed table of every fact a customer or a person can change, every confirmation and every piece of work that rests on them, and what each depends on.
 *      `closureOf(changed)` is computed from it: the changed facts -> the confirmations and artifacts that must be asked or made again. Nothing else is re-asked (decision 44c).
 *   2. The rules that are never bent: NEVER_CARRIED lists what is never carried, matched, copied or answered by the customer (Send, a sanctions decision, an approval, anything about price, a number read from an image).
 *      `rememberConfirmation` refuses them for any basis but a person's own act.
 *   3. The store (`rfq_confirmation`, migration 0051): remember, find a carry, undo (asks again, and the same text never carries to that target again), invalidate.
 */

// ───────────────────────── 1. the dependency map ─────────────────────────
export type FieldKind = 'fact' | 'confirmation' | 'artifact';
/** 'carry': may be carried, matched, customer-answered or copied; 'never': only ever a person's own act on THIS review (decision 44's last paragraph); 'fact': not a confirmation. */
export type CarryRule = 'carry' | 'never' | 'fact';
export interface FieldDef {
  kind: FieldKind;
  rule: CarryRule;
  /** The fields this one rests on: when one of them changes, this one is asked or made again. */
  dependsOn: readonly string[];
  /** One line for the person who reads the map. */
  why: string;
}

/** The map. A new confirmable field is added HERE first (a test fails until it is). */
export const DEPENDENCY_MAP = {
  // facts: what a customer's revision or a person's edit can change
  origin: { kind: 'fact', rule: 'fact', dependsOn: [], why: 'where the cargo ships from' },
  destination: { kind: 'fact', rule: 'fact', dependsOn: [], why: 'where it is delivered to' },
  mode: { kind: 'fact', rule: 'fact', dependsOn: [], why: 'FCL, LCL, air, road' },
  equipment: { kind: 'fact', rule: 'fact', dependsOn: [], why: 'containers, trucks, pallets, their type and count' },
  weight: { kind: 'fact', rule: 'fact', dependsOn: [], why: 'weight in kg' },
  volume: { kind: 'fact', rule: 'fact', dependsOn: [], why: 'volume in cbm' },
  goods: { kind: 'fact', rule: 'fact', dependsOn: [], why: 'the cargo' },
  incoterm: { kind: 'fact', rule: 'fact', dependsOn: [], why: 'the Incoterm' },
  ready_date: { kind: 'fact', rule: 'fact', dependsOn: [], why: 'when the cargo is ready' },
  needed_by: { kind: 'fact', rule: 'fact', dependsOn: [], why: 'when it is needed' },
  transshipment: { kind: 'fact', rule: 'fact', dependsOn: [], why: 'direct only or transshipment acceptable' },
  customer: { kind: 'fact', rule: 'fact', dependsOn: [], why: 'which customer and contact the RFQ is for' },
  // confirmations a person (or an allowed source) makes on the RFQ
  place: { kind: 'confirmation', rule: 'carry', dependsOn: ['origin', 'destination', 'mode'], why: 'which place a typed name means' },
  customer_pick: { kind: 'confirmation', rule: 'carry', dependsOn: ['customer'], why: 'the customer and contact picked' },
  customer_name: { kind: 'confirmation', rule: 'carry', dependsOn: ['customer'], why: 'the customer name is right' },
  customer_address: { kind: 'confirmation', rule: 'carry', dependsOn: ['customer'], why: 'the customer address is right' },
  duplicate_hold: { kind: 'confirmation', rule: 'carry', dependsOn: ['customer'], why: 'a possible duplicate is not one' },
  coverage: { kind: 'confirmation', rule: 'carry', dependsOn: ['origin', 'destination', 'mode', 'transshipment'], why: 'the rate covers delivery to the destination' },
  second_lane: { kind: 'confirmation', rule: 'carry', dependsOn: ['origin', 'destination', 'mode'], why: 'whether one lane is enough or a second lane is added' },
  // what is never carried, matched, copied or answered by someone else
  send: { kind: 'confirmation', rule: 'never', dependsOn: [], why: 'a person presses Send (decision 5)' },
  sanctions_decision: { kind: 'confirmation', rule: 'never', dependsOn: ['customer'], why: 'a sanctions match is cleared or confirmed by a named reviewer' },
  approval: { kind: 'confirmation', rule: 'never', dependsOn: ['markup', 'option_choice'], why: "a manager's approval" },
  image_fields: { kind: 'confirmation', rule: 'never', dependsOn: [], why: "figures and words read from the customer's image" },
  partner_image_figures: { kind: 'confirmation', rule: 'never', dependsOn: ['partner_quotes'], why: "figures read from a partner's image" },
  option_choice: { kind: 'confirmation', rule: 'never', dependsOn: ['comparison'], why: 'the option chosen (price)' },
  incomplete_ack: { kind: 'confirmation', rule: 'never', dependsOn: ['comparison'], why: 'what the option does not price (price)' },
  markup: { kind: 'confirmation', rule: 'never', dependsOn: ['option_choice'], why: 'the markup (price)' },
  // work that rests on the facts (what a revision makes again; see REVIEW-LATER: unchanged in this round)
  partner_requests: { kind: 'artifact', rule: 'fact', dependsOn: ['origin', 'destination', 'mode', 'equipment', 'weight', 'volume', 'goods', 'incoterm', 'ready_date', 'transshipment'], why: 'the requests to the partners say these' },
  partner_quotes: { kind: 'artifact', rule: 'fact', dependsOn: ['partner_requests'], why: 'a partner quote answers one request' },
  comparison: { kind: 'artifact', rule: 'fact', dependsOn: ['partner_quotes'], why: 'the comparison is built from the quotes' },
  quotation: { kind: 'artifact', rule: 'fact', dependsOn: ['option_choice', 'markup', 'incoterm', 'comparison'], why: 'the quotation says the option, the markup and the Incoterm' },
} as const satisfies Record<string, FieldDef>;

export type FieldId = keyof typeof DEPENDENCY_MAP;
export const FIELD_IDS = Object.keys(DEPENDENCY_MAP) as FieldId[];
const MAP: Record<string, FieldDef> = DEPENDENCY_MAP;
export const fieldsOfKind = (k: FieldKind): FieldId[] => FIELD_IDS.filter((f) => MAP[f]!.kind === k);
/** Every field that is a confirmation (carriable or not): each must appear in the map (tested against the review kinds). */
export const CONFIRMABLE_FIELDS: FieldId[] = fieldsOfKind('confirmation');
export const NEVER_CARRIED: FieldId[] = FIELD_IDS.filter((f) => MAP[f]!.rule === 'never');
export const isNeverCarried = (f: string): boolean => !MAP[f] || MAP[f]!.rule === 'never' || MAP[f]!.kind !== 'confirmation';

/** The facts a column or a customer's field means (the vocabulary of packages/answers ProposedValues and the RFQ edit). */
export const FACT_OF: Record<string, FieldId> = {
  origin: 'origin', destination: 'destination', mode: 'mode', equipment: 'equipment', containers: 'equipment', trucks: 'equipment', pallets: 'equipment', weight_kg: 'weight', volume_cbm: 'volume',
  container_type: 'equipment', container_count: 'equipment', goods: 'goods', incoterm: 'incoterm', ready_date: 'ready_date', needed_by: 'needed_by', transshipment: 'transshipment', transshipment_pref: 'transshipment', via_hub_locode: 'transshipment',
  customer: 'customer',
};
export const factsOf = (names: readonly string[]): FieldId[] => [...new Set(names.map((n) => FACT_OF[n]).filter((x): x is FieldId => !!x))];

export interface Closure {
  /** The facts that changed. */
  changed: FieldId[];
  /** Confirmations that depended on them (directly or through another): they are asked again. */
  confirmations: FieldId[];
  /** Work that depended on them: it is made again. */
  artifacts: FieldId[];
  /** Confirmations that did NOT depend on what changed: they stand, and are not asked again. */
  standing: FieldId[];
}

/** The closure: every field that rests, directly or through another, on a changed fact. Computed from the map, never written by hand. */
export function closureOf(changed: readonly string[]): Closure {
  const start = changed.filter((c) => MAP[c]) as FieldId[];
  const hit = new Set<string>(start);
  let grew = true;
  while (grew) {
    grew = false;
    for (const f of FIELD_IDS) {
      if (hit.has(f)) continue;
      if (MAP[f]!.dependsOn.some((d) => hit.has(d))) { hit.add(f); grew = true; }
    }
  }
  const dep = (k: FieldKind) => FIELD_IDS.filter((f) => hit.has(f) && !start.includes(f) && MAP[f]!.kind === k);
  const confirmations = dep('confirmation');
  return { changed: [...new Set(start)], confirmations, artifacts: dep('artifact'), standing: CONFIRMABLE_FIELDS.filter((f) => !confirmations.includes(f)) };
}

/** The map must be a graph that ends: no field rests on itself (tested). */
export function mapProblems(): string[] {
  const out: string[] = [];
  for (const f of FIELD_IDS) for (const d of MAP[f]!.dependsOn) if (!MAP[d]) out.push(`${f} depends on ${d}, which is not in the map`);
  const visiting = new Set<string>(), done = new Set<string>();
  const walk = (f: string, path: string[]) => {
    if (done.has(f)) return;
    if (visiting.has(f)) { out.push(`cycle: ${[...path, f].join(' > ')}`); return; }
    visiting.add(f);
    for (const d of MAP[f]?.dependsOn ?? []) walk(d, [...path, f]);
    visiting.delete(f); done.add(f);
  };
  FIELD_IDS.forEach((f) => walk(f, []));
  return out;
}

/**
 * Every kind of review in the review log, and the field of the map it answers (null: not a confirmation of an RFQ's facts: a mail marked, an assignment, an outcome). A new review kind does not compile until it is placed here,
 * so a new confirmation can never be left out of the map.
 */
export const FIELD_OF_REVIEW_KIND: Record<ReviewKind, FieldId | null> = {
  place: 'place', customer_name: 'customer_name', customer_address: 'customer_address', customer_pick: 'customer_pick', possible_make_rfq: null, possible_not_for_us: null, partner_reply_link: null, assignment: null,
  quote_words: 'partner_image_figures', quote_figures: 'partner_image_figures', quote_by_hand: 'partner_image_figures', reply_option: 'partner_image_figures', coverage: 'coverage', second_lane: 'second_lane', markup: 'markup',
  option_choice: 'option_choice', duplicate_hold: 'duplicate_hold', image_words: 'image_fields', image_figures: 'image_fields', sanctions_decision: 'sanctions_decision', send: 'send', quote_lanes: 'partner_image_figures',
  incomplete_ack: 'incomplete_ack', customer_answer: null, outcome: null, parties: 'sanctions_decision', repeat_order: 'place', protection_choice: null, booking: null,
  cargo_fact: null,
};

// ───────────────────────── 2. independent sources (decision 44a) ─────────────────────────
export interface Source { /** The mail the reading came from (its Message-ID, or the id of the stored reply). */ mailKey: string | null; /** Who wrote it: an address (lower case) or a partner id. */ party: string | null }
/** Two sources are independent only when they are DIFFERENT mails from DIFFERENT parties. Two readings of the same mail are one source. A source with no mail or no party is nothing. */
export function independent(a: Source, b: Source): boolean {
  if (!a.mailKey || !b.mailKey || !a.party || !b.party) return false;
  return a.mailKey !== b.mailKey && a.party.toLowerCase() !== b.party.toLowerCase();
}

// ───────────────────────── 3. the store ─────────────────────────
export const BASES = ['person', 'carried', 'matched', 'customer_answer', 'copied'] as const;
export type Basis = (typeof BASES)[number];
export const CONFIRMATION_TEXT_MAX = 300;

const norm = (t: string) => t.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
/** The hash of what the person was asked about: the same words (case and spacing aside) give the same hash; anything else does not. */
export const textHash = (t: string): string => createHash('sha256').update(norm(t)).digest('hex');
const clip = (s: string | null | undefined, n = CONFIRMATION_TEXT_MAX) => (s == null ? null : s.length > n ? s.slice(0, n - 1) + '…' : s);

/**
 * TEST ONLY. The click-count spec (e2e/specs/click-count.spec.ts) measures "before" by running a stack on which nothing is carried or matched (E2E_NO_CARRY=1). It works only on the e2e stack
 * (the one that sets E2E_FAKE_SEND), never in a real company, so no deployment can switch the rule off.
 */
export const autoAnswersOff = (): boolean => process.env.E2E_NO_CARRY === '1' && process.env.E2E_FAKE_SEND === '1';

export class NeverCarried extends Error { constructor(field: string, basis: string) { super(`"${field}" is never ${basis}: only a person's own act answers it.`); } }

export interface RememberInput {
  rfqId: string;
  field: FieldId;
  /** What it answers (a partner quote id, a review id); '' for the RFQ itself. */
  targetKey?: string;
  /** The words the person was asked about. */
  text: string;
  answer?: unknown;
  basis: Basis;
  /** `user:<uuid>` when a person did it. */
  actor?: string | null;
  sourceId?: string | null;
  sourceRfqId?: string | null;
  sourceReviewId?: number | null;
  sourceRef?: string | null;
  evidence?: string | null;
}
const USER = /^user:([0-9a-f-]{36})$/i;

/**
 * Remembers one confirmation. Refuses a field that is never carried for any basis but 'person' (and a person's own act on a never-carried field is not remembered at all: nothing may later be answered by it).
 * A newer person answer for the same target replaces the older live one (which ends as 'invalidated', reason 'replaced').
 */
export async function rememberConfirmation(tx: Tx, i: RememberInput): Promise<string | null> {
  if (i.basis !== 'person' && isNeverCarried(i.field)) throw new NeverCarried(i.field, i.basis);
  if (isNeverCarried(i.field)) return null;
  const target = i.targetKey ?? '';
  await tx.query(`UPDATE rfq_confirmation SET state = 'invalidated', ended_at = now(), ended_by = $5, ended_reason = 'replaced' WHERE rfq_id = $1 AND field = $2 AND target_key = $3 AND state = 'live' AND basis = $4`, [i.rfqId, i.field, target, i.basis, i.actor ?? 'system']);
  const by = i.actor ? USER.exec(i.actor)?.[1] ?? null : null;
  const r = await tx.query(
    `INSERT INTO rfq_confirmation (tenant_id, rfq_id, field, target_key, text_hash, text_shown, answer, basis, source_id, source_rfq_id, source_review_id, source_ref, evidence, by_user)
     VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
    [i.rfqId, i.field, target, textHash(i.text), clip(i.text), i.answer === undefined ? null : JSON.stringify(i.answer), i.basis, i.sourceId ?? null, i.sourceRfqId ?? null, i.sourceReviewId ?? null, clip(i.sourceRef, 80), clip(i.evidence), by]);
  return r.rows[0].id as string;
}

export interface Carry { id: string; field: FieldId; targetKey: string; answer: unknown; text: string | null; at: string; by: string | null; byUserId: string | null; sourceReviewId: number | null }
/** Has a person pressed Undo for this very target and text? Then it is asked again, and never carried to this target again. */
async function blocked(tx: Tx, rfqId: string, field: string, targetKey: string, hash: string): Promise<boolean> {
  return !!(await tx.query(`SELECT 1 FROM rfq_confirmation WHERE rfq_id = $1 AND field = $2 AND target_key = $3 AND text_hash = $4 AND state = 'undone' LIMIT 1`, [rfqId, field, targetKey, hash])).rowCount;
}
export const isBlocked = (tx: Tx, rfqId: string, field: FieldId, targetKey: string, text: string) => blocked(tx, rfqId, field, targetKey, textHash(text));

/**
 * The confirmation a person made on THIS RFQ for THIS field with EXACTLY this text, for another target: or null. Only a person's own live confirmation is a source (a carried one is never carried on again).
 * Null when the field is never carried, when the text differs, when the fact changed since (the row was invalidated), or when a person pressed Undo for this target and text.
 */
export async function findCarry(tx: Tx, rfqId: string, field: FieldId, text: string, targetKey: string): Promise<Carry | null> {
  if (isNeverCarried(field) || autoAnswersOff()) return null;
  const h = textHash(text);
  if (await blocked(tx, rfqId, field, targetKey, h)) return null;
  const r = (await tx.query(
    `SELECT c.id, c.field, c.target_key, c.answer, c.text_shown, c.at, c.source_review_id, c.by_user, a.display_name AS by_name
       FROM rfq_confirmation c LEFT JOIN app_user a ON a.id = c.by_user AND a.tenant_id = c.tenant_id
      WHERE c.rfq_id = $1 AND c.field = $2 AND c.text_hash = $3 AND c.state = 'live' AND c.basis = 'person' AND c.target_key <> $4
      ORDER BY c.at DESC LIMIT 1`, [rfqId, field, h, targetKey])).rows[0];
  if (!r) return null;
  return { id: r.id, field: r.field, targetKey: r.target_key, answer: r.answer, text: r.text_shown, at: new Date(r.at).toISOString(), by: r.by_name ?? null, byUserId: r.by_user ?? null, sourceReviewId: r.source_review_id == null ? null : Number(r.source_review_id) };
}

/**
 * "Undo": the answer is asked again. Ends the live rows of that target (state 'undone') and, whether or not a row existed yet (a carry that was only shown), writes the row that stops this text from carrying to this
 * target again. Returns the number of live rows ended.
 */
export async function undoConfirmation(tx: Tx, o: { rfqId: string; field: FieldId; targetKey: string; text: string; actor: string; basis: Basis }): Promise<number> {
  const ended = await tx.query(`UPDATE rfq_confirmation SET state = 'undone', ended_at = now(), ended_by = $4, ended_reason = 'undo' WHERE rfq_id = $1 AND field = $2 AND target_key = $3 AND state = 'live' AND basis <> 'person' RETURNING id`, [o.rfqId, o.field, o.targetKey, o.actor]);
  if (!(await blocked(tx, o.rfqId, o.field, o.targetKey, textHash(o.text)))) {
    const by = USER.exec(o.actor)?.[1] ?? null;
    await tx.query(
      `INSERT INTO rfq_confirmation (tenant_id, rfq_id, field, target_key, text_hash, text_shown, basis, state, by_user, ended_at, ended_by, ended_reason)
       VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, 'undone', $7, now(), $8, 'undo')`, [o.rfqId, o.field, o.targetKey, textHash(o.text), clip(o.text), o.basis, by, o.actor]);
  }
  return ended.rowCount ?? 0;
}

/** A person changed their mind about their own answer (a review reopened): it no longer carries anywhere. */
export async function endConfirmation(tx: Tx, o: { rfqId: string; field: FieldId; targetKey: string; actor: string; reason: string }): Promise<number> {
  return (await tx.query(`UPDATE rfq_confirmation SET state = 'undone', ended_at = now(), ended_by = $4, ended_reason = $5 WHERE rfq_id = $1 AND field = $2 AND target_key = $3 AND state = 'live' RETURNING id`, [o.rfqId, o.field, o.targetKey, o.actor, o.reason.slice(0, 60)])).rowCount ?? 0;
}

/**
 * The facts changed (a customer's revision applied, or a person edited the RFQ): every live confirmation that depended on them, through the map, stops carrying (state 'invalidated'). Returns the closure so
 * the caller can say what is asked again and what stands.
 */
export async function invalidateFor(tx: Tx, rfqId: string, changed: readonly string[], actor: string, reason: 'edit' | 'revision'): Promise<Closure> {
  const c = closureOf(changed);
  if (c.confirmations.length) await tx.query(`UPDATE rfq_confirmation SET state = 'invalidated', ended_at = now(), ended_by = $3, ended_reason = $4 WHERE rfq_id = $1 AND field = ANY($2) AND state = 'live'`, [rfqId, c.confirmations, actor, reason]);
  return c;
}

export interface ConfirmationView { sourceReference: string | null; id: string; field: string; targetKey: string; basis: Basis; state: string; text: string | null; answer: unknown; evidence: string | null; sourceRfqId: string | null; by: string | null; at: string }
/** The confirmations of an RFQ that are not a person's own click (carried, matched, customer answer, copied), live ones first: the page tags and offers Undo for these. */
export async function listAutoConfirmations(tx: Tx, rfqId: string): Promise<ConfirmationView[]> {
  const rows = (await tx.query(
    `SELECT c.id, c.field, c.target_key, c.basis, c.state, c.text_shown, c.answer, c.evidence, c.source_rfq_id, c.at, a.display_name AS by_name, s.reference AS source_reference
       FROM rfq_confirmation c LEFT JOIN app_user a ON a.id = c.by_user AND a.tenant_id = c.tenant_id LEFT JOIN rfq s ON s.id = c.source_rfq_id AND s.tenant_id = c.tenant_id
      WHERE c.rfq_id = $1 AND c.basis <> 'person' AND c.state = 'live' ORDER BY c.at`, [rfqId])).rows;
  return rows.map((r) => ({ id: r.id, field: r.field, targetKey: r.target_key, basis: r.basis, state: r.state, text: r.text_shown, answer: r.answer, evidence: r.evidence, sourceRfqId: r.source_rfq_id, sourceReference: r.source_reference ?? null, by: r.by_name ?? null, at: new Date(r.at).toISOString() }));
}

// ───────────────────────── a second-lane review answered by an earlier answer (decision 43) ─────────────────────────
/**
 * The words a second-lane answer is about: the review's kind, the partner's (or the coordinator's) words AND the lanes the review rests on (mode, origin and destination of every lane). The same words never match across a
 * changed lane: the key itself differs, whatever else happens to the stored rows.
 */
export async function laneReviewText(tx: Tx, rfqId: string, kind: string, evidence: string | null | undefined): Promise<string> {
  const lanes = (await tx.query(`SELECT seq, mode, origin_locode, dest_locode FROM rfq_lane WHERE rfq_id = $1 ORDER BY seq`, [rfqId])).rows;
  return `${kind} | ${(evidence ?? '').trim()} | ${lanes.map((l) => `${l.seq}:${l.mode ?? ''}:${l.origin_locode ?? ''}>${l.dest_locode ?? ''}`).join(';')}`;
}

/**
 * A second-lane review was just raised for words (the partner's sentence, or the coordinator's coverage answer) that a person ALREADY answered on this same RFQ: it is answered the same way, marked 'carried', pointing
 * at the earlier answer, and nobody is asked or alerted. Only when the review has words (nothing to compare without them), the fact it rests on did not change since (the earlier answer was invalidated), and
 * nobody pressed Undo. Returns true when it was answered.
 */
export async function carryLaneReview(tx: Tx, o: { rfqId: string; reviewId: string; kind: string; evidence: string | null }): Promise<boolean> {
  if (!o.evidence?.trim()) return false;
  const text = await laneReviewText(tx, o.rfqId, o.kind, o.evidence);
  const c = await findCarry(tx, o.rfqId, 'second_lane', text, o.reviewId);
  const a = (c?.answer as { answer?: string; by?: string } | null) ?? null;
  if (!c || !a || (a.answer !== 'one_lane_enough' && a.answer !== 'add_lane') || !c.byUserId) return false;
  const done = await tx.query(`UPDATE lane_review SET state = 'answered', answer = $2, answered_by = $3, answered_at = now(), basis = 'carried', source_confirmation_id = $4 WHERE id = $1 AND state = 'open'`, [o.reviewId, a.answer, `user:${c.byUserId}`, c.id]);
  if (!done.rowCount) return false;
  await rememberConfirmation(tx, { rfqId: o.rfqId, field: 'second_lane', targetKey: o.reviewId, text, answer: { answer: a.answer }, basis: 'carried', actor: `user:${c.byUserId}`, sourceId: c.id, sourceReviewId: c.sourceReviewId, sourceRef: `review:${o.reviewId}` });
  await addTimeline(tx, { rfqId: o.rfqId, actor: `user:${c.byUserId}`, kind: 'confirmation.carried', data: { field: 'second_lane', review_id: o.reviewId, answer: a.answer, from: c.id } });
  await recordReviewRow(tx, { kind: 'second_lane', actor: `user:${c.byUserId}`, field: o.kind, rfqId: o.rfqId, systemAnswer: a.answer, personAnswer: a.answer, basis: 'carried', sourceReviewId: c.sourceReviewId, sourceRef: `confirmation:${c.id}` });
  return true;
}
