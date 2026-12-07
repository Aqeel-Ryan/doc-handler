// THE ONE W/M RULE (round 3.3 W3 review): whether a per-cbm price is charged W/M (weight or measure: the greater of the volume in cbm and the weight in tonnes, never under 1) or on the volume
// alone. Shared by the partner-quote charge reader (packages/sourcing/src/quote/charges.ts), the main-price total (packages/sourcing/src/quote/total.ts), the tariff
// (packages/quoting/src/tariff/price.ts) and the rate sheets (packages/rates/src/price.ts), so the four never disagree. PURE.

/** The partner's own words for a W/M basis (weight or measure, revenue ton) ANYWHERE in what they wrote: the charge reader's tidied token ("W/M") and a quote's raw words ("per W/M", "USD/RT",
 * "per revenue tonne", "frt ton") alike (round 3.3 re-review: an anchored match missed the raw words and priced a W/M rate on the volume alone). The same words as the unit reader (ground.ts). */
export const WM_SAID = /\bw\s*\/\s*m\b|\br\s*\/\s*t\b|(?<![a-z])rt(?![a-z])|rev(?:enue)?\.?\s*ton|frt\s*ton/i;

/**
 * Is a per-cbm price charged W/M? Yes on LCL; yes when the mode is not known (the safe side: W/M needs BOTH figures, so nothing is priced on one of them alone); yes when the partner wrote
 * W/M (or R/T) themselves, whatever the mode. Otherwise (a per-cbm price on FCL, air or road with no W/M in the partner's words) it is charged on the volume alone. A W/M line needs the volume
 * AND the weight (owner, 2026-12-08: a missing one is asked, never taken as 0); a volume line needs the volume.
 */
export const isWm = (mode: string | null | undefined, said?: string | null): boolean => mode == null || mode === 'LCL' || WM_SAID.test((said ?? '').trim());
