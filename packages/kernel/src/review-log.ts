import type { Tx } from '@spot/db';
import { currentVia } from './via.ts';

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
  'image_words', 'image_figures', 'sanctions_decision', 'send', 'quote_lanes', 'incomplete_ack', 'customer_answer', 'outcome', 'parties',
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
}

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
 * Appends one review row. `seen` is decided HERE, by the server, never by a caller: it is true only when the system had an answer, because today every system answer is shown to the person (in a later round,
 * when answers are withheld for silent measurement, the server leaves them out of the response and this is where `seen` turns false). A non-person actor is ignored.
 * Returns true when a row was written.
 */
export async function recordReview(tx: Tx, i: ReviewInput): Promise<boolean> {
  const userId = USER_ACTOR.exec(i.actor)?.[1];
  if (!userId) return false;
  const system = i.systemAnswer === undefined || i.systemAnswer === null ? null : clipReview(i.systemAnswer);
  const person = i.personAnswer === undefined ? null : clipReview(i.personAnswer);
  const agreed = i.agreed !== undefined ? i.agreed : system === null ? null : stable(norm(system)) === stable(norm(person));
  const evidence = i.evidence ? (clipReview(i.evidence) as string) : null;
  await tx.query(
    `INSERT INTO review_log (tenant_id, kind, field, user_id, via, rfq_id, ctx_type, ctx_id, system_answer, person_answer, agreed, seen, evidence)
     VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [i.kind, i.field ?? null, userId, i.via ?? currentVia(), i.rfqId ?? null, i.ctx?.type ?? null, i.ctx?.id ?? null,
      system === null ? null : JSON.stringify(system), person === null ? null : JSON.stringify(person), agreed, system !== null, evidence]);
  return true;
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
  /** One-sided 95% upper bound on the error rate of the system's answer, over the reviews that had one; null when there were none. */
  upperBound95: number | null;
}

/**
 * The accuracy report per kind. The Owner reads everyone's (`userId` null); a coordinator reads only their own counts (`userId` their own id, and no bound: counts only).
 * `from` and `to` bound `at` (to is exclusive); either may be null.
 */
export async function reviewAccuracy(tx: Tx, o: { userId?: string | null; from?: Date | null; to?: Date | null } = {}): Promise<AccuracyRow[]> {
  const rows = (await tx.query(
    `SELECT kind, count(*)::int AS reviews,
            count(*) FILTER (WHERE agreed IS NOT NULL)::int AS answered,
            count(*) FILTER (WHERE agreed AND seen)::int AS agreed_seen,
            count(*) FILTER (WHERE agreed AND NOT seen)::int AS agreed_unseen,
            count(*) FILTER (WHERE agreed = false)::int AS corrected
       FROM review_log
      WHERE ($1::uuid IS NULL OR user_id = $1) AND ($2::timestamptz IS NULL OR at >= $2) AND ($3::timestamptz IS NULL OR at < $3)
      GROUP BY kind ORDER BY kind`, [o.userId ?? null, o.from ?? null, o.to ?? null])).rows;
  return rows.map((r) => ({ kind: r.kind as string, reviews: r.reviews as number, withSystemAnswer: r.answered as number, agreedSeen: r.agreed_seen as number, agreedUnseen: r.agreed_unseen as number, corrected: r.corrected as number,
    upperBound95: o.userId ? null : upperErrorBound95(r.answered as number, r.corrected as number) }));
}
