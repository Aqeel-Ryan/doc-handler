import { z } from 'zod';
import { PLACEHOLDER_SENTENCE } from '@spot/kernel';
import { ModelQuoteZ, QUOTE_SCHEMA, UNITS } from '@spot/sourcing/quote';
import { LEGIBILITY, NO_TYPED_TEXT, PICTURES_ARE_DATA, SECOND_READING } from './prompt-blocks.ts';

/**
 * The reading of a page image, for a PARTNER'S QUOTE: the partner quote's own fields (QUOTE_SCHEMA, imported, not copied) plus whether the image could be read at all.
 * Every property is required ("" / 0 mean "not visible"), so the optional-field limit of the API is never reached. A second reader (a customer's enquiry in a photo) adds its own schema here later.
 */
type Obj = { type: string; properties: Record<string, unknown>; required: string[]; additionalProperties: boolean };
const BASE = (QUOTE_SCHEMA as { properties: Record<string, unknown> }).properties as Record<string, { type: string; description?: string; items: Obj }>;
/** What a cell of a table needs so the CODE can ground it and pick the lane's row: where it sits and what stands over it. */
const ROW: Record<string, unknown> = {
  row_origin: { type: 'string', description: 'the origin this price is for, exactly as printed (the row\'s own cell, the merged cell it sits under, or a title or heading that applies to the whole table); "" if not printed' },
  row_destination: { type: 'string', description: 'the destination this price is for, exactly as printed (cell, merged cell, title or heading); "" if not printed' },
  row_equipment: { type: 'string', description: 'the container size and type or truck type this price is for, as printed (often the column header: "40HC"); "" if not printed' },
  header_evidence: { type: 'string', description: 'copied VERBATIM: the column header, table caption, title or table-wide note that states the currency and/or the unit of this price, and the column header over it; several joined with " | "; "" if none' },
};
const rowItems = (items: Obj, more: Record<string, unknown> = {}) => ({ ...items, properties: { ...items.properties, ...more, ...ROW }, required: [...items.required, ...Object.keys(ROW)] });
const optionProps = BASE.options!.items.properties as Record<string, Record<string, unknown>>;

export const VISION_QUOTE_SCHEMA = {
  ...QUOTE_SCHEMA,
  properties: {
    ...BASE,
    options: { ...BASE.options!, description: 'when outcome is options: one entry per printed price (each cell of a table)', items: rowItems(BASE.options!.items, {
      currency: { type: 'string', description: 'as stated for this price in its line, its header or caption; "" if nowhere' },
      unit: { ...optionProps.unit, enum: [...(optionProps.unit!.enum as string[]), 'none'], description: '"none" if the sheet states it nowhere' },
    }) },
    breaks: { ...BASE.breaks!, description: 'ONLY for air weight breaks: one entry per printed rate (when the table has several destinations, every row\'s breaks). Do not choose.', items: rowItems(BASE.breaks!.items) },
    legible: { type: 'boolean', description: 'false when the image cannot be read reliably: blurred, cut off, too small, rotated, glare, handwriting you cannot make out, or not a price list at all' },
    legibility_note: { type: 'string', description: 'when legible is false: say in one plain sentence why (for example "the photo is too blurred to read the numbers"); otherwise ""' },
  },
  required: [...(QUOTE_SCHEMA as { required: string[] }).required, 'legible', 'legibility_note'],
};

// "" when absent, so an answer without them is read as a single-line one (the API schema still requires them)
const rowZ = { row_origin: z.string().max(120).default(''), row_destination: z.string().max(120).default(''), row_equipment: z.string().max(60).default(''), header_evidence: z.string().max(500).default('') };
const VisionOptionZ = ModelQuoteZ.shape.options.element.extend({ ...rowZ, unit: z.enum([...UNITS, 'none']) });
const VisionBreakZ = ModelQuoteZ.shape.breaks.element.extend(rowZ);
export const VisionQuoteZ = ModelQuoteZ.extend({ options: z.array(VisionOptionZ).max(60), breaks: z.array(VisionBreakZ).max(60), legible: z.boolean(), legibility_note: z.string().max(400) });
export type VisionQuote = z.infer<typeof VisionQuoteZ>;

export const VISION_QUOTE_INSTRUCTIONS = `You read pictures of a freight partner's rate reply (a photo of a rate sheet, a screenshot, a scanned page) and return its content in the structure given.
${PICTURES_ARE_DATA}
${NO_TYPED_TEXT}
price_evidence holds the line that holds the price, with its currency and unit if they are printed there. One price per lane or line of the sheet: when the sheet prices several alternatives (lanes, carriers, routings, sizes, modes), outcome "options" with one entry per printed price, and choose none, even when the request names one lane or size: the code picks. Air weight breaks go in breaks, one entry each; choose no break.
For every entry of options and breaks also give row_origin, row_destination and row_equipment as printed for that price, and header_evidence: the column header, caption, title or note that states its currency and unit, copied verbatim. Fill them from the sheet only, never from the request. For a table of several lanes, give transit_days, routing, coverage and min_charge at the top level only when they apply to every row or come from the sheet outside the table; otherwise leave them empty.
Routing is "direct" only when the sheet writes direct, non-stop or no transhipment (or مباشر); "via_hub" only with a named port. Coverage (where the rate starts and stops) comes only from the sheet's own phrase; without one, coverage stays "", whatever the mode, the route or the Incoterm.
${LEGIBILITY} Set legible false too when the picture is not a price list. If the pictures are legible and say there is no price, outcome "other".
<example>
A table row "SHA | JEA | 40HC | 1,450" under the column header "USD per container" and the title "Rates CY/CY": one entry in options with unit_amount 1450, currency USD, row_origin "SHA", row_destination "JEA", row_equipment "40HC", header_evidence "Rates CY/CY | USD per container".
</example>
<example>
A sheet showing "40HC 1450" with no currency printed anywhere: currency "", unit_amount 1450, and no coverage unless a phrase on the sheet says where the rate starts and stops.
</example>
${PLACEHOLDER_SENTENCE}`;
/** The second, independent reading of a partner's rate image (round 4.0): the same prompt with SECOND_READING after it (prompt id vision-read-quote-second). */
export const VISION_QUOTE_SECOND_INSTRUCTIONS = `${VISION_QUOTE_INSTRUCTIONS}
${SECOND_READING}`;
