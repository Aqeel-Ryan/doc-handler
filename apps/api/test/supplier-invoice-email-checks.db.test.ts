import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { ingestMail, type ParsedMail } from '@marsa/mail';
import { enableCountry } from '@marsa/module-workflow';
import { CASSETTE_DIR, llmModels, ocrFromEnv, visionFromEnv, type Deps } from '@marsa/module-consistency';
import { CassetteLlmProvider, CassetteVisionReader, ClaudeLlmProvider, ClaudeVisionReader, fileSink, setUsageSink } from '@marsa/platform';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/**
 * The supplier-invoice checks (hardening items 10 to 15) on invoices that ARRIVE BY EMAIL: a made-up Saudi clearing agent's invoices (fixtures/supplier-invoice-qr, made by `pnpm fixtures:supplier-qr`)
 * come as attachments, are read by the document pipeline (recorded model output and OCR), and the e-invoice QR is decoded from the page image. The first is a phone photo taken at an angle, with a QR, the
 * seller's VAT number, bank details and a FASAH fee line with no VAT. Each of the others carries one fault. Nothing is seeded except the jobs and what a person would have done (confirm the bank details,
 * invoice the customer). A run with EVAL_LLM_MODE=fill records what is missing (paid; synthetic documents only):  MARSA_RECORD=1 OCR_MODE=record EVAL_LLM_MODE=fill MARSA_USAGE_LOG=... pnpm test:db supplier-invoice-email-checks
 */
const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../fixtures/supplier-invoice-qr');
const live = (process.env.EVAL_LLM_MODE ?? 'cassette') !== 'cassette';
const run = randomUUID().slice(0, 6);
let db: Db, T: string, deps: Deps, api: Awaited<ReturnType<typeof startApi>>;
let acc: Client, fin: Client, sales: Client;
const sql = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);
const SUPPLIER = 'GULF CLEARANCE SERVICES CO';
type Finding = { id: string; rule_id: string; severity: string; title: string; detail: string; decision: string | null };

