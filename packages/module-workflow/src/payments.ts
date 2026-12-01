import type { Tx } from '@marsa/db';
import { dbEntitlements, audit } from '@marsa/kernel';
import { addCharge } from './charges.ts';
import { pushToConnections } from './hub/writes.ts';
import { clearanceCountry } from './customs-country.ts';
import { addEvent, jobRow, lockJob, WorkflowError, type Actor } from './jobs.ts';

/**
 * Payments on a job (duties, port and terminal charges, a line's charges): a request names the job, the declaration or bill number, a payment reference (in Saudi Arabia the SADAD
 * bill number), the payee and the amount; a person other than the requester approves it within their role's limit; above the Owner's threshold a duty waits for the customer's
 * advance; paying needs the receipt and posts the cost to the job (and the customer's disbursement at cost) the same day. A job is not invoiced until every disbursement the company
 * expects for its country and regime has an amount and a receipt.
 */
export const PURPOSES = ['duty', 'vat', 'port', 'terminal', 'line', 'other'] as const;
export type Purpose = (typeof PURPOSES)[number];
export interface PaymentRow { id: string; purpose: Purpose; declaration_no: string | null; bill_no: string | null; payment_ref: string | null; payee: string; amount: number; currency: string; status: 'requested' | 'approved' | 'paid' | 'cancelled'; requested_by: string; approved_by: string | null; paid_by: string | null; paid_at: string | null; receipt_ref: string | null; posted_at: string | null; requested_at: string }
const COLS = 'id, purpose, declaration_no, bill_no, payment_ref, payee, amount, currency, status, requested_by, approved_by, paid_by, paid_at, receipt_ref, posted_at, requested_at';
const out = (r: Record<string, unknown>): PaymentRow => ({ ...(r as unknown as PaymentRow), currency: String(r.currency).trim(), amount: Number(r.amount), paid_at: r.paid_at ? new Date(r.paid_at as string).toISOString() : null, posted_at: r.posted_at ? new Date(r.posted_at as string).toISOString() : null, requested_at: new Date(r.requested_at as string).toISOString() });

export async function listPayments(tx: Tx, jobId: string): Promise<PaymentRow[]> { return (await tx.query(`SELECT ${COLS} FROM payment_request WHERE job_id = $1 ORDER BY requested_at`, [jobId])).rows.map(out); }

export interface PaymentSettings { limits: Array<{ role: string; max_amount: number; currency: string }>; advance_threshold: number | null; advance_currency: string | null }
export async function paymentSettings(tx: Tx): Promise<PaymentSettings> {
  const s = (await tx.query(`SELECT advance_threshold, advance_currency FROM customs_settings`)).rows[0];
  return { limits: (await tx.query(`SELECT role, max_amount, currency FROM payment_limit ORDER BY role`)).rows.map((r) => ({ role: r.role, max_amount: Number(r.max_amount), currency: String(r.currency).trim() })), advance_threshold: s?.advance_threshold == null ? null : Number(s.advance_threshold), advance_currency: s?.advance_currency?.trim() ?? null };
}
export async function savePaymentSettings(tx: Tx, actor: string, a: { limits: PaymentSettings['limits']; advanceThreshold: number | null; advanceCurrency: string | null }): Promise<void> {
  for (const l of a.limits) if (!l.role || !(l.max_amount >= 0) || !/^[A-Za-z]{3}$/.test(l.currency)) throw new WorkflowError('invalid', 'Each limit needs a role, an amount and a three-letter currency.');
  if (a.advanceThreshold != null && (!(a.advanceThreshold >= 0) || !/^[A-Za-z]{3}$/.test(a.advanceCurrency ?? ''))) throw new WorkflowError('invalid', 'The advance threshold needs an amount and a currency.');
  await tx.query(`DELETE FROM payment_limit`);
  for (const l of a.limits) await tx.query(`INSERT INTO payment_limit (tenant_id, role, max_amount, currency) VALUES (app_current_tenant(), $1, $2, $3)`, [l.role, l.max_amount, l.currency.toUpperCase()]);
  await tx.query(`INSERT INTO customs_settings (tenant_id, updated_by, advance_threshold, advance_currency) VALUES (app_current_tenant(), $1, $2, $3) ON CONFLICT (tenant_id) DO UPDATE SET advance_threshold = EXCLUDED.advance_threshold, advance_currency = EXCLUDED.advance_currency, updated_by = EXCLUDED.updated_by, updated_at = now()`, [actor, a.advanceThreshold, a.advanceCurrency?.toUpperCase() ?? null]);
  await audit(tx, { actor, action: 'payments.settings_saved', entity: 'tenant', entityId: null, data: { limits: a.limits.length, advance_threshold: a.advanceThreshold } });
}

