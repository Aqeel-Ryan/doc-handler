import type { Department } from '@marsa/access';
import type { Tx } from '@marsa/db';
import { WorkflowError } from './jobs.ts';
import { round2 } from './sales/text.ts';

/**
 * The money of a job, in and out. Each department records what it caused (Sales: the freight sold and bought; Customs: the duty paid
 * and re-billed; Transport: the haulage); Accounts reads the ledger to invoice the customer and pay suppliers. Recording the same thing
 * twice is harmless: a source reference makes it idempotent.
 */
export interface ChargeInput {
  kind: 'freight' | 'duty' | 'transport' | 'handling' | 'other';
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
  return (await tx.query(`SELECT id, kind, direction, description, counterparty, amount, currency, source_dept, created_at, supplier_invoice_ref, settled_at, settled_ref FROM job_charge WHERE job_id = $1 ORDER BY created_at, kind, direction, id`, [jobId])).rows
    .map((r) => ({ ...r, currency: r.currency.trim(), amount: Number(r.amount) }));
}
