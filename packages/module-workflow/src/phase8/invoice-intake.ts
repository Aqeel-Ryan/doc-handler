import { withTenant, withoutViewer, type Db, type Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { alertTask } from './notices.ts';
import { assignInvoice, checkInvoice, guessCategory, recordPurchaseInvoice, SUPPLIER_KINDS, type InvoiceIn } from './purchase.ts';

/**
 * Supplier invoices that arrive by email (PDF or scan) are read by the document pipeline as the supplier_invoice type. This pass turns each READ document into one purchase invoice,
 * matches it to a job by its references (or by the shipment the mail was filed on), compares the lines with what was agreed, and raises the differences as tasks. The form and the CSV
 * stay as fallbacks. Only a document the pipeline APPLIED (its critical figures passed the confidence gate, or a person confirmed them) is used, and an invoice whose lines do not add
 * up to its printed total is NOT made: it is shown to Accounts as a task, never silently posted or compared. Nothing is posted here; posting is Phase 8's approval.
 */
const ACTOR = 'system:invoice-intake';
const round2 = (n: number) => Math.round(n * 100) / 100;

export function kindFrom(text: string): InvoiceIn['supplierKind'] {
  const t = text.toLowerCase();
  const direct = SUPPLIER_KINDS.find((k) => new RegExp(`\\b${k}\\b`).test(t));
  if (direct && direct !== 'other') return direct;
  if (/haulage|haulier|truck|transport|road/.test(t)) return 'haulier';
  if (/terminal|port\b|stevedor/.test(t)) return 'terminal';
  if (/warehous|storage|cfs|bonded/.test(t)) return 'warehouse';
  if (/shipping|line|carrier|airline|ocean|vessel|freight/.test(t)) return 'carrier';
  return direct ?? 'other';
}

interface Field { path: string; raw: string | null; v: unknown }
const num = (f?: Field) => { const v = f?.v ?? f?.raw; const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(/[^0-9.-]/g, '')); return Number.isFinite(n) && String(v ?? '') !== '' ? n : null; };
/** The value as printed on the document (a reference's normalised form drops its dashes). */
const txt = (f?: Field) => { const v = f?.raw ?? f?.v; return typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim(); };
const iso = (f?: Field) => (typeof f?.v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(f.v) ? f.v : null);

async function readFields(tx: Tx, documentId: string): Promise<Field[]> {
  return (await tx.query(
    `SELECT f.path, f.value_raw AS raw, f.value_norm->'v' AS v FROM extracted_field f
       JOIN document_version v ON v.id = f.document_version_id
      WHERE v.document_id = $1 AND f.superseded_at IS NULL
        AND v.version_no = (SELECT max(version_no) FROM document_version WHERE document_id = $1)`, [documentId])).rows as Field[];
}

export interface IntakeResult { recorded: number; problems: number; ids: string[] }

export async function invoicesFromDocuments(db: Db, tenantId: string): Promise<IntakeResult> {
  return withoutViewer(() => withTenant(db, tenantId, async (tx) => {
    const out: IntakeResult = { recorded: 0, problems: 0, ids: [] };
    const docs = (await tx.query(
      `SELECT d.id, d.shipment_id, (SELECT filename FROM document_version WHERE document_id = d.id ORDER BY version_no DESC LIMIT 1) AS filename
         FROM document d WHERE d.doc_type = 'supplier_invoice' AND d.status = 'applied'
          AND NOT EXISTS (SELECT 1 FROM invoice_intake i WHERE i.document_id = d.id) ORDER BY d.created_at LIMIT 50`)).rows;
    for (const d of docs) {
      const res = await oneDocument(tx, d.id as string, d.shipment_id as string | null, String(d.filename ?? 'document'));
      if (res.invoiceId) { out.recorded++; out.ids.push(res.invoiceId); } else out.problems++;
    }
    return out;
  }));
}

