import { z } from 'zod';
import { DocType, PartyRole, DeadlineKind } from './doc-types.ts';

/**
 * Reconciliation rules are versioned YAML data (SPEC §5.4). This schema is the contract a
 * documentation coordinator edits against; the loader rejects anything that does not match.
 */

const Confidence = z.object({
  min_field_confidence: z.number().min(0).max(1).default(0.95),
  combine: z.enum(['min']).default('min'),
});

const Owner = z.object({
  /** Fixed owner, or derive from the issuer of the document that disagrees. */
  party_role: z.union([PartyRole, z.literal('subject_document_issuer')]).default('subject_document_issuer'),
  contact_role: z.string().default('docs'),
});

const Deadline = z.object({
  /** A fixed milestone, or the stage milestone of the document that disagrees. */
  anchor: z.union([DeadlineKind, z.literal('subject_document_stage')]).default('subject_document_stage'),
  lead_hours: z.number().min(0).default(6),
});

const Cost = z.object({ amount_qar: z.number().min(0), note: z.string().optional() });

const Base = z.object({
  id: z.string().regex(/^(R\d+|P\d+)\.[a-z0-9_]+$/),
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  title: z.string(),
  severity: z.enum(['blocking', 'warning', 'info']),
  enabled: z.boolean().default(true),
  confidence: Confidence.prefault({}),
  owner: Owner.prefault({}),
  deadline: Deadline.prefault({}),
  cost_if_unresolved: Cost.optional(),
  message: z.object({ template_key: z.string() }).optional(),
  notes: z.string().optional(),
});

const Tolerance = z.discriminatedUnion('type', [
  z.object({ type: z.literal('absolute'), value: z.number().min(0) }),
  z.object({ type: z.literal('relative'), value: z.number().min(0).max(1) }),
]);

/**
 * Compare one field across a set of documents. The agreed value is the consensus of the
 * participating documents (ties broken by reference_priority); every document that disagrees
 * with it yields one finding. Pairwise left/right is the two-document special case.
 */
const Across = z.object({
  field: z.string(),
  documents: z.array(DocType).min(2),
  reference_priority: z.array(DocType).default([]),
});
const Pairwise = z.object({
  left: z.object({ document: DocType, field: z.string() }),
  right: z.object({ document: DocType, field: z.string() }),
});

const FieldCompare = Base.extend({
  type: z.enum(['field_compare', 'tolerance_band', 'strict_text']),
  compare: z.union([Across, Pairwise]),
  normalise: z.enum(['strict', 'commercial', 'descriptive', 'numeric_text', 'cross_script', 'numeric', 'date']),
  tolerance: Tolerance.optional(),
  descriptive_threshold: z.number().min(0).max(1).optional(),
  /** Values whose Tier A verifier failed are owned by the format rule and left out here (D-04). */
  exclude_values_failing: z.array(z.string()).default([]),
});

const SetCompare = Base.extend({
  type: z.literal('set_compare'),
  compare: Across,
  normalise: z.enum(['numeric_text', 'commercial', 'hs_prefix']),
  exclude_values_failing: z.array(z.string()).default([]),
});

const Format = Base.extend({
  type: z.literal('format'),
  field: z.string(),
  documents: z.array(DocType).min(1),
  verifier: z.string(),
});

const Presence = Base.extend({
  type: z.literal('presence'),
  /** Required documents come from module-requirements, or the tenant lane checklist if unlicensed. */
  source: z.literal('requirements'),
  /** Raise only once the document is due within this many hours of its milestone. */
  due: z.record(z.string(), z.object({ anchor: DeadlineKind, lead_hours: z.number().min(0) })),
});

export const RuleSchema = z.discriminatedUnion('type', [
  FieldCompare.extend({ type: z.literal('field_compare') }),
  FieldCompare.extend({ type: z.literal('tolerance_band') }),
  FieldCompare.extend({ type: z.literal('strict_text') }),
  SetCompare,
  Format,
  Presence,
]);
export type Rule = z.infer<typeof RuleSchema>;
export type CompareRule = Extract<Rule, { type: 'field_compare' | 'tolerance_band' | 'strict_text' }>;
export type SetCompareRule = Extract<Rule, { type: 'set_compare' }>;
export type FormatRule = Extract<Rule, { type: 'format' }>;
export type PresenceRule = Extract<Rule, { type: 'presence' }>;

/** Rule types the spec names that this build does not execute yet. Loading one is an error, not a silent skip. */
export const UNSUPPORTED_RULE_TYPES = ['computed', 'temporal'] as const;
