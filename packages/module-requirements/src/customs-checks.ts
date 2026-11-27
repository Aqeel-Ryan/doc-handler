import { createHash } from 'node:crypto';
import type { Tx } from '@marsa/db';
import { audit, evidenceItem, parseEvidence } from '@marsa/kernel';

/**
 * The customs checks of a job. Each has a result (pass / fail / not applicable) with the value seen and links to the documents it looked at. A failing check also becomes a
 * problem in the existing Problems list (a `finding`, graded critical / high / medium as blocking / warning / info) when the job has a shipment file; it closes by itself when the
 * check passes again, and a problem a person waived or accepted is left as they decided.
 */
export type CustomsGrade = 'critical' | 'high' | 'medium';
export interface CustomsCheckResult {
  ruleId: string; subject?: string; status: 'pass' | 'fail' | 'na'; severity: CustomsGrade; title: string; detail?: string;
  seen?: Record<string, unknown>; documents?: Array<{ documentId: string; label: string; docType?: string }>; fieldPath?: string;
  /** the result is shown, but no problem is raised: another module already reports the same mismatch */ noFinding?: boolean;
}
const SEVERITY: Record<CustomsGrade, 'blocking' | 'warning' | 'info'> = { critical: 'blocking', high: 'warning', medium: 'info' };
const GRADE: Record<string, CustomsGrade> = { blocking: 'critical', warning: 'high', info: 'medium' };
export const gradeOf = (severity: string): CustomsGrade => GRADE[severity] ?? 'medium';
const sha = (x: unknown) => createHash('sha256').update(JSON.stringify(x)).digest('hex');

