import { createHash } from 'node:crypto';
import type { Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { WorkflowError } from '../jobs.ts';

/**
 * The job record is one shared record for one cargo. Three kinds of source fill it (MARSA's modules, the company's TMS / ERP, email and documents) and a person can always
 * set a value. Every field remembers where its value came from and when. A licence never decides which data a module can see; it decides which screens and actions it gets.
 *
 * When two sources disagree, the Owner's source rule (with defaults) decides who wins. Beyond the rules nothing is overwritten: a conflict is raised for a person.
 */
export const SOURCE_KINDS = ['module', 'tms', 'document', 'email', 'person'] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];
export const FIELD_GROUPS = ['cargo', 'commercial', 'accounting', 'customs', 'status'] as const;
export type FieldGroup = (typeof FIELD_GROUPS)[number];

/** The fields of the job record the hub keeps provenance for: where each lives and what group decides who wins. */
export const HUB_FIELDS: Record<string, { group: FieldGroup; type: 'text' | 'number' | 'date' }> = {
  customer_name: { group: 'commercial', type: 'text' }, customer_email: { group: 'commercial', type: 'text' }, incoterm: { group: 'commercial', type: 'text' },
  direction: { group: 'cargo', type: 'text' }, mode: { group: 'cargo', type: 'text' }, commodity: { group: 'cargo', type: 'text' },
  origin_country: { group: 'cargo', type: 'text' }, origin_port: { group: 'cargo', type: 'text' }, destination_country: { group: 'cargo', type: 'text' }, destination_port: { group: 'cargo', type: 'text' },
  container_type: { group: 'cargo', type: 'text' }, container_count: { group: 'cargo', type: 'number' }, weight_kg: { group: 'cargo', type: 'number' }, volume_cbm: { group: 'cargo', type: 'number' },
  ready_date: { group: 'cargo', type: 'date' }, required_by: { group: 'cargo', type: 'date' },
};

/** Defaults: documents win for cargo facts (weights, containers, parties), the TMS for commercial and accounting fields, MARSA for what its licensed module produces. First wins. */
export const DEFAULT_PRIORITY: Record<FieldGroup, SourceKind[]> = {
  cargo: ['person', 'document', 'tms', 'module', 'email'],
  commercial: ['person', 'tms', 'module', 'document', 'email'],
  accounting: ['person', 'tms', 'module', 'document', 'email'],
  customs: ['person', 'module', 'document', 'tms', 'email'],
  status: ['person', 'module', 'tms', 'document', 'email'],
};

export async function priorityOf(tx: Tx, group: FieldGroup): Promise<SourceKind[]> {
  const r = (await tx.query(`SELECT priority FROM hub_source_rule WHERE field_group = $1`, [group])).rows[0];
  return (r?.priority as SourceKind[] | undefined) ?? DEFAULT_PRIORITY[group];
}
export async function sourceRules(tx: Tx): Promise<Record<FieldGroup, SourceKind[]>> {
  const out = { ...DEFAULT_PRIORITY };
  for (const r of (await tx.query(`SELECT field_group, priority FROM hub_source_rule`)).rows) out[r.field_group as FieldGroup] = r.priority;
  return out;
}
export async function setSourceRule(tx: Tx, actor: string, group: FieldGroup, priority: SourceKind[]): Promise<void> {
  if (!(FIELD_GROUPS as readonly string[]).includes(group)) throw new WorkflowError('invalid', 'Unknown group of fields.');
  if (new Set(priority).size !== SOURCE_KINDS.length || priority.some((p) => !(SOURCE_KINDS as readonly string[]).includes(p))) throw new WorkflowError('invalid', 'List every source once, strongest first.');
  await tx.query(`INSERT INTO hub_source_rule (tenant_id, field_group, priority, updated_by) VALUES (app_current_tenant(), $1, $2, $3) ON CONFLICT (tenant_id, field_group) DO UPDATE SET priority = $2, updated_by = $3, updated_at = now()`, [group, priority, actor]);
  await audit(tx, { actor, action: 'hub.source_rule_changed', entity: 'company', entityId: null, data: { group, priority } });
}

export interface FieldSource { kind: SourceKind; ref?: string | null; evidence?: unknown }
export interface FieldWrite { field: string; value: unknown; source: FieldSource }

