import type { Tx } from '@spot/db';
import { currentVia } from './via.ts';
import type { LearnInput } from './learning/apply.ts';
import { prepareLearning } from './learning/entries.ts';

/**
 * THE REVIEW LOG (learning, round L1; docs/plans/LEARNING.md 3.1 as reconciled in docs/records/LEARNING-RECONCILE.md).
 * One row per REVIEW: a person confirming, correcting or rejecting what the system answered, or answering what it left open. Written by the SERVICE function that does the person's action, in the same
 * transaction (so a refused or rolled-back action leaves no row), never by a controller and never by the web. Changes nothing a person sees; nothing is learned or applied from it.
 *
 * Never logged: mail that is not an RFQ (decision 13: no sender, subject or text), mail the user wrote himself (decision 42), an ask-once choice (decision 18). Price-bearing points are logged only (decision 19).
 */
export const REVIEW_KINDS = [
  'place', 'customer_name', 'customer_address', 'customer_pick', 'possible_make_rfq', 'possible_not_for_us', 'partner_reply_link', 'assignment',
  'quote_words', 'quote_figures', 'quote_by_hand', 'reply_option', 'coverage', 'second_lane', 'markup', 'option_choice', 'duplicate_hold',
  'image_words', 'image_figures', 'sanctions_decision', 'send', 'quote_lanes', 'incomplete_ack', 'customer_answer', 'outcome', 'parties', 'repeat_order', 'protection_choice', 'booking',
  'cargo_fact',
] as const;
export type ReviewKind = (typeof REVIEW_KINDS)[number];

export interface ReviewInput {
  kind: ReviewKind;
  /** `user:<uuid>`. Any other actor (system:*, a service) is not a reviewer: nothing is logged. */
  actor: string;
  field?: string | null;
  rfqId?: string | null;
  /** Where the text came from: the id of a partner, a customer or a mailbox. Never a name. */
  ctx?: { type: 'partner' | 'customer' | 'mailbox'; id: string } | null;
  /** What the system answered at that moment (undefined/null: it had no answer). Short values only. */
  systemAnswer?: unknown;
  /** What the person answered or confirmed. */
  personAnswer?: unknown;
  /** Override the comparison (used when equality of the two values is not the meaning of "agreed"). */
  agreed?: boolean | null;
  /** A supporting sentence of the RFQ's own text (cut to 300 characters). Never mail that is not an RFQ. */
  evidence?: string | null;
  /** Left out: the request's own marker is used (see via.ts): 'aqeel' only for a card that was claimed, else 'web'. */
  via?: 'web' | 'aqeel';
  /**
   * How the review was answered (decisions 43 and 44; migration 0051). 'person' (the default) is a person's own act and the only basis the accuracy report counts as a review. 'carried' (an earlier answer of the
   * same RFQ), 'matched' (two independent sources agreed), 'customer_answer' (the customer's own answer to a question MARSA drafted) and 'copied' (Same as RFQ-n) are logged and pointed at their source,
   * and NEVER count as an agreement or a correction. 'carried_undo' is a person's Undo of such an answer: its own count, never a review. 'accepted_as_shown' (decision 46): the person SAW a value marked
   * "recommended" and accepted it with the screen's own button; never an unseen agreement, never in the accuracy bound, its own count. Set by the server (from what it showed), never by a caller.
   */
  basis?: ReviewBasis;
  /** The review row this one was carried from. */
  sourceReviewId?: number | null;
  /** A short pointer to the source: 'quote:<uuid>', 'answer:<uuid>', 'rfq:<uuid>'. */
  sourceRef?: string | null;
  /**
   * What the learning may take from this review (docs/plans/LEARNING.md 3.2; decision 46): the words as written, the value the person settled on, where the words came from and where on the RFQ the value goes. Only a
   * wired kind, for a real person, on an RFQ, from a screen (not an Aqeel card) feeds an entry; if the person was shown this very value as recommended, the row is written with basis 'accepted_as_shown'.
   * This is the ONLY way an entry is made or changed.
   */
  learn?: LearnInput;
}
export const REVIEW_BASES = ['person', 'carried', 'matched', 'customer_answer', 'copied', 'carried_undo', 'accepted_as_shown'] as const;
export type ReviewBasis = (typeof REVIEW_BASES)[number];