export async function syncChecks(tx: Tx, jobId: string, results: CustomsCheckResult[], family: string): Promise<void> {
  const shipment = (await tx.query(`SELECT shipment_id FROM job WHERE id = $1`, [jobId])).rows[0]?.shipment_id as string | null;
  const keys = new Set<string>();
  for (const r of results) {
    const subject = r.subject ?? '';
    keys.add(`${r.ruleId}\u0000${subject}`);
    const prior = (await tx.query(`SELECT finding_id FROM customs_check WHERE job_id = $1 AND rule_id = $2 AND subject_key = $3`, [jobId, r.ruleId, subject])).rows[0];
    let findingId: string | null = prior?.finding_id ?? null;
    if (shipment && r.noFinding) {
      const was = (await tx.query(`SELECT id FROM finding WHERE shipment_id = $1 AND rule_id = $2 AND subject_key = $3 AND state = 'open' AND state_changed_by IS DISTINCT FROM 'person'`, [shipment, r.ruleId, subject])).rows[0];
      if (was) await tx.query(`UPDATE finding SET state = 'resolved', closed_at = now(), state_changed_by = 'system:customs', state_note = 'reported by the document checks instead' WHERE id = $1`, [was.id]);
      findingId = null;
    } else if (shipment) {
      const open = (await tx.query(`SELECT id, state FROM finding WHERE shipment_id = $1 AND rule_id = $2 AND subject_key = $3 ORDER BY opened_at DESC LIMIT 1`, [shipment, r.ruleId, subject])).rows[0];
      if (r.status === 'fail') {
        const fp = sha({ r: r.ruleId, s: subject, seen: r.seen ?? {} });
        // the Problems list shows the evidence as the documents the check looked at, in the same shape the document checks use; the grade and the values seen are in customs_check
        const shown = Object.entries(r.seen ?? {}).filter(([, v]) => v != null && typeof v !== 'object').map(([k, v]) => `${k}: ${String(v)}`).join(' · ');
        const evidence = JSON.stringify(parseEvidence((r.documents ?? []).map((d) => evidenceItem({ documentId: d.documentId, docType: d.docType ?? 'other', path: r.fieldPath ?? '', raw: shown || null }))));
        if (!open) {
          findingId = (await tx.query(
            `INSERT INTO finding (tenant_id, shipment_id, rule_id, rule_version, fingerprint, severity, mode, field_path, subject_key, title, detail, owner_party_role, owner_contact_role, evidence)
             VALUES (app_current_tenant(), $1, $2, 'customs-1', $3, $4, 'live', $5, $6, $7, $8, 'forwarder', 'docs', $9) ON CONFLICT (shipment_id, fingerprint) DO UPDATE SET detail = EXCLUDED.detail RETURNING id`,
            [shipment, r.ruleId, fp, SEVERITY[r.severity], r.fieldPath ?? r.ruleId, subject, r.title, r.detail ?? '', evidence])).rows[0].id;
        } else {
          findingId = open.id;
          if (open.state === 'open') await tx.query(`UPDATE finding SET title = $2, detail = $3, evidence = $4, fingerprint = $5, severity = $6 WHERE id = $1`, [open.id, r.title, r.detail ?? '', evidence, fp, SEVERITY[r.severity]]);
          else if (open.state === 'resolved') await tx.query(`UPDATE finding SET state = 'open', closed_at = NULL, state_changed_by = 'system:customs', state_note = 'the check fails again', title = $2, detail = $3, evidence = $4, fingerprint = $5 WHERE id = $1`, [open.id, r.title, r.detail ?? '', evidence, fp]);
        }
      } else if (open?.state === 'open') {
        await tx.query(`UPDATE finding SET state = 'resolved', closed_at = now(), state_changed_by = 'system:customs', state_note = 'the check now passes' WHERE id = $1`, [open.id]);
        await audit(tx, { actor: 'system:customs', action: 'finding.resolved', entity: 'finding', entityId: open.id, data: { reason: 'satisfied', rule: r.ruleId } });
      }
    }
    await tx.query(
      `INSERT INTO customs_check (tenant_id, job_id, rule_id, subject_key, status, severity, title, detail, seen, documents, finding_id, checked_at) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now())
       ON CONFLICT (tenant_id, job_id, rule_id, subject_key) DO UPDATE SET status = EXCLUDED.status, severity = EXCLUDED.severity, title = EXCLUDED.title, detail = EXCLUDED.detail, seen = EXCLUDED.seen, documents = EXCLUDED.documents, finding_id = EXCLUDED.finding_id, checked_at = now()`,
      [jobId, r.ruleId, subject, r.status, r.severity, r.title, r.detail ?? '', JSON.stringify(r.seen ?? {}), JSON.stringify(r.documents ?? []), findingId]);
  }
  // checks of this family that were not produced this time are gone (a line was deleted, a rule no longer applies): remove them and close their problems
  for (const old of (await tx.query(`SELECT rule_id, subject_key, finding_id FROM customs_check WHERE job_id = $1 AND rule_id LIKE $2`, [jobId, `${family}%`])).rows) {
    if (keys.has(`${old.rule_id}\u0000${old.subject_key}`)) continue;
    if (old.finding_id) await tx.query(`UPDATE finding SET state = 'resolved', closed_at = now(), state_changed_by = 'system:customs', state_note = 'the check no longer applies' WHERE id = $1 AND state = 'open'`, [old.finding_id]);
    await tx.query(`DELETE FROM customs_check WHERE job_id = $1 AND rule_id = $2 AND subject_key = $3`, [jobId, old.rule_id, old.subject_key]);
  }
}

export interface CustomsCheckRow { rule_id: string; subject_key: string; status: 'pass' | 'fail' | 'na'; severity: CustomsGrade; title: string; detail: string; seen: Record<string, unknown>; documents: Array<{ documentId: string; label: string }>; finding_id: string | null; checked_at: string }
export async function listChecks(tx: Tx, jobId: string): Promise<CustomsCheckRow[]> {
  return (await tx.query(`SELECT rule_id, subject_key, status, severity, title, detail, seen, documents, finding_id, checked_at FROM customs_check WHERE job_id = $1 ORDER BY CASE severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 ELSE 2 END, rule_id, subject_key`, [jobId]))
    .rows.map((r) => ({ ...r, checked_at: new Date(r.checked_at).toISOString() }));
}