async function oneDocument(tx: Tx, documentId: string, shipmentId: string | null, filename: string): Promise<{ invoiceId: string | null }> {
  const f = await readFields(tx, documentId);
  const by = (p: string) => f.find((x) => x.path === p);
  const groups = new Map<number, Record<string, Field>>();
  for (const x of f) { const m = /^invoice\.lines\[(\d+)\]\.([a-z_]+)$/.exec(x.path); if (m) { const i = Number(m[1]); (groups.get(i) ?? groups.set(i, {}).get(i)!)[m[2]!] = x; } }
  const lines = [...groups.entries()].sort((a, b) => a[0] - b[0]).map(([, g]) => ({ description: txt(g.description), amount: num(g.amount), tax: num(g.tax_amount) ?? 0, qty: num(g.quantity), unitPrice: num(g.unit_price), vatPercent: num(g.vat_percent), basis: txt(g.basis) || null })).filter((l) => l.description && l.amount != null);
  const supplier = txt(by('parties.supplier_name')), no = txt(by('refs.document_no')), currency = txt(by('charges.currency')).toUpperCase();
  const total = num(by('charges.total_amount'));
  const intake = async (outcome: 'recorded' | 'duplicate' | 'unreadable' | 'not_adding_up', note: string | null, invoiceId: string | null) => {
    await tx.query(`INSERT INTO invoice_intake (tenant_id, document_id, outcome, invoice_id, note) VALUES (app_current_tenant(), $1, $2, $3, $4) ON CONFLICT DO NOTHING`, [documentId, outcome, invoiceId, note]);
    await audit(tx, { actor: ACTOR, action: `invoice_intake.${outcome}`, entity: 'document', entityId: documentId, data: { note } });
  };
  const problem = async (outcome: 'unreadable' | 'not_adding_up' | 'duplicate', note: string) => {
    await intake(outcome, note, null);
    await tasksForAccounts(tx, `/shipments/${shipmentId}`, `A supplier invoice that came by email needs a person (${filename}): ${note}`, 'Enter it by hand in Supplier invoices, or correct the figures on the document and it is read again.', documentId);
    return { invoiceId: null };
  };
  if (!supplier || !no || !/^[A-Z]{3}$/.test(currency) || !lines.length) return problem('unreadable', 'the supplier, the invoice number, the currency or the lines could not be read.');
  const sum = round2(lines.reduce((a, l) => a + l.amount! + l.tax, 0));
  if (total != null && Math.abs(sum - total) > Math.max(0.01, Math.abs(total) * 0.005)) return problem('not_adding_up', `the lines add up to ${sum} ${currency} but the invoice says ${total} ${currency}.`);
  const container = (f.find((x) => /^cargo\.containers\[\d+\]\.number$/.test(x.path)));
  const input: InvoiceIn = {
    supplierKind: kindFrom(`${txt(by('invoice.supplier_kind'))} ${supplier}`), supplierName: supplier, invoiceNo: no, invoiceDate: iso(by('dates.issue_date')), currency,
    lines: lines.map((l) => ({ description: l.description, category: guessCategory(l.description), amount: l.amount!, taxAmount: l.tax, qty: l.qty, unitPrice: l.unitPrice, vatPercent: l.vatPercent, basis: l.basis })),
    sellerVatNo: txt(by('parties.supplier_vat_no')) || null, statedTotal: total, statedVat: num(by('invoice.tax_total')), qrPayload: txt(by('invoice.qr_text')) || null,
    bank: { holder: txt(by('finance.bank_holder')) || null, iban: txt(by('finance.iban')) || null, account: txt(by('finance.account_no')) || null, bank: txt(by('finance.bank_name')) || null, swift: txt(by('finance.swift')) || null },
    refs: { job_reference: txt(by('refs.job_reference')) || null, bl_no: txt(by('refs.bl_no')) || null, booking_no: txt(by('refs.booking_no')) || null, container_no: container ? txt(container) : null },
  };
  let id: string;
  try { id = await recordPurchaseInvoice(tx, ACTOR, input, 'document', documentId); }
  catch (e) { if ((e as { code?: string }).code === 'conflict') return problem('duplicate', `${supplier} invoice ${no} is already recorded.`); throw e; }
  let m = (await tx.query(`SELECT match_status FROM purchase_invoice WHERE id = $1`, [id])).rows[0].match_status as string;
  if (m !== 'matched' && shipmentId) {
    // The mail was filed on a shipment by its references: if exactly one job belongs to that shipment, that is the job.
    const jobs = (await tx.query(`SELECT id FROM job WHERE shipment_id = $1`, [shipmentId])).rows;
    if (jobs.length === 1) { await assignInvoice(tx, ACTOR, id, jobs[0].id); await tx.query(`UPDATE purchase_invoice SET match_note = 'Matched by the shipment the email was filed on.' WHERE id = $1`, [id]); m = 'matched'; }
  }
  await intake('recorded', null, id);
  if (m === 'matched') {
    const r = await checkInvoice(tx, ACTOR, id);
    void r; // checkInvoice raises the task for differences and for duty/tax lines to pass through at cost
  } else {
    await tasksForAccounts(tx, `/invoices/${id}`, `${supplier} invoice ${no} came by email and no job matches its references`, 'Open it and assign it to the job; it is then compared with what was agreed.', id);
  }
  return { invoiceId: id };
}

/** One task per Accounts person, Owner and Manager, once per link. */
async function tasksForAccounts(tx: Tx, link: string, title: string, detail: string, key: string) {
  const people = (await tx.query(`SELECT id FROM app_user WHERE status = 'active' AND (department = 'accounts' OR role IN ('owner', 'manager'))`)).rows;
  for (const p of people) {
    const l = `${link}#${key.slice(0, 8)}`;
    if ((await tx.query(`SELECT 1 FROM user_task WHERE user_id = $1 AND link = $2 AND status = 'open'`, [p.id, l])).rows[0]) continue;
    await tx.query(`INSERT INTO user_task (tenant_id, user_id, title, detail, link, created_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5)`, [p.id, title.slice(0, 300), detail.slice(0, 2000), l, ACTOR]);
    await alertTask(tx, p.id, title, l);
  }
}
