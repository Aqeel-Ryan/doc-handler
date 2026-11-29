import type { Tx } from '@marsa/db';
import { audit, customerKey, decodeZatcaQr, dbEntitlements, ZATCA_COUNTRY, ZatcaQrError } from '@marsa/kernel';
import { addCharge } from '../charges.ts';
import { addEvent, WorkflowError } from '../jobs.ts';
import { pushToConnections } from '../hub/writes.ts';
import { alertTask } from './notices.ts';
import { round2 } from '../sales/text.ts';

/**
 * What is checked on a supplier invoice the moment it is recorded (and again when it is checked against the job). Every finding has a rule id, a grade, what was seen, and stays until a person decides it
 * (accepts it, or overrides it with a reason); a critical one (the supplier's bank details are not the ones on file) also stops the invoice being posted. Nothing here is guessed: a check with nothing to
 * compare says nothing.
 *   SUP.line.arithmetic / SUP.line.vat   a line's quantity x unit price, and its VAT, as the line says
 *   SUP.line.government_fee              a government fee (a port due, a customs fee) is a pass-through disbursement: no VAT
 *   SUP.total.amount / SUP.total.vat     what the invoice states as its total and its VAT, against its lines
 *   SUP.basis.quantity                   the same "per shipment" basis with different quantities
 *   SUP.vat_number.format                the VAT number against the format in the profile of the supplier's country
 *   SUP.qr.*                             the e-invoice QR (Saudi ZATCA adapter) against what was read
 *   SUP.bank.changed / SUP.bank.new      the bank details against those stored once for the supplier (never updated by an invoice)
 *   SUP.cost_not_billed                  a cost that arrived after the customer was invoiced
 */
export type Sev = 'critical' | 'high' | 'medium' | 'info';
export interface Finding { rule: string; subject?: string; severity: Sev; title: string; detail: string; seen?: Record<string, unknown> }

export const GOV_FEE_WORDS = /\b(fasah|port dues?|port fees?|customs fees?|government fees?|govt\.? fees?|gov\.? fees?|inspection fees?|saber fee|ministry|authority fee)\b|رسوم حكومية|رسوم ميناء|رسوم الميناء|فسح/i;
export const supplierKeyOf = (name: string) => customerKey(name) || name.trim().toLowerCase();
const digits = (s: unknown) => String(s ?? '').replace(/\D+/g, '');
const flat = (s: unknown) => String(s ?? '').normalize('NFKD').toLowerCase().replace(/[^a-z0-9؀-ۿ]+/g, '');
const cents = (a: number, b: number) => Math.abs(a - b) <= 0.011;
const BASIS_SHIPMENT = /\bper\s*shipment\b|\/\s*shipment\b|^shipment$|لكل شحنة/i;

interface Inv { id: string; supplier_name: string; supplier_key: string | null; invoice_date: Date | null; currency: string; total: unknown; job_id: string | null; seller_vat_no: string | null; seller_country: string | null; stated_total: unknown; stated_vat: unknown; qr_payload: string | null; bank: Record<string, string | null> | null; created_at: Date }
interface Ln { line_no: number; description: string; amount: unknown; tax_amount: unknown; qty: unknown; unit_price: unknown; basis: string | null; vat_percent: unknown; government_fee: boolean }
const n = (x: unknown): number | null => (x == null ? null : Number(x));

