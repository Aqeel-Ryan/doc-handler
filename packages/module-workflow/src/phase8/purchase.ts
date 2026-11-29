import { withTenant, type Db, type Tx } from '@marsa/db';
import { audit, decodeZatcaQr, ZATCA_COUNTRY, ApprovalGate, pgApprovalStore, type ApprovalGrant } from '@marsa/kernel';
import { addCharge } from '../charges.ts';
import { addEvent, WorkflowError } from '../jobs.ts';
import { convert } from '../sales/quotes.ts';
import { alertTask } from './notices.ts';
import { fxRates } from '../sales/sourcing.ts';
import { round2 } from '../sales/text.ts';
import { sanctionsGuard } from '../sanctions/guard.ts';
import { assertNoOpenCritical, findingsOf, GOV_FEE_WORDS, jobsBySupplierRef, refreshFindings, rememberSupplierRef, requestFromSupplier, requestHash, savedContacts, supplierKeyOf } from './supplier-checks.ts';
import { createHash } from 'node:crypto';

/**
 * Purchase invoices: what carriers, terminals, hauliers and warehouses bill us.
 *   1. Recorded (by hand, or from a CSV) with the references on them (job reference, B/L, booking, container).
 *   2. MATCHED to a job by those references: exactly one job is a match; none or several is said so and a person assigns it. Never guessed.
 *   3. COMPARED line by line with what was agreed: the job's payable charges and the build of the chosen quote. Each line is ok, over, under, unexpected, at cost, or not compared
 *      (with the reason). A cost that was agreed and is not on the invoice is said too.
 *   4. A DIFFERENCE is a task for the person who owns the file. Duties, taxes and customs costs are flagged "at cost": they are passed through at the price paid, never as the
 *      supplier's freight cost, and never with margin.
 *   5. POSTED to the job's ledger only by a person, through the ApprovalGate, and only once every difference has a decision (accept it, or dispute it: a disputed line is not posted).
 * Nothing is sent to a supplier or customer here.
 */
export const CATEGORIES = ['freight', 'origin', 'destination', 'haulage', 'storage', 'demurrage', 'handling', 'duty', 'tax', 'other'] as const;
export type Category = (typeof CATEGORIES)[number];
export const SUPPLIER_KINDS = ['carrier', 'terminal', 'haulier', 'warehouse', 'agent', 'other'] as const;
const AT_COST_WORDS = /\b(duty|duties|vat|tax|taxes|customs|tariff|clearance fee|excise)\b|رسوم جمركية|ضريبة|جمرك/i;
const CHARGE_KIND: Record<Category, 'freight' | 'duty' | 'transport' | 'handling' | 'other'> = { freight: 'freight', origin: 'handling', destination: 'handling', haulage: 'transport', storage: 'handling', demurrage: 'handling', handling: 'handling', duty: 'duty', tax: 'duty', other: 'other' };

export interface InvoiceLineIn { description: string; category: Category; amount: number; taxAmount?: number; qty?: number | null; unitPrice?: number | null; basis?: string | null; vatPercent?: number | null; /** a government fee (a port due, a customs fee): passed through at cost, no VAT. Worked out from the words when left out. */ governmentFee?: boolean }
export interface InvoiceIn { supplierKind: (typeof SUPPLIER_KINDS)[number]; supplierName: string; partnerId?: string | null; invoiceNo: string; invoiceDate?: string | null; currency: string; lines: InvoiceLineIn[]; refs: { job_reference?: string | null; bl_no?: string | null; booking_no?: string | null; container_no?: string | null; declaration_no?: string | null; supplier_job_no?: string | null };
  /** what the invoice itself states: the supplier's VAT number and country, its total and VAT, the e-invoice QR text, the bank details printed on it */
  sellerVatNo?: string | null; sellerCountry?: string | null; statedTotal?: number | null; statedVat?: number | null; qrPayload?: string | null; bank?: { holder?: string | null; iban?: string | null; account?: string | null; bank?: string | null; swift?: string | null } | null }

