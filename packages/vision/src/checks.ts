import type { Tx } from '@spot/db';
import { rfqVisibleSql, type Viewer } from '@spot/kernel';
import type { PartnerQuoteRead } from '@spot/sourcing';
import type { ImageReadField } from '@spot/intake';
import type { VisionReadResult } from './read.ts';
import type { EnquiryVisionResult } from './enquiry.ts';

/**
 * THE READING CHECKS ON IMAGE-READ FIGURES (round 4.0; docs/plans/LEARNING.md 3.7, the owner's order of 8 Dec 2026). Three checks, each on figures read from an IMAGE only:
 *   1. Rule 7 (b), arithmetic inside the SAME document: a partner's rate proved by "rate x quantity = the stated total" or "the parts add up to the total", to the cent after rounding each line to 2 places.
 *      A holding identity puts the figure in the group "Confirmed by arithmetic" with the sum shown ("1,450 x 2 = 2,900"); a broken one is shown as "does not add up".
 *   2. The second reading: a second, independent model reading of the same image, compared field by field; a field where the two differ is flagged "Two readings differ". Neither reading is picked.
 *   3. "Far from earlier confirmed quotes on this lane": the rate differs by more than 40% from the median of at least 3 earlier PERSON-CONFIRMED partner quotes of the same lane in the last 180 days.
 * What they are NOT: none of them changes a figure, suggests a figure, or touches the selling price or the comparison (decision 19). They only GROUP or FLAG what the person looks at; the person's one tick still
 * confirms every field, a proved one included (docs/records/LEARNING-L3-L4.md W4-5). Nothing here is learned (decision 15: numbers from an image are never learned from history).
 */

const r2 = (x: number) => Math.round(x * 100) / 100;
const same = (a: number, b: number) => Math.abs(r2(a) - r2(b)) < 0.005;
/** A figure as the sum shows it: thousands separated, at most 2 decimals, Latin digits (the screen keeps it left to right in both languages). */
export const fmt = (x: number) => r2(x).toLocaleString('en-US', { maximumFractionDigits: 2 });

// ───────────── 1. rule 7 (b): arithmetic inside the same document ─────────────

/** A charge line as it is stored on the quote (QuoteCharge plus what the charge reader keeps). */
export interface ChargeLike { section?: string; label?: string; currency?: string; amount: number; qty?: number | null; stated_total?: number | null; all_in?: boolean; part?: boolean; hand?: boolean }
/** One identity read from the document: the sum as shown, and whether it holds. `stated` is the figure the document states for the result (shown beside a broken sum). */
export interface ArithmeticLine { label: string; sum: string; holds: boolean; stated: string; proves: 'rate' | 'line' }
export interface QuoteArithmetic {
  /** The holding identity whose result is the quote's rate: the rate goes in "Confirmed by arithmetic" with this sum. null = the rate is not proved. */
  rate: ArithmeticLine | null;
  /** Every holding identity (the rate's included): shown in the group with their sums. */
  holds: ArithmeticLine[];
  /** Every broken identity: "does not add up". The figure stays with "Still need you". */
  broken: ArithmeticLine[];
}

/**
 * Rule 7 (b) for a partner's price read from an image. Pure. Only the image's OWN lines count (a person's hand lines never do); only the rate qualifies (validity, transit and weight have no identity).
 * Identities: a line's amount x its quantity = the line total it states; the parts (2 or more, in the all-in line's currency) add up to the all-in line (or, with no all-in line, to the rate). Either the
 * freight parts alone or all the parts may add up (as the reader's own check allows, round 3.4); the identity is broken only when neither does.
 */