/** The findings of one invoice, worked out (nothing stored). */
export async function invoiceFindings(tx: Tx, invoiceId: string): Promise<Finding[]> {
  const inv = (await tx.query(`SELECT * FROM purchase_invoice WHERE id = $1`, [invoiceId])).rows[0] as Inv | undefined;
  if (!inv) throw new WorkflowError('not_found', 'Not found.');
  const lines = (await tx.query(`SELECT line_no, description, amount, tax_amount, qty, unit_price, basis, vat_percent, government_fee FROM purchase_invoice_line WHERE invoice_id = $1 ORDER BY line_no`, [invoiceId])).rows as Ln[];
  const out: Finding[] = [];
  const cur = String(inv.currency).trim();
  // ── arithmetic and VAT, per line
  for (const l of lines) {
    const subject = `line:${l.line_no}`, amount = Number(l.amount), tax = Number(l.tax_amount ?? 0);
    const qty = n(l.qty), unit = n(l.unit_price);
    if (qty != null && unit != null && !cents(round2(qty * unit), amount)) out.push({ rule: 'SUP.line.arithmetic', subject, severity: 'high', title: `Line ${l.line_no}: quantity times price is not the amount`, detail: `${qty} x ${unit} = ${round2(qty * unit)} ${cur}, but the line says ${amount} ${cur}.`, seen: { qty, unit_price: unit, amount, computed: round2(qty * unit) } });
    const pct = n(l.vat_percent);
    if (l.government_fee) {
      out.push({ rule: 'SUP.line.government_fee', subject, severity: tax > 0 ? 'high' : 'info', title: `Line ${l.line_no}: a government fee is passed through without VAT`, detail: tax > 0 ? `“${l.description}” is a government fee, a disbursement at cost: it carries no VAT, but the line has ${tax} ${cur} of tax.` : `“${l.description}” is a government fee: it is passed on at the price paid, with no VAT and no margin.`, seen: { tax_amount: tax } });
    } else if (pct != null && !cents(round2(amount * pct / 100), tax)) {
      out.push({ rule: 'SUP.line.vat', subject, severity: 'high', title: `Line ${l.line_no}: the VAT is not ${pct}% of the amount`, detail: `${pct}% of ${amount} is ${round2(amount * pct / 100)} ${cur}, but the line has ${tax} ${cur} of VAT.`, seen: { vat_percent: pct, amount, tax_amount: tax, computed: round2(amount * pct / 100) } });
    }
  }
  // ── the invoice's own totals
  const sumAmount = round2(lines.reduce((a, l) => a + Number(l.amount), 0)), sumTax = round2(lines.reduce((a, l) => a + Number(l.tax_amount ?? 0), 0)), computed = round2(sumAmount + sumTax);
  const stated = n(inv.stated_total), statedVat = n(inv.stated_vat);
  if (stated != null && !cents(stated, computed)) out.push({ rule: 'SUP.total.amount', severity: 'high', title: 'The invoice total is not the sum of its lines', detail: `The invoice says ${stated} ${cur}; its lines add up to ${computed} ${cur} (${sumAmount} + ${sumTax} VAT).`, seen: { stated_total: stated, computed } });
  if (statedVat != null && !cents(statedVat, sumTax)) out.push({ rule: 'SUP.total.vat', severity: 'high', title: 'The VAT total is not the sum of the lines’ VAT', detail: `The invoice says ${statedVat} ${cur} of VAT; its lines carry ${sumTax} ${cur}.`, seen: { stated_vat: statedVat, computed: sumTax } });
  // ── the same "per shipment" basis, different quantities
  const perShipment = lines.filter((l) => l.basis && BASIS_SHIPMENT.test(l.basis) && n(l.qty) != null);
  const qtys = [...new Set(perShipment.map((l) => Number(l.qty)))];
  if (qtys.length > 1) out.push({ rule: 'SUP.basis.quantity', severity: 'medium', title: 'Lines on the same “per shipment” basis have different quantities', detail: `Lines ${perShipment.map((l) => `${l.line_no} (${Number(l.qty)})`).join(', ')} are all charged per shipment but count it differently. Ask the supplier which is right.`, seen: { quantities: qtys } });
  // ── the VAT number against the format its country's profile gives
  let country = inv.seller_country?.trim().toUpperCase() ?? null;
  let qr = null as ReturnType<typeof decodeZatcaQr> | null;
  if (inv.qr_payload) {
    try { qr = decodeZatcaQr(inv.qr_payload); if (!country) country = ZATCA_COUNTRY; } catch (e) { out.push({ rule: 'SUP.qr.unreadable', severity: 'high', title: 'The QR code on the invoice cannot be read', detail: `${(e as ZatcaQrError).message} The invoice is checked on what is printed only.` }); }
  }
  if (inv.seller_vat_no && !country) out.push({ rule: 'SUP.vat_number.unchecked', severity: 'info', title: 'The supplier’s VAT number was not checked', detail: 'The supplier’s country is not known, so its VAT number has no format to be checked against. Give the supplier’s country with the invoice.', seen: { vat_no: inv.seller_vat_no.trim() } });
  if (inv.seller_vat_no && country) {
    const f = (await tx.query(`SELECT fields FROM country_profile_version WHERE country = $1 AND region = '' ORDER BY version DESC LIMIT 1`, [country])).rows[0]?.fields as Record<string, { value?: unknown }> | undefined;
    const pattern = typeof f?.vat_number_pattern?.value === 'string' ? (f.vat_number_pattern.value as string) : null;
    let bad = false;
    if (pattern) { try { bad = !new RegExp(pattern).test(inv.seller_vat_no.trim()); } catch { out.push({ rule: 'SUP.vat_number.pattern', severity: 'medium', title: `The VAT number format in the ${country} profile is not a valid pattern`, detail: `“${pattern}” cannot be read as a pattern, so the VAT number was not checked. Correct it in Settings > Countries.` }); } }
    if (!pattern) out.push({ rule: 'SUP.vat_number.unchecked', severity: 'info', title: `The supplier’s VAT number was not checked: ${country} has no format`, detail: `The ${country} profile has no VAT number format, so “${inv.seller_vat_no.trim()}” is not checked. Add one in Settings > Countries.`, seen: { vat_no: inv.seller_vat_no.trim() } });
    if (!pattern) out.push({ rule: 'SUP.vat_number.unchecked', severity: 'info', title: `The supplier’s VAT number was not checked: ${country} has no format`, detail: `The ${country} profile has no VAT number format, so “${inv.seller_vat_no.trim()}” is not checked. Add one in Settings > Countries.`, seen: { vat_no: inv.seller_vat_no.trim() } });
    if (pattern && bad) out.push({ rule: 'SUP.vat_number.format', severity: 'high', title: `The supplier’s VAT number is not in the format of ${country}`, detail: `“${inv.seller_vat_no.trim()}” does not match what the ${country} profile gives (${pattern}).`, seen: { vat_no: inv.seller_vat_no.trim(), pattern } });
  }
  // ── the e-invoice QR against what was read
  if (qr) {
    const diffs: Array<[string, string, string]> = [];
    if (qr.seller && !(flat(qr.seller) === flat(inv.supplier_name) || flat(qr.seller).includes(flat(inv.supplier_name)) || flat(inv.supplier_name).includes(flat(qr.seller)))) diffs.push(['seller', qr.seller, inv.supplier_name]);
    if (qr.vatNo && inv.seller_vat_no && digits(qr.vatNo) !== digits(inv.seller_vat_no)) diffs.push(['VAT number', qr.vatNo, inv.seller_vat_no]);
    if (qr.total != null && !cents(qr.total, stated ?? computed)) diffs.push(['total', String(qr.total), String(stated ?? computed)]);
    if (qr.vat != null && !cents(qr.vat, statedVat ?? sumTax)) diffs.push(['VAT', String(qr.vat), String(statedVat ?? sumTax)]);
    const day = qr.timestamp && /^\d{4}-\d{2}-\d{2}/.test(qr.timestamp) ? qr.timestamp.slice(0, 10) : null;
    const invDay = inv.invoice_date ? `${inv.invoice_date.getFullYear()}-${String(inv.invoice_date.getMonth() + 1).padStart(2, '0')}-${String(inv.invoice_date.getDate()).padStart(2, '0')}` : null;
    if (day && invDay && day !== invDay) diffs.push(['date', day, invDay]);
    for (const [what, inQr, printed] of diffs) out.push({ rule: `SUP.qr.${what.toLowerCase().replace(/[^a-z]+/g, '_')}`, severity: 'high', title: `The QR code and the invoice disagree on the ${what}`, detail: `The QR code says “${inQr}”; the invoice as read says “${printed}”. One of them is wrong: ask the supplier.`, seen: { qr: inQr, printed } });
  }
  // ── bank details: stored once for the supplier, never changed by an invoice
  const key = inv.supplier_key ?? supplierKeyOf(inv.supplier_name);
  if (inv.bank && (inv.bank.iban || inv.bank.account)) {
    const stored = (await tx.query(`SELECT holder, iban, account, bank, swift, confirmed_by, confirmed_at FROM supplier_bank WHERE supplier_key = $1`, [key])).rows[0] as { iban: string | null; account: string | null; confirmed_by: string } | undefined;
    const same = (a: string | null | undefined, b: string | null | undefined) => flat(a) === flat(b);
    if (!stored) out.push({ rule: 'SUP.bank.new', severity: 'info', title: 'No bank details are on file for this supplier', detail: 'The details on this invoice are not stored. An Owner or Finance confirms them once, and every later invoice is checked against them.', seen: { iban: inv.bank.iban ?? null, account: inv.bank.account ?? null } });
    else if (!(same(stored.iban, inv.bank.iban) && same(stored.account, inv.bank.account))) out.push({ rule: 'SUP.bank.changed', severity: 'critical', title: 'The bank details are not the ones on file for this supplier', detail: `On file (confirmed by ${stored.confirmed_by}): ${stored.iban || stored.account || 'none'}. On this invoice: ${inv.bank.iban || inv.bank.account}. Do not pay to the new details until the supplier has confirmed them by a call to a number you already hold.`, seen: { on_file: stored.iban ?? stored.account, on_invoice: inv.bank.iban ?? inv.bank.account } });
  }
  // ── a cost that arrived after the customer was invoiced
  if (inv.job_id) {
    const billed = (await tx.query(`SELECT invoice_no, status, issued_at FROM customer_invoice WHERE job_id = $1 AND status IN ('issued', 'paid') AND NOT supplementary AND issued_at IS NOT NULL AND issued_at <= $2 ORDER BY issued_at DESC LIMIT 1`, [inv.job_id, inv.created_at])).rows[0];
    if (billed) out.push({ rule: 'SUP.cost_not_billed', severity: 'high', title: `Cost not billed: ${cur} ${computed}`, detail: `The customer was invoiced (${billed.invoice_no}, ${billed.status}) before this ${inv.supplier_name} invoice arrived. ${cur} ${computed} of cost is not on the customer's invoice.`, seen: { invoice_no: billed.invoice_no, amount: computed, currency: cur } });
  }
  return out;
}