export const normValue = (v: unknown): string | null => {
  if (v == null || v === '') return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'number') return String(v);
  const s = String(v).trim();
  return s === '' ? null : s;
};
export const valueHash = (v: unknown) => createHash('sha256').update(normValue(v) ?? '').digest('hex').slice(0, 32);
const same = (a: string | null, b: string | null, type: 'text' | 'number' | 'date') => (type === 'number' && a !== null && b !== null ? Number(a) === Number(b) : (a ?? '').toLowerCase() === (b ?? '').toLowerCase());

export type Decision = 'same' | 'write' | 'conflict';
/** Pure: what to do with a value that arrives from `proposed` when the record holds `current` from `currentSource`. */
export function decideWrite(a: { current: string | null; proposed: string | null; type: 'text' | 'number' | 'date'; currentSource: { kind: SourceKind; ref: string | null } | null; proposedSource: FieldSource; priority: readonly SourceKind[] }): Decision {
  if (a.proposed === null) return 'same'; // a source that has nothing to say changes nothing
  if (a.current === null) return 'write';
  if (same(a.current, a.proposed, a.type)) return 'same';
  if (a.proposedSource.kind === 'person') return 'write'; // a person's decision always stands
  if (!a.currentSource) return 'conflict'; // a value nobody can name the source of is never silently replaced
  if (a.currentSource.kind === a.proposedSource.kind && (a.currentSource.ref ?? null) === (a.proposedSource.ref ?? null)) return 'write'; // a source updating its own value
  const rank = (k: SourceKind) => a.priority.indexOf(k);
  return rank(a.proposedSource.kind) < rank(a.currentSource.kind) ? 'write' : 'conflict';
}

export interface WriteResult { applied: string[]; conflicts: string[]; unchanged: string[] }
const srcLabel = (s: { kind: string; ref?: string | null }) => (s.ref ? `${s.kind}:${s.ref}` : s.kind);

/**
 * Writes values to the job record under the source rules. Each changed field is audit-logged (before, after, source) and remembers its source and time. A value that loses to the
 * current one becomes an open conflict (once per proposed value) instead of an overwrite.
 */
export async function applyFieldWrites(tx: Tx, actor: string, jobId: string, writes: FieldWrite[]): Promise<WriteResult> {
  const out: WriteResult = { applied: [], conflicts: [], unchanged: [] };
  const rules = await sourceRules(tx);
  for (const w of writes) {
    const def = HUB_FIELDS[w.field];
    if (!def) throw new WorkflowError('invalid', `“${w.field}” is not a field of the job record.`);
    const row = (await tx.query(`SELECT ${w.field} AS v FROM job WHERE id = $1 FOR UPDATE`, [jobId])).rows[0];
    if (!row) throw new WorkflowError('not_found', 'Not found.');
    const current = normValue(row.v), proposed = normValue(w.value);
    const prov = (await tx.query(`SELECT source_kind, source_ref FROM job_field_source WHERE job_id = $1 AND field = $2`, [jobId, w.field])).rows[0];
    const currentSource = prov ? { kind: prov.source_kind as SourceKind, ref: prov.source_ref as string | null } : null;
    const decision = decideWrite({ current, proposed, type: def.type, currentSource, proposedSource: w.source, priority: rules[def.group] });
    if (decision === 'same') {
      if (current !== null && !prov) await setProvenance(tx, jobId, w.field, current, w.source); // the value was there, its source was not known: now it is
      out.unchanged.push(w.field);
      continue;
    }
    if (decision === 'conflict') {
      const r = await tx.query(
        `INSERT INTO hub_conflict (tenant_id, job_id, field, current_value, current_source, proposed_value, proposed_source) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING RETURNING id`,
        [jobId, w.field, current, currentSource ? srcLabel(currentSource) : 'unknown', proposed, srcLabel(w.source)]);
      if (r.rowCount) await audit(tx, { actor, action: 'hub.conflict_raised', entity: 'job', entityId: jobId, data: { field: w.field, current, current_source: currentSource, proposed, proposed_source: w.source.kind } });
      out.conflicts.push(w.field);
      continue;
    }
    const typed = def.type === 'number' ? Number(proposed) : proposed;
    await tx.query(`UPDATE job SET ${w.field} = $2, updated_at = now() WHERE id = $1`, [jobId, typed]);
    await setProvenance(tx, jobId, w.field, proposed, w.source);
    if (w.source.kind === 'person') await tx.query(`UPDATE hub_conflict SET status = 'resolved', resolution = 'took_proposed', reason = 'a person set it', resolved_by = $3, resolved_at = now() WHERE job_id = $1 AND field = $2 AND status = 'open'`, [jobId, w.field, actor]);
    await audit(tx, { actor, action: 'hub.field_changed', entity: 'job', entityId: jobId, data: { field: w.field, before: current, after: proposed, source: w.source.kind, source_ref: w.source.ref ?? null } });
    out.applied.push(w.field);
  }
  return out;
}