const USER_ACTOR = /^user:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
export const REVIEW_TEXT_MAX = 300;

/** Every string cut to 300 characters, arrays to 20 items, objects to 20 keys, depth 4: a row can never carry a mail. */
export function clipReview(v: unknown, depth = 0): unknown {
  if (v == null) return null;
  if (typeof v === 'string') return v.length > REVIEW_TEXT_MAX ? v.slice(0, REVIEW_TEXT_MAX - 1) + '…' : v;
  if (typeof v === 'number' || typeof v === 'boolean') return v;
  if (depth >= 4) return null;
  if (Array.isArray(v)) return v.slice(0, 20).map((x) => clipReview(x, depth + 1));
  if (typeof v === 'object') return Object.fromEntries(Object.entries(v as Record<string, unknown>).slice(0, 20).map(([k, x]) => [k.slice(0, 60), clipReview(x, depth + 1)]));
  return null;
}
const stable = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
const norm = (v: unknown): unknown => (typeof v === 'string' ? v.trim().toLowerCase() : v);

/**
 * The learning step of a review FAILS SOFT: whatever goes wrong in it (no learning key, a database error inside it) is rolled back to a savepoint and skipped, and the person's confirmation goes on.
 * A person's act never fails because of learning.
 */
async function softly<T>(tx: Tx, fn: () => Promise<T>): Promise<T | null> {
  await tx.query('SAVEPOINT learning_step');
  try { const r = await fn(); await tx.query('RELEASE SAVEPOINT learning_step'); return r; }
  catch { await tx.query('ROLLBACK TO SAVEPOINT learning_step'); await tx.query('RELEASE SAVEPOINT learning_step'); return null; }
}

/**
 * Appends one review row. `seen` is decided HERE, by the server, never by a caller: it is true only when the system had an answer, because today every system answer is shown to the person (in a later round,
 * when answers are withheld for silent measurement, the server leaves them out of the response and this is where `seen` turns false). A non-person actor is ignored.
 * Returns true when a row was written.
 */
export async function recordReview(tx: Tx, i: ReviewInput): Promise<boolean> {
  return (await recordReviewRow(tx, i)) !== null;
}

/** The same, returning the id of the row written (null when nothing was written): the pointer a carried, matched or copied row keeps to its source. */
export async function recordReviewRow(tx: Tx, i: ReviewInput): Promise<number | null> {
  const userId = USER_ACTOR.exec(i.actor)?.[1];
  if (!userId) return null;
  let basis: ReviewBasis = i.basis === 'accepted_as_shown' ? 'person' : i.basis ?? 'person';   // a caller can never claim 'accepted_as_shown': the server decides it from what it showed
  const via = i.via ?? currentVia();
  const prep = i.learn ? await softly(tx, () => prepareLearning(tx, { kind: i.kind, field: i.field ?? null, learn: i.learn!, userId, rfqId: i.rfqId ?? null, basis, via })) : null;
  if (prep?.acceptedAsShown) basis = 'accepted_as_shown';
  const system = i.systemAnswer === undefined || i.systemAnswer === null ? null : clipReview(i.systemAnswer);
  const person = i.personAnswer === undefined ? null : clipReview(i.personAnswer);
  const agreed = i.agreed !== undefined ? i.agreed : system === null ? null : stable(norm(system)) === stable(norm(person));
  const evidence = i.evidence ? (clipReview(i.evidence) as string) : null;
  // a row that is not a person's own act never says "agreed" or "corrected": it is its own count
  const agreedOut = basis === 'person' ? agreed : null;
  const seen = basis === 'accepted_as_shown' ? true : system !== null;
  const row = await tx.query(
    `INSERT INTO review_log (tenant_id, kind, field, user_id, via, rfq_id, ctx_type, ctx_id, system_answer, person_answer, agreed, seen, evidence, basis, source_review_id, source_ref)
     VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) RETURNING id`,
    [i.kind, i.field ?? null, userId, via, i.rfqId ?? null, i.ctx?.type ?? null, i.ctx?.id ?? null,
      system === null ? null : JSON.stringify(system), person === null ? null : JSON.stringify(person), agreedOut, seen, evidence, basis, i.sourceReviewId ?? null, i.sourceRef ? String(clipReview(i.sourceRef)).slice(0, 80) : null]);
  const id = Number(row.rows[0].id);
  if (prep) await softly(tx, () => prep.commit(id));
  return id;
}

