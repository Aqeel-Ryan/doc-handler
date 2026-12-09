import type { Tx } from '@spot/db';
import { aliasNorm, loadRfqPlaceAliases, plainPlaceName } from '@spot/kernel';

/** What a coordinator said about a partner quote that stops short of the destination: "No, one lane is enough", or "No" to the coverage question. */
export interface StopShortAnswer { /** the place the rate stops at (its name), when the review knows it */ place: string | null; /** the partner's own words kept as the review's evidence */ evidence: string | null;
  /** 'coverage_no': a person (or a person's earlier answer carried on this RFQ) answered No to "This rate covers delivery to <destination>?". Absent: the lane review's "one lane is enough". */ from?: 'coverage_no' }

/**
 * The partner quotes a coordinator answered "No, one lane is enough" to (lane_review: kind price_stops_short, state answered, answer one_lane_enough). The comparison marks each of them INCOMPLETE
 * (a 'stops_short' reason on the destination), so it is never cheaper and never suggested. Reopening the review removes the quote from this map at the next comparison. Keys are partner quote ids.
 */
export async function stopShortAnswers(tx: Tx, rfqId: string): Promise<Map<string, StopShortAnswer>> {
  const rows = (await tx.query(
    `SELECT v.partner_quote_id, v.evidence_text, u.name AS place, u.name_ascii AS place_ascii FROM lane_review v LEFT JOIN ref_unlocode u ON u.code = v.stops_at_locode
     WHERE v.rfq_id = $1 AND v.kind = 'price_stops_short' AND v.state = 'answered' AND v.answer = 'one_lane_enough' AND v.partner_quote_id IS NOT NULL`, [rfqId])).rows;
  return new Map(rows.map((x) => [x.partner_quote_id as string, { place: x.place ? plainPlaceName(x.place as string) : null, evidence: (x.evidence_text as string | null) ?? null }]));
}

/**
 * Owner, round 4.0: a "No" to the coverage question makes the option incomplete AT ONCE (not only after a lane review). The quotes whose coverage was answered No on this RFQ
 * (rfq.coverage_confirmed: a person's answer, or a person's earlier answer carried to the same words), with the place the person named. Keys are partner quote ids.
 */
export async function coverageNoAnswers(tx: Tx, rfqId: string): Promise<Map<string, StopShortAnswer>> {
  const given = ((await tx.query(`SELECT coverage_confirmed FROM rfq WHERE id = $1`, [rfqId])).rows[0]?.coverage_confirmed ?? []) as Array<{ quote_ids?: string[]; answer?: string; place?: string | null; place_locode?: string | null }>;
  const out = new Map<string, StopShortAnswer>();
  const codes = [...new Set(given.filter((g) => g.answer === 'no' && g.place_locode).map((g) => g.place_locode as string))];
  const names = new Map(codes.length ? (await tx.query(`SELECT code, name, name_ascii FROM ref_unlocode WHERE code = ANY($1::text[])`, [codes])).rows.map((r) => [r.code as string, plainPlaceName(r.name as string)]) : []);
  for (const g of given) {
    if (g.answer !== 'no' || isDestChargesEntry(g)) continue;
    for (const id of g.quote_ids ?? []) out.set(id, { place: (g.place_locode ? names.get(g.place_locode) : null) ?? g.place ?? null, evidence: null, from: 'coverage_no' });
  }
  return out;
}

/**
 * The place names a PERSON confirmed, for samePlace (owner, round 4.0: places match exactly or by a CONFIRMED alias): the company's aliases a person confirmed or typed (company_port_alias,
 * source 'confirmed' or 'manual'; the shipped starter list is not a person's confirmation) and the place words a person confirmed on this RFQ. fullKey of the words -> UN/LOCODE.
 */
export async function confirmedPlaceAliases(tx: Tx, rfqId: string): Promise<Map<string, string>> {
  const m = new Map((await tx.query(`SELECT alias_norm, locode FROM company_port_alias WHERE source IN ('confirmed', 'manual')`)).rows.map((r) => [r.alias_norm as string, r.locode as string] as const));
  for (const [k, v] of await loadRfqPlaceAliases(tx, rfqId)) m.set(aliasNorm(k), v);
  return m;
}

/** One person's answer about the destination charges a partner says nothing of (round 5.0, DESTINATION-CHARGES.md rows R and Q), stored beside the coverage answers in rfq.coverage_confirmed. */
export interface DestChargesAnswer { field: 'dest_charges'; option_id: string; quote_ids: string[]; answer: 'included' | 'not_included'; by: string; at: string; destination: string; basis: 'person'; tariff?: string | null; currency?: string | null }
/** Is a coverage_confirmed entry a destination-charges answer (not a coverage answer)? */
export const isDestChargesEntry = (g: unknown): g is DestChargesAnswer => !!g && typeof g === 'object' && (g as { field?: unknown }).field === 'dest_charges';

/** The answers a PERSON gave on this RFQ about the destination charges, by partner quote id (the latest answer for a quote wins). Never carried to another quote: the answer bears on the price. */
export async function destChargesAnswers(tx: Tx, rfqId: string): Promise<Map<string, 'included' | 'not_included'>> {
  const given = ((await tx.query(`SELECT coverage_confirmed FROM rfq WHERE id = $1`, [rfqId])).rows[0]?.coverage_confirmed ?? []) as unknown[];
  const out = new Map<string, 'included' | 'not_included'>();
  for (const g of given) if (isDestChargesEntry(g) && (g.answer === 'included' || g.answer === 'not_included')) for (const id of g.quote_ids ?? []) out.set(id, g.answer);
  return out;
}