/** Works the findings out and stores them: new ones are added, the ones that no longer apply go, and a finding a person has decided keeps its decision. Returns the open ones. */
export async function refreshFindings(tx: Tx, actor: string, invoiceId: string): Promise<Finding[]> {
  const found = await invoiceFindings(tx, invoiceId);
  const keep = new Set(found.map((f) => `${f.rule}|${f.subject ?? ''}`));
  for (const r of (await tx.query(`SELECT id, rule_id, subject_key, decision FROM purchase_invoice_finding WHERE invoice_id = $1`, [invoiceId])).rows) if (!keep.has(`${r.rule_id}|${r.subject_key}`) && !r.decision) await tx.query(`DELETE FROM purchase_invoice_finding WHERE id = $1`, [r.id]);
  for (const f of found) await tx.query(
    `INSERT INTO purchase_invoice_finding (tenant_id, invoice_id, rule_id, subject_key, severity, title, detail, seen) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (invoice_id, rule_id, subject_key) DO UPDATE SET severity = EXCLUDED.severity, title = EXCLUDED.title, detail = EXCLUDED.detail, seen = EXCLUDED.seen WHERE purchase_invoice_finding.decision IS NULL`,
    [invoiceId, f.rule, f.subject ?? '', f.severity, f.title, f.detail, JSON.stringify(f.seen ?? {})]);
  const open = found.filter((f) => ['critical', 'high'].includes(f.severity));
  if (open.length) await audit(tx, { actor, action: 'purchase_invoice.findings', entity: 'purchase_invoice', entityId: invoiceId, data: { rules: open.map((f) => f.rule) } });
  return found;
}

