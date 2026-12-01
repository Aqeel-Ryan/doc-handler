import type { Tx } from '@marsa/db';
import { audit, GUARANTEE_REGIMES_DEFAULT } from '@marsa/kernel';
import { escalationPeople, raiseTask } from './followups/checklist.ts';
import { rulesForJob } from './customs-country.ts';
import { addEvent, jobRow, lockJob, WorkflowError, type Actor } from './jobs.ts';

/**
 * Regime controls (B5 follow-ups):
 *  - the regime on a declaration is only SUGGESTED (from the shipment) until a declarant confirms it; a regime other than plain import cannot be approved while it is only suggested;
 *  - a guarantee for the regimes that suspend duty (the company's profile may list them; MARSA's default list is below, to be confirmed per country);
 *  - the re-export deadline of goods admitted temporarily: a task 30, 7 and 1 days before, and again once it has passed, until a person records that the goods left.
 */
export { GUARANTEE_REGIMES_DEFAULT };
export const GUARANTEE_KINDS = ['bank_guarantee', 'cash_deposit', 'bond', 'other'] as const;
export const REEXPORT_ALERT_DAYS_DEFAULT: readonly number[] = [30, 7, 1];
/** Plain import needs no confirmation of its regime; every other regime does. */
export const regimeNeedsConfirmation = (kind: string): boolean => kind !== 'import';

const ymd = (d: unknown) => { const x = d as Date; return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };

/** A declarant confirms the regime as it now stands. Whoever changes the kind afterwards (or the shipment makes MARSA change it) takes the confirmation away. */
export async function confirmRegime(tx: Tx, actor: Actor, jobId: string): Promise<void> {
  const job = jobRow(await lockJob(tx, actor, jobId));
  if (job.current_department !== 'customs' || job.status !== 'open') throw new WorkflowError('invalid', 'The regime is confirmed while the job is in Customs.');
  const d = (await tx.query(`SELECT kind, status FROM customs_declaration WHERE job_id = $1`, [jobId])).rows[0] as { kind: string; status: string } | undefined;
  if (!d) throw new WorkflowError('conflict', 'The worksheet is not prepared yet.');
  if (!['draft', 'ready'].includes(d.status)) throw new WorkflowError('conflict', 'This declaration was already filed.');
  await tx.query(`UPDATE customs_declaration SET regime_confirmed_by = $2, regime_confirmed_at = now() WHERE job_id = $1`, [jobId, actor.label]);
  await audit(tx, { actor: actor.label, action: 'customs.regime_confirmed', entity: 'job', entityId: jobId, data: { kind: d.kind } });
  await addEvent(tx, jobId, { department: 'customs', kind: 'note', actor: actor.label, summary: `Regime confirmed: ${d.kind.replace(/_/g, ' ')}` });
}

/** What approving and filing need: the regime confirmed when it is anything but a plain import. Throws the reason. */
export async function assertRegimeConfirmed(tx: Tx, jobId: string): Promise<void> {
  const d = (await tx.query(`SELECT kind, regime_confirmed_by FROM customs_declaration WHERE job_id = $1`, [jobId])).rows[0] as { kind: string; regime_confirmed_by: string | null } | undefined;
  if (d && regimeNeedsConfirmation(d.kind) && !d.regime_confirmed_by) throw new WorkflowError('conflict', `The regime (${d.kind.replace(/_/g, ' ')}) is only suggested from the shipment: a declarant confirms it first.`);
}

