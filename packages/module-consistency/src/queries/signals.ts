import type { Db } from '@marsa/db';
import type { Rule } from '@marsa/kernel';
import { shipmentFile } from './shipments.ts';

/**
 * What the shipment file says about itself, in the few facts a workflow needs: which required documents are missing, how many
 * need a person's review, which problems are open, when the vessel sails and arrives. The workflow package (jobs, Operations
 * automation) reads this instead of reaching into documents and findings. Runs under the caller's row-level scope.
 */
export interface FileSignals {
  /** false: no requirement rule applies to this lane, so nothing is called missing. */
  requiredKnown: boolean;
  received: number;
  total: number;
  /** Labels of required documents not yet received. */
  missing: string[];
  /** Documents waiting for a person to review what was read. */
  toReview: number;
  problems: Array<{ id: string; title: string; severity: 'blocking' | 'warning' | 'info'; ownerRole: string; dueAt: string | null }>;
  blocking: number;
  etd: string | null;
  eta: string | null;
  documents: Array<{ label: string; state: string }>;
  /** The best value per field path (consignee, B/L no., weights, invoice total…), as printed on the documents. */
  facts: Record<string, string | null>;
  containers: string[];
  lastFreeDay: string | null;
}

export async function fileSignals(db: Db, tenantId: string, shipmentId: string, rules: Rule[] = []): Promise<FileSignals | null> {
  const f = await shipmentFile(db, tenantId, shipmentId, rules);
  if (!f) return null;
  const open = f.findings.filter((x: { state: string; mode?: string }) => x.state === 'open' && (x.mode ?? 'live') === 'live');
  const eta = f.deadlines.find((d: { kind: string }) => d.kind === 'eta_pod' || d.kind === 'eta_final');
  const etd = f.deadlines.find((d: { kind: string }) => d.kind === 'etd');
  return {
    requiredKnown: f.checklist.required_known,
    received: f.checklist.received,
    total: f.checklist.total,
    missing: f.checklist.rows.filter((r: { state: string }) => r.state === 'missing').map((r: { label: string }) => r.label),
    toReview: f.checklist.rows.filter((r: { state: string }) => r.state === 'to_review').length,
    problems: open.map((x: { id: string; title: string; severity: 'blocking' | 'warning' | 'info'; owner_party_role: string; deadline_at: string | null }) => ({ id: x.id, title: x.title, severity: x.severity, ownerRole: x.owner_party_role, dueAt: x.deadline_at })),
    blocking: open.filter((x: { severity: string }) => x.severity === 'blocking').length,
    etd: etd ? new Date(etd.due_at).toISOString() : null,
    eta: eta ? new Date(eta.due_at).toISOString() : null,
    documents: f.checklist.rows.map((r: { label: string; state: string }) => ({ label: r.label, state: r.state })),
    facts: f.facts, containers: f.containers,
    lastFreeDay: (() => { const d = f.deadlines.find((x: { kind: string }) => x.kind === 'last_free_day'); return d ? new Date(d.due_at).toISOString() : null; })(),
  };
}