export async function findingsOf(tx: Tx, invoiceId: string) {
  return (await tx.query(`SELECT id, rule_id, subject_key, severity, title, detail, seen, decision, decision_reason, decided_by, decided_at FROM purchase_invoice_finding WHERE invoice_id = $1 ORDER BY CASE severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END, rule_id, subject_key`, [invoiceId])).rows;
}

/** A person decides a finding: accepted as it is, or overridden with a reason. A critical one is decided by an Owner or Finance only. */
export async function decideFinding(tx: Tx, actor: { label: string; role: string }, invoiceId: string, findingId: string, decision: 'accepted' | 'overridden', reason: string): Promise<void> {
  const f = (await tx.query(`SELECT id, severity, decision, rule_id FROM purchase_invoice_finding WHERE id = $1 AND invoice_id = $2 FOR UPDATE`, [findingId, invoiceId])).rows[0] as { id: string; severity: Sev; decision: string | null; rule_id: string } | undefined;
  if (!f) throw new WorkflowError('not_found', 'Not found.');
  if (f.decision) throw new WorkflowError('conflict', 'This finding is already decided.');
  if (f.severity === 'critical' && !['owner', 'finance'].includes(actor.role)) throw new WorkflowError('forbidden', 'A critical finding is decided by an Owner or Finance.');
  if (decision === 'overridden' && reason.trim().length < 3) throw new WorkflowError('invalid', 'An override needs a reason.');
  await tx.query(`UPDATE purchase_invoice_finding SET decision = $2, decision_reason = $3, decided_by = $4, decided_at = now() WHERE id = $1`, [findingId, decision, reason.trim().slice(0, 500) || null, actor.label]);
  await audit(tx, { actor: actor.label, action: 'purchase_invoice.finding_decided', entity: 'purchase_invoice', entityId: invoiceId, data: { rule: f.rule_id, decision, reason: reason.trim() || null } });
}

