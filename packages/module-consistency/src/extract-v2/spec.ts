import { z } from 'zod';
import {
  DECODED_PATHS, FIELD_CATALOGUE, GROUPS_V2, OTHER_DETAILS_KEY, SCALARS_V2, shownPaths, type FieldDef, type LlmStructuredOutput, type StructureSpec,
} from '@marsa/kernel';
import { FieldValueZ, OTHER_DETAILS_GUIDE, OTHER_DETAILS_JSON, OtherDetailsZ } from '@marsa/platform';
import type { FieldSpec } from '../extract/postprocess.ts';

/**
 * Extraction v2: the schema, validator and prompt guide come from the document catalogue (packages/kernel/src/catalogue.ts),
 * so a document type is only ever asked for the fields it can carry. Groups (lines, legs, containers) are lists of records.
 * Switched off by default (company_setting.extraction_v2); the v1 path in extract/run.ts is unchanged.
 */
// v2.1.0: every output also carries other_details (OTHER_DETAILS_KEY).
// v2.2.0: containers carry measurement, goods and HS code; the group hint says a document may list several.
export const EXTRACTION_SCHEMA_VERSION_V2 = 'v2.2.0';

export type Variant = 'master' | 'house' | null;

const GROUP_HINTS: Record<string, string> = {
  'cargo.containers': 'Containers: one item per container printed, in the order printed. A bill of lading, packing list or arrival notice often lists several containers; return every one, each with the figures printed for that container. Never merge containers or add their figures together.',
};

function defOf(path: string): FieldDef {
  const g = GROUPS_V2[path];
  if (g) return { kind: 'list', path, label: g.label, hint: GROUP_HINTS[path] ?? `${g.label}: one item per line/leg/container, in the order printed.`, item: g.fields };
  const s = SCALARS_V2[path];
  if (s) return { kind: 'scalar', path, type: s.type, label: s.label, hint: s.hint };
  return (FIELD_CATALOGUE as Record<string, FieldDef>)[path]!;
}

export function v2Spec(docType: string, variant: Variant = null): FieldSpec {
  return { paths: shownPaths(docType, variant).filter((p) => !DECODED_PATHS.has(p)), def: defOf };
}

const FIELD_VALUE_JSON = {
  type: 'object',
  properties: { value: { type: 'string' }, block_ids: { type: 'array', items: { type: 'string' } }, confidence: { type: 'string', enum: ['certain', 'likely', 'unsure'] } },
  required: ['value', 'block_ids', 'confidence'], additionalProperties: false,
} as const;

export function extractionJsonSchemaV2(docType: string, variant: Variant = null): Record<string, unknown> {
  const spec = v2Spec(docType, variant);
  const properties: Record<string, unknown> = {};
  for (const path of spec.paths) {
    const def = spec.def(path);
    if (def.kind === 'scalar') properties[path] = { ...FIELD_VALUE_JSON, description: def.hint };
    else if (typeof def.item === 'string') properties[path] = { type: 'array', description: def.hint, items: FIELD_VALUE_JSON };
    else {
      const sub: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(def.item)) sub[k] = { ...FIELD_VALUE_JSON, description: v.hint };
      properties[path] = { type: 'array', description: def.hint, items: { type: 'object', properties: sub, required: Object.keys(sub), additionalProperties: false } };
    }
  }
  properties[OTHER_DETAILS_KEY] = OTHER_DETAILS_JSON;
  return { type: 'object', properties, required: Object.keys(properties), additionalProperties: false };
}

export function extractionValidatorV2(docType: string, variant: Variant = null): z.ZodType<LlmStructuredOutput> {
  const spec = v2Spec(docType, variant);
  const shape: Record<string, z.ZodTypeAny> = {};
  for (const path of spec.paths) {
    const def = spec.def(path);
    if (def.kind === 'scalar') shape[path] = FieldValueZ;
    else if (typeof def.item === 'string') shape[path] = z.array(FieldValueZ);
    else shape[path] = z.array(z.object(Object.fromEntries(Object.keys(def.item).map((k) => [k, FieldValueZ]))).strict());
  }
  shape[OTHER_DETAILS_KEY] = OtherDetailsZ;
  return z.object(shape).strict() as unknown as z.ZodType<LlmStructuredOutput>;
}

export function fieldGuideV2(docType: string, variant: Variant = null): string {
  const spec = v2Spec(docType, variant);
  return spec.paths.map((p) => {
    const d = spec.def(p);
    if (d.kind === 'list' && typeof d.item !== 'string') return `- ${p}: ${d.hint} Each item: ${Object.entries(d.item).map(([k, v]) => `${k} (${v.hint})`).join('; ')}`;
    return `- ${p}: ${d.hint}`;
  }).concat(OTHER_DETAILS_GUIDE).join('\n');
}

/** Everything the LLM provider needs for a v2 read of this document type. */
export function v2StructureSpec(docType: string, variant: Variant = null): StructureSpec {
  return { schema: extractionJsonSchemaV2(docType, variant), validator: extractionValidatorV2(docType, variant), guide: fieldGuideV2(docType, variant) };
}
