import { createHash } from 'node:crypto';
import type { Tx } from '@marsa/db';
import { audit, customerKey, decodeZatcaQr, dbEntitlements, ZATCA_COUNTRY, ZatcaQrError } from '@marsa/kernel';
import { addCharge } from '../charges.ts';
import { addEvent, WorkflowError } from '../jobs.ts';
import { alertTask } from './notices.ts';
import { composeFromTemplates } from '../email-templates/engine.ts';
import { emptyFieldLabel } from '../email-templates/render.ts';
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
  return (await tx.query(`SELECT supplier_name, holder, iban, account, bank, swift, confirmed_by, confirmed_at, confirm_reason FROM supplier_bank WHERE supplier_key = $1`, [supplierKeyOf(supplierName)])).rows[0] ?? null;
}
const sameBank = (a: Bank | null | undefined, b: Bank | null | undefined) => {
  const n = (x?: string | null) => (x ?? '').replace(/\s+/g, '').toUpperCase();
  return !!a && !!b && n(a.iban) === n(b.iban) && n(a.account) === n(b.account) && n(a.holder) === n(b.holder) && n(a.bank) === n(b.bank) && n(a.swift) === n(b.swift);
};
/**
 * An Owner or Finance enters or confirms the supplier's bank details. The only way they change: an invoice never does it. The first time needs no reason; replacing details that were confirmed
 * before needs one (what changed and why: a call-back, a letter), and it is kept with the record and in the audit log with the old and the new details.
 */
