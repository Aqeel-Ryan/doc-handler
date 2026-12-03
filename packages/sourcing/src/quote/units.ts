import type { QuoteUnit } from '../contracts.ts';

/**
 * THE phrasing table for "what the price is per": one source for the rules (which read the partner's mail) and for the checks on the model's reading (the model's unit is held
 * against what the rules read with these same words). English and Arabic. Round 6 widened it: p/cntr, "for 40HC", "per 1x40HC", "per equipment", "per FCL", "all-in per 40HC",
 * Arabic container, unit, pallet and cubic-metre words, and the unit written BEFORE the price ("rate per container: USD 1,450", "سعر الحاوية الواحدة 1450 دولار").
 */
const SIZE = String.raw`(?:20|40|45)\s*['’]?\s*(?:ft|foot|feet)?\s*['’]?\s*(?:gp|dc|hc|hq|high\s*cube|st|std)?`;
/** A container size that says what it is (a suffix, or "ft"): never a bare "20" ("USD 50 for 20 days"). */
export const STRONG_SIZE = String.raw`(?:(?:20|40|45)\s*['’]?\s*(?:ft|foot|feet)?\s*['’]?\s*(?:gp|dc|hc|hq|high\s*cube)|(?:20|40|45)\s*(?:ft|foot|feet)\b)`;
export const STRONG_UNIT = String.raw`(?:1\s*[x×]\s*)?(?:${STRONG_SIZE}|container|cntr|ctr|feu|teu|fcl|equipment)`;

export const AR_UNIT = String.raw`(?:ال)?(?:حاوية(?:\s+الواحدة)?(?:\s*(?:الـ|ال)?(?:20|40|45)\s*(?:قدم|ft|hc|hq|gp)?)?|كونتينر|كونتينير|وحدة\s*(?:20|40|45)\s*(?:قدم|ft|hc|hq|gp)?|شاحنة(?:\s+الواحدة)?|رحلة|كجم|كيلو(?:غرام)?|كغ|طبلية|منصة|بالتة|باليتة|بالت|متر\s+(?:ال)?مكعب)`;
/** What follows a price as "per ...": the container words (and the other units' words). */
export const EN_UNIT = String.raw`(?:1\s*[x×]\s*)?${SIZE}|container(?:\s*load)?|full\s+container|fcl|cntr|ctr|cont\b|box|teu|feu|equipment|equip\b|unit\s*\(\s*(?:20|40|45)[^)]{0,10}\)|truck(?:load)?|trip|load|trailer|vehicle|move|kgs?|kilo(?:gram)?s?|pallets?|plt|cbm|cubic\s+met(?:er|re)|m3|m³|cu\.?m|w\s*\/\s*m|r\s*\/\s*t|rev(?:enue)?\.?\s*ton|frt\s*ton`;
/** The container words alone (the charge reader's "per container" basis uses the same). */
export const CONTAINER_UNIT = String.raw`container|fcl|cntr|ctr|cont\b|box|teu|feu|equipment|equip\b|(?:1\s*[x×]\s*)?(?:20|40|45)\s*['’]?\s*(?:ft|foot|feet)?\s*['’]?\s*(?:gp|dc|hc|hq|high\s*cube)?`;

const FOR_STRONG = String.raw`for\s+(?:(?:each|one|a)\s+)?(?=${STRONG_UNIT})`;
const ALL_IN = String.raw`(?:\s*(?:all[- ]?in(?:clusive)?|nett?|flat|only))?`;
export const PER_UNIT = String.raw`(?:${ALL_IN}\s*(?:/|p\s*/|per|a|each|\bx|${FOR_STRONG}|لكل|لل|ل)\s*(?:(?:one|1|a|single)\s+)?(${AR_UNIT}|${EN_UNIT})|\s+(w\s*\/\s*m|r\s*\/\s*t)\b)`;

const CBM = /cbm|cubic|m3|m³|cu\.?m|w\s*\/\s*m|r\s*\/\s*t|rev(?:enue)?\.?\s*ton|frt\s*ton|متر\s*(?:ال)?مكعب/i;
/** The unit a "per ..." word stands for. A container "load" is a container, not a truck. */
export const unitOf = (u: string): QuoteUnit =>
  CBM.test(u) ? 'per_cbm' // W/M (weight or measure) and R/T (revenue ton): the LCL unit, charged like a cbm
    : /^\s*(?:kgs?|kilo|(?:ال)?(?:كجم|كيلو|كغ))/i.test(u) ? 'per_kg'
    : /pallet|plt|طبلية|منصة|باليت|بالت/i.test(u) ? 'per_pallet'
    : /container|fcl|cntr|ctr|حاوية|كونتينر|كونتينير/i.test(u) ? 'per_container'
    : /truck|trip|load|trailer|vehicle|move|شاحنة|رحلة/i.test(u) ? 'per_truck'
    : 'per_container';
