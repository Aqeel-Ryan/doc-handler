import { templateFor } from './phase8/config.ts';
import { composeDraft, customerLanguage } from './drafts/language.ts';
import { alertDraft } from './phase8/notices.ts';
import type { Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { assertCostsComplete } from './payments.ts';
import { addCharge, billable, listCharges, pendingRecharges, type ChargeInput, type ChargeRow } from './charges.ts';
import { addEvent, jobRow, lockJob, setStage, WorkflowError, type Actor, type JobRow } from './jobs.ts';
import { convert } from './sales/quotes.ts';
import { companyName, fxRates, salesSettings } from './sales/sourcing.ts';
import { dateOnly, money, round2 } from './sales/text.ts';

/**
 * Accounts: charges, invoices, supplier payments, credit control, job profit. When a job reaches Accounts, the ledger the other departments
 * built (freight sold and bought, duty paid and re-billed, haulage) becomes:
 *   - the customer invoice, DRAFTED from the receivable charges in the company's invoice currency (rebuilt if charges change before it goes);
 *   - credit control: the invoice is watched, and payment reminders are DRAFTED after the due date (3 days after, then every 7, up to 3);
 *   - the job's profit: receivable less payable;
 *   - closing: when the customer has paid in full and every supplier is paid, the job is closed.
 * A person sends the invoice and each reminder, and records payments and supplier payments. MARSA moves no money.
 */

export const ACCOUNTS_AUTOMATION: Actor = { label: 'service:accounts-automation', userId: null, role: 'staff', functions: ['accounts'] };
export const REMINDER_AFTER_DAYS = 3;
export const REMINDER_EVERY_DAYS = 7;
export const MAX_REMINDERS = 3;

export interface InvoiceLine { charge_id: string; description: string; amount: number; currency: string; rate: number; converted: number }
export interface InvoiceRow {
  id: string; invoice_no: string; status: 'draft' | 'issued' | 'paid' | 'void'; currency: string; lines: InvoiceLine[]; total: number; issued_at: Date | null; due_date: string | null;
  paid_amount: number; paid_at: Date | null; message_id: string | null;
}

const fixInvoice = (r: Record<string, unknown>): InvoiceRow => ({ ...(r as unknown as InvoiceRow), currency: String(r.currency).trim(), total: Number(r.total), paid_amount: Number(r.paid_amount), due_date: dateOnly(r.due_date), lines: r.lines as InvoiceLine[] });

export async function liveInvoice(tx: Tx, jobId: string): Promise<InvoiceRow | null> {
  const r = (await tx.query(`SELECT * FROM customer_invoice WHERE job_id = $1 AND NOT supplementary ORDER BY (status IN ('draft', 'issued')) DESC, created_at DESC LIMIT 1`, [jobId])).rows[0];
  return r && r.status !== 'void' ? fixInvoice(r) : null;
}

export interface Ledger {
  charges: ChargeRow[]; currency: string; receivable: number | null; payable: number | null; profit: number | null; margin_pct: number | null; unconverted: string[];
  unsettled: number; awaitingSupplierInvoice: string[];
}

/** The money of a job, in the company's invoice currency, with the profit. A charge with no exchange rate is listed, not guessed. */
export async function ledger(tx: Tx, jobId: string): Promise<Ledger> {
  const [charges, settings, rates] = [await listCharges(tx, jobId), await salesSettings(tx), await fxRates(tx)];
  let rec = 0;
  let pay = 0;
  const unconverted: string[] = [];
  for (const c of charges) {
    const v = convert(c.amount, c.currency, settings.quote_currency, rates);
    if (v == null) { unconverted.push(`${c.description} (${c.currency})`); continue; }
    if (c.direction === 'receivable') { if (billable(c)) rec += v; } else pay += v;   // a surcharge waiting for approval (or declined) is not what the customer owes
  }
  const ok = unconverted.length === 0;
  return {
    charges, currency: settings.quote_currency, receivable: ok ? round2(rec) : null, payable: ok ? round2(pay) : null, profit: ok ? round2(rec - pay) : null,
    margin_pct: ok && rec > 0 ? round2((rec - pay) / rec * 100) : null, unconverted,
    unsettled: charges.filter((c) => c.direction === 'payable' && !c.settled_at).length,
    awaitingSupplierInvoice: charges.filter((c) => c.direction === 'payable' && !c.supplier_invoice_ref && !c.settled_at).map((c) => c.counterparty ?? c.description).sort(),
  };
}

async function invoiceNo(tx: Tx, now: Date): Promise<string> {
  const y = now.getUTCFullYear();
  const n = (await tx.query(`INSERT INTO tenant_counter (tenant_id, name, value) VALUES (app_current_tenant(), $1, 1) ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counter.value + 1 RETURNING value`, [`invoice:${y}`])).rows[0].value as number;
  return `INV-${y}-${String(n).padStart(4, '0')}`;
}

const fmtDay = (d: string | Date) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

export function invoiceMessage(job: JobRow, inv: { invoice_no: string; currency: string; lines: InvoiceLine[]; total: number }, company: string, creditDays: number, instructions: string | null): { subject: string; body: string } {
  return {
    subject: `[${job.reference}] Invoice ${inv.invoice_no}`,
    body: [
      `Dear ${job.customer_name ?? 'Sir/Madam'},`, '', `Please find our invoice ${inv.invoice_no} for shipment ${job.reference}:`, '',
      ...inv.lines.map((l) => `  ${l.description.padEnd(52).slice(0, 52)} ${money(l.converted, inv.currency)}`),
      `  ${'Total'.padEnd(52)} ${money(inv.total, inv.currency)}`, '',
      `Payment is due within ${creditDays} days of the date of this invoice.`,
      ...(instructions ? ['', 'How to pay:', instructions] : []), '',
      `Please quote ${inv.invoice_no} with your payment, and reply to this email if anything looks wrong.`, '', 'Best regards,', company,
    ].join('\n'),
  };
}

export function reminderMessage(job: JobRow, inv: Pick<InvoiceRow, 'invoice_no' | 'currency' | 'due_date'>, outstanding: number, daysOverdue: number, company: string, instructions: string | null, round: number): { subject: string; body: string } {
  return {
    subject: `[${job.reference}] ${round > 1 ? 'Reminder: ' : ''}Invoice ${inv.invoice_no} is overdue`,
    body: [
      `Dear ${job.customer_name ?? 'Sir/Madam'},`, '',
      `Our invoice ${inv.invoice_no} for shipment ${job.reference} was due on ${inv.due_date ? fmtDay(inv.due_date) : 'its due date'} and ${money(outstanding, inv.currency)} is still outstanding (${daysOverdue} day${daysOverdue === 1 ? '' : 's'} overdue).`,
      round > 1 ? 'This is a reminder. Please arrange payment this week, or tell us when to expect it.' : 'Please arrange payment, or let us know if there is a question about the invoice.',
      ...(instructions ? ['', 'How to pay:', instructions] : []), '', 'If you have already paid, thank you, and please ignore this message.', '', 'Best regards,', company,
    ].join('\n'),
  };
}

/** The same reminder in Arabic (D-64). */
export function reminderMessageAr(job: JobRow, inv: Pick<InvoiceRow, 'invoice_no' | 'currency' | 'due_date'>, outstanding: number, daysOverdue: number, company: string, instructions: string | null, round: number): { subject: string; body: string } {
  return {
    subject: `[${job.reference}] ${round > 1 ? 'تذكير: ' : ''}الفاتورة ${inv.invoice_no} متأخرة السداد`,
    body: [
      `السيد/السيدة ${job.customer_name ?? 'الفاضل'}،`, '',
      `كان موعد استحقاق فاتورتنا ${inv.invoice_no} للشحنة ${job.reference} بتاريخ ${inv.due_date ? fmtDay(inv.due_date) : 'تاريخ استحقاقها'}، وما زال مبلغ ${money(outstanding, inv.currency)} مستحقاً (متأخرة ${daysOverdue} يوماً).`, '',
      round > 1 ? 'هذا تذكير. نرجو ترتيب الدفع خلال هذا الأسبوع، أو إبلاغنا بموعد متوقع للدفع.' : 'نرجو ترتيب الدفع، أو إبلاغنا إن كان لديكم أي استفسار عن الفاتورة.',
      ...(instructions ? ['', 'طريقة الدفع:', instructions] : []), '', 'وإن كنتم قد دفعتم فشكراً لكم، ونرجو تجاهل هذه الرسالة.', '', 'مع أطيب التحيات،', company,
    ].join('\n'),
  };
}

async function inAccounts(tx: Tx, actor: Actor, jobId: string) {
  const job = jobRow(await lockJob(tx, actor, jobId));
  if (job.current_department !== 'accounts') throw new WorkflowError('invalid', 'This is done while the job is in Accounts.');
  if (job.status !== 'open') throw new WorkflowError('conflict', 'This job is closed.');
  return job;
}

async function noteOnce(tx: Tx, jobId: string, kind: string, summary: string): Promise<boolean> {
  const last = (await tx.query(`SELECT summary FROM job_event WHERE job_id = $1 AND kind = $2 ORDER BY created_at DESC LIMIT 1`, [jobId, kind])).rows[0];
  if (last?.summary === summary) return false;
  await addEvent(tx, jobId, { department: 'accounts', kind, actor: ACCOUNTS_AUTOMATION.label, summary });
  return true;
}

/** The receivable charges as invoice lines, in the invoice currency. Refuses to guess an exchange rate. */
async function buildLines(tx: Tx, jobId: string): Promise<{ lines: InvoiceLine[]; total: number; currency: string }> {
  const [charges, settings, rates] = [await listCharges(tx, jobId), await salesSettings(tx), await fxRates(tx)];
  const lines: InvoiceLine[] = [];
  if (await pendingRecharges(tx, jobId)) throw new WorkflowError('conflict', 'A diversion surcharge is waiting for approval. Approve recharging it to the customer, or decline it with a reason, before the invoice is drafted.');
  for (const c of charges.filter(billable)) {
    const v = convert(c.amount, c.currency, settings.quote_currency, rates);
    if (v == null) throw new WorkflowError('invalid', `There is no exchange rate from ${c.currency} to ${settings.quote_currency} for “${c.description}”. Add the rate, or change the invoice currency in Settings.`);
    lines.push({ charge_id: c.id, description: c.description, amount: c.amount, currency: c.currency, rate: c.currency === settings.quote_currency ? 1 : round2(v / c.amount * 1e6) / 1e6, converted: round2(v) });
  }
  if (!lines.length) throw new WorkflowError('invalid', 'There is nothing to invoice yet: no charge for the customer is recorded.');
  return { lines, total: round2(lines.reduce((n, l) => n + l.converted, 0)), currency: settings.quote_currency };
}

/** Drafts the customer invoice from the ledger; if a draft exists and the ledger changed, rebuilds it. Nothing is sent. */
export async function draftInvoice(tx: Tx, actor: Actor, jobId: string, now = new Date()): Promise<{ invoice: InvoiceRow; changed: boolean }> {
  await assertCostsComplete(tx, jobId); // nothing is expected until the company says what a job of its kind must have paid, with receipts
  const job = await inAccounts(tx, actor, jobId);
  const cur = await liveInvoice(tx, jobId);
  if (cur && ['issued', 'paid'].includes(cur.status)) throw new WorkflowError('conflict', `Invoice ${cur.invoice_no} is already ${cur.status === 'paid' ? 'paid' : 'issued'}.`);
  const b = await buildLines(tx, jobId);
  const settings = await salesSettings(tx);
  const extra = (await tx.query(`SELECT credit_days, payment_instructions FROM company_setting`)).rows[0] ?? { credit_days: 30, payment_instructions: null };
  const company = await companyName(tx);
  if (cur) {
    const same = cur.total === b.total && cur.currency === b.currency && JSON.stringify(cur.lines.map((l) => [l.charge_id, l.converted])) === JSON.stringify(b.lines.map((l) => [l.charge_id, l.converted]));
    if (same) return { invoice: cur, changed: false };
    const m = invoiceMessage(job, { invoice_no: cur.invoice_no, currency: b.currency, lines: b.lines, total: b.total }, company, extra.credit_days, extra.payment_instructions);
    await tx.query(`UPDATE customer_invoice SET lines = $2, total = $3, currency = $4 WHERE id = $1`, [cur.id, JSON.stringify(b.lines), b.total, b.currency]);
    if (cur.message_id) await tx.query(`UPDATE job_message SET subject = $2, body = $3 WHERE id = $1 AND status = 'draft'`, [cur.message_id, m.subject, m.body]);
    await addEvent(tx, jobId, { department: 'accounts', kind: 'accounts.invoice_rebuilt', actor: actor.label, summary: `Invoice ${cur.invoice_no} draft updated to match the charges: ${money(b.total, b.currency)}.` });
    return { invoice: (await liveInvoice(tx, jobId))!, changed: true };
  }
  const no = await invoiceNo(tx, now);
  const m = invoiceMessage(job, { invoice_no: no, currency: b.currency, lines: b.lines, total: b.total }, company, extra.credit_days, extra.payment_instructions);
  const mid = (await tx.query(`INSERT INTO job_message (tenant_id, job_id, kind, to_addrs, subject, body, created_by) VALUES (app_current_tenant(), $1, 'invoice', $2, $3, $4, $5) RETURNING id`, [jobId, job.customer_email ? [job.customer_email] : [], m.subject, m.body, actor.label])).rows[0].id as string;
  const row = (await tx.query(`INSERT INTO customer_invoice (tenant_id, job_id, invoice_no, currency, lines, total, message_id) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6) RETURNING *`, [jobId, no, b.currency, JSON.stringify(b.lines), b.total, mid])).rows[0];
  void settings;
  await addEvent(tx, jobId, { department: 'accounts', kind: 'accounts.invoice_drafted', actor: actor.label, summary: `Invoice ${no} drafted from the charges: ${money(b.total, b.currency)}${job.customer_email ? '' : ' (no customer email on the job: add one)'}. Review it and send it.` });
  await audit(tx, { actor: actor.label, action: 'invoice.drafted', entity: 'job', entityId: jobId, data: { invoice_no: no, total: b.total } });
  return { invoice: fixInvoice(row), changed: true };
}

/** Called when the invoice message was sent by a person: the invoice is issued with its due date, and the job is "Customer invoiced". */
export async function onInvoiceSent(tx: Tx, actor: Actor, messageId: string, jobId: string, now = new Date()): Promise<void> {
  const days = (await tx.query(`SELECT credit_days FROM company_setting`)).rows[0]?.credit_days ?? 30;
  const due = new Date(now.getTime() + days * 86_400_000).toISOString().slice(0, 10);
  const r = await tx.query(`UPDATE customer_invoice SET status = 'issued', issued_at = $3, due_date = $2 WHERE message_id = $1 AND status = 'draft' RETURNING invoice_no, due_date, total, currency`, [messageId, due, now]);
  if (!r.rowCount) return;
  await tx.query(`UPDATE job SET stage = 'invoiced', updated_at = now() WHERE id = $1 AND current_department = 'accounts' AND stage = 'charges'`, [jobId]);
  await addEvent(tx, jobId, { department: 'accounts', kind: 'accounts.invoice_issued', actor: actor.label, summary: `Invoice ${r.rows[0].invoice_no} issued for ${money(Number(r.rows[0].total), r.rows[0].currency.trim())}, due ${fmtDay(r.rows[0].due_date)}.` });
}

export async function addManualCharge(tx: Tx, actor: Actor, jobId: string, c: Pick<ChargeInput, 'kind' | 'direction' | 'description' | 'counterparty' | 'amount' | 'currency'>): Promise<void> {
  await inAccounts(tx, actor, jobId);
  const inv = await liveInvoice(tx, jobId);
  if (inv && inv.status !== 'draft') throw new WorkflowError('conflict', `Invoice ${inv.invoice_no} is already ${inv.status}. Raise a new invoice for an extra charge once this one is paid.`);
  await addCharge(tx, jobId, { ...c, dept: 'accounts', sourceRef: null, by: actor.label });
  await addEvent(tx, jobId, { department: 'accounts', kind: 'accounts.charge_added', actor: actor.label, summary: `Added a ${c.direction === 'receivable' ? 'charge to the customer' : 'cost'}: ${c.description}, ${money(c.amount, c.currency.toUpperCase())}.` });
}

async function payableOf(tx: Tx, jobId: string, chargeId: string): Promise<ChargeRow> {
  const c = (await listCharges(tx, jobId)).find((x) => x.id === chargeId);
  if (!c) throw new WorkflowError('not_found', 'No such charge on this job.');
  if (c.direction !== 'payable') throw new WorkflowError('invalid', 'That is a charge to the customer, not a cost.');
  return c;
}

export async function recordSupplierInvoice(tx: Tx, actor: Actor, jobId: string, chargeId: string, ref: string): Promise<void> {
  await inAccounts(tx, actor, jobId);
  const c = await payableOf(tx, jobId, chargeId);
  if (!ref.trim()) throw new WorkflowError('invalid', 'Enter the supplier’s invoice number.');
  await tx.query(`UPDATE job_charge SET supplier_invoice_ref = $2 WHERE id = $1`, [chargeId, ref.trim().slice(0, 80)]);
  await addEvent(tx, jobId, { department: 'accounts', kind: 'accounts.supplier_invoice', actor: actor.label, summary: `${c.counterparty ?? c.description}: supplier invoice ${ref.trim()} recorded.` });
}

export async function paySupplier(tx: Tx, actor: Actor, jobId: string, chargeId: string, ref: string | null): Promise<void> {
  const job = await inAccounts(tx, actor, jobId);
  const c = await payableOf(tx, jobId, chargeId);
  if (c.settled_at) throw new WorkflowError('conflict', 'This cost is already recorded as paid.');
  await tx.query(`UPDATE job_charge SET settled_at = now(), settled_ref = $2 WHERE id = $1`, [chargeId, ref?.trim() || null]);
  await addEvent(tx, jobId, { department: 'accounts', kind: 'accounts.supplier_paid', actor: actor.label, summary: `${c.counterparty ?? c.description} paid (${money(c.amount, c.currency)})${ref?.trim() ? `, ref ${ref.trim()}` : ''}.` });
  await audit(tx, { actor: actor.label, action: 'accounts.supplier_paid', entity: 'job', entityId: jobId, data: { charge: chargeId, amount: c.amount, currency: c.currency } });
  await closeIfDone(tx, actor, job.id);
}

export async function recordPayment(tx: Tx, actor: Actor, jobId: string, a: { amount: number; reference?: string | null; receivedOn?: string | null }, now = new Date()): Promise<InvoiceRow> {
  await inAccounts(tx, actor, jobId);
  const inv = await liveInvoice(tx, jobId);
  if (!inv || inv.status !== 'issued') throw new WorkflowError('conflict', inv?.status === 'paid' ? 'This invoice is already paid.' : 'There is no issued invoice to record a payment against. Send the invoice first.');
  if (!(a.amount > 0)) throw new WorkflowError('invalid', 'The payment must be more than zero.');
  const on = a.receivedOn || now.toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(on)) throw new WorkflowError('invalid', 'Dates look like 2026-12-31.');
  await tx.query(`INSERT INTO invoice_payment (tenant_id, invoice_id, amount, received_on, reference, recorded_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5)`, [inv.id, round2(a.amount), on, a.reference?.trim() || null, actor.label]);
  const paid = round2(inv.paid_amount + a.amount);
  const full = paid >= inv.total - 0.005;
  await tx.query(`UPDATE customer_invoice SET paid_amount = $2, status = CASE WHEN $3 THEN 'paid' ELSE status END, paid_at = CASE WHEN $3 THEN now() ELSE paid_at END WHERE id = $1`, [inv.id, paid, full]);
  await addEvent(tx, jobId, { department: 'accounts', kind: 'accounts.payment', actor: actor.label, summary: full ? `Payment of ${money(a.amount, inv.currency)} received: invoice ${inv.invoice_no} is paid in full.` : `Payment of ${money(a.amount, inv.currency)} received on ${inv.invoice_no}; ${money(round2(inv.total - paid), inv.currency)} still outstanding.` });
  await audit(tx, { actor: actor.label, action: 'invoice.payment_recorded', entity: 'job', entityId: jobId, data: { invoice_no: inv.invoice_no, amount: a.amount, full } });
  if (full) await closeIfDone(tx, actor, jobId);
  return (await liveInvoice(tx, jobId))!;
}

