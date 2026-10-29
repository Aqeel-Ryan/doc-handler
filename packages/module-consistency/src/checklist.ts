import { DOC_TYPE_LABEL, type DocType } from '@marsa/kernel';

/**
 * The Documents checklist of a shipment. Required documents come only from the existing requirement rules (or the company's lane
 * checklist) plus what a person added for this shipment; nothing is invented. Pure, so the states are testable.
 */
export type ChecklistState = 'missing' | 'received' | 'to_review' | 'problem' | 'complete';
export interface ChecklistDoc { id: string; doc_type: string | null; status: string; version_no: number; source: string | null; open_tasks: number; open_problems: number; created_at: string | Date }
export interface ChecklistRow {
  key: string; label: string; state: ChecklistState; version: number | null; source: 'email' | 'upload' | null; document_id: string | null; basis: string | null; manual: boolean;
}
export interface Checklist {
  /** false: no requirement rule applies to this shipment (for example an export): the received documents are listed and nothing is called missing. */
  required_known: boolean;
  rows: ChecklistRow[]; received: number; total: number;
}

export function documentState(d: ChecklistDoc): ChecklistState {
  if (d.open_problems > 0) return 'problem';
  if (d.open_tasks > 0 || ['review', 'triage', 'match_conflict', 'failed'].includes(d.status)) return 'to_review';
  if (d.status === 'received' || d.status === 'extracting') return 'received';
  return 'complete';
}
const sourceOf = (s: string | null): 'email' | 'upload' | null => (s === 'email' ? 'email' : s ? 'upload' : null);

export function buildChecklist(
  required: Array<{ key: string; label: string; satisfiedBy: readonly string[]; basis: string | null }>,
  manual: string[],
  docs: ChecklistDoc[],
): Checklist {
  const live = docs.filter((d) => d.doc_type && d.status !== 'rejected');
  const newest = (types: readonly string[]) => live.filter((d) => types.includes(d.doc_type!)).sort((a, b) => +new Date(b.created_at) - +new Date(a.created_at))[0];
  const rows: ChecklistRow[] = [];
  const covered = new Set<string>();
  const add = (key: string, label: string, types: readonly string[], basis: string | null, isManual: boolean) => {
    types.forEach((t) => covered.add(t));
    const d = newest(types);
    rows.push({ key, label, state: d ? documentState(d) : 'missing', version: d?.version_no ?? null, source: d ? sourceOf(d.source) : null, document_id: d?.id ?? null, basis, manual: isManual });
  };
  for (const r of required) add(r.key, r.label, r.satisfiedBy, r.basis, false);
  for (const t of manual) if (!covered.has(t)) add(`manual:${t}`, DOC_TYPE_LABEL[t as DocType] ?? t, [t], 'Added for this shipment', true);
  const required_known = required.length > 0;
  // No requirement rules for this shipment: list what has been received instead (nothing is called missing).
  if (!required_known) {
    for (const t of [...new Set(live.map((d) => d.doc_type!))]) if (!covered.has(t)) add(`received:${t}`, DOC_TYPE_LABEL[t as DocType] ?? t, [t], null, false);
  }
  return { required_known, rows, received: rows.filter((r) => r.state !== 'missing').length, total: rows.length };
}