/** Posting stops while a critical finding has no decision. */
export async function assertNoOpenCritical(tx: Tx, invoiceId: string): Promise<void> {
  const open = (await tx.query(`SELECT rule_id FROM purchase_invoice_finding WHERE invoice_id = $1 AND severity = 'critical' AND decision IS NULL`, [invoiceId])).rows;
  if (open.length) throw new WorkflowError('conflict', `${open.length} critical finding${open.length === 1 ? '' : 's'} (${open.map((r) => r.rule_id).join(', ')}) must be decided by an Owner or Finance before this invoice is posted.`);
}

// ── bank details, stored once
export interface Bank { holder?: string | null; iban?: string | null; account?: string | null; bank?: string | null; swift?: string | null }
export async function getSupplierBank(tx: Tx, supplierName: string) {
  return (await tx.query(`SELECT supplier_name, holder, iban, account, bank, swift, confirmed_by, confirmed_at FROM supplier_bank WHERE supplier_key = $1`, [supplierKeyOf(supplierName)])).rows[0] ?? null;
}
/** An Owner or Finance enters or confirms the supplier's bank details. The only way they change: an invoice never does it. */
export async function confirmSupplierBank(tx: Tx, actor: { label: string; role: string }, supplierName: string, b: Bank): Promise<void> {
  if (!['owner', 'finance'].includes(actor.role)) throw new WorkflowError('forbidden', 'Only an Owner or Finance confirms a supplier’s bank details.');
  if (!(b.iban?.trim() || b.account?.trim())) throw new WorkflowError('invalid', 'Give an IBAN or an account number.');
  if (b.iban?.trim() && !/^[A-Za-z]{2}\d{2}[A-Za-z0-9]{10,30}$/.test(b.iban.replace(/\s+/g, ''))) throw new WorkflowError('invalid', 'An IBAN is two letters, two digits and the account number, without spaces.');
  const key = supplierKeyOf(supplierName);
  const was = await getSupplierBank(tx, supplierName);
  await tx.query(
    `INSERT INTO supplier_bank (tenant_id, supplier_key, supplier_name, holder, iban, account, bank, swift, confirmed_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (tenant_id, supplier_key) DO UPDATE SET holder = EXCLUDED.holder, iban = EXCLUDED.iban, account = EXCLUDED.account, bank = EXCLUDED.bank, swift = EXCLUDED.swift, confirmed_by = EXCLUDED.confirmed_by, confirmed_at = now()`,
    [key, supplierName.trim(), b.holder?.trim() || null, b.iban?.replace(/\s+/g, '').toUpperCase() || null, b.account?.trim() || null, b.bank?.trim() || null, b.swift?.trim() || null, actor.label]);
  await audit(tx, { actor: actor.label, action: 'supplier.bank_confirmed', entity: 'supplier', entityId: null, data: { supplier: supplierName.trim(), changed: !!was, from: was?.iban ?? was?.account ?? null, to: b.iban ?? b.account ?? null } });
  // an invoice already waiting on those details is looked at again
  for (const r of (await tx.query(`SELECT id FROM purchase_invoice WHERE supplier_key = $1 AND status <> 'posted'`, [key])).rows) await refreshFindings(tx, actor.label, r.id);
}