/** The customer has paid and every supplier is paid: the job is complete. Otherwise says what is left, once. */
async function closeIfDone(tx: Tx, actor: Actor, jobId: string): Promise<boolean> {
  const inv = await liveInvoice(tx, jobId);
  if (!inv || inv.status !== 'paid') return false;
  const left = (await ledger(tx, jobId)).charges.filter((c) => c.direction === 'payable' && !c.settled_at);
  if (left.length) { await noteOnce(tx, jobId, 'accounts.suppliers_left', `The customer has paid. Still to pay: ${left.map((c) => `${c.counterparty ?? c.description} (${money(c.amount, c.currency)})`).join(', ')}.`); return false; }
  await setStage(tx, actor, jobId, 'paid', 'the customer paid in full and every supplier is paid');
  return true;
}

/** One look at one job in Accounts. Returns what it did. */
export async function accountsTick(tx: Tx, jobId: string, now = new Date()): Promise<string[]> {
  const did: string[] = [];
  const A = ACCOUNTS_AUTOMATION;
  const job = await lockJob(tx, A, jobId).then(jobRow).catch(() => null);
  if (!job || job.current_department !== 'accounts' || job.status !== 'open') return did;
  let inv = await liveInvoice(tx, jobId);
  if (job.stage === 'charges' && (!inv || inv.status === 'draft')) {
    try {
      const r = await draftInvoice(tx, A, jobId, now);
      if (r.changed) did.push(inv ? 'rebuilt the invoice draft' : 'drafted the invoice');
    } catch (e) {
      if (!(e instanceof WorkflowError)) throw e;
      if (await noteOnce(tx, jobId, 'accounts.cannot_invoice', e.message)) did.push('noted why it cannot invoice');
    }
    const waiting = (await ledger(tx, jobId)).awaitingSupplierInvoice;
    if (waiting.length && await noteOnce(tx, jobId, 'accounts.awaiting_supplier', `Supplier invoices still to record: ${waiting.join(', ')}.`)) did.push('listed supplier invoices to record');
  }
  inv = await liveInvoice(tx, jobId);
  if (job.stage === 'invoiced' && inv?.status === 'issued') { await setStage(tx, A, jobId, 'payment_pending', `waiting for ${inv.invoice_no} to be paid`); did.push('awaiting payment'); }
  if (inv?.status === 'issued' && inv.due_date) {
    const days = Math.floor((now.getTime() - Date.parse(inv.due_date)) / 86_400_000);
    const outstanding = round2(inv.total - inv.paid_amount);
    if (days > 0) {
      if (await noteOnce(tx, jobId, 'accounts.overdue', `Invoice ${inv.invoice_no} is ${days} day${days === 1 ? '' : 's'} overdue: ${money(outstanding, inv.currency)} outstanding.`)) did.push('flagged overdue');
      const open = (await tx.query(`SELECT 1 FROM job_message WHERE job_id = $1 AND kind = 'payment_reminder' AND status IN ('draft', 'sending')`, [jobId])).rows[0];
      const sent = (await tx.query(`SELECT sent_at FROM job_message WHERE job_id = $1 AND kind = 'payment_reminder' AND status = 'sent' ORDER BY sent_at DESC`, [jobId])).rows;
      const due = sent.length === 0 ? days >= REMINDER_AFTER_DAYS : now.getTime() >= new Date(sent[0].sent_at).getTime() + REMINDER_EVERY_DAYS * 86_400_000;
      if (!open && sent.length >= MAX_REMINDERS) { if (await noteOnce(tx, jobId, 'accounts.reminder_limit', `Reminded ${MAX_REMINDERS} times and ${money(outstanding, inv.currency)} is still unpaid. Please call the customer.`)) did.push('noted the reminder limit'); }
      else if (!open && due) {
        const instr = (await tx.query(`SELECT payment_instructions FROM company_setting`)).rows[0]?.payment_instructions ?? null;
        const company = await companyName(tx);
        // The company's own wording, if an admin approved a template (Build with Alex); otherwise the standard text, in the customer's language (D-64).
        const lang = await customerLanguage(tx, job);
        const vars = { customer: job.customer_name ?? '', reference: job.reference, company, invoice_no: inv.invoice_no, amount: money(outstanding, inv.currency), due_date: inv.due_date ? fmtDay(inv.due_date) : '', days_overdue: String(days) };
        const en = (await templateFor(tx, 'payment_reminder', 'en', vars)) ?? reminderMessage(job, inv, outstanding, days, company, instr, sent.length + 1);
        const ar = (await templateFor(tx, 'payment_reminder', 'ar', vars)) ?? reminderMessageAr(job, inv, outstanding, days, company, instr, sent.length + 1);
        const m = composeDraft('payment reminder', lang, { en: () => en, ar: () => ar });
        const r = await tx.query(`INSERT INTO job_message (tenant_id, job_id, kind, to_addrs, subject, body, created_by, language, spec) VALUES (app_current_tenant(), $1, 'payment_reminder', $2, $3, $4, $5, $6, $7) ON CONFLICT DO NOTHING RETURNING id`, [jobId, job.customer_email ? [job.customer_email] : [], m.subject, m.body, A.label, lang, JSON.stringify({ kind: 'payment_reminder', invoice_no: inv.invoice_no, outstanding, days, round: sent.length + 1 })]);
        if (r.rowCount) { await alertDraft(tx, { id: jobId, reference: job.reference, assignee_user_id: (job as { assignee_user_id?: string | null }).assignee_user_id ?? null }, { id: r.rows[0].id, kind: 'payment_reminder' }); await addEvent(tx, jobId, { department: 'accounts', kind: 'accounts.reminder_drafted', actor: A.label, summary: `A payment reminder to the customer is drafted (${days} days overdue). Review it and send it.` }); did.push('drafted a payment reminder'); }
      }
    }
  }
  if (inv?.status === 'paid' && await closeIfDone(tx, A, jobId)) did.push('closed the job');
  if (did.length) await audit(tx, { actor: A.label, action: 'accounts.tick', entity: 'job', entityId: jobId, data: { did } });
  return did;
}