export function quoteArithmetic(q: { currency: string; unit_amount: number; charges?: ChargeLike[] | null }): QuoteArithmetic {
  const cur = String(q.currency ?? '').trim().toUpperCase();
  const rate = Number(q.unit_amount);
  const lines = (Array.isArray(q.charges) ? q.charges : []).filter((c) => c && !c.hand && Number.isFinite(Number(c.amount)) && Number(c.amount) > 0);
  const curOf = (c: ChargeLike) => String(c.currency ?? cur).trim().toUpperCase() || cur;
  const holds: ArithmeticLine[] = [], broken: ArithmeticLine[] = [];
  let proved: ArithmeticLine | null = null;
  // rate x quantity = the stated total
  for (const c of lines) {
    const qty = Number(c.qty ?? 0), stated = Number(c.stated_total ?? 0);
    if (!(qty > 0) || !(stated > 0)) continue;
    const product = r2(r2(Number(c.amount)) * qty);
    const freightLine = c.all_in === true || (c.section === 'freight' && c.part !== true);
    const isRate = freightLine && curOf(c) === cur && (same(Number(c.amount), rate) || same(stated, rate));
    const line: ArithmeticLine = { label: String(c.label ?? '').slice(0, 80), sum: `${fmt(Number(c.amount))} x ${fmt(qty)} = ${fmt(product)}`, holds: same(product, stated), stated: fmt(stated), proves: isRate ? 'rate' : 'line' };
    if (line.holds) { holds.push(line); if (isRate && !proved) proved = line; } else broken.push(line);
  }
  // the parts add up to the total
  const allIn = lines.find((c) => c.all_in === true && (c.section ?? 'freight') === 'freight');
  const total = allIn ? Number(allIn.amount) : rate;
  const totalCur = allIn ? curOf(allIn) : cur;
  const parts = lines.filter((c) => c.part === true && c.all_in !== true && curOf(c) === totalCur);
  const freightParts = parts.filter((c) => (c.section ?? 'freight') === 'freight');
  if (parts.length >= 2) {
    const sumOf = (xs: ChargeLike[]) => r2(xs.reduce((t, c) => t + r2(Number(c.amount)), 0));
    const pick = [freightParts, parts].find((xs) => xs.length >= 2 && same(sumOf(xs), total)) ?? (freightParts.length >= 2 ? freightParts : parts);
    const sum = sumOf(pick);
    const isRate = totalCur === cur && same(total, rate);
    const line: ArithmeticLine = { label: String(allIn?.label ?? '').slice(0, 80), sum: `${pick.map((c) => fmt(Number(c.amount))).join(' + ')} = ${fmt(sum)}`, holds: same(sum, total), stated: fmt(total), proves: isRate ? 'rate' : 'line' };
    if (line.holds) { holds.push(line); if (isRate && !proved) proved = line; } else broken.push(line);
  }
  return { rate: proved, holds, broken };
}

/** Rule 7 (b) for a figure of the CUSTOMER's request image lives beside rule 7 (a) in @spot/intake (proveFigureByArithmetic): the intake stores the proof with the field. */

// ───────────── 2. the second reading ─────────────

/** The figures of a partner's image price that the two readings are compared on: the ones the confirmation panel shows (the rate, the transit time, the validity). */
export const QUOTE_COMPARED = ['unit_amount', 'transit_days', 'valid_until'] as const;
/** The figures of a customer's request image compared: the counts, the weight, the volume and the dates (R19). Words are never compared. */
export const ENQUIRY_COMPARED = ['container_count', 'trucks', 'pallets', 'weight_kg', 'volume_cbm', 'ready_date', 'needed_by'] as const;

const sameValue = (a: unknown, b: unknown) => {
  const blank = (v: unknown) => v === null || v === undefined || v === '' || v === 0;
  if (blank(a) && blank(b)) return true;
  if (typeof a === 'number' || typeof b === 'number') return Number.isFinite(Number(a)) && Number.isFinite(Number(b)) && Math.abs(Number(a) - Number(b)) < 0.006;
  return String(a ?? '').trim() === String(b ?? '').trim();
};

/**
 * The fields where the second reading of a partner's image differs from the first. null = no comparison (the second reading was not made, failed, was capped, or gave no single price): no mark, never a block.
 * [] = the two agree. Never picks a value: only the NAMES of the fields are returned.
 */