// ── the supplier's own job number, kept on our job
const norm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
export async function jobsBySupplierRef(tx: Tx, supplierName: string, ref: string): Promise<string[]> {
  return (await tx.query(`SELECT job_id FROM job_supplier_ref WHERE supplier_key = $1 AND ref_norm = $2`, [supplierKeyOf(supplierName), norm(ref)])).rows.map((r) => r.job_id as string);
}
export async function rememberSupplierRef(tx: Tx, jobId: string, supplierName: string, ref: string, invoiceId: string): Promise<void> {
  const r = await tx.query(`INSERT INTO job_supplier_ref (tenant_id, supplier_key, ref_norm, ref, job_id, source_invoice_id) VALUES (app_current_tenant(), $1, $2, $3, $4, $5) ON CONFLICT (tenant_id, supplier_key, ref_norm) DO NOTHING`, [supplierKeyOf(supplierName), norm(ref), ref.trim(), jobId, invoiceId]);
  if (r.rowCount) await addEvent(tx, jobId, { department: 'accounts', kind: 'accounts.supplier_ref', actor: 'service:supplier-invoices', summary: `${supplierName}'s own number for this job: ${ref.trim()}` });
}
export async function supplierRefsOf(tx: Tx, jobId: string) {
  return (await tx.query(`SELECT supplier_key, ref, created_at FROM job_supplier_ref WHERE job_id = $1 ORDER BY created_at`, [jobId])).rows;
}