/** The smallest error rate p at which at most `k` corrections in `n` answered reviews would still be this unlikely (one-sided 95% upper bound; exact binomial by bisection). null when n = 0. */
export function upperErrorBound95(n: number, k: number): number | null {
  if (n <= 0) return null;
  if (k >= n) return 1;
  const cdf = (p: number) => { let c = 0, term = Math.pow(1 - p, n); for (let j = 0; j <= k; j++) { c += term; term = (term * (n - j) / (j + 1)) * (p / (1 - p)); } return c; };
  let lo = 0, hi = 1;
  for (let it = 0; it < 80; it++) { const mid = (lo + hi) / 2; if (cdf(mid) > 0.05) lo = mid; else hi = mid; }
  return Math.round(((lo + hi) / 2) * 10000) / 10000;
}

export interface AccuracyRow {
  kind: string;
  reviews: number;
  /** Reviews where the system had an answer. */
  withSystemAnswer: number;
  agreedSeen: number;
  agreedUnseen: number;
  corrected: number;
  /** Rows that were NOT a person's own review: answered by a carried answer, by two sources that agreed, by the customer's own answer, or copied from an earlier RFQ. Their own counts; never an agreement, never in the bound. */
  carried: number;
  matched: number;
  customerAnswered: number;
  copied: number;
  /** Values the person SAW marked "recommended" and accepted with the screen's own button (decision 46): never an unseen agreement, never in the bound. */
  acceptedAsShown: number;
  /** A person pressed Undo on an answer that was carried: counted here, never as a review, an agreement or a correction. */
  undone: number;
  /** One-sided 95% upper bound on the error rate of the system's answer, over the reviews that had one; null when there were none. */
  upperBound95: number | null;
}

/**
 * The accuracy report per kind. The Owner reads everyone's (`userId` null); a coordinator reads only their own counts (`userId` their own id, and no bound: counts only).
 * `from` and `to` bound `at` (to is exclusive); either may be null.
 */
export async function reviewAccuracy(tx: Tx, o: { userId?: string | null; from?: Date | null; to?: Date | null } = {}): Promise<AccuracyRow[]> {
  const rows = (await tx.query(
    `SELECT kind, count(*) FILTER (WHERE basis = 'person')::int AS reviews,
            count(*) FILTER (WHERE basis = 'person' AND agreed IS NOT NULL)::int AS answered,
            count(*) FILTER (WHERE basis = 'person' AND agreed AND seen)::int AS agreed_seen,
            count(*) FILTER (WHERE basis = 'person' AND agreed AND NOT seen)::int AS agreed_unseen,
            count(*) FILTER (WHERE basis = 'person' AND agreed = false)::int AS corrected,
            count(*) FILTER (WHERE basis = 'carried')::int AS carried,
            count(*) FILTER (WHERE basis = 'matched')::int AS matched,
            count(*) FILTER (WHERE basis = 'customer_answer')::int AS customer_answered,
            count(*) FILTER (WHERE basis = 'copied')::int AS copied,
            count(*) FILTER (WHERE basis = 'accepted_as_shown')::int AS accepted_as_shown,
            count(*) FILTER (WHERE basis = 'carried_undo')::int AS undone
       FROM review_log
      WHERE ($1::uuid IS NULL OR user_id = $1) AND ($2::timestamptz IS NULL OR at >= $2) AND ($3::timestamptz IS NULL OR at < $3)
      GROUP BY kind ORDER BY kind`, [o.userId ?? null, o.from ?? null, o.to ?? null])).rows;
  return rows.map((r) => ({ kind: r.kind as string, reviews: r.reviews as number, withSystemAnswer: r.answered as number, agreedSeen: r.agreed_seen as number, agreedUnseen: r.agreed_unseen as number, corrected: r.corrected as number, carried: r.carried as number, matched: r.matched as number, customerAnswered: r.customer_answered as number, copied: r.copied as number, acceptedAsShown: r.accepted_as_shown as number, undone: r.undone as number,
    upperBound95: o.userId ? null : upperErrorBound95(r.answered as number, r.corrected as number) }));
}