const file = (n: string) => fs.readdirSync(dir).find((f) => f.startsWith(n))!;
const mimeOf = (f: string) => (f.endsWith('.pdf') ? 'application/pdf' : 'image/png');
/** One job with its shipment, named as the invoice prints it ("Your ref"). */
async function job(ref: string) {
  const shipment = await sql(async (t) => (await t.query(`INSERT INTO shipment (tenant_id, reference) VALUES (app_current_tenant(), $1) RETURNING id`, [`SHP-${ref}-${run}`])).rows[0].id as string);
  const id = await sql(async (t) => (await t.query(`INSERT INTO job (tenant_id, reference, current_department, stage, created_by, customer_name, shipment_id, direction, mode) VALUES (app_current_tenant(), $1, 'accounts', 'invoicing', 'test', 'Demo Forwarder Co', $2, 'import', 'FCL') RETURNING id`, [ref, shipment])).rows[0].id as string);
  return { id, shipment };
}
/** The email: the invoice as an attachment, the job reference in the subject (the way a supplier writes it). */
async function arrives(n: string, ref: string) {
  const f = file(n);
  const mail: ParsedMail = {
    messageId: `<${n}-${run}@clearance.example.test>`, inReplyTo: [], references: [], from: 'billing@clearance.example.test', to: ['accounts@forwarder.example.test'], cc: [], date: new Date('2026-09-22T09:00:00Z'),
    subject: `Invoice for ${ref}`, bodyText: 'Please find our invoice attached.', authenticationResults: null,
    attachments: [{ filename: f, mimeType: mimeOf(f), bytes: new Uint8Array(fs.readFileSync(path.join(dir, f))), inline: false, contentId: null }],
  };
  return ingestMail(deps, mail, { tenantId: T, actor: 'service:mail-worker', source: 'google' });
}
const docOf = (n: string) => sql(async (t) => (await t.query(`SELECT d.doc_type, d.status, d.id FROM document d JOIN document_version v ON v.document_id = d.id WHERE v.filename LIKE $1`, [`${n}%`])).rows[0] as { doc_type: string; status: string; id: string });
const fieldOf = (docId: string, p: string) => sql(async (t) => (await t.query(`SELECT f.value_raw AS raw, f.confidence FROM extracted_field f JOIN document_version v ON v.id = f.document_version_id WHERE v.document_id = $1 AND f.path = $2 AND f.superseded_at IS NULL`, [docId, p])).rows[0] as { raw: string; confidence: number } | undefined);
const invoiceOf = async (no: string) => {
  const row = (await sql(async (t) => (await t.query(`SELECT id FROM purchase_invoice WHERE invoice_no = $1`, [no])).rows[0])) as { id: string } | undefined;
  if (!row) throw new Error(`no purchase invoice ${no}`);
  return (await acc.get(`/invoices/purchase/${row.id}`)).body;
};
/** Mail in, pipeline, intake pass: the purchase invoice as the screen shows it. */
async function received(n: string, ref: string, no: string) {
  const r = await arrives(n, ref);
  expect(r.attachments.map((a) => a.outcome), JSON.stringify(r)).toEqual(['added']);
  const doc = await docOf(n);
  expect(doc, 'read as a supplier invoice').toMatchObject({ doc_type: 'supplier_invoice' });
  const p = await acc.post('/invoices/purchase/from-email', {});
  expect(p.body, `${n} status ${doc.status}: ${JSON.stringify(p.body)}`).toMatchObject({ recorded: 1, problems: 0 });
  return { inv: await invoiceOf(no), doc };
}
const rules = (inv: { findings: Finding[] }) => inv.findings.map((f) => f.rule_id).sort();
/** An invoice with no QR does not say which country it is from, so its VAT number has no format to be checked against: that is said (info) and tested once below; the other tests leave it out. */
const real = (inv: { findings: Finding[] }) => rules(inv).filter((r) => r !== 'SUP.vat_number.unchecked');

beforeAll(async () => {
  if (live) setUsageSink(fileSink);
  db = await setupDb(); T = await newTenant(db, 'InvoiceEmailChecks');
  deps = testDeps(db);
  Object.assign(deps, {
    ocr: ocrFromEnv(),
    llm: new CassetteLlmProvider(live ? new ClaudeLlmProvider({ extractModel: llmModels().extract, classifyModel: llmModels().classify }) : null, CASSETTE_DIR, live ? 'fill' : 'cassette', llmModels()),
    vision: live ? new CassetteVisionReader(new ClaudeVisionReader({ model: llmModels().vision }), CASSETTE_DIR, 'fill', llmModels().vision) : visionFromEnv(),
  });
  api = await startApi(deps);
  acc = await new Client(api.base).signIn((await newUser(db, T, 'staff', { department: 'accounts' })).email);
  fin = await new Client(api.base).signIn((await newUser(db, T, 'finance')).email);
  sales = await new Client(api.base).signIn((await newUser(db, T, 'sales_manager')).email);
  await sql((t) => enableCountry(t, 'user:test', 'SA'));
}, 180_000);
afterAll(async () => { setUsageSink(null); await api.close(); await db.end(); });