export interface Guarantee { kind: string; reference: string; issuer: string | null; amount: number; currency: string; valid_until: string; updated_by: string }
export async function getGuarantee(tx: Tx, jobId: string): Promise<Guarantee | null> {
  const r = (await tx.query(`SELECT kind, reference, issuer, amount, currency, valid_until, updated_by FROM declaration_guarantee WHERE job_id = $1`, [jobId])).rows[0];
  return r ? { kind: r.kind, reference: r.reference, issuer: r.issuer, amount: Number(r.amount), currency: String(r.currency).trim(), valid_until: ymd(r.valid_until), updated_by: r.updated_by } : null;
}
export async function saveGuarantee(tx: Tx, actor: Actor, jobId: string, g: { kind: string; reference: string; issuer?: string | null; amount: number; currency: string; validUntil: string }): Promise<Guarantee> {
  const job = jobRow(await lockJob(tx, actor, jobId));
  if (job.status !== 'open') throw new WorkflowError('conflict', 'This job is closed.');
  if (!(GUARANTEE_KINDS as readonly string[]).includes(g.kind)) throw new WorkflowError('invalid', 'Choose a bank guarantee, a cash deposit, a bond or other.');
  if (!g.reference.trim()) throw new WorkflowError('invalid', 'Give the reference of the guarantee.');
  if (!Number.isFinite(g.amount) || g.amount < 0) throw new WorkflowError('invalid', 'Give the amount the guarantee covers.');
  if (!/^[A-Za-z]{3}$/.test(g.currency)) throw new WorkflowError('invalid', 'Give the currency of the guarantee.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(g.validUntil)) throw new WorkflowError('invalid', 'Give the date the guarantee is valid until, as year-month-day.');
  await tx.query(
    `INSERT INTO declaration_guarantee (tenant_id, job_id, kind, reference, issuer, amount, currency, valid_until, updated_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, upper($6), $7, $8)
     ON CONFLICT (tenant_id, job_id) DO UPDATE SET kind = EXCLUDED.kind, reference = EXCLUDED.reference, issuer = EXCLUDED.issuer, amount = EXCLUDED.amount, currency = EXCLUDED.currency, valid_until = EXCLUDED.valid_until, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [jobId, g.kind, g.reference.trim().slice(0, 120), g.issuer?.trim().slice(0, 120) || null, g.amount, g.currency, g.validUntil, actor.label]);
  await audit(tx, { actor: actor.label, action: 'customs.guarantee_saved', entity: 'job', entityId: jobId, data: { kind: g.kind, reference: g.reference.trim(), amount: g.amount, currency: g.currency.toUpperCase(), valid_until: g.validUntil } });
  return (await getGuarantee(tx, jobId))!;
}
export async function clearGuarantee(tx: Tx, actor: Actor, jobId: string): Promise<void> {
  jobRow(await lockJob(tx, actor, jobId));
  await tx.query(`DELETE FROM declaration_guarantee WHERE job_id = $1`, [jobId]);
  await audit(tx, { actor: actor.label, action: 'customs.guarantee_cleared', entity: 'job', entityId: jobId, data: {} });
}

/** A person records the day the goods left again (the re-export deadline alerts stop). */
export async function recordReExported(tx: Tx, actor: Actor, jobId: string, on: string): Promise<void> {
  jobRow(await lockJob(tx, actor, jobId));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(on)) throw new WorkflowError('invalid', 'Give the day the goods left as year-month-day.');
  await tx.query(`INSERT INTO declaration_header (tenant_id, job_id, updated_by, reexported_on) VALUES (app_current_tenant(), $1, $2, $3) ON CONFLICT (tenant_id, job_id) DO UPDATE SET reexported_on = EXCLUDED.reexported_on, updated_by = EXCLUDED.updated_by, updated_at = now()`, [jobId, actor.label, on]);
  await audit(tx, { actor: actor.label, action: 'customs.reexported', entity: 'job', entityId: jobId, data: { on } });
  await addEvent(tx, jobId, { department: 'customs', kind: 'note', actor: actor.label, summary: `The goods left again on ${on}` });
}

/**
 * Goods admitted temporarily must leave by the date on the declaration. One task for each of the days before (30, 7 and 1 unless the profile says otherwise), and one once the date
 * has passed, to the job's people and the Owners and Managers; each once. Nothing is sent to anyone outside. Stops when a person records that the goods left.
 */
export async function reExportTick(tx: Tx, jobId: string, now = new Date(), daysOverride?: readonly number[]): Promise<string[]> {
  const did: string[] = [];
  const j = (await tx.query(`SELECT reference, status, assignee_user_id, handed_to_user_id FROM job WHERE id = $1`, [jobId])).rows[0];
  if (!j || j.status !== 'open') return did;
  const d = (await tx.query(`SELECT d.kind, h.admission_until, h.reexported_on FROM customs_declaration d LEFT JOIN declaration_header h ON h.job_id = d.job_id WHERE d.job_id = $1`, [jobId])).rows[0] as { kind: string; admission_until: Date | null; reexported_on: Date | null } | undefined;
  if (!d || d.kind !== 'temporary_admission' || !d.admission_until || d.reexported_on) return did;
  const rules = await rulesForJob(tx, jobId).catch(() => null);
  const own = rules && rules.status === 'ok' ? rules.profile.fields.reexport_alert_days?.value : null;
  const fromProfile = Array.isArray(own) ? own.map((x) => Number(x)).filter((n) => Number.isInteger(n) && n >= 0) : [];
  const days = daysOverride ?? (fromProfile.length ? fromProfile : REEXPORT_ALERT_DAYS_DEFAULT);
  const until = ymd(d.admission_until);
  const left = Math.round((new Date(`${until}T00:00:00Z`).getTime() - new Date(`${now.toISOString().slice(0, 10)}T00:00:00Z`).getTime()) / 86_400_000);
  const people = await escalationPeople(tx, { assignee_user_id: j.assignee_user_id ?? null, handed_to_user_id: j.handed_to_user_id ?? null });
  const link = `/jobs/${jobId}`;
  if (left < 0) {
    if (await raiseTask(tx, people, `${j.reference}: the re-export date has passed (${until})`, 'The goods were admitted temporarily and had to leave by this date. Record that they left, or extend the admission with customs, today: duty and a penalty can fall due.', link, 'service:regimes')) did.push('re-export overdue');
    return did;
  }
  const due = [...days].sort((a, b) => a - b).find((n) => left <= n);
  if (due === undefined) return did;
  if (await raiseTask(tx, people, `${j.reference}: the goods must leave again by ${until} (within ${due} days)`, `Temporary admission ends on ${until}, ${left} day${left === 1 ? '' : 's'} from now. Arrange the re-export, or extend the admission with customs before then; then record the day the goods left.`, link, 'service:regimes')) did.push(`re-export alert at ${due} days`);
  return did;
}