async function setProvenance(tx: Tx, jobId: string, field: string, value: string | null, s: FieldSource): Promise<void> {
  await tx.query(
    `INSERT INTO job_field_source (tenant_id, job_id, field, source_kind, source_ref, evidence, value_hash, updated_at) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, now())
     ON CONFLICT (tenant_id, job_id, field) DO UPDATE SET source_kind = $3, source_ref = $4, evidence = $5, value_hash = $6, updated_at = now()`,
    [jobId, field, s.kind, s.ref ?? null, s.evidence === undefined ? null : JSON.stringify(s.evidence), valueHash(value)]);
}

/** Where each field of a job came from, and when. */
export async function fieldSources(tx: Tx, jobId: string): Promise<Array<{ field: string; source_kind: SourceKind; source_ref: string | null; updated_at: string }>> {
  return (await tx.query(`SELECT field, source_kind, source_ref, updated_at FROM job_field_source WHERE job_id = $1 ORDER BY field`, [jobId])).rows.map((r) => ({ ...r, updated_at: new Date(r.updated_at).toISOString() }));
}

/** A person settles a conflict in one click: keep what is there (A), take what was proposed (B), or type the right value (edit). A reason is optional; with none, the choice itself is recorded. */
export async function resolveConflict(tx: Tx, actor: { label: string }, id: string, take: 'current' | 'proposed' | 'edit', reason?: string | null, value?: string | null): Promise<void> {
  const c = (await tx.query(`SELECT * FROM hub_conflict WHERE id = $1 AND status = 'open' FOR UPDATE`, [id])).rows[0];
  if (!c) throw new WorkflowError('not_found', 'Not found.');
  const def = HUB_FIELDS[c.field]!;
  const why = reason?.trim() || (take === 'current' ? `kept ${c.current_source}` : take === 'proposed' ? `took ${c.proposed_source}` : 'corrected by hand');
  let finalValue: string | null = take === 'proposed' ? c.proposed_value : c.current_value;
  if (take === 'edit') {
    const v = value?.trim() ?? '';
    if (!v) throw new WorkflowError('invalid', 'Type the right value.');
    if (def.type === 'number' && !Number.isFinite(Number(v))) throw new WorkflowError('invalid', 'This field is a number.');
    if (def.type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new WorkflowError('invalid', 'Give the date as year-month-day.');
    finalValue = v;
  }
  if (take !== 'current') {
    await tx.query(`UPDATE job SET ${c.field} = $2, updated_at = now() WHERE id = $1`, [c.job_id, def.type === 'number' ? Number(finalValue) : finalValue]);
    if (take === 'edit') await setProvenance(tx, c.job_id, c.field, finalValue, { kind: 'person', ref: actor.label });
    else { const [kind, ref] = String(c.proposed_source).split(':') as [SourceKind, string | undefined]; await setProvenance(tx, c.job_id, c.field, c.proposed_value, { kind, ref: ref ?? null }); }
  }
  await tx.query(`UPDATE hub_conflict SET status = 'resolved', resolution = $2, reason = $3, resolved_by = $4, resolved_at = now() WHERE id = $1`, [id, take === 'proposed' ? 'took_proposed' : take === 'edit' ? 'edited' : 'kept_current', why, actor.label]);
  await audit(tx, { actor: actor.label, action: 'hub.conflict_resolved', entity: 'job', entityId: c.job_id, data: { field: c.field, took: take, current: c.current_value, proposed: c.proposed_value, value: finalValue, reason: why } });
}
export async function openConflicts(tx: Tx, jobId?: string) {
  return (await tx.query(`SELECT c.id, c.job_id, j.reference, c.field, c.current_value, c.current_source, c.proposed_value, c.proposed_source, c.created_at, j.assignee_user_id, j.handed_to_user_id FROM hub_conflict c JOIN job j ON j.id = c.job_id WHERE c.status = 'open' AND ($1::uuid IS NULL OR c.job_id = $1) ORDER BY c.created_at`, [jobId ?? null])).rows;
}