export async function confirmSupplierBank(tx: Tx, actor: { label: string; role: string }, supplierName: string, b: Bank, reason?: string | null): Promise<void> {
  if (!['owner', 'finance'].includes(actor.role)) throw new WorkflowError('forbidden', 'Only an Owner or Finance confirms a supplier’s bank details.');
  if (!(b.iban?.trim() || b.account?.trim())) throw new WorkflowError('invalid', 'Give an IBAN or an account number.');
  if (b.iban?.trim() && !/^[A-Za-z]{2}\d{2}[A-Za-z0-9]{10,30}$/.test(b.iban.replace(/\s+/g, ''))) throw new WorkflowError('invalid', 'An IBAN is two letters, two digits and the account number, without spaces.');
  const key = supplierKeyOf(supplierName);
  const was = await getSupplierBank(tx, supplierName);
  const changed = !!was && !sameBank(was, b);
  const why = reason?.trim() || null;
  if (changed && (!why || why.length < 5)) throw new WorkflowError('invalid', 'Say why these new details replace the confirmed ones (for example: confirmed by phone with the supplier).');
  await tx.query(
    `INSERT INTO supplier_bank (tenant_id, supplier_key, supplier_name, holder, iban, account, bank, swift, confirmed_by, confirm_reason) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9)
     ON CONFLICT (tenant_id, supplier_key) DO UPDATE SET holder = EXCLUDED.holder, iban = EXCLUDED.iban, account = EXCLUDED.account, bank = EXCLUDED.bank, swift = EXCLUDED.swift, confirmed_by = EXCLUDED.confirmed_by, confirm_reason = EXCLUDED.confirm_reason, confirmed_at = now()`,
    [key, supplierName.trim(), b.holder?.trim() || null, b.iban?.replace(/\s+/g, '').toUpperCase() || null, b.account?.trim() || null, b.bank?.trim() || null, b.swift?.trim() || null, actor.label, why]);
  await audit(tx, { actor: actor.label, action: changed ? 'supplier.bank_changed' : 'supplier.bank_confirmed', entity: 'supplier', entityId: null,
    data: { supplier: supplierName.trim(), reason: why, from: was ? { holder: was.holder, iban: was.iban, account: was.account, bank: was.bank, swift: was.swift } : null, to: { holder: b.holder ?? null, iban: b.iban?.replace(/\s+/g, '').toUpperCase() ?? null, account: b.account ?? null, bank: b.bank ?? null, swift: b.swift ?? null } } });
  // an invoice already waiting on those details is looked at again
  for (const r of (await tx.query(`SELECT id FROM purchase_invoice WHERE supplier_key = $1 AND status <> 'posted'`, [key])).rows) await refreshFindings(tx, actor.label, r.id);
}
/** "Confirm new details": the details printed on THIS invoice become the confirmed record, by an Owner or Finance, with a reason. */
export async function confirmBankFromInvoice(tx: Tx, actor: { label: string; role: string }, invoiceId: string, reason: string): Promise<void> {
  const inv = (await tx.query(`SELECT supplier_name, bank FROM purchase_invoice WHERE id = $1`, [invoiceId])).rows[0];
  if (!inv) throw new WorkflowError('not_found', 'Not found.');
  if (!inv.bank) throw new WorkflowError('conflict', 'This invoice carries no bank details.');
  await confirmSupplierBank(tx, actor, inv.supplier_name, inv.bank as Bank, reason);
}
export async function listSuppliers(tx: Tx) {
  return (await tx.query(
    `WITH s AS (SELECT supplier_key, max(supplier_name) AS name FROM (SELECT supplier_key, supplier_name FROM purchase_invoice WHERE supplier_key IS NOT NULL UNION ALL SELECT supplier_key, supplier_name FROM supplier_bank UNION ALL SELECT supplier_key, supplier_name FROM supplier_contact) x GROUP BY supplier_key)
     SELECT s.supplier_key, s.name, b.holder, b.iban, b.account, b.bank, b.swift, b.confirmed_by, b.confirmed_at, b.confirm_reason,
            (SELECT count(*)::int FROM purchase_invoice i WHERE i.supplier_key = s.supplier_key) AS invoices,
            (SELECT count(*)::int FROM purchase_invoice i WHERE i.supplier_key = s.supplier_key AND i.bank IS NOT NULL AND i.status <> 'posted') AS open_with_bank,
            COALESCE((SELECT json_agg(json_build_object('id', c.id, 'name', c.name, 'email', c.email) ORDER BY c.created_at) FROM supplier_contact c WHERE c.supplier_key = s.supplier_key), '[]'::json) AS contacts
       FROM s LEFT JOIN supplier_bank b ON b.supplier_key = s.supplier_key ORDER BY s.name`)).rows;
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

// ── an invoice that matches no job: a task, and a request to the supplier (a draft; a person approves and sends it like any other message)
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
export interface SupplierContact { id: string | null; name: string | null; email: string; source: 'saved' | 'partner' }

/** The people at a supplier that someone saved: the supplier's own contacts, and the emails on the freight partner an invoice is linked to. Never an address from an incoming mail. */
export async function savedContacts(tx: Tx, supplierName: string, partnerId: string | null = null): Promise<SupplierContact[]> {
  const own = (await tx.query(`SELECT id, name, email FROM supplier_contact WHERE supplier_key = $1 ORDER BY created_at`, [supplierKeyOf(supplierName)])).rows.map((r) => ({ id: r.id as string, name: r.name as string | null, email: String(r.email).toLowerCase(), source: 'saved' as const }));
  const partner = partnerId ? ((await tx.query(`SELECT emails FROM freight_partner WHERE id = $1`, [partnerId])).rows[0]?.emails as string[] | null) ?? [] : [];
  const seen = new Set(own.map((c) => c.email));
  return [...own, ...partner.map((e) => String(e).toLowerCase()).filter((e) => EMAIL.test(e) && !seen.has(e)).map((email) => ({ id: null, name: null, email, source: 'partner' as const }))];
}
export async function addSupplierContact(tx: Tx, actor: string, supplierName: string, c: { name?: string | null; email: string }): Promise<void> {
  const email = c.email.trim().toLowerCase();
  const bad = c.email.trim();
  if (!EMAIL.test(email)) throw new WorkflowError('invalid', `“${bad}” is not an email address.`);
  if (supplierName.trim().length < 2) throw new WorkflowError('invalid', 'Say which supplier this person works for.');
  await tx.query(`INSERT INTO supplier_contact (tenant_id, supplier_key, supplier_name, name, email, created_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5) ON CONFLICT (tenant_id, supplier_key, email) DO UPDATE SET name = COALESCE(EXCLUDED.name, supplier_contact.name)`, [supplierKeyOf(supplierName), supplierName.trim(), c.name?.trim() || null, email, actor]);
  await audit(tx, { actor, action: 'supplier.contact_added', entity: 'supplier', entityId: null, data: { supplier: supplierName.trim(), email } });
  // a request waiting for somebody to ask: with one contact it has its recipient now
  for (const r of (await tx.query(`SELECT d.invoice_id FROM supplier_request_draft d JOIN purchase_invoice i ON i.id = d.invoice_id WHERE d.status = 'draft' AND cardinality(d.to_addrs) = 0 AND i.supplier_key = $1`, [supplierKeyOf(supplierName)])).rows) await defaultRecipient(tx, r.invoice_id);
}
export async function removeSupplierContact(tx: Tx, actor: string, id: string): Promise<void> {
  const r = await tx.query(`DELETE FROM supplier_contact WHERE id = $1 RETURNING supplier_name, email`, [id]);
  if (!r.rowCount) throw new WorkflowError('not_found', 'Not found.');
  await audit(tx, { actor, action: 'supplier.contact_removed', entity: 'supplier', entityId: null, data: { supplier: r.rows[0].supplier_name, email: r.rows[0].email } });
}

/** With exactly one saved contact the request is addressed to that person; with none or several, a person chooses (or adds one). */
async function defaultRecipient(tx: Tx, invoiceId: string): Promise<void> {
  const inv = (await tx.query(`SELECT supplier_name, partner_id FROM purchase_invoice WHERE id = $1`, [invoiceId])).rows[0];
  if (!inv) return;
  const cs = await savedContacts(tx, inv.supplier_name, inv.partner_id);
  if (cs.length === 1) await tx.query(`UPDATE supplier_request_draft SET to_addrs = $2 WHERE invoice_id = $1 AND status = 'draft' AND cardinality(to_addrs) = 0`, [invoiceId, [cs[0]!.email]]);
}

export async function requestFromSupplier(tx: Tx, actor: string, invoiceId: string): Promise<string | null> {
  const inv = (await tx.query(`SELECT i.id, i.supplier_name, i.invoice_no, i.match_status, i.job_id, i.partner_id FROM purchase_invoice i WHERE i.id = $1`, [invoiceId])).rows[0];
  if (!inv || inv.job_id || inv.match_status === 'matched') return null;
  const open = (await tx.query(`SELECT id FROM supplier_request_draft WHERE invoice_id = $1 AND status IN ('draft', 'sending', 'failed')`, [invoiceId])).rows[0];
  if (open) return open.id as string;
  const wording = (supplier: string, invoiceNo: string) => ({
    subject: `Your invoice ${invoiceNo}: which shipment is it for?`,
    body: `Dear ${supplier} team,\n\nWe received your invoice ${invoiceNo} but cannot tell which shipment it is for. Please send us the bill of lading number or the customs declaration number (and the container number, if you have it) it relates to, and we will match and process it.\n\nThank you.`,
  });
  // The words: the company's template, else the code's own wording (supplierRequestMessage). It is drafted by the system, so no person's own template applies to it.
  const msg = await composeFromTemplates(tx, { kind: 'supplier_request', lang: 'en', userId: null, fallback: { en: () => wording(inv.supplier_name, inv.invoice_no) }, vars: () => ({ supplier_name: inv.supplier_name, partner_name: inv.supplier_name, invoice_number: inv.invoice_no, company_name: null }) });
  const id = (await tx.query(`INSERT INTO supplier_request_draft (tenant_id, invoice_id, to_addrs, subject, body, created_by, template, blocked_fields) VALUES (app_current_tenant(), $1, '{}', $2, $3, $4, $5, $6) RETURNING id`, [invoiceId, msg.subject, msg.body, actor, JSON.stringify(msg.used), msg.empty])).rows[0].id as string;
  await defaultRecipient(tx, invoiceId);
  const contacts = await savedContacts(tx, inv.supplier_name, inv.partner_id);
  const title = contacts.length === 0 ? `${inv.supplier_name} invoice ${inv.invoice_no} matches no job: add a contact at ${inv.supplier_name} to ask`
    : contacts.length > 1 ? `${inv.supplier_name} invoice ${inv.invoice_no} matches no job: choose who to ask at ${inv.supplier_name}` : `${inv.supplier_name} invoice ${inv.invoice_no} matches no job`;
  const detail = contacts.length === 0 ? 'No job has its references, and nobody is saved as a contact for this supplier: add one on the invoice, then read the request MARSA drafted and send it. MARSA never takes an address from an incoming mail.'
    : contacts.length > 1 ? 'No job has its references. Choose which saved contact the request goes to, read it, then send it. Or assign the invoice to a job.' : 'No job has its references. Assign it to a job, or read the request MARSA drafted for the supplier and send it.';
  for (const u of (await tx.query(`SELECT id FROM app_user WHERE status = 'active' AND (department = 'accounts' OR role IN ('owner', 'manager', 'finance'))`)).rows) {
    if ((await tx.query(`SELECT 1 FROM user_task WHERE user_id = $1 AND link = $2 AND title = $3 AND status = 'open'`, [u.id, `/invoices/${invoiceId}`, title])).rows[0]) continue;
    await tx.query(`INSERT INTO user_task (tenant_id, user_id, title, detail, link, created_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5)`, [u.id, title, detail, `/invoices/${invoiceId}`, actor]);
    await alertTask(tx, u.id, title, `/invoices/${invoiceId}`);
  }
  await audit(tx, { actor, action: 'purchase_invoice.supplier_request_drafted', entity: 'purchase_invoice', entityId: invoiceId, data: { draft: id } });
  return id;
}

/** A person picks who the request goes to, among the supplier's SAVED contacts only (an address from anywhere else is refused). */
export async function chooseRequestRecipients(tx: Tx, actor: string, invoiceId: string, emails: string[]): Promise<void> {
  const inv = (await tx.query(`SELECT supplier_name, partner_id FROM purchase_invoice WHERE id = $1`, [invoiceId])).rows[0];
  if (!inv) throw new WorkflowError('not_found', 'Not found.');
  const saved = new Set((await savedContacts(tx, inv.supplier_name, inv.partner_id)).map((c) => c.email));
  const picked = [...new Set(emails.map((e) => e.trim().toLowerCase()))];
  if (!picked.length) throw new WorkflowError('invalid', 'Choose at least one contact.');
  const bad = picked.find((e) => !saved.has(e));
  if (bad) throw new WorkflowError('invalid', `“${bad}” is not a saved contact of this supplier. Add the contact first.`);
  const r = await tx.query(`UPDATE supplier_request_draft SET to_addrs = $2 WHERE invoice_id = $1 AND status IN ('draft', 'failed') RETURNING id`, [invoiceId, picked]);
  if (!r.rowCount) throw new WorkflowError('conflict', 'There is no request waiting.');
  await audit(tx, { actor, action: 'purchase_invoice.supplier_request_addressed', entity: 'purchase_invoice', entityId: invoiceId, data: { to: picked } });
}

/** What the person saw and approves: any edit changes it, so the approval no longer applies. */
export const requestHash = (m: { to_addrs: string[]; subject: string; body: string }) => createHash('sha256').update(JSON.stringify(['supplier_request', m.to_addrs, m.subject, m.body])).digest('hex');

/** The sender's own signature goes on a request to a supplier too: the same rule as every email (see signForSend in sales/send-state.ts). Returns true when it added the signature and the person must read the request again. */
export async function signSupplierRequestForSend(tx: Tx, actor: { label: string; userId?: string | null }, invoiceId: string, contentHash: string): Promise<boolean> {
  if (!actor.userId) return false;
  const d = (await tx.query(`SELECT id, status, to_addrs, subject, body FROM supplier_request_draft WHERE invoice_id = $1 AND status IN ('draft', 'failed') FOR UPDATE`, [invoiceId])).rows[0];
  if (!d || requestHash(d) !== contentHash) return false;
  const sig = ((await tx.query(`SELECT signature FROM user_email_signature WHERE user_id = $1`, [actor.userId])).rows[0]?.signature as string | undefined)?.trim();
  if (!sig || String(d.body).trimEnd().endsWith(sig)) return false;
  await tx.query(`UPDATE supplier_request_draft SET body = $2 WHERE id = $1`, [d.id, `${String(d.body).trimEnd()}\n\n${sig}`]);
  await audit(tx, { actor: actor.label, action: 'email_template.signature_added', entity: 'supplier_request', entityId: d.id, data: {} });
  return true;
}

export async function getSupplierRequest(tx: Tx, invoiceId: string) {
  const r = (await tx.query(`SELECT id, status, to_addrs, subject, body, sent_at, replied_at, error FROM supplier_request_draft WHERE invoice_id = $1 AND status <> 'cancelled' ORDER BY created_at DESC LIMIT 1`, [invoiceId])).rows[0];
  return r ? { ...r, content_hash: requestHash(r) } : null;
}

export interface SupplierRequestToSend { id: string; invoice_id: string; delivered_to: string[]; delivered_subject: string; body: string; thread: { inReplyTo: string | null; references: string[]; threadId: string | null } }
/** A person approved this request: lock it for sending. Only a person in Accounts (or an Owner / Manager); the hash must match what they read; the recipients must be saved contacts of the supplier; the mailbox's hourly cap holds. */
export async function claimSupplierRequest(tx: Tx, actor: { label: string; role?: string; functions?: readonly string[] }, invoiceId: string, a: { contentHash: string; mailboxId: string; hourlyCap: number }): Promise<SupplierRequestToSend> {
  if (!(actor.role === 'owner' || actor.role === 'manager' || actor.role === 'finance' || actor.functions?.includes('accounts'))) throw new WorkflowError('forbidden', 'Only Accounts, a Manager or an Owner sends a request to a supplier.');
  const d = (await tx.query(`SELECT d.*, i.supplier_name, i.partner_id FROM supplier_request_draft d JOIN purchase_invoice i ON i.id = d.invoice_id WHERE d.invoice_id = $1 AND d.status IN ('draft', 'failed') FOR UPDATE OF d`, [invoiceId])).rows[0];
  if (!d) throw new WorkflowError('conflict', 'There is no request waiting.');
  if (requestHash(d) !== a.contentHash) throw new WorkflowError('conflict', 'The request changed after you opened it. Read it again before sending.');
  // A template that used a required field with no value made the draft, but it is not sent half blank. The text of this request is not edited by hand: correct the invoice, or the template, and ask again.
  if ((d.blocked_fields as string[] | null)?.length) throw new WorkflowError('invalid', `This email cannot be sent yet: a field its template needs is empty (${(d.blocked_fields as string[]).map((f) => `“${emptyFieldLabel(f)}”`).join(', ')}). Correct the invoice or the template, then ask again.`);
  const to = d.to_addrs as string[];
  if (!to.length) throw new WorkflowError('invalid', 'Choose or add a contact to send this to.');
  const saved = new Set((await savedContacts(tx, d.supplier_name, d.partner_id)).map((c) => c.email));
  const bad = to.find((e) => !saved.has(e.toLowerCase()));
  if (bad) throw new WorkflowError('invalid', `“${bad}” is not a saved contact of ${d.supplier_name}.`);
  const lastHour = (await tx.query(
    `SELECT (SELECT count(*) FROM job_message WHERE mailbox_id = $1 AND status IN ('sent', 'sending') AND sent_at > now() - interval '1 hour')
          + (SELECT count(*) FROM outbound_message WHERE mailbox_id = $1 AND status IN ('sent', 'sending') AND sent_at > now() - interval '1 hour')
          + (SELECT count(*) FROM supplier_request_draft WHERE mailbox_id = $1 AND status IN ('sent', 'sending') AND sent_at > now() - interval '1 hour') AS n`, [a.mailboxId])).rows[0].n;
  if (Number(lastHour) >= a.hourlyCap) throw new WorkflowError('conflict', `This mailbox already sent ${a.hourlyCap} messages in the last hour. Try again later.`);
  // a second request about the same invoice continues the first one's thread
  const prior = (await tx.query(`SELECT rfc_message_id, thread_id, subject, reply_message_id_hash FROM supplier_request_draft WHERE invoice_id = $1 AND status = 'sent' AND rfc_message_id IS NOT NULL ORDER BY sent_at`, [invoiceId])).rows;
  const subject = prior.length && !/^\s*re:/i.test(d.subject) ? `Re: ${String(prior[0].subject).replace(/^(\s*re:\s*)+/i, '')}` : d.subject as string;
  const ok = await tx.query(`UPDATE supplier_request_draft SET status = 'sending', approved_by = $2, mailbox_id = $3, delivered_to = $4, delivered_subject = $5, sent_at = now(), error = NULL WHERE id = $1 AND status IN ('draft', 'failed') RETURNING id`, [d.id, actor.label, a.mailboxId, to, subject]);
  if (!ok.rowCount) throw new WorkflowError('conflict', 'This request is already being sent.');
  return { id: d.id, invoice_id: invoiceId, delivered_to: to, delivered_subject: subject, body: d.body, thread: { inReplyTo: prior.length ? prior[prior.length - 1].rfc_message_id : null, references: prior.map((p) => p.rfc_message_id as string), threadId: prior.length ? prior[prior.length - 1].thread_id : null } };
}
export async function markSupplierRequestSent(tx: Tx, actor: { label: string }, m: SupplierRequestToSend, sent: { providerMessageId: string; threadId?: string | null; rfcId: string; rfcIdHash: string }): Promise<void> {
  await tx.query(`UPDATE supplier_request_draft SET status = 'sent', provider_message_id = $2, thread_id = $3, rfc_message_id = $4, rfc_message_id_hash = $5, sent_by = $6 WHERE id = $1`, [m.id, sent.providerMessageId, sent.threadId ?? null, sent.rfcId, sent.rfcIdHash, actor.label]);
  await audit(tx, { actor: actor.label, action: 'purchase_invoice.supplier_request_sent', entity: 'purchase_invoice', entityId: m.invoice_id, data: { to: m.delivered_to, subject: m.delivered_subject, provider_message_id: sent.providerMessageId } });
}
export async function markSupplierRequestFailed(tx: Tx, id: string, error: string): Promise<void> {
  await tx.query(`UPDATE supplier_request_draft SET status = 'failed', error = $2 WHERE id = $1`, [id, error]);
}

/**
 * A mail that answers a request MARSA's people sent to a supplier (by the reply chain, never by who it is from): the reply is recorded on the request and Accounts get a task to read it and assign the
 * invoice. The mail itself becomes an Inbox item for a person; nothing is read or applied by itself.
 */
export async function matchSupplierReply(tx: Tx, chainHashes: string[], mailHash: string): Promise<{ invoiceId: string; supplier: string; invoiceNo: string } | null> {
  if (!chainHashes.length) return null;
  const d = (await tx.query(`SELECT d.id, d.invoice_id, i.supplier_name, i.invoice_no FROM supplier_request_draft d JOIN purchase_invoice i ON i.id = d.invoice_id WHERE d.rfc_message_id_hash = ANY($1) AND d.status = 'sent' ORDER BY d.sent_at DESC LIMIT 1`, [chainHashes])).rows[0];
  if (!d) return null;
  await tx.query(`UPDATE supplier_request_draft SET replied_at = COALESCE(replied_at, now()), reply_message_id_hash = COALESCE(reply_message_id_hash, $2) WHERE id = $1`, [d.id, mailHash]);
  const title = `${d.supplier_name} answered about invoice ${d.invoice_no}`;
  for (const u of (await tx.query(`SELECT id FROM app_user WHERE status = 'active' AND (department = 'accounts' OR role IN ('owner', 'manager', 'finance'))`)).rows) {
    if ((await tx.query(`SELECT 1 FROM user_task WHERE user_id = $1 AND link = $2 AND title = $3 AND status = 'open'`, [u.id, `/invoices/${d.invoice_id}`, title])).rows[0]) continue;
    await tx.query(`INSERT INTO user_task (tenant_id, user_id, title, detail, link, created_by) VALUES (app_current_tenant(), $1, $2, $3, $4, 'service:supplier-invoices')`, [u.id, title, 'Read the reply in the Inbox, then assign the invoice to its job.', `/invoices/${d.invoice_id}`]);
    await alertTask(tx, u.id, title, `/invoices/${d.invoice_id}`);
  }
  await audit(tx, { actor: 'service:supplier-invoices', action: 'purchase_invoice.supplier_replied', entity: 'purchase_invoice', entityId: d.invoice_id, data: {} });
  return { invoiceId: d.invoice_id, supplier: d.supplier_name, invoiceNo: d.invoice_no };
}

// ── a cost found after the customer was invoiced
/**
 * With Accounts: the cost goes on the job as a receivable charge at cost (no margin is invented) and a SUPPLEMENTARY customer invoice is drafted for it, beside the first. Supplier invoices are Accounts-only, so there is no other path. Called by a person.
 */
export async function billLateCost(tx: Tx, actor: { label: string }, invoiceId: string, now = new Date()): Promise<{ via: 'supplementary_invoice'; amount: number; currency: string; invoiceNo: string }> {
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
  // Supplier invoices belong to Accounts (every route that reaches here is an Accounts route): without it there is no invoice to check and nothing to bill.
  throw new WorkflowError('conflict', 'Supplier invoices belong to the Accounts module, which this company does not have.');
}

