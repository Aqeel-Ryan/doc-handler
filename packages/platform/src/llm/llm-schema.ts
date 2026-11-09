import { z } from 'zod';
import { DOC_FIELDS, FIELD_CATALOGUE, OTHER_DETAILS_KEY, type DocType, type FieldDef, type LlmStructuredOutput } from '@marsa/kernel';

/**
 * Builds the strict JSON Schema for one document type from the field catalogue, plus the
 * matching zod validator (structured outputs constrain the model; we still validate, because a
 * schema violation must take the repair-then-human path, never be trusted).
 */
// value is a plain string with "" for "not printed", not string|null: structured outputs cap the
// number of union-typed parameters per schema, and a B/L has more fields than the cap.
// emptyToNull() restores null before validation, so callers still see null.
const FIELD_VALUE_JSON = {
  type: 'object',
  properties: {
    value: { type: 'string' },
    block_ids: { type: 'array', items: { type: 'string' } },
    confidence: { type: 'string', enum: ['certain', 'likely', 'unsure'] },
  },
  required: ['value', 'block_ids', 'confidence'],
  additionalProperties: false,
} as const;

export const FieldValueZ = z.object({
  value: z.string().nullable(),
  block_ids: z.array(z.string()),
  confidence: z.enum(['certain', 'likely', 'unsure']),
}).strict();

/**
 * The catch-all list every extraction also returns (OTHER_DETAILS_KEY): whatever else is printed on the
 * document, so no information is lost because the catalogue has no field for it yet. Shared by v1 and v2.
 * No model confidence: these values are shown, never gated, and grounding is checked in code.
 */
export const OTHER_DETAILS_GUIDE = `- ${OTHER_DETAILS_KEY}: every other piece of information printed on this document that none of the fields above holds, so nothing on the document is lost. One entry per value. label: the document's own label for the value, copied verbatim; for an unlabelled value, two to four words saying what it is. value: copied verbatim, the same rules as every field. block_ids: the blocks the value is copied from. Include references, dates, parties and their contact details, places, cargo facts, rates, charges, totals, payment terms, validity and service terms. Leave out: values already returned in a field above, long legal or general terms-and-conditions text, page numbers, and text that repeats on every page (give it once). At most 80 entries.`;

export const OTHER_DETAILS_JSON = {
  type: 'array',
  description: 'Every other value printed on the document that no field above holds.',
  items: {
    type: 'object',
    properties: { label: { type: 'string' }, value: { type: 'string' }, block_ids: { type: 'array', items: { type: 'string' } } },
    required: ['label', 'value', 'block_ids'],
    additionalProperties: false,
  },
} as const;

/** Optional in the validator: a response without the list still validates (it simply has no other details). */
export const OtherDetailsZ = z.array(z.object({ label: z.string(), value: z.string().nullable(), block_ids: z.array(z.string()) }).strict()).optional();

/** Maps every `value: ""` in a structured-output response back to `value: null`. */
export function emptyToNull(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(emptyToNull);
  if (x && typeof x === 'object') {
    return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, k === 'value' && v === '' ? null : emptyToNull(v)]));
  }
  return x;
}

function defFor(path: string): FieldDef {
  return (FIELD_CATALOGUE as Record<string, FieldDef>)[path]!;
}

export function extractionJsonSchema(docType: DocType): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  for (const path of DOC_FIELDS[docType]) {
    const def = defFor(path);
    if (def.kind === 'scalar') {
      properties[path] = { ...FIELD_VALUE_JSON, description: def.hint };
    } else if (typeof def.item === 'string') {
      properties[path] = { type: 'array', description: def.hint, items: FIELD_VALUE_JSON };
    } else {
      const sub: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(def.item)) sub[k] = { ...FIELD_VALUE_JSON, description: v.hint };
      properties[path] = {
        type: 'array',
        description: def.hint,
        items: { type: 'object', properties: sub, required: Object.keys(sub), additionalProperties: false },
      };
    }
  }
  properties[OTHER_DETAILS_KEY] = OTHER_DETAILS_JSON;
  return { type: 'object', properties, required: Object.keys(properties), additionalProperties: false };
}

export function extractionValidator(docType: DocType): z.ZodType<LlmStructuredOutput> {
  const shape: Record<string, z.ZodTypeAny> = {};
  for (const path of DOC_FIELDS[docType]) {
    const def = defFor(path);
    if (def.kind === 'scalar') shape[path] = FieldValueZ;
    else if (typeof def.item === 'string') shape[path] = z.array(FieldValueZ);
    else shape[path] = z.array(z.object(Object.fromEntries(Object.keys(def.item).map((k) => [k, FieldValueZ]))).strict());
  }
  shape[OTHER_DETAILS_KEY] = OtherDetailsZ;
  return z.object(shape).strict() as unknown as z.ZodType<LlmStructuredOutput>;
}

export function fieldGuide(docType: DocType): string {
  return DOC_FIELDS[docType]
    .map((p) => {
      const d = defFor(p);
      if (d.kind === 'list' && typeof d.item !== 'string') {
        return `- ${p}: ${d.hint} Each item: ${Object.entries(d.item).map(([k, v]) => `${k} (${v.hint})`).join('; ')}`;
      }
      return `- ${p}: ${d.hint}`;
    })
    .concat(OTHER_DETAILS_GUIDE)
    .join('\n');
}