const norm = (s: string | null | undefined) => (s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** The category a line probably is, from its words (a suggestion the person can change before the invoice is checked). */
export function guessCategory(description: string): Category {
  const d = description.toLowerCase();
  if (AT_COST_WORDS.test(description)) return /\bvat|tax/.test(d) ? 'tax' : 'duty';
  if (/demurrage|detention/.test(d)) return 'demurrage';
  if (/haulage|trucking|\btruck|inland|transport|delivery to/.test(d)) return 'haulage';
  if (/storage|warehous|free time|port stay/.test(d)) return 'storage';
  if (/thc|terminal handling|handling|lift|documentation|d\/o|delivery order/.test(d)) return /origin|pol|export/.test(d) ? 'origin' : 'destination';
  if (/freight|baf|bunker|ocean|o\/f|lss|sulphur|peak season/.test(d)) return 'freight';
  return 'other';
}

/** The country a Saudi e-invoice QR belongs to, when the text decodes as one (the adapter knows); else nothing. */
function qrCountry(qr: string | null | undefined): string | null { if (!qr?.trim()) return null; try { decodeZatcaQr(qr); return ZATCA_COUNTRY; } catch { return null; } }

export async function recordPurchaseInvoice(tx: Tx, actor: string, i: InvoiceIn, source: 'manual' | 'csv' | 'document' = 'manual', documentId: string | null = null): Promise<string> {
  const no = i.invoiceNo.trim(), name = i.supplierName.trim();
  if (name.length < 2) throw new WorkflowError('invalid', 'Name the supplier.');
  if (!no) throw new WorkflowError('invalid', 'Enter the supplier\'s invoice number.');
  if (!/^[A-Za-z]{3}$/.test(i.currency)) throw new WorkflowError('invalid', 'The currency is a 3-letter code such as USD.');
  if (!i.lines.length) throw new WorkflowError('invalid', 'The invoice needs at least one line.');
  for (const l of i.lines) { if (!l.description.trim()) throw new WorkflowError('invalid', 'Every line needs a description.'); if (!Number.isFinite(l.amount)) throw new WorkflowError('invalid', `“${l.description}” has no amount.`); }
  const total = round2(i.lines.reduce((a, l) => a + l.amount + (l.taxAmount ?? 0), 0));
  const dup = (await tx.query(`SELECT 1 FROM purchase_invoice WHERE lower(btrim(supplier_name)) = lower($1) AND lower(btrim(invoice_no)) = lower($2) AND status <> 'rejected'`, [name, no])).rows[0];
  if (dup) throw new WorkflowError('conflict', `${name} invoice ${no} is already recorded.`);
  const id = (await tx.query(`INSERT INTO purchase_invoice (tenant_id, supplier_kind, supplier_name, partner_id, invoice_no, invoice_date, currency, total, refs, source, created_by, document_id, supplier_key, seller_vat_no, seller_country, stated_total, stated_vat, qr_payload, bank) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18) RETURNING id`,
    [i.supplierKind, name, i.partnerId ?? null, no, i.invoiceDate ?? null, i.currency.toUpperCase(), total, JSON.stringify(i.refs), source, actor, documentId, supplierKeyOf(name), i.sellerVatNo?.trim() || null, i.sellerCountry?.trim().toUpperCase() || qrCountry(i.qrPayload), i.statedTotal ?? null, i.statedVat ?? null, i.qrPayload?.trim() || null, i.bank ? JSON.stringify(i.bank) : null])).rows[0].id as string;
  let n = 0;
  for (const l of i.lines) await tx.query(`INSERT INTO purchase_invoice_line (tenant_id, invoice_id, line_no, description, category, amount, currency, tax_amount, qty, unit_price, basis, vat_percent, government_fee) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`, [id, ++n, l.description.trim().slice(0, 300), l.category, round2(l.amount), i.currency.toUpperCase(), round2(l.taxAmount ?? 0), l.qty ?? null, l.unitPrice ?? null, l.basis?.trim() || null, l.vatPercent ?? null, l.governmentFee ?? GOV_FEE_WORDS.test(l.description)]);
  await audit(tx, { actor, action: 'purchase_invoice.recorded', entity: 'purchase_invoice', entityId: id, data: { supplier: name, invoice_no: no, total, lines: n } });
  await matchInvoice(tx, id, actor);
  await refreshFindings(tx, actor, id);
  return id;
}

/** Finds the job by its references. Exactly one: matched. Otherwise it is said, and a person assigns it. */
export async function matchInvoice(tx: Tx, id: string, actor: string): Promise<{ status: 'matched' | 'unmatched' | 'ambiguous'; jobIds: string[] }> {
  const inv = (await tx.query(`SELECT refs, job_id, match_status, supplier_name FROM purchase_invoice WHERE id = $1`, [id])).rows[0];
  if (!inv) throw new WorkflowError('not_found', 'Not found.');
  const refs = inv.refs as Record<string, string | null>;
  const found = new Map<string, string>();
  const add = (rows: Array<{ id: string }>, why: string) => { for (const r of rows) if (!found.has(r.id)) found.set(r.id, why); };
  if (refs.declaration_no) add((await tx.query(`SELECT job_id AS id FROM customs_declaration WHERE regexp_replace(upper(coalesce(declaration_no, '')), '[^A-Z0-9]', '', 'g') = $1`, [norm(refs.declaration_no)])).rows, `declaration ${refs.declaration_no}`);
  if (refs.supplier_job_no) add((await jobsBySupplierRef(tx, inv.supplier_name, refs.supplier_job_no)).map((id) => ({ id })), `the supplier's job number ${refs.supplier_job_no}`);
  if (refs.job_reference) add((await tx.query(`SELECT id FROM job WHERE upper(reference) = upper($1)`, [refs.job_reference.trim()])).rows, `job reference ${refs.job_reference}`);
  if (refs.bl_no) add((await tx.query(`SELECT j.id FROM job j JOIN shipment s ON s.id = j.shipment_id WHERE regexp_replace(upper(coalesce(s.bl_no, '')), '[^A-Z0-9]', '', 'g') = $1`, [norm(refs.bl_no)])).rows, `B/L ${refs.bl_no}`);
  if (refs.booking_no) add((await tx.query(`SELECT j.id FROM job j JOIN shipment s ON s.id = j.shipment_id WHERE regexp_replace(upper(coalesce(s.booking_no, '')), '[^A-Z0-9]', '', 'g') = $1`, [norm(refs.booking_no)])).rows, `booking ${refs.booking_no}`);
  if (refs.container_no) add((await tx.query(`SELECT DISTINCT j.id FROM job j JOIN document d ON d.shipment_id = j.shipment_id JOIN document_version v ON v.document_id = d.id JOIN extracted_field f ON f.document_version_id = v.id
    WHERE f.superseded_at IS NULL AND f.path LIKE 'cargo.containers%' AND regexp_replace(upper(coalesce(f.value_raw, '')), '[^A-Z0-9]', '', 'g') = $1`, [norm(refs.container_no)])).rows, `container ${refs.container_no}`);
  const ids = [...found.keys()];
  const status = ids.length === 1 ? 'matched' : ids.length ? 'ambiguous' : 'unmatched';
  const note = ids.length === 1 ? `Matched by ${found.get(ids[0]!)}.` : ids.length ? `The references point at ${ids.length} jobs: choose the right one.` : 'No job has these references: assign it to a job.';
  if (inv.match_status !== 'matched' || inv.job_id !== (ids[0] ?? null)) {
    await tx.query(`UPDATE purchase_invoice SET job_id = $2, match_status = $3, match_note = $4 WHERE id = $1`, [id, ids.length === 1 ? ids[0] : null, status, note]);
    await audit(tx, { actor, action: 'purchase_invoice.matched', entity: 'purchase_invoice', entityId: id, data: { status, jobs: ids.length } });
  }
  // the supplier's own job number is kept on our job once the invoice is tied to it by something else
  if (ids.length === 1 && refs.supplier_job_no) await rememberSupplierRef(tx, ids[0]!, inv.supplier_name, refs.supplier_job_no, id);
  // nothing matched: a person is told, and a request to the supplier is drafted (a person sends it)
  if (!ids.length) await requestFromSupplier(tx, actor, id);
  return { status, jobIds: ids };
}

/** A person assigns an unmatched or ambiguous invoice to a job. */
export async function assignInvoice(tx: Tx, actor: string, id: string, jobId: string): Promise<void> {
  const inv = (await tx.query(`SELECT status FROM purchase_invoice WHERE id = $1 FOR UPDATE`, [id])).rows[0];
  if (!inv) throw new WorkflowError('not_found', 'Not found.');
  if (inv.status === 'posted') throw new WorkflowError('conflict', 'This invoice is already posted.');
  if (!(await tx.query(`SELECT 1 FROM job WHERE id = $1`, [jobId])).rows[0]) throw new WorkflowError('invalid', 'That job does not exist.');
  await tx.query(`UPDATE purchase_invoice SET job_id = $2, match_status = 'matched', match_note = 'Assigned by a person.', status = 'received', checked_at = NULL WHERE id = $1`, [id, jobId]);
  await tx.query(`UPDATE purchase_invoice_line SET expected_amount = NULL, expected_currency = NULL, expected_source = NULL, charge_id = NULL, result = NULL, diff = NULL, note = NULL, decision = NULL, decided_by = NULL WHERE invoice_id = $1`, [id]);
  await audit(tx, { actor, action: 'purchase_invoice.assigned', entity: 'purchase_invoice', entityId: id, data: { job_id: jobId } });
  const r = (await tx.query(`SELECT refs, supplier_name FROM purchase_invoice WHERE id = $1`, [id])).rows[0];
  if (r?.refs?.supplier_job_no) await rememberSupplierRef(tx, jobId, r.supplier_name, r.refs.supplier_job_no, id);
  await tx.query(`UPDATE supplier_request_draft SET status = 'cancelled' WHERE invoice_id = $1 AND status IN ('draft', 'failed')`, [id]);
  await refreshFindings(tx, actor, id);
}

interface Expected { category: Category; label: string; amount: number; currency: string; source: string; chargeId?: string }

/** What was agreed for this job: the build of the chosen quote (line by line), and the job's payable charges for the rest. Nothing is invented. */
export async function expectedFor(tx: Tx, jobId: string): Promise<Expected[]> {
  const out: Expected[] = [];
  const job = (await tx.query(`SELECT selected_quote_id FROM job WHERE id = $1`, [jobId])).rows[0];
  const q = job?.selected_quote_id ? (await tx.query(`SELECT currency, total_amount, charges, build FROM partner_quote WHERE id = $1`, [job.selected_quote_id])).rows[0] : null;
  const covered = new Set<Category>();
  if (q?.build?.lines) {
    for (const l of q.build.lines as Array<{ section: string; label: string; total: number; currency: string; source?: { sheet: string; label: string; line: number } }>) {
      if (!['freight', 'origin', 'destination'].includes(l.section)) continue;
      out.push({ category: l.section as Category, label: l.label, amount: Number(l.total), currency: String(l.currency).trim(), source: `quote build${l.source ? `: ${l.source.sheet} (${l.source.label}), line ${l.source.line}` : ''}` });
      covered.add(l.section as Category);
    }
  } else if (q) {
    out.push({ category: 'freight', label: 'Freight as quoted', amount: Number(q.total_amount), currency: String(q.currency).trim(), source: 'the chosen partner quote' });
    covered.add('freight');
    for (const c of (q.charges ?? []) as Array<{ section: string; label: string; total?: number | null; currency: string }>) {
      if (['origin', 'destination'].includes(c.section) && c.total != null) { out.push({ category: c.section as Category, label: c.label, amount: Number(c.total), currency: String(c.currency).trim(), source: 'the chosen partner quote' }); covered.add(c.section as Category); }
    }
  }
  const charges = (await tx.query(`SELECT id, kind, description, counterparty, amount, currency FROM job_charge WHERE job_id = $1 AND direction = 'payable'`, [jobId])).rows;
  for (const c of charges) {
    const cat: Category = c.kind === 'transport' ? 'haulage' : c.kind === 'duty' ? 'duty' : c.kind === 'freight' ? 'freight' : 'handling';
    if (cat === 'freight' && covered.has('freight')) { const e = out.find((x) => x.category === 'freight'); if (e) e.chargeId = c.id; continue; } // already expected through the quote
    out.push({ category: cat, label: c.description, amount: Number(c.amount), currency: String(c.currency).trim(), source: `job charge: ${c.counterparty ?? c.description}`, chargeId: c.id });
  }
  return out;
}

const tokens = (s: string) => new Set(s.toLowerCase().replace(/[^a-z0-9؀-ۿ ]/g, ' ').split(/\s+/).filter((t) => t.length > 2));
const overlap = (a: string, b: string) => { const x = tokens(a), y = tokens(b); let n = 0; for (const t of x) if (y.has(t)) n++; return n; };

export interface CheckResult { lines: Array<{ line_no: number; result: string; diff: number | null; note: string }>; missing: Array<{ label: string; amount: number; currency: string; source: string }>; differing: number }

/** Compares the invoice with what was agreed, line by line. Writes the result on each line, and a task for the file's owner when anything differs. */
export async function checkInvoice(tx: Tx, actor: string, id: string): Promise<CheckResult> {
  const inv = (await tx.query(`SELECT * FROM purchase_invoice WHERE id = $1 FOR UPDATE`, [id])).rows[0];
  if (!inv) throw new WorkflowError('not_found', 'Not found.');
  if (inv.status === 'posted') throw new WorkflowError('conflict', 'This invoice is already posted.');
  if (!inv.job_id) throw new WorkflowError('conflict', 'Match the invoice to a job first.');
  await refreshFindings(tx, actor, id);
  const lines = (await tx.query(`SELECT * FROM purchase_invoice_line WHERE invoice_id = $1 ORDER BY line_no`, [id])).rows;
  const expected = await expectedFor(tx, inv.job_id);
  const rates = await fxRates(tx);
  const used = new Set<number>();
  const out: CheckResult = { lines: [], missing: [], differing: 0 };
  for (const l of lines) {
    const lc = String(l.currency).trim();
    let result = 'unexpected', diff: number | null = null, note = '', exp: Expected | null = null;
    const atCost = l.category === 'duty' || l.category === 'tax' || l.government_fee || AT_COST_WORDS.test(l.description);
    if (atCost) {
      result = 'at_cost';
      note = `A duty, tax or customs cost: it is passed through at the price paid, with no margin, and is not part of ${inv.supplier_name}'s freight cost.${['carrier', 'terminal', 'haulier', 'warehouse'].includes(inv.supplier_kind) ? ` A ${inv.supplier_kind} would not normally bill this: check why it is here.` : ''}`;
    } else {
      const pool = expected.map((e, i) => ({ e, i })).filter(({ e, i }) => e.category === l.category && !used.has(i));
      const pick = pool.length === 1 ? pool[0] : [...pool].sort((a, b) => overlap(l.description, b.e.label) - overlap(l.description, a.e.label))[0];
      // A lone candidate in the category is compared only when it is plausibly the same charge (shared wording), or it is the freight itself; a $60 fee is not measured against a QAR 1,700 handling charge.
      const ok = pick && (overlap(l.description, pick.e.label) > 0 || (pool.length === 1 && l.category === 'freight'));
      if (!ok || !pick) { result = 'unexpected'; note = `Nothing agreed for a ${l.category} cost like this on the job. Accept it (it is posted as a cost) or dispute it.`; }
      else {
        used.add(pick.i); exp = pick.e;
        const want = convert(pick.e.amount, pick.e.currency, lc, rates);
        if (want == null) { result = 'not_compared'; note = `No exchange rate from ${pick.e.currency} to ${lc}: not compared. Agreed: ${pick.e.amount} ${pick.e.currency} (${pick.e.source}).`; }
        else {
          diff = round2(Number(l.amount) - want);
          const tol = Math.max(0.01, Math.abs(want) * 0.005);
          result = Math.abs(diff) <= tol ? 'ok' : diff > 0 ? 'over' : 'under';
          note = result === 'ok' ? '' : `${Math.abs(diff)} ${lc} ${diff > 0 ? 'more' : 'less'} than agreed (${round2(want)} ${lc}, ${pick.e.source}).`;
        }
      }
    }
    await tx.query(`UPDATE purchase_invoice_line SET expected_amount = $2, expected_currency = $3, expected_source = $4, charge_id = $5, result = $6, diff = $7, note = $8, decision = CASE WHEN $6 IN ('ok', 'at_cost') THEN NULL ELSE decision END WHERE id = $1`,
      [l.id, exp ? exp.amount : null, exp ? exp.currency : null, exp?.source ?? null, exp?.chargeId ?? null, result, diff, note || null]);
    out.lines.push({ line_no: l.line_no, result, diff, note });
  }
  // an agreed cost this supplier should have billed and did not (haulage from a haulier; freight and port charges from a carrier, terminal or agent)
  const mine = (e: Expected) => (e.category === 'haulage' ? inv.supplier_kind === 'haulier' : ['freight', 'origin', 'destination'].includes(e.category) && ['carrier', 'terminal', 'agent', 'other'].includes(inv.supplier_kind));
  expected.forEach((e, i) => { if (!used.has(i) && mine(e)) out.missing.push({ label: e.label, amount: e.amount, currency: e.currency, source: e.source }); });
  out.differing = out.lines.filter((x) => ['over', 'under', 'unexpected'].includes(x.result)).length;
  await tx.query(`UPDATE purchase_invoice SET status = 'checked', checked_at = now() WHERE id = $1`, [id]);
  await audit(tx, { actor, action: 'purchase_invoice.checked', entity: 'purchase_invoice', entityId: id, data: { lines: lines.length, differing: out.differing, at_cost: out.lines.filter((x) => x.result === 'at_cost').length } });
  const flagged = out.differing + out.lines.filter((x) => x.result === 'at_cost').length;
  if (flagged) await taskForInvoice(tx, actor, inv, flagged, out.differing);
  return out;
}

async function taskForInvoice(tx: Tx, actor: string, inv: Record<string, any>, flagged: number, differing: number) {
  const link = `/invoices/${inv.id}`;
  const job = (await tx.query(`SELECT reference, assignee_user_id FROM job WHERE id = $1`, [inv.job_id])).rows[0];
  const owners = new Set<string>();
  if (job?.assignee_user_id) owners.add(job.assignee_user_id);
  if (!owners.size) for (const r of (await tx.query(`SELECT id FROM app_user WHERE status = 'active' AND (department = 'accounts' OR role IN ('owner', 'manager'))`)).rows) owners.add(r.id);
  const title = `${inv.supplier_name} invoice ${inv.invoice_no} on ${job?.reference ?? 'a job'}: ${differing ? `${differing} line${differing === 1 ? '' : 's'} differ from what was agreed` : 'duties or taxes to pass through at cost'}`;
  for (const uid of owners) {
    if ((await tx.query(`SELECT 1 FROM user_task WHERE user_id = $1 AND link = $2 AND status = 'open'`, [uid, link])).rows[0]) continue;
    await tx.query(`INSERT INTO user_task (tenant_id, user_id, title, detail, link, created_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5)`, [uid, title.slice(0, 300), `${flagged} line(s) need a look before this invoice is posted to the job.`, link, actor]);
    await alertTask(tx, uid, title, link);
  }
}

export async function decideLine(tx: Tx, actor: string, invoiceId: string, lineNo: number, decision: 'accept' | 'dispute'): Promise<void> {
  const inv = (await tx.query(`SELECT status FROM purchase_invoice WHERE id = $1`, [invoiceId])).rows[0];
  if (!inv) throw new WorkflowError('not_found', 'Not found.');
  if (inv.status === 'posted') throw new WorkflowError('conflict', 'This invoice is already posted.');
  const r = await tx.query(`UPDATE purchase_invoice_line SET decision = $3, decided_by = $4 WHERE invoice_id = $1 AND line_no = $2 AND result IN ('over', 'under', 'unexpected', 'not_compared') RETURNING id`, [invoiceId, lineNo, decision, actor]);
  if (!r.rowCount) throw new WorkflowError('invalid', 'Only a line that differs, is unexpected or could not be compared needs a decision.');
  await audit(tx, { actor, action: `purchase_invoice.line_${decision}`, entity: 'purchase_invoice', entityId: invoiceId, data: { line: lineNo } });
}

/** The text a person approves: the invoice, each line, its result and its decision. Any change makes a new hash, so the approval no longer applies. */
export async function postingHash(tx: Tx, id: string): Promise<string> {
  const inv = (await tx.query(`SELECT supplier_name, invoice_no, currency, total, job_id FROM purchase_invoice WHERE id = $1`, [id])).rows[0];
  const lines = (await tx.query(`SELECT line_no, description, category, amount, result, decision FROM purchase_invoice_line WHERE invoice_id = $1 ORDER BY line_no`, [id])).rows;
  return createHash('sha256').update(JSON.stringify([inv, lines])).digest('hex');
}

/** Posts the invoice to the job's ledger as payable costs (accepted and agreed lines; disputed lines are left out). Only with the ApprovalGate's grant, minted for exactly this content. */
export async function postInvoice(tx: Tx, actor: { label: string }, id: string, grant: ApprovalGrant, contentHash: string): Promise<{ posted: number; disputed: number; atCost: number }> {
  if (grant.kind !== 'purchase_invoice_post' || grant.subjectId !== id || grant.contentHash !== contentHash) throw new WorkflowError('conflict', 'The approval is not for this invoice as it stands now.');
  const inv = (await tx.query(`SELECT * FROM purchase_invoice WHERE id = $1 FOR UPDATE`, [id])).rows[0];
  if (!inv) throw new WorkflowError('not_found', 'Not found.');
  if (inv.status === 'posted') throw new WorkflowError('conflict', 'This invoice is already posted.');
  if (inv.status !== 'checked') throw new WorkflowError('conflict', 'Check the invoice against what was agreed first.');
  await assertNoOpenCritical(tx, id);
  const lines = (await tx.query(`SELECT * FROM purchase_invoice_line WHERE invoice_id = $1 ORDER BY line_no`, [id])).rows;
  const undecided = lines.filter((l) => ['over', 'under', 'unexpected', 'not_compared'].includes(l.result) && !l.decision);
  if (undecided.length) throw new WorkflowError('conflict', `${undecided.length} line${undecided.length === 1 ? '' : 's'} still need a decision (accept or dispute): ${undecided.map((l) => l.line_no).join(', ')}.`);
  let posted = 0, disputed = 0, atCost = 0;
  for (const l of lines) {
    if (l.decision === 'dispute') { disputed++; continue; }
    const total = round2(Number(l.amount) + Number(l.tax_amount));
    if (!(total > 0)) continue;
    const isCost = l.result === 'at_cost';
    const added = await addCharge(tx, inv.job_id, { kind: CHARGE_KIND[l.category as Category], direction: 'payable', description: `${l.description} (${inv.supplier_name} ${inv.invoice_no})`, counterparty: inv.supplier_name, amount: total, currency: String(l.currency).trim(), dept: 'accounts', sourceRef: `purchase_invoice:${id}:${l.line_no}`, by: actor.label });
    if (added) posted++;
    if (isCost && added) {
      // A duty, tax or customs cost is re-billed to the customer at the price paid: no margin.
      atCost++;
      await addCharge(tx, inv.job_id, { kind: 'duty', direction: 'receivable', description: `${l.description} (at cost)`, counterparty: null, amount: total, currency: String(l.currency).trim(), dept: 'accounts', sourceRef: `purchase_invoice:${id}:${l.line_no}:at_cost`, by: actor.label });
    }
  }
  await tx.query(`UPDATE job_charge SET supplier_invoice_ref = $2 WHERE source_ref LIKE $1 AND direction = 'payable'`, [`purchase_invoice:${id}:%`, inv.invoice_no]);
  await tx.query(`UPDATE purchase_invoice SET status = 'posted', posted_at = now(), posted_by = $2 WHERE id = $1`, [id, actor.label]);
  await tx.query(`UPDATE user_task SET status = 'done', done_at = now() WHERE link = $1 AND status = 'open'`, [`/invoices/${id}`]);
  await addEvent(tx, inv.job_id, { department: 'accounts', kind: 'accounts.purchase_invoice_posted', actor: actor.label, summary: `${inv.supplier_name} invoice ${inv.invoice_no} posted: ${posted} cost line${posted === 1 ? '' : 's'}${disputed ? `, ${disputed} disputed and left out` : ''}${atCost ? `, ${atCost} duty/tax line(s) passed through at cost` : ''}.` });
  await audit(tx, { actor: actor.label, action: 'purchase_invoice.posted', entity: 'purchase_invoice', entityId: id, data: { posted, disputed, at_cost: atCost, approval: grant.approvalId } });
  return { posted, disputed, atCost };
}

export async function listPurchaseInvoices(tx: Tx, o: { status?: string; jobId?: string } = {}) {
  return (await tx.query(`SELECT i.id, i.supplier_kind, i.supplier_name, i.invoice_no, to_char(i.invoice_date, 'YYYY-MM-DD') AS invoice_date, trim(i.currency) AS currency, i.total::float8 AS total, i.match_status, i.match_note, i.status, i.job_id, j.reference AS job_reference, i.created_at,
      (SELECT count(*) FROM purchase_invoice_line l WHERE l.invoice_id = i.id AND l.result IN ('over', 'under', 'unexpected', 'not_compared'))::int AS differing
    FROM purchase_invoice i LEFT JOIN job j ON j.id = i.job_id WHERE ($1::text IS NULL OR i.status = $1) AND ($2::uuid IS NULL OR i.job_id = $2) ORDER BY i.created_at DESC LIMIT 300`, [o.status ?? null, o.jobId ?? null])).rows;
}
export async function getPurchaseInvoice(tx: Tx, id: string) {
  const inv = (await tx.query(`SELECT i.*, to_char(i.invoice_date, 'YYYY-MM-DD') AS invoice_date_s, j.reference AS job_reference FROM purchase_invoice i LEFT JOIN job j ON j.id = i.job_id WHERE i.id = $1`, [id])).rows[0];
  if (!inv) return null;
  const lines = (await tx.query(`SELECT line_no, description, category, amount::float8 AS amount, trim(currency) AS currency, tax_amount::float8 AS tax_amount, expected_amount::float8 AS expected_amount, trim(expected_currency) AS expected_currency, expected_source, result, diff::float8 AS diff, note, decision, decided_by FROM purchase_invoice_line WHERE invoice_id = $1 ORDER BY line_no`, [id])).rows;
  const request = (await tx.query(`SELECT id, to_addrs, subject, body, status, created_at, sent_by, sent_at, replied_at, error FROM supplier_request_draft WHERE invoice_id = $1 ORDER BY created_at DESC LIMIT 1`, [id])).rows[0] ?? null;
  const sup = request ? { ...request, content_hash: requestHash(request), contacts: await savedContacts(tx, inv.supplier_name, inv.partner_id ?? null) } : null;
  const bank = (await tx.query(`SELECT holder, iban, account, bank, swift, confirmed_by, confirmed_at FROM supplier_bank WHERE supplier_key = $1`, [inv.supplier_key ?? supplierKeyOf(inv.supplier_name)])).rows[0] ?? null;
  return { ...inv, invoice_date: inv.invoice_date_s, total: Number(inv.total), currency: String(inv.currency).trim(), lines, findings: await findingsOf(tx, id), supplier_request: sup, supplier_bank: bank };
}

/** Parses a CSV of supplier invoice lines (one row per line; the rows with the same supplier and invoice number are one invoice). Returns the invoices and a per-row report. */
export function parseInvoiceCsv(grid: string[][]): { invoices: InvoiceIn[]; problems: Array<{ line: number; message: string }> } {
  const problems: Array<{ line: number; message: string }> = [];
  const head = (grid[0] ?? []).map((h) => h.toLowerCase().trim().replace(/[\s_-]+/g, ' '));
  const col = (...names: string[]) => head.findIndex((h) => names.includes(h));
  const c = { kind: col('supplier kind', 'kind', 'type'), name: col('supplier', 'supplier name', 'vendor'), no: col('invoice no', 'invoice number', 'invoice', 'invoice #'), date: col('date', 'invoice date'), cur: col('currency', 'cur'), desc: col('description', 'charge', 'line'), amt: col('amount', 'net amount', 'net'), tax: col('tax', 'tax amount', 'vat'), cat: col('category'), job: col('job', 'job reference', 'our reference'), bl: col('b/l', 'bl', 'bl no', 'bill of lading'), bk: col('booking', 'booking no'), cn: col('container', 'container no') };
  for (const [k, v] of Object.entries({ supplier: c.name, 'invoice no': c.no, currency: c.cur, description: c.desc, amount: c.amt })) if (v < 0) return { invoices: [], problems: [{ line: 1, message: `No “${k}” column.` }] };
  const by = new Map<string, InvoiceIn>();
  grid.slice(1).forEach((row, i) => {
    const line = i + 2;
    if (row.every((x) => !x.trim())) return;
    const cell = (k: number) => (k < 0 ? '' : (row[k] ?? '').trim());
    const amount = Number(cell(c.amt).replace(/,/g, ''));
    if (!Number.isFinite(amount) || cell(c.amt) === '') return void problems.push({ line, message: `“${cell(c.amt)}” is not an amount: row skipped.` });
    const kind = (SUPPLIER_KINDS as readonly string[]).includes(cell(c.kind).toLowerCase()) ? (cell(c.kind).toLowerCase() as InvoiceIn['supplierKind']) : 'other';
    const key = `${cell(c.name).toLowerCase()}|${cell(c.no).toLowerCase()}`;
    const cat = (CATEGORIES as readonly string[]).includes(cell(c.cat).toLowerCase()) ? (cell(c.cat).toLowerCase() as Category) : guessCategory(cell(c.desc));
    const inv = by.get(key) ?? { supplierKind: kind, supplierName: cell(c.name), invoiceNo: cell(c.no), invoiceDate: cell(c.date) || null, currency: cell(c.cur).toUpperCase(), lines: [], refs: { job_reference: cell(c.job) || null, bl_no: cell(c.bl) || null, booking_no: cell(c.bk) || null, container_no: cell(c.cn) || null } };
    inv.lines.push({ description: cell(c.desc), category: cat, amount, taxAmount: cell(c.tax) ? Number(cell(c.tax).replace(/,/g, '')) || 0 : 0 });
    by.set(key, inv);
  });
  return { invoices: [...by.values()], problems };
}

/** The ApprovalGate for posting: built with the sanctions guard like every other gate. */
export const postingGate = (tx: Tx, db: Db, now: () => Date) => { void db; return new ApprovalGate(pgApprovalStore(tx), now, undefined, sanctionsGuard(tx)); };
export async function withTenantTx<T>(db: Db, tenantId: string, fn: (tx: Tx) => Promise<T>) { return withTenant(db, tenantId, fn); }