export function quoteReadingsDiffer(first: PartnerQuoteRead, second: VisionReadResult | null): string[] | null {
  if (!second || second.failed || second.result.kind !== 'quote') return null;
  const s = second.result;
  return QUOTE_COMPARED.filter((f) => !sameValue(first[f], s[f]));
}

/** The same for a customer's request image: the figure fields of the first reading (only those the RFQ shows) whose value the second reading does not give alike. null = no comparison. */
export function enquiryReadingsDiffer(first: ImageReadField[], second: EnquiryVisionResult | null): string[] | null {
  if (!second || second.failed || second.result.kind !== 'read') return null;
  const other = new Map(second.result.read.fields.map((f) => [f.name as string, f.value]));
  return first.filter((f) => (ENQUIRY_COMPARED as readonly string[]).includes(f.name) && !sameValue(f.value, other.get(f.name))).map((f) => f.name as string);
}

/** The evidence key the comparison of a partner's image price is kept under (an existing JSON column; like from_image and currency_assumed it is not a sentence): the names of the differing fields. */
export const TWO_READINGS_KEY = 'two_readings';

// ───────────── 3. far from earlier confirmed quotes on this lane ─────────────

/** The defaults (REVIEW-LATER 4.0 learning): at least 3 earlier person-confirmed quotes, the last 180 days, more than 40% from their median. */
export const FAR = { minQuotes: 3, days: 180, pct: 40 } as const;
export function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}
/** True when the figure differs from the median of the earlier ones by more than the percent. Never with fewer than the minimum. Says nothing else: no number comes out of it. */
export function farFrom(amount: number, earlier: number[], o: { minQuotes: number; pct: number } = FAR): boolean {
  const past = earlier.filter((x) => Number.isFinite(x) && x > 0);
  if (past.length < o.minQuotes || !(amount > 0)) return false;
  const m = median(past);
  return Math.abs(amount - m) / m > o.pct / 100;
}

/**
 * The earlier PERSON-CONFIRMED partner quotes of the same lane as this one: same mode, same confirmed origin and destination (UN/LOCODE: a lane whose places are not confirmed has no history), the same
 * container type (FCL) or truck type (FTL), the same currency and unit, received in the 180 days before this quote, on ANOTHER RFQ, from a partner (never the company's own rate sheet), one lane only.
 * Person-confirmed: a person confirmed the image figures, typed the price, or corrected it. A quote read from a mail and never touched by a person is not history, nor an unconfirmed image figure.
 * Round 5.0 (owner's order, decision 12): ONLY quotes on RFQs the VIEWER may see (rfqVisibleSql: a coordinator's own and unassigned RFQs; a manager's coordinators' RFQs) count, so the flag is worked
 * out per viewer and a yes/no never rests on another coordinator's RFQ.
 */
export async function earlierConfirmedRates(tx: Tx, quoteId: string, viewer: Viewer, days: number = FAR.days): Promise<number[]> {
  const rows = (await tx.query(
    `WITH me AS (
       SELECT q.id, q.rfq_id, q.received_at, trim(q.currency) AS cur, q.unit, l.mode, l.origin_locode, l.dest_locode,
              upper(coalesce(l.equipment->>'containerType', l.equipment->>'container_type', '')) AS ct, lower(coalesce(l.equipment->>'truckType', l.equipment->>'truck_type', '')) AS tt
       FROM partner_quote q JOIN rfq_lane l ON l.id = coalesce(q.lane_id, q.lane_ids[1]) AND l.tenant_id = q.tenant_id
       WHERE q.id = $1 AND q.partner_id IS NOT NULL AND NOT q.needs_lane AND coalesce(cardinality(q.lane_ids), 1) = 1 AND l.origin_locode IS NOT NULL AND l.dest_locode IS NOT NULL)
     SELECT p.unit_amount::float8 AS amount
     FROM me, partner_quote p JOIN rfq_lane l ON l.id = coalesce(p.lane_id, p.lane_ids[1]) AND l.tenant_id = p.tenant_id
       JOIN rfq r ON r.id = p.rfq_id AND r.tenant_id = p.tenant_id
     WHERE ${rfqVisibleSql(viewer, 3)} AND p.id <> me.id AND p.rfq_id <> me.rfq_id AND p.partner_id IS NOT NULL AND NOT p.needs_lane AND coalesce(cardinality(p.lane_ids), 1) = 1
       AND (p.image_confirmed_by IS NOT NULL OR p.entered_by LIKE 'user:%')
       AND p.received_at < me.received_at AND p.received_at >= me.received_at - make_interval(days => $2::int)
       AND trim(p.currency) = me.cur AND p.unit = me.unit
       AND l.mode = me.mode AND l.origin_locode = me.origin_locode AND l.dest_locode = me.dest_locode
       AND (me.mode <> 'FCL' OR upper(coalesce(l.equipment->>'containerType', l.equipment->>'container_type', '')) = me.ct)
       AND (me.mode <> 'FTL' OR lower(coalesce(l.equipment->>'truckType', l.equipment->>'truck_type', '')) = me.tt)`,
    [quoteId, days, viewer.userId])).rows as Array<{ amount: number }>;
  return rows.map((r) => Number(r.amount));
}

