import type { Department } from '@marsa/access';
import type { Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { addEvent, jobRow, lockJob, WorkflowError, type Actor } from './jobs.ts';
import { escalationPeople, raiseTask } from './followups/checklist.ts';
import { round2 } from './sales/text.ts';

/**
 * The money of a job, in and out. Each department records what it caused (Sales: the freight sold and bought; Customs: the duty paid
 * and re-billed; Transport: the haulage); Accounts reads the ledger to invoice the customer and pay suppliers. Recording the same thing
 * twice is harmless: a source reference makes it idempotent.
 */
export interface ChargeInput {
  kind: 'freight' | 'duty' | 'transport' | 'handling' | 'other' | 'diversion';
  direction: 'receivable' | 'payable';
  description: string;
  counterparty?: string | null;
  amount: number;
  currency: string;
  dept: Department;
  sourceRef?: string | null;
  by: string;
}

export interface ChargeRow {
  id: string; kind: string; direction: 'receivable' | 'payable'; description: string; counterparty: string | null; amount: number; currency: string; source_dept: Department; created_at: Date;
  supplier_invoice_ref: string | null; settled_at: Date | null; settled_ref: string | null;
  /** A charge to be recharged to the customer only when a person approves it (a diversion surcharge): 'needs_approval' until then, 'approved', or 'declined' (kept, with who and why). Null for every other charge. */
  recharge_status: 'needs_approval' | 'approved' | 'declined' | null; recharge_by: string | null; recharge_at: Date | null; recharge_note: string | null;
}

export async function addCharge(tx: Tx, jobId: string, c: ChargeInput): Promise<boolean> {
  if (!(c.amount > 0)) throw new WorkflowError('invalid', 'A charge must be more than zero.');
  if (!/^[A-Za-z]{3}$/.test(c.currency)) throw new WorkflowError('invalid', 'The currency is a 3-letter code such as USD.');
  const r = await tx.query(
    `INSERT INTO job_charge (tenant_id, job_id, kind, direction, description, counterparty, amount, currency, source_dept, source_ref, created_by)
     VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10) ON CONFLICT DO NOTHING`,
    [jobId, c.kind, c.direction, c.description, c.counterparty ?? null, round2(c.amount), c.currency.toUpperCase(), c.dept, c.sourceRef ?? null, c.by]);
  return (r.rowCount ?? 0) > 0;
}

export async function listCharges(tx: Tx, jobId: string): Promise<ChargeRow[]> {
  return (await tx.query(`SELECT id, kind, direction, description, counterparty, amount, currency, source_dept, created_at, supplier_invoice_ref, settled_at, settled_ref, recharge_status, recharge_by, recharge_at, recharge_note FROM job_charge WHERE job_id = $1 ORDER BY created_at, kind, direction, id`, [jobId])).rows
    .map((r) => ({ ...r, currency: r.currency.trim(), amount: Number(r.amount) }));
}

/** The charges that are on the customer's invoice: every receivable except one still waiting for approval, or declined. Nothing else decides what is billed. */
export const billable = (c: Pick<ChargeRow, 'direction' | 'recharge_status'>): boolean => c.direction === 'receivable' && (c.recharge_status === null || c.recharge_status === 'approved');

const DIVERSION_WORDS = 'Diversion surcharge (to recharge to the customer, needs approval)';

/**
 * The carrier ended the voyage at another port and charges for it: a line on the job, "to recharge to the customer, needs approval". It is NEVER billed by itself and NEVER dropped: it stays on the job, kept
 * out of the invoice until a person with Accounts, Manager or Owner rights approves it, or declines it with a reason (the line stays, declined). An invoice cannot be drafted or sent while one waits.
 * `sourceRef` makes recording the same notice twice harmless.
 */
export async function addDiversionSurcharge(tx: Tx, actor: Actor, jobId: string, c: { amount: number; currency: string; description?: string | null; counterparty?: string | null; sourceRef?: string | null }): Promise<{ id: string; created: boolean }> {
  const job = jobRow(await lockJob(tx, actor, jobId));
  if (job.status !== 'open') throw new WorkflowError('conflict', 'This job is closed.');
  if (!(c.amount > 0)) throw new WorkflowError('invalid', 'A charge must be more than zero.');
  if (!/^[A-Za-z]{3}$/.test(c.currency)) throw new WorkflowError('invalid', 'The currency is a 3-letter code such as USD.');
  const why = (c.description ?? '').trim();
  const r = await tx.query(
    `INSERT INTO job_charge (tenant_id, job_id, kind, direction, description, counterparty, amount, currency, source_dept, source_ref, created_by, recharge_status)
     VALUES (app_current_tenant(), $1, 'diversion', 'receivable', $2, $3, $4, $5, $6, $7, $8, 'needs_approval') ON CONFLICT DO NOTHING RETURNING id`,
    [jobId, (why ? `${DIVERSION_WORDS}: ${why}` : DIVERSION_WORDS).slice(0, 300), c.counterparty ?? null, round2(c.amount), c.currency.toUpperCase(), job.current_department, c.sourceRef ?? null, actor.label]);
  if (!r.rowCount) {
    const have = (await tx.query(`SELECT id FROM job_charge WHERE job_id = $1 AND source_ref = $2`, [jobId, c.sourceRef ?? null])).rows[0];
    return { id: have?.id as string, created: false };
  }
  const id = r.rows[0].id as string;
  await audit(tx, { actor: actor.label, action: 'charge.diversion_added', entity: 'job', entityId: jobId, data: { charge: id, amount: round2(c.amount), currency: c.currency.toUpperCase() } });
  const cur = c.currency.toUpperCase(), amt = round2(c.amount);
  await addEvent(tx, jobId, { department: job.current_department, kind: 'accounts.diversion_added', actor: actor.label, summary: `A diversion surcharge of ${cur} ${amt} is on the job. It is not billed: Accounts, a Manager or an Owner approves recharging it to the customer, or declines it.` });
  const people = await escalationPeople(tx, { assignee_user_id: job.assignee_user_id ?? null, handed_to_user_id: job.handed_to_user_id ?? null });
  await raiseTask(tx, people, `${job.reference}: a diversion surcharge needs a decision`, `${c.currency.toUpperCase()} ${round2(c.amount)}. Approve recharging it to the customer, or decline it with a reason. It is not billed, and the invoice waits for the decision.`, `/jobs/${jobId}`, 'service:accounts');
  return { id, created: true };
}

/** Approve (it can now go on the invoice) or decline (it stays on the job, declined, with the reason) a charge that needs approval. Accounts, a Manager or an Owner. */
export async function decideRecharge(tx: Tx, actor: Actor, jobId: string, chargeId: string, d: { decision: 'approve' | 'decline'; note?: string | null }): Promise<void> {
  if (!(actor.role === 'owner' || actor.role === 'manager' || actor.functions?.includes('accounts'))) throw new WorkflowError('forbidden', 'Only Accounts, a Manager or an Owner decides whether a surcharge is recharged to the customer.');
  const job = jobRow(await lockJob(tx, actor, jobId));
  const c = (await tx.query(`SELECT id, recharge_status, description, amount, currency FROM job_charge WHERE id = $1 AND job_id = $2 FOR UPDATE`, [chargeId, jobId])).rows[0];
  if (!c) throw new WorkflowError('not_found', 'No such charge on this job.');
  if (c.recharge_status !== 'needs_approval') throw new WorkflowError('conflict', 'That charge is not waiting for approval.');
  const note = (d.note ?? '').trim();
  if (d.decision === 'decline' && note.length < 3) throw new WorkflowError('invalid', 'Say why the surcharge is not recharged to the customer.');
  if (d.decision === 'approve' && (await tx.query(`SELECT 1 FROM customer_invoice WHERE job_id = $1 AND status IN ('issued', 'paid') AND NOT supplementary LIMIT 1`, [jobId])).rows[0]) throw new WorkflowError('conflict', 'The invoice has already been issued. Raise a new invoice for the surcharge once it is paid.');
  await tx.query(`UPDATE job_charge SET recharge_status = $2, recharge_by = $3, recharge_at = now(), recharge_note = $4 WHERE id = $1`, [chargeId, d.decision === 'approve' ? 'approved' : 'declined', actor.label, note || null]);
  await audit(tx, { actor: actor.label, action: `charge.recharge_${d.decision === 'approve' ? 'approved' : 'declined'}`, entity: 'job', entityId: jobId, data: { charge: chargeId, note: note || null } });
  await addEvent(tx, jobId, { department: job.current_department, kind: 'accounts.recharge_decided', actor: actor.label, summary: d.decision === 'approve' ? `The diversion surcharge (${c.currency.trim()} ${Number(c.amount)}) is approved for the customer's invoice.` : `The diversion surcharge (${c.currency.trim()} ${Number(c.amount)}) is not recharged to the customer: ${note}` });
}

/** A charge waiting for a decision: while there is one, the invoice is not drafted and not sent, so the surcharge can neither be billed unseen nor left off unseen. */
export async function pendingRecharges(tx: Tx, jobId: string): Promise<number> {
  return Number((await tx.query(`SELECT count(*)::int AS n FROM job_charge WHERE job_id = $1 AND recharge_status = 'needs_approval'`, [jobId])).rows[0]?.n ?? 0);
}