describe('a phone photo of a Saudi invoice, taken at an angle, arrives by email', () => {
  it('is read as a supplier invoice; the QR is decoded from the page image; the VAT number, the bank details and the lines come from the document', async () => {
    await job('J-26-00201');
    const { inv, doc } = await received('SIN-201', 'J-26-00201', 'GCS-26-3318');
    expect(doc.status).toBe('applied');
    expect(await fieldOf(doc.id, 'invoice.qr_text'), 'decoded by code, not read by a model').toMatchObject({ confidence: 1 });
    expect(inv).toMatchObject({ supplier_name: SUPPLIER, currency: 'SAR', match_status: 'matched', seller_vat_no: '300000000000003', seller_country: 'SA', source: 'document' });
    expect(Number(inv.total)).toBe(1300);
    expect(inv.qr_payload).toMatch(/^AR/); // the Saudi e-invoice QR, base64 TLV (seller name first)
    expect(inv.bank).toMatchObject({ iban: 'SA0380000000608010167519', bank: 'SAMPLE NATIONAL BANK', swift: 'SMPLSARI' });
    const lines = inv.lines as Array<{ description: string; amount: number; tax_amount: number }>;
    expect(lines.map((l) => [l.description, Number(l.amount), Number(l.tax_amount)])).toEqual([['Customs clearance service', 800, 120], ['Documentation and delivery order', 200, 30], ['FASAH fee (government)', 150, 0]]);
  });
  it('the QR agrees with the invoice, the FASAH fee with no VAT is a pass-through, and the only thing said is that the bank details are new', async () => {
    const inv = await invoiceOf('GCS-26-3318');
    expect(rules(inv)).toEqual(['SUP.bank.new', 'SUP.line.government_fee']);
    expect((inv.findings as Finding[]).filter((f) => ['high', 'critical'].includes(f.severity))).toEqual([]);
    // Finance confirms the supplier's bank details once (from this invoice); later invoices with the same details pass
    expect((await acc.post(`/invoices/purchase/${inv.id}/bank/confirm`, { reason: '' })).status).toBe(403);
    const c = await fin.post(`/invoices/purchase/${inv.id}/bank/confirm`, { reason: 'confirmed by phone with the supplier on a number we hold' });
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    expect(rules(await invoiceOf('GCS-26-3318'))).toEqual(['SUP.line.government_fee']);
  });
});

describe('10 and 11. arithmetic, VAT and government fees, on emailed invoices', () => {
  it('quantity times price, the VAT of a line and the VAT total are each a high finding with the figures', async () => {
    await job('J-26-00202');
    const { inv } = await received('SIN-202', 'J-26-00202', 'GCS-26-3319');
    expect(real(inv)).toEqual(['SUP.line.arithmetic', 'SUP.line.vat', 'SUP.total.vat']);
    expect((inv.findings as Finding[]).filter((f) => f.rule_id !== 'SUP.vat_number.unchecked').every((f) => f.severity === 'high')).toBe(true);
    expect((inv.findings as Finding[]).find((f) => f.rule_id === 'SUP.line.arithmetic')!.detail).toBe('2 x 450 = 900 SAR, but the line says 1000 SAR.');
  });
  it('a government fee that carries VAT is a high finding; lines on the same per-shipment basis with different quantities are a warning', async () => {
    await job('J-26-00203');
    const { inv } = await received('SIN-203', 'J-26-00203', 'GCS-26-3320');
    expect(real(inv)).toEqual(['SUP.basis.quantity', 'SUP.line.government_fee']);
    const f = inv.findings as Finding[];
    expect(f.find((x) => x.rule_id === 'SUP.line.government_fee')).toMatchObject({ severity: 'high' });
    expect(f.find((x) => x.rule_id === 'SUP.line.government_fee')!.detail).toMatch(/carries no VAT, but the line has 45 SAR of tax/);
    expect(f.find((x) => x.rule_id === 'SUP.basis.quantity')).toMatchObject({ severity: 'medium' });
  });
});

describe('14 and 15. the e-invoice QR and the VAT number, on an emailed invoice', () => {
  it('a QR that disagrees with the printed total, and a printed VAT number that is not 15 digits, are each a finding', async () => {
    await job('J-26-00204');
    const { inv } = await received('SIN-204', 'J-26-00204', 'GCS-26-3321');
    expect(inv.seller_country).toBe('SA'); // the QR is a Saudi e-invoice: its adapter knows whose it is
    expect(rules(inv)).toEqual(['SUP.line.government_fee', 'SUP.qr.total', 'SUP.qr.vat_number', 'SUP.vat_number.format']);
    expect((inv.findings as Finding[]).find((f) => f.rule_id === 'SUP.qr.total')!.detail).toBe('The QR code says “1400”; the invoice as read says “1300”. One of them is wrong: ask the supplier.');
  });
});

