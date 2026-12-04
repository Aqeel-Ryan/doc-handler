// PURE: which lanes of the RFQ a quote prices. No database, no port: the compare step and the screens import it.
export interface QuoteLaneColumns { lane_ids?: string[] | null; lane_id?: string | null; needs_lane?: boolean | null }

/**
 * The lane ids a quote prices, in the RFQ's lane order.
 *  - lane_ids set: those (one lane, or both for a THROUGH quote), kept in lane order;
 *  - a quote that still needs a person to say which lane it prices: [] (it stays out of the comparison);
 *  - lane_ids empty but lane_id set (an older row): that lane;
 *  - nothing set on a ONE-lane RFQ: the RFQ's only lane;
 *  - nothing set on a two-lane RFQ: [] (not assigned).
 */
export function quoteLaneIds(row: QuoteLaneColumns, rfqLaneIds: readonly string[]): string[] {
  if (row.needs_lane) return [];
  const own = row.lane_ids && row.lane_ids.length ? row.lane_ids : row.lane_id ? [row.lane_id] : [];
  if (own.length) return rfqLaneIds.filter((id) => own.includes(id));
  return rfqLaneIds.length === 1 ? [rfqLaneIds[0]!] : [];
}

/** True when the quote prices every lane in one price (a through rate on a two-lane RFQ). */
export const isThroughQuote = (row: QuoteLaneColumns, rfqLaneIds: readonly string[]): boolean => rfqLaneIds.length > 1 && quoteLaneIds(row, rfqLaneIds).length === rfqLaneIds.length;