// ───────────── what the price step shows ─────────────

/** The checks of one unconfirmed image-read quote, as the server sends them beside the quote (`image_checks`). Figures appear only inside the sums of the quote's OWN lines. */
export interface ImageChecks {
  /** Rule 7 (b): the rate's sum when it is proved (the rate goes in "Confirmed by arithmetic"), the other holding sums, and the broken ones ("does not add up"). */
  arithmetic: { rate: { sum: string } | null; lines: Array<{ label: string; sum: string }>; broken: Array<{ label: string; sum: string; stated: string }> };
  /** The second reading: the fields where the two readings differ ([] = they agree; null = no second reading). */
  readingsDiffer: string[] | null;
  /** The rate differs by more than 40% from the median of at least 3 earlier confirmed quotes on this lane. A flag only: no figure, no advice. */
  far: boolean;
}
type QuoteRow = { id: string; read_from_image?: boolean | null; image_confirmed_by?: string | null; status?: string; currency: string; unit_amount: number | string; charges?: unknown; evidence?: Record<string, string> | null };

/** The checks for one quote read from an image and not yet confirmed; null for any other quote. Reads; changes nothing. `viewer`: the person the checks are shown to (the far flag counts only RFQs they may see). */
export async function imageChecksOf(tx: Tx, q: QuoteRow, viewer: Viewer): Promise<ImageChecks | null> {
  if (!q.read_from_image || q.image_confirmed_by || q.status !== 'received') return null;
  const a = quoteArithmetic({ currency: q.currency, unit_amount: Number(q.unit_amount), charges: q.charges as ChargeLike[] | null });
  const two = q.evidence?.[TWO_READINGS_KEY];
  const readingsDiffer = typeof two === 'string' ? (two === 'agree' ? [] : two.split(',').filter((f) => (QUOTE_COMPARED as readonly string[]).includes(f))) : null;
  return {
    arithmetic: { rate: a.rate ? { sum: a.rate.sum } : null, lines: a.holds.filter((l) => l !== a.rate).map((l) => ({ label: l.label, sum: l.sum })), broken: a.broken.map((l) => ({ label: l.label, sum: l.sum, stated: l.stated })) },
    readingsDiffer,
    far: farFrom(Number(q.unit_amount), await earlierConfirmedRates(tx, q.id, viewer)),
  };
}

/** The quotes of an RFQ with `image_checks` beside each unconfirmed image-read one. The quotes themselves are returned as they are: no figure, total or price is changed. */
export async function withImageChecks<T extends QuoteRow>(tx: Tx, quotes: T[], viewer: Viewer): Promise<Array<T & { image_checks?: ImageChecks }>> {
  const out: Array<T & { image_checks?: ImageChecks }> = [];
  for (const q of quotes) {
    const c = await imageChecksOf(tx, q, viewer);
    out.push(c ? { ...q, image_checks: c } : q);
  }
  return out;
}