describe('15. the VAT number of an invoice that carries no QR', () => {
  it('has no country to be checked against, and says so (an info finding); the number itself is read from the document', async () => {
    const inv = await invoiceOf('GCS-26-3319');
    expect(inv.seller_vat_no).toBe('300000000000003');
    expect(inv.seller_country).toBeNull();
    expect((inv.findings as Finding[]).find((f) => f.rule_id === 'SUP.vat_number.unchecked')).toMatchObject({ severity: 'info', title: 'The supplier’s VAT number was not checked' });
  });
});

describe('13. the bank details Finance confirmed are never changed by an invoice', () => {
  it('another IBAN on an emailed invoice is a critical finding that stops posting until an Owner or Finance decides', async () => {
    const j = await job('J-26-00205');
    const { inv } = await received('SIN-205', 'J-26-00205', 'GCS-26-3322');
    expect(real(inv)).toEqual(['SUP.bank.changed']);
    const f = (inv.findings as Finding[]).find((x) => x.rule_id === 'SUP.bank.changed')!;
    expect(f.severity).toBe('critical');
    expect(f.detail).toMatch(/On file \(confirmed by user:.*\): SA0380000000608010167519\. On this invoice: SA4420000001234567891234/);
    expect((await fin.get(`/suppliers/bank?name=${encodeURIComponent(SUPPLIER)}`)).body.iban).toBe('SA0380000000608010167519'); // never auto-updated
    await acc.post(`/invoices/purchase/${inv.id}/check`, {});
    const post = await acc.post(`/invoices/purchase/${inv.id}/post`, { content_hash: (await invoiceOf('GCS-26-3322')).content_hash });
    expect(post.status).toBe(409);
    expect(JSON.stringify(post.body)).toMatch(/critical finding/);
    expect((await acc.post(`/invoices/purchase/${inv.id}/findings/${f.id}/decide`, { decision: 'overridden', reason: 'confirmed by phone' })).status).toBe(403);
    void j;
  });
});

describe('12. a cost that arrived after the customer was invoiced, on an emailed invoice', () => {
  it('is a high finding with the amount, and a supplementary invoice is drafted for exactly that cost; a person from Sales cannot', async () => {
    const j = await job('J-26-00206');
    await sql((t) => t.query(`INSERT INTO customer_invoice (tenant_id, job_id, invoice_no, status, currency, lines, total, issued_at, due_date) VALUES (app_current_tenant(), $1, $2, 'issued', 'SAR', '[]', 5000, now() - interval '1 day', now()::date + 28)`, [j.id, `INV-LATE-${run}`]));
    const { inv } = await received('SIN-206', 'J-26-00206', 'GCS-26-3323');
    expect(real(inv)).toEqual(['SUP.cost_not_billed']);
    expect((inv.findings as Finding[]).find((f) => f.rule_id === 'SUP.cost_not_billed')).toMatchObject({ severity: 'high', title: 'Cost not billed: SAR 460' });
    expect((await sales.post(`/invoices/purchase/${inv.id}/bill-late-cost`, {})).status).toBe(403);
    const b = await acc.post(`/invoices/purchase/${inv.id}/bill-late-cost`, {});
    expect(b.status, JSON.stringify(b.body)).toBe(200);
    expect(b.body).toMatchObject({ via: 'supplementary_invoice', amount: 460, currency: 'SAR' });
    const rows = (await sql((t) => t.query(`SELECT status, total, supplementary, source_purchase_invoice FROM customer_invoice WHERE job_id = $1 ORDER BY created_at`, [j.id]))).rows;
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({ status: 'draft', supplementary: true, source_purchase_invoice: inv.id });
    expect(Number(rows[1]!.total)).toBe(460);
  });
});