export interface ReceivableRow { job_id: string; reference: string; customer_name: string | null; invoice_no: string; status: string; currency: string; total: number; paid_amount: number; outstanding: number; due_date: string | null; days_overdue: number; }

/** Credit control: every invoice that has gone out and is not paid, most overdue first. */
export async function receivables(tx: Tx, now = new Date()): Promise<ReceivableRow[]> {
  const rows = (await tx.query(
    `SELECT i.job_id, j.reference, j.customer_name, i.invoice_no, i.status, i.currency, i.total, i.paid_amount, i.due_date FROM customer_invoice i JOIN job j ON j.id = i.job_id WHERE i.status = 'issued' ORDER BY i.due_date NULLS LAST`)).rows;
  return rows.map((r) => ({ job_id: r.job_id, reference: r.reference, customer_name: r.customer_name, invoice_no: r.invoice_no, status: r.status, currency: r.currency.trim(), total: Number(r.total), paid_amount: Number(r.paid_amount),
    outstanding: round2(Number(r.total) - Number(r.paid_amount)), due_date: dateOnly(r.due_date), days_overdue: r.due_date ? Math.max(0, Math.floor((now.getTime() - new Date(dateOnly(r.due_date)!).getTime()) / 86_400_000)) : 0 }))
    .sort((a, b) => b.days_overdue - a.days_overdue);
}
