import type { Tx } from '@spot/db';

/** What a coordinator said about a partner quote that stops short of the destination: "No, one lane is enough". */
export interface StopShortAnswer { /** the place the rate stops at (its name), when the review knows it */ place: string | null; /** the partner's own words kept as the review's evidence */ evidence: string | null }

/**
 * The partner quotes a coordinator answered "No, one lane is enough" to (lane_review: kind price_stops_short, state answered, answer one_lane_enough). The comparison marks each of them INCOMPLETE
 * (a 'stops_short' reason on the destination), so it is never cheaper and never suggested. Reopening the review removes the quote from this map at the next comparison. Keys are partner quote ids.
 */
export async function stopShortAnswers(tx: Tx, rfqId: string): Promise<Map<string, StopShortAnswer>> {
  const rows = (await tx.query(
    `SELECT v.partner_quote_id, v.evidence_text, u.name AS place FROM lane_review v LEFT JOIN ref_unlocode u ON u.code = v.stops_at_locode
     WHERE v.rfq_id = $1 AND v.kind = 'price_stops_short' AND v.state = 'answered' AND v.answer = 'one_lane_enough' AND v.partner_quote_id IS NOT NULL`, [rfqId])).rows;
  return new Map(rows.map((x) => [x.partner_quote_id as string, { place: (x.place as string | null) ?? null, evidence: (x.evidence_text as string | null) ?? null }]));
}