async function openJob(tx: Tx, actor: Actor, jobId: string) {
  const job = jobRow(await lockJob(tx, actor, jobId));
  if (job.status !== 'open') throw new WorkflowError('conflict', 'This job is closed.');
  return job;
}

export async function requestPayment(tx: Tx, actor: Actor, jobId: string, p: { purpose: string; declarationNo?: string | null; billNo?: string | null; paymentRef?: string | null; payee: string; amount: number; currency: string }): Promise<string> {
  const job = await openJob(tx, actor, jobId);
  if (!(PURPOSES as readonly string[]).includes(p.purpose)) throw new WorkflowError('invalid', 'Say what the payment is for.');
  if (!p.payee.trim()) throw new WorkflowError('invalid', 'Say who is paid.');
  if (!(p.amount > 0)) throw new WorkflowError('invalid', 'The amount must be more than zero.');
  if (!/^[A-Za-z]{3}$/.test(p.currency)) throw new WorkflowError('invalid', 'The currency is a 3-letter code such as SAR.');
  if (!p.declarationNo?.trim() && !p.billNo?.trim()) throw new WorkflowError('invalid', 'Give the declaration number or the bill number the payment is for.');
  const id = (await tx.query(`INSERT INTO payment_request (tenant_id, job_id, purpose, declaration_no, bill_no, payment_ref, payee, amount, currency, requested_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
    [jobId, p.purpose, p.declarationNo?.trim() || null, p.billNo?.trim() || null, p.paymentRef?.trim() || null, p.payee.trim().slice(0, 160), p.amount, p.currency.toUpperCase(), actor.label])).rows[0].id as string;
  await audit(tx, { actor: actor.label, action: 'payment.requested', entity: 'job', entityId: jobId, data: { id, purpose: p.purpose, amount: p.amount, currency: p.currency } });
  await addEvent(tx, jobId, { department: null, kind: 'note', actor: actor.label, summary: `Payment requested: ${p.currency.toUpperCase()} ${p.amount} to ${p.payee.trim()} (${p.purpose})${p.paymentRef ? `, reference ${p.paymentRef}` : ''}` });
  void job;
  return id;
}

async function row(tx: Tx, jobId: string, id: string) {
  const r = (await tx.query(`SELECT ${COLS} FROM payment_request WHERE id = $1 AND job_id = $2 FOR UPDATE`, [id, jobId])).rows[0];
  if (!r) throw new WorkflowError('not_found', 'There is no such payment request.');
  return out(r);
}

/** Approval: not by the person who asked, within the approver's role limit (an Owner has none), and above the Owner's threshold a duty waits for the customer's advance. */
export async function approvePayment(tx: Tx, actor: Actor, jobId: string, id: string): Promise<void> {
  await openJob(tx, actor, jobId);
  const p = await row(tx, jobId, id);
  if (p.status !== 'requested') throw new WorkflowError('conflict', 'This payment is not waiting for approval.');
  if (p.requested_by === actor.label) throw new WorkflowError('forbidden', 'You asked for this payment, so someone else approves it.');
  if (actor.role !== 'owner') {
    const lim = (await tx.query(`SELECT max_amount, currency FROM payment_limit WHERE role = $1`, [actor.role])).rows[0];
    if (!lim) throw new WorkflowError('forbidden', 'Your role has no limit to approve payments: an Owner approves this one.');
    if (String(lim.currency).trim() !== p.currency) throw new WorkflowError('forbidden', `Your limit is in ${String(lim.currency).trim()} and this payment is in ${p.currency}: an Owner approves it.`);
    if (p.amount > Number(lim.max_amount)) throw new WorkflowError('forbidden', `This is above your limit of ${p.currency} ${Number(lim.max_amount)}: an Owner approves it.`);
  }
  const s = await paymentSettings(tx);
  if (s.advance_threshold != null && (p.purpose === 'duty' || p.purpose === 'vat') && s.advance_currency === p.currency && p.amount > s.advance_threshold) {
    const got = Number((await tx.query(`SELECT coalesce(sum(amount), 0) AS n FROM job_advance WHERE job_id = $1 AND currency = $2`, [jobId, p.currency])).rows[0].n);
    if (got < p.amount) throw new WorkflowError('conflict', `Duties above ${p.currency} ${s.advance_threshold} are paid for the customer only after their advance. ${got > 0 ? `${p.currency} ${got} has been received of ${p.amount}.` : 'No advance has been recorded.'}`);
  }
  await tx.query(`UPDATE payment_request SET status = 'approved', approved_by = $2, approved_at = now() WHERE id = $1`, [id, actor.label]);
  await audit(tx, { actor: actor.label, action: 'payment.approved', entity: 'job', entityId: jobId, data: { id, amount: p.amount, currency: p.currency, requested_by: p.requested_by } });
}

export async function recordAdvance(tx: Tx, actor: Actor, jobId: string, a: { amount: number; currency: string; reference?: string | null; receivedOn: string }): Promise<void> {
  await openJob(tx, actor, jobId);
  if (!(a.amount > 0) || !/^[A-Za-z]{3}$/.test(a.currency) || !/^\d{4}-\d{2}-\d{2}$/.test(a.receivedOn)) throw new WorkflowError('invalid', 'Give the amount, the currency and the date it was received.');
  await tx.query(`INSERT INTO job_advance (tenant_id, job_id, amount, currency, reference, received_on, recorded_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6)`, [jobId, a.amount, a.currency.toUpperCase(), a.reference?.trim() || null, a.receivedOn, actor.label]);
  await audit(tx, { actor: actor.label, action: 'payment.advance_recorded', entity: 'job', entityId: jobId, data: { amount: a.amount, currency: a.currency } });
}

const CHARGE_KIND: Record<Purpose, 'duty' | 'handling' | 'other'> = { duty: 'duty', vat: 'duty', port: 'handling', terminal: 'handling', line: 'handling', other: 'other' };
/**
 * The payment was made: the receipt is required, and the cost is posted to the job at once (a payable, and the customer's disbursement at cost, no margin). A duty or VAT payment
 * is posted by recording the duty on the declaration; until then it is "not posted" and shows on the weekly report.
 */
export async function markPaid(tx: Tx, actor: Actor, jobId: string, id: string, receiptRef: string): Promise<void> {
  const job = await openJob(tx, actor, jobId);
  const p = await row(tx, jobId, id);
  if (p.status !== 'approved') throw new WorkflowError('conflict', 'Only an approved payment is marked as paid.');
  if (!receiptRef.trim()) throw new WorkflowError('invalid', 'Give the receipt reference: a payment without a receipt is not recorded as paid.');
  await tx.query(`UPDATE payment_request SET status = 'paid', paid_by = $2, paid_at = now(), receipt_ref = $3 WHERE id = $1`, [id, actor.label, receiptRef.trim().slice(0, 120)]);
  if (p.purpose !== 'duty' && p.purpose !== 'vat') {
    const kind = CHARGE_KIND[p.purpose];
    await addCharge(tx, jobId, { kind, direction: 'payable', description: `${p.payee}${p.bill_no ? `, bill ${p.bill_no}` : ''}${p.declaration_no ? `, declaration ${p.declaration_no}` : ''}`, counterparty: p.payee, amount: p.amount, currency: p.currency, dept: 'customs', sourceRef: `payment:${id}`, by: actor.label });
    await addCharge(tx, jobId, { kind, direction: 'receivable', description: `${p.payee} paid on your behalf (at cost)`, counterparty: job.customer_name, amount: p.amount, currency: p.currency, dept: 'customs', sourceRef: `payment-recv:${id}`, by: actor.label });
    await tx.query(`UPDATE payment_request SET posted_at = now() WHERE id = $1`, [id]);
    // a fee paid for the cargo (port, terminal, shipping line) is its own charge line for the company's other system when Accounts is not here to invoice it
    if (!(await dbEntitlements(tx).has('accounts'))) await pushToConnections(tx, { jobId, group: 'charges', producedBy: 'customs', actor: actor.label, payload: { charge_lines: [{ kind: 'fee', purpose: p.purpose, description: `${p.payee}${p.bill_no ? `, bill ${p.bill_no}` : ''}`, amount: Number(p.amount), currency: String(p.currency).trim(), pass_through: true, government_fee: p.purpose === 'port' }], declaration_no: p.declaration_no ?? null, receipt_ref: receiptRef.trim() } });
  } else if ((await tx.query(`SELECT 1 FROM customs_declaration WHERE job_id = $1 AND duty_amount IS NOT NULL`, [jobId])).rows[0]) {
    await tx.query(`UPDATE payment_request SET posted_at = now() WHERE id = $1`, [id]);
  }
  await audit(tx, { actor: actor.label, action: 'payment.paid', entity: 'job', entityId: jobId, data: { id, amount: p.amount, currency: p.currency, receipt: receiptRef.trim() } });
  await addEvent(tx, jobId, { department: null, kind: 'note', actor: actor.label, summary: `Paid: ${p.currency} ${p.amount} to ${p.payee}, receipt ${receiptRef.trim()}` });
}

export async function cancelPayment(tx: Tx, actor: Actor, jobId: string, id: string): Promise<void> {
  await openJob(tx, actor, jobId);
  const p = await row(tx, jobId, id);
  if (!['requested', 'approved'].includes(p.status)) throw new WorkflowError('conflict', 'A paid payment cannot be cancelled here.');
  await tx.query(`UPDATE payment_request SET status = 'cancelled' WHERE id = $1`, [id]);
  await audit(tx, { actor: actor.label, action: 'payment.cancelled', entity: 'job', entityId: jobId, data: { id } });
}

// ── the costs-complete gate ──
export async function expectedDisbursements(tx: Tx): Promise<Array<{ country: string; regime: string; purpose: Purpose }>> {
  return (await tx.query(`SELECT country, regime, purpose FROM expected_disbursement ORDER BY country, regime, purpose`)).rows.map((r) => ({ country: String(r.country).trim(), regime: r.regime, purpose: r.purpose }));
}
export async function saveExpectedDisbursements(tx: Tx, actor: string, list: Array<{ country: string; regime: string; purpose: string }>): Promise<void> {
  for (const e of list) if (!/^[A-Z]{2}$/.test(e.country.toUpperCase()) || !(PURPOSES as readonly string[]).includes(e.purpose) || !e.regime.trim()) throw new WorkflowError('invalid', 'Each expected payment needs a country, a regime and what it is for.');
  await tx.query(`DELETE FROM expected_disbursement`);
  for (const e of list) await tx.query(`INSERT INTO expected_disbursement (tenant_id, country, regime, purpose) VALUES (app_current_tenant(), $1, $2, $3) ON CONFLICT DO NOTHING`, [e.country.toUpperCase(), e.regime.trim().toLowerCase(), e.purpose]);
  await audit(tx, { actor, action: 'payments.expected_saved', entity: 'tenant', entityId: null, data: { count: list.length } });
}
/** The disbursements this job is still missing a receipt for (empty when none are expected). */
export async function missingDisbursements(tx: Tx, jobId: string): Promise<Purpose[]> {
  const exp = await expectedDisbursements(tx);
  if (!exp.length) return [];
  const cc = (await clearanceCountry(tx, jobId)).country;
  const regime = ((await tx.query(`SELECT customs_regime FROM job WHERE id = $1`, [jobId])).rows[0]?.customs_regime as string | null) ?? 'import';
  const want = exp.filter((e) => e.country === cc && (e.regime === regime || e.regime === 'import' && regime === 'clearance')).map((e) => e.purpose);
  if (!want.length) return [];
  const have = new Set((await tx.query(`SELECT DISTINCT purpose FROM payment_request WHERE job_id = $1 AND status = 'paid' AND receipt_ref IS NOT NULL AND amount > 0`, [jobId])).rows.map((r) => r.purpose as Purpose));
  return want.filter((p) => !have.has(p));
}
export async function assertCostsComplete(tx: Tx, jobId: string): Promise<void> {
  const m = await missingDisbursements(tx, jobId);
  if (m.length) throw new WorkflowError('conflict', `The invoice waits for the receipts of: ${m.join(', ')}. Every payment expected for this job needs an amount and a receipt before it is invoiced.`);
}

/** The weekly report: payments that were paid but not posted to the job, or posted more than a day after they were paid. */
export async function unpostedPayments(tx: Tx): Promise<Array<PaymentRow & { reference: string; hours_to_post: number | null }>> {
  return (await tx.query(`SELECT p.${COLS.split(', ').join(', p.')}, j.reference, extract(epoch FROM (p.posted_at - p.paid_at)) / 3600 AS hours FROM payment_request p JOIN job j ON j.id = p.job_id WHERE p.status = 'paid' AND (p.posted_at IS NULL OR p.posted_at - p.paid_at > interval '24 hours') ORDER BY p.paid_at`)).rows
    .map((r) => ({ ...out(r), reference: r.reference as string, hours_to_post: r.hours == null ? null : Math.round(Number(r.hours) * 10) / 10 }));
}