// ── an invoice that matches no job: a task, and a request to the supplier (a draft a person sends)
export async function requestFromSupplier(tx: Tx, actor: string, invoiceId: string): Promise<string | null> {
  const inv = (await tx.query(`SELECT i.id, i.supplier_name, i.invoice_no, i.match_status, i.job_id, i.partner_id, p.emails FROM purchase_invoice i LEFT JOIN freight_partner p ON p.id = i.partner_id WHERE i.id = $1`, [invoiceId])).rows[0];
  if (!inv || inv.job_id || inv.match_status === 'matched') return null;
  const open = (await tx.query(`SELECT id FROM supplier_request_draft WHERE invoice_id = $1 AND status = 'draft'`, [invoiceId])).rows[0];
  if (open) return open.id as string;
  const subject = `Your invoice ${inv.invoice_no}: which shipment is it for?`;
  const body = `Dear ${inv.supplier_name} team,\n\nWe received your invoice ${inv.invoice_no} but cannot tell which shipment it is for. Please send us the bill of lading number or the customs declaration number (and the container number, if you have it) it relates to, so we can match it and process it.\n\nThank you.`;
  const id = (await tx.query(`INSERT INTO supplier_request_draft (tenant_id, invoice_id, to_addrs, subject, body, created_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5) RETURNING id`, [invoiceId, (inv.emails as string[] | null) ?? [], subject, body, actor])).rows[0].id as string;
  const title = `${inv.supplier_name} invoice ${inv.invoice_no} matches no job`;
  for (const u of (await tx.query(`SELECT id FROM app_user WHERE status = 'active' AND (department = 'accounts' OR role IN ('owner', 'manager', 'finance'))`)).rows) {
    if ((await tx.query(`SELECT 1 FROM user_task WHERE user_id = $1 AND link = $2 AND title = $3 AND status = 'open'`, [u.id, `/invoices/${invoiceId}`, title])).rows[0]) continue;
    await tx.query(`INSERT INTO user_task (tenant_id, user_id, title, detail, link, created_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5)`, [u.id, title, 'No job has its references. Assign it to a job, or send the supplier the request MARSA drafted for the bill of lading or declaration number.', `/invoices/${invoiceId}`, 'service:supplier-invoices']);
    await alertTask(tx, u.id, title, `/invoices/${invoiceId}`);
  }
  await audit(tx, { actor, action: 'purchase_invoice.supplier_request_drafted', entity: 'purchase_invoice', entityId: invoiceId, data: { draft: id } });
  return id;
}
/** A person sends the request themselves (MARSA sends nothing to a supplier: there is no job conversation to thread it on) and records that it went. */
export async function markRequestSent(tx: Tx, actor: string, invoiceId: string): Promise<void> {
  const r = await tx.query(`UPDATE supplier_request_draft SET status = 'sent', sent_by = $2, sent_at = now() WHERE invoice_id = $1 AND status = 'draft' RETURNING id`, [invoiceId, actor]);
  if (!r.rowCount) throw new WorkflowError('conflict', 'There is no request waiting.');
  await audit(tx, { actor, action: 'purchase_invoice.supplier_request_sent', entity: 'purchase_invoice', entityId: invoiceId, data: {} });
}

// ── a cost found after the customer was invoiced
/**
 * With Accounts: the cost goes on the job as a receivable charge at cost (no margin is invented) and a SUPPLEMENTARY customer invoice is drafted for it, beside the first. Without Accounts: it goes to the
 * company's TMS as a charge line, waiting for a person's approval. Called by a person.
 */
