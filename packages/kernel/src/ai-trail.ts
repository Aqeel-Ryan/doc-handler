import type { Tx } from '@marsa/db';
import type { AiCall } from './ai-trace.ts';

/**
 * The AI decision trail. A record per suggestion (tariff codes, Arabic translations, document classification, extracted values, status reading, reply classification) with the model, the
 * prompt version, what it was based on (ids and pages, never the content again), the answer, how sure it was, the recording it was replayed from and the llm_usage rows, and then what a
 * person decided: accepted, edited or overridden, who, when and why. The record is never deleted and the suggestion is never changed after it is made; only the decision is added.
 */
export const SUGGESTION_KINDS = ['tariff_code', 'arabic_translation', 'document_classification', 'extraction_value', 'status_reading', 'reply_classification'] as const;
export type SuggestionKind = (typeof SUGGESTION_KINDS)[number];
export type SuggestionDecision = 'accepted' | 'edited' | 'overridden';
/** Overriding what the AI suggested needs a reason for these: the person is taking a different code, status or type on their own judgement. */
export const REASON_REQUIRED_ON_OVERRIDE: readonly SuggestionKind[] = ['tariff_code'];

export class TrailError extends Error { constructor(message: string) { super(message); } }

export interface NewSuggestion {
  kind: SuggestionKind; subjectType: string; subjectId: string; jobId?: string | null; shipmentId?: string | null;
  /** 'model' when a model answered, 'rules' when a fixed rule did, 'library' when the customer's own confirmed history did */
  source: 'model' | 'rules' | 'library';
  calls?: AiCall[]; model?: string | null; promptVersion?: string | null;
  inputRefs: Record<string, unknown>; output: unknown; certainty?: string | number | null;
  /** the same suggestion again (same output, still undecided) is not recorded twice: the earlier record stands */
  dedupe?: boolean;
}

export async function recordSuggestion(tx: Tx, s: NewSuggestion): Promise<string> {
  const latest = (await tx.query(`SELECT id, output FROM ai_suggestion WHERE kind = $1 AND subject_type = $2 AND subject_id = $3 AND decision = 'pending' ORDER BY created_at DESC LIMIT 1`, [s.kind, s.subjectType, s.subjectId])).rows[0] as { id: string; output: unknown } | undefined;
  if (latest && s.dedupe && JSON.stringify(latest.output) === JSON.stringify(s.output ?? null)) return latest.id;
  // a newer suggestion for the same thing replaces an undecided older one (the older one stays on record, marked as replaced)
  if (latest) await tx.query(`UPDATE ai_suggestion SET decision = 'overridden', decided_by = 'system:superseded', decided_at = now(), decision_reason = 'replaced by a newer suggestion' WHERE kind = $1 AND subject_type = $2 AND subject_id = $3 AND decision = 'pending'`, [s.kind, s.subjectType, s.subjectId]);
  const call = s.calls?.[s.calls.length - 1];
  const usage = [...new Set((s.calls ?? []).flatMap((c) => c.usageIds))];
  return (await tx.query(
    `INSERT INTO ai_suggestion (tenant_id, kind, subject_type, subject_id, job_id, shipment_id, source, model, prompt_version, input_refs, output, certainty, recording_id, usage_ids)
     VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
    [s.kind, s.subjectType, s.subjectId, s.jobId ?? null, s.shipmentId ?? null, s.source, s.model ?? call?.model ?? null, s.promptVersion ?? call?.promptVersion ?? null, JSON.stringify(s.inputRefs), JSON.stringify(s.output ?? null),
      s.certainty == null ? null : String(s.certainty), call?.recordingId ?? null, usage])).rows[0].id as string;
}

/**
 * A person decides the latest undecided suggestion of a kind for a subject. Returns the record's id, or null when there was nothing suggested to decide (a value typed from nothing is not
 * an AI decision). An override of a kind in REASON_REQUIRED_ON_OVERRIDE without a reason is refused.
 */
export async function decideSuggestion(tx: Tx, d: { kind: SuggestionKind; subjectType: string; subjectId: string; decision: SuggestionDecision; by: string; reason?: string | null; output?: unknown }): Promise<string | null> {
  const reason = d.reason?.trim() || null;
  if (d.decision === 'overridden' && !reason && REASON_REQUIRED_ON_OVERRIDE.includes(d.kind)) throw new TrailError('Say why you chose differently from what was suggested.');
  const r = (await tx.query(
    `UPDATE ai_suggestion SET decision = $4, decided_by = $5, decided_at = now(), decision_reason = $6, decision_output = $7
      WHERE id = (SELECT id FROM ai_suggestion WHERE kind = $1 AND subject_type = $2 AND subject_id = $3 AND decision = 'pending' ORDER BY created_at DESC LIMIT 1)
      RETURNING id`, [d.kind, d.subjectType, d.subjectId, d.decision, d.by, reason, d.output === undefined ? null : JSON.stringify(d.output)])).rows[0];
  return (r?.id as string | undefined) ?? null;
}

export interface TrailRow { id: string; kind: SuggestionKind; source: string; model: string | null; prompt_version: string | null; certainty: string | null; recording_id: string | null; usage_ids: string[]; output: unknown; input_refs: unknown; decision: string; decided_by: string | null; decided_at: string | null; decision_reason: string | null; created_at: string }
export async function trailFor(tx: Tx, o: { subjectType?: string; subjectId?: string; jobId?: string; shipmentId?: string; kind?: SuggestionKind }): Promise<TrailRow[]> {
  return (await tx.query(
    `SELECT id, kind, source, model, prompt_version, certainty, recording_id, usage_ids::text[] AS usage_ids, output, input_refs, decision, decided_by, decided_at, decision_reason, created_at FROM ai_suggestion
      WHERE ($1::text IS NULL OR subject_type = $1) AND ($2::text IS NULL OR subject_id = $2) AND ($3::uuid IS NULL OR job_id = $3) AND ($4::uuid IS NULL OR shipment_id = $4) AND ($5::text IS NULL OR kind = $5)
      ORDER BY created_at, id`, [o.subjectType ?? null, o.subjectId ?? null, o.jobId ?? null, o.shipmentId ?? null, o.kind ?? null])).rows as TrailRow[];
}

/** The line shown on the item: "Suggested by AI, confirmed by <name>". `names` maps an actor to a display name. */
export function trailLine(r: Pick<TrailRow, 'source' | 'decision' | 'decided_by' | 'decision_reason'>, names: (actor: string) => string = (a) => a): string {
  const by = r.source === 'model' ? 'AI' : r.source === 'library' ? "the customer's confirmed history" : 'a rule';
  if (r.decision === 'pending' || !r.decided_by) return `Suggested by ${by}, not decided yet`;
  const verb = r.decision === 'accepted' ? 'confirmed' : r.decision === 'edited' ? 'edited' : 'overridden';
  return `Suggested by ${by}, ${verb} by ${names(r.decided_by)}${r.decision_reason ? `: ${r.decision_reason}` : ''}`;
}
