import { assertRegimeConfirmed } from './regime-controls.ts';
import type { Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { addEvent, jobRow, lockJob, WorkflowError, type Actor } from './jobs.ts';

/**
 * Controls on a declaration: four-eyes (the person who prepared a declaration cannot approve or file it; both names are recorded), and the status the national system shows.
 * The preparers are the people who saved its lines, value or header. A worksheet nobody prepared by hand (assembled by MARSA alone) has no preparer to exclude.
 */
export async function fourEyesOn(tx: Tx): Promise<boolean> {
  const r = (await tx.query(`SELECT four_eyes FROM customs_settings`)).rows[0];
  return r ? !!r.four_eyes : true;
}
export async function setFourEyes(tx: Tx, actor: string, on: boolean): Promise<void> {
  await tx.query(`INSERT INTO customs_settings (tenant_id, four_eyes, updated_by) VALUES (app_current_tenant(), $1, $2) ON CONFLICT (tenant_id) DO UPDATE SET four_eyes = EXCLUDED.four_eyes, updated_by = EXCLUDED.updated_by, updated_at = now()`, [on, actor]);
  await audit(tx, { actor, action: 'customs.four_eyes_set', entity: 'tenant', entityId: null, data: { on } });
}

/** A person saved something on the worksheet: they are a preparer, and an earlier approval no longer holds. */
export async function notePreparer(tx: Tx, actor: Actor, jobId: string): Promise<void> {
  await tx.query(`INSERT INTO customs_declaration (tenant_id, job_id, status) VALUES (app_current_tenant(), $1, 'draft') ON CONFLICT (tenant_id, job_id) DO NOTHING`, [jobId]);
  await tx.query(`UPDATE customs_declaration SET prepared_by = CASE WHEN $2 = ANY(prepared_by) THEN prepared_by ELSE array_append(prepared_by, $2) END, approved_by = NULL, approved_at = NULL WHERE job_id = $1 AND status IN ('draft', 'ready')`, [jobId, actor.label]);
}

async function row(tx: Tx, jobId: string) {
  const d = (await tx.query(`SELECT status, prepared_by, approved_by, approved_at, submitted_by, missing FROM customs_declaration WHERE job_id = $1`, [jobId])).rows[0];
  if (!d) throw new WorkflowError('conflict', 'The worksheet is not prepared yet.');
  return d as { status: string; prepared_by: string[]; approved_by: string | null; approved_at: Date | null; submitted_by: string | null; missing: string[] };
}

/** A declarant (not a preparer, when four-eyes is on) approves the worksheet for filing. The caller has checked that the person is a declarant. */
export async function approveDeclaration(tx: Tx, actor: Actor, jobId: string): Promise<void> {
  const job = jobRow(await lockJob(tx, actor, jobId));
  if (job.current_department !== 'customs' || job.status !== 'open') throw new WorkflowError('invalid', 'The declaration is approved while the job is in Customs.');
  const d = await row(tx, jobId);
  if (!['draft', 'ready'].includes(d.status)) throw new WorkflowError('conflict', 'This declaration was already filed.');
  if (d.status !== 'ready') throw new WorkflowError('conflict', `The worksheet still waits on: ${d.missing.join('; ')}.`);
  const drafts = (await tx.query(`SELECT line_no FROM declaration_line WHERE job_id = $1 AND arabic_status = 'draft' ORDER BY line_no`, [jobId])).rows.map((r) => r.line_no as number);
  if (drafts.length) throw new WorkflowError('conflict', `The Arabic description of line ${drafts.join(', ')} is still a draft: confirm it first.`);
  await assertRegimeConfirmed(tx, jobId);
  if (await fourEyesOn(tx) && d.prepared_by.includes(actor.label)) throw new WorkflowError('forbidden', 'You prepared this declaration, so someone else approves it.');
  await tx.query(`UPDATE customs_declaration SET approved_by = $2, approved_at = now() WHERE job_id = $1`, [jobId, actor.label]);
  await audit(tx, { actor: actor.label, action: 'customs.declaration_approved', entity: 'job', entityId: jobId, data: { prepared_by: d.prepared_by } });
  await addEvent(tx, jobId, { department: 'customs', kind: 'note', actor: actor.label, summary: `Declaration approved for filing (prepared by ${d.prepared_by.length ? d.prepared_by.join(', ') : 'MARSA'})` });
}

/** Before a declaration is recorded as filed: with four-eyes on and a person having prepared it, someone else must have approved it and the filer must not be a preparer. */
export async function fourEyesForFiling(tx: Tx, actor: Actor, jobId: string): Promise<void> {
  const d = (await tx.query(`SELECT prepared_by, approved_by FROM customs_declaration WHERE job_id = $1`, [jobId])).rows[0] as { prepared_by: string[]; approved_by: string | null } | undefined;
  if (!d || !d.prepared_by.length || !(await fourEyesOn(tx))) return;
  if (d.prepared_by.includes(actor.label)) throw new WorkflowError('forbidden', 'You prepared this declaration, so someone else files it.');
  if (!d.approved_by) throw new WorkflowError('conflict', 'A declarant who did not prepare it has to approve this declaration before it is filed.');
}

// ── the status the national system shows ──
export interface StatusEvent { status: string; set_by: string; source: 'person' | 'notification' | 'screenshot'; evidence: string | null; at: string }
export async function statusHistory(tx: Tx, jobId: string): Promise<StatusEvent[]> {
  return (await tx.query(`SELECT status, set_by, source, evidence, at FROM declaration_status_event WHERE job_id = $1 ORDER BY at, id`, [jobId])).rows.map((r) => ({ ...r, at: new Date(r.at).toISOString() }));
}
/** The declarant records the status the system shows (there is no API to read it). `known` is the country's status list; a status outside it is refused. */
export async function setNationalStatus(tx: Tx, actor: Actor, jobId: string, status: string, known: string[], source: StatusEvent['source'] = 'person', evidence: string | null = null): Promise<void> {
  const job = jobRow(await lockJob(tx, actor, jobId));
  if (job.status !== 'open') throw new WorkflowError('conflict', 'This job is closed.');
  const s = known.find((k) => k.toLowerCase() === status.trim().toLowerCase());
  if (known.length && !s) throw new WorkflowError('invalid', `"${status}" is not one of the statuses of this system: ${known.join(', ')}.`);
  const st = s ?? status.trim();
  if (!st) throw new WorkflowError('invalid', 'Say which status the system shows.');
  await tx.query(`INSERT INTO customs_declaration (tenant_id, job_id, status) VALUES (app_current_tenant(), $1, 'draft') ON CONFLICT (tenant_id, job_id) DO NOTHING`, [jobId]);
  await tx.query(`UPDATE customs_declaration SET national_status = $2, national_status_at = now() WHERE job_id = $1`, [jobId, st]);
  await tx.query(`INSERT INTO declaration_status_event (tenant_id, job_id, status, set_by, source, evidence) VALUES (app_current_tenant(), $1, $2, $3, $4, $5)`, [jobId, st, actor.label, source, evidence?.slice(0, 4000) ?? null]);
  await audit(tx, { actor: actor.label, action: 'customs.national_status', entity: 'job', entityId: jobId, data: { status: st, source } });
  await addEvent(tx, jobId, { department: 'customs', kind: 'note', actor: actor.label, summary: `The customs system shows: ${st}` });
}
/** What a forwarded notification or pasted text says: the statuses of the system that appear in it, in the order they appear (the last is the newest). The declarant confirms. */
export function statusesInText(text: string, known: string[]): string[] {
  const t = text.toLowerCase();
  return known.map((k) => ({ k, i: t.lastIndexOf(k.toLowerCase()) })).filter((x) => x.i >= 0).sort((a, b) => a.i - b.i).map((x) => x.k);
}