export async function billLateCost(tx: Tx, actor: { label: string }, invoiceId: string, now = new Date()): Promise<{ via: 'supplementary_invoice' | 'tms'; amount: number; currency: string; invoiceNo?: string; queued?: number }> {
  const inv = (await tx.query(`SELECT i.*, j.customer_name, j.customer_email, j.reference AS job_reference FROM purchase_invoice i JOIN job j ON j.id = i.job_id WHERE i.id = $1`, [invoiceId])).rows[0];
  if (!inv?.job_id) throw new WorkflowError('conflict', 'The invoice is not matched to a job.');
  const f = (await tx.query(`SELECT id FROM purchase_invoice_finding WHERE invoice_id = $1 AND rule_id = 'SUP.cost_not_billed'`, [invoiceId])).rows[0];
  if (!f) throw new WorkflowError('conflict', 'This invoice was not found to arrive after the customer was invoiced.');
  const lines = (await tx.query(`SELECT description, amount, tax_amount FROM purchase_invoice_line WHERE invoice_id = $1 ORDER BY line_no`, [invoiceId])).rows;
  const currency = String(inv.currency).trim();
  const amount = round2(lines.reduce((a, l) => a + Number(l.amount) + Number(l.tax_amount ?? 0), 0));
  if (!(amount > 0)) throw new WorkflowError('conflict', 'There is no cost to bill.');
  const done = (await tx.query(`SELECT invoice_no FROM customer_invoice WHERE source_purchase_invoice = $1 AND status <> 'void'`, [invoiceId])).rows[0];
  if (done) throw new WorkflowError('conflict', `Supplementary invoice ${done.invoice_no} already exists for this cost.`);
  if (await dbEntitlements(tx).has('accounts')) {
    const y = now.getUTCFullYear();
    const seq = (await tx.query(`INSERT INTO tenant_counter (tenant_id, name, value) VALUES (app_current_tenant(), $1, 1) ON CONFLICT (tenant_id, name) DO UPDATE SET value = tenant_counter.value + 1 RETURNING value`, [`invoice:${y}`])).rows[0].value as number;
    const invoiceNo = `INV-${y}-${String(seq).padStart(4, '0')}-S`;
    const label = `${inv.supplier_name} invoice ${inv.invoice_no}: cost at the price paid`;
    await addCharge(tx, inv.job_id, { kind: 'handling', direction: 'receivable', description: label, counterparty: inv.customer_name, amount, currency, dept: 'accounts', sourceRef: `late_cost:${invoiceId}`, by: actor.label });
    const invLines = [{ charge_id: (await tx.query(`SELECT id FROM job_charge WHERE job_id = $1 AND source_ref = $2`, [inv.job_id, `late_cost:${invoiceId}`])).rows[0]?.id as string, description: label, amount, currency, rate: 1, converted: amount }];
    const body = `Dear ${inv.customer_name ?? 'customer'},\n\nA cost on shipment ${inv.job_reference} reached us after our invoice: ${label}, ${currency} ${amount}, passed on at the price we paid. Supplementary invoice ${invoiceNo} follows.\n\nThank you.`;
    const mid = (await tx.query(`INSERT INTO job_message (tenant_id, job_id, kind, to_addrs, subject, body, created_by) VALUES (app_current_tenant(), $1, 'invoice', $2, $3, $4, $5) RETURNING id`, [inv.job_id, inv.customer_email ? [inv.customer_email] : [], `[${inv.job_reference}] Supplementary invoice ${invoiceNo}`, body, actor.label])).rows[0].id as string;
    await tx.query(`INSERT INTO customer_invoice (tenant_id, job_id, invoice_no, currency, lines, total, message_id, supplementary, source_purchase_invoice) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, true, $7)`, [inv.job_id, invoiceNo, currency, JSON.stringify(invLines), amount, mid, invoiceId]);
    await addEvent(tx, inv.job_id, { department: 'accounts', kind: 'accounts.supplementary_drafted', actor: actor.label, summary: `Supplementary invoice ${invoiceNo} drafted for a cost that arrived after the customer was invoiced: ${currency} ${amount}.` });
    await audit(tx, { actor: actor.label, action: 'invoice.supplementary_drafted', entity: 'job', entityId: inv.job_id, data: { invoice_no: invoiceNo, amount, purchase_invoice: invoiceId } });
    return { via: 'supplementary_invoice', amount, currency, invoiceNo };
  }
  // Without Accounts the charge lines of a job come from the modules that pay costs for it (Customs for the fees at the border, Transport for the truck): the cost goes through whichever of them the company has.
  const e = dbEntitlements(tx);
  const producer = (await e.has('customs')) ? 'customs' : (await e.has('transport')) ? 'transport' : null;
  if (!producer) throw new WorkflowError('conflict', 'This company has no module that sends charges to a TMS, so the cost cannot be sent there: record it in your TMS by hand.');
  const queued = await pushToConnections(tx, { jobId: inv.job_id, group: 'charges', producedBy: producer, actor: actor.label, payload: { charge_lines: [{ kind: 'cost_not_billed', description: `${inv.supplier_name} invoice ${inv.invoice_no}`, amount, currency, pass_through: true }], supplier_invoice_no: inv.invoice_no } });
  await addEvent(tx, inv.job_id, { department: 'accounts', kind: 'accounts.late_cost_pushed', actor: actor.label, summary: `A cost that arrived after the customer was invoiced (${currency} ${amount}) waits for approval to go to your TMS.` });
  return { via: 'tms', amount, currency, queued };
}

