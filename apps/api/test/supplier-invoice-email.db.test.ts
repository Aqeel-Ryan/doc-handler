import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { ingestMail, type ParsedMail } from '@marsa/mail';
import { CASSETTE_DIR, llmModels, ocrFromEnv, visionFromEnv, type Deps } from '@marsa/module-consistency';
import { CassetteLlmProvider } from '@marsa/platform';
import { addDocument } from './document-fixture.ts';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/**
 * Supplier invoices from email, end to end: a mail with three PDF invoices (carrier, terminal, haulier; made-up, test-corpus-parity) is filed on the shipment by the job reference, the document
 * pipeline reads them as supplier invoices (recorded model output and OCR), each becomes a purchase invoice matched to the job and compared line by line, and the differences become tasks for
 * Accounts. Nothing is posted. Documents that cannot be used are shown to Accounts, not lost.
 */
const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../test-corpus-parity/documents');
const pdf = (n: string) => new Uint8Array(fs.readFileSync(path.join(dir, n)));
let db: Db, T: string, deps: Deps, api: Awaited<ReturnType<typeof startApi>>;
let acc: Client, sales: Client, accId: string;
let shipment: string, jobId: string;
const run = randomUUID().slice(0, 6);
const sql = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);
const REF = 'J-26-00777';

const mail = (files: string[], subject = `Invoices for ${REF}`): ParsedMail => ({
  messageId: `<inv-${run}-${files.length}@carrier.example.test>`, inReplyTo: [], references: [], from: 'billing@gulfstar.example.test', to: ['accounts@forwarder.example.test'], cc: [], date: new Date('2026-09-20T09:00:00Z'),
  subject, bodyText: 'Please find our invoices attached.', authenticationResults: null,
  attachments: files.map((f) => ({ filename: f, mimeType: 'application/pdf', bytes: pdf(f), inline: false, contentId: null })),
});
const invoices = () => sql(async (t) => (await t.query(`SELECT id, supplier_name, supplier_kind, invoice_no, currency, total::float8 AS total, match_status, status, source, document_id FROM purchase_invoice ORDER BY invoice_no`)).rows);
const lines = (id: string) => sql(async (t) => (await t.query(`SELECT description, category, amount::float8 AS amount, result FROM purchase_invoice_line WHERE invoice_id = $1 ORDER BY line_no`, [id])).rows);
const tasks = () => sql(async (t) => (await t.query(`SELECT title, link, user_id FROM user_task WHERE status = 'open' AND user_id = $1 ORDER BY created_at`, [accId])).rows);

beforeAll(async () => {
  db = await setupDb(); T = await newTenant(db, 'InvoiceMail');
  deps = testDeps(db);
  Object.assign(deps, { ocr: ocrFromEnv(), llm: new CassetteLlmProvider(null, CASSETTE_DIR, 'cassette', llmModels()), vision: visionFromEnv() });
  // extraction v2 is NOT switched on for this company: supplier invoices are read with the v2 catalogue regardless
  api = await startApi(deps);
  const a = await newUser(db, T, 'staff', { department: 'accounts' }); accId = a.id; acc = await new Client(api.base).signIn(a.email);
  sales = await new Client(api.base).signIn((await newUser(db, T, 'sales_manager')).email);
  shipment = await sql(async (t) => (await t.query(`INSERT INTO shipment (tenant_id, reference, booking_no, bl_no) VALUES (app_current_tenant(), $1, 'BKG-SYN-77', 'SWB-SYN-3001') RETURNING id`, [`SHP-${run}`])).rows[0].id as string);
  jobId = await sql(async (t) => (await t.query(`INSERT INTO job (tenant_id, reference, current_department, stage, created_by, customer_name, shipment_id, assignee_user_id, direction, mode) VALUES (app_current_tenant(), $1, 'accounts', 'invoicing', 'test', 'Argus Trading', $2, $3, 'import', 'FCL') RETURNING id`, [REF, shipment, accId])).rows[0].id as string);
  const partner = await sql(async (t) => (await t.query(`INSERT INTO freight_partner (tenant_id, name) VALUES (app_current_tenant(), 'Gulf Star') RETURNING id`)).rows[0].id as string);
  const build = { lines: [
    { section: 'freight', label: 'Ocean freight 40HC', total: 3600, currency: 'USD', source: { sheet: 'S', label: 'v1', line: 2 } },
    { section: 'destination', label: 'Terminal handling charge 40HC', total: 1700, currency: 'QAR', source: { sheet: 'S', label: 'v1', line: 7 } }] };
  const q = await sql(async (t) => (await t.query(`INSERT INTO partner_quote (tenant_id, job_id, partner_id, currency, unit_amount, unit, total_amount, status, confidence, purpose, charges, build) VALUES (app_current_tenant(), $1, $2, 'USD', 3600, 'lump_sum', 3600, 'selected', 'certain', 'freight', '[]', $3) RETURNING id`, [jobId, partner, JSON.stringify(build)])).rows[0].id as string);
  await sql(async (t) => {
    await t.query(`UPDATE job SET selected_quote_id = $2 WHERE id = $1`, [jobId, q]);
    await t.query(`INSERT INTO job_charge (tenant_id, job_id, kind, direction, description, counterparty, amount, currency, source_dept, created_by) VALUES (app_current_tenant(), $1, 'transport', 'payable', 'Trucking Hamad Port to Doha warehouse', 'Sample Road Haulage', 1400, 'QAR', 'transport', 'test')`, [jobId]);
  });
}, 120_000);
afterAll(async () => { await api.close(); await db.end(); });

describe('an email with supplier invoices', () => {
  it('is filed on the shipment by the job reference and the PDFs are read as supplier invoices', async () => {
    const r = await ingestMail(deps, mail(['SIN-108_supplier_invoice.pdf', 'SIN-109_supplier_invoice.pdf', 'SIN-110_supplier_invoice.pdf']), { tenantId: T, actor: 'service:mail-worker', source: 'google' });
    expect(r.linked).toEqual([{ shipmentId: shipment, rule: 'reference', ref: REF }]);
    expect(r.attachments.map((a) => a.outcome)).toEqual(['added', 'added', 'added']);
    const docs = await sql(async (t) => (await t.query(`SELECT doc_type, status FROM document WHERE shipment_id = $1 ORDER BY created_at`, [shipment])).rows);
    expect(docs).toEqual([1, 2, 3].map(() => ({ doc_type: 'supplier_invoice', status: 'applied' })));
    expect(await sql(async (t) => !!(await t.query(`SELECT extraction_v2 FROM company_setting`)).rows[0]?.extraction_v2)).toBe(false);   // the company never switched v2 on
    expect(await invoices()).toEqual([]); // nothing is made until the pass runs
  });
  it('the pass makes one invoice per document, matched to the job, and compares the lines with what was agreed', async () => {
    const r = await acc.post('/invoices/purchase/from-email', {});
    expect(r.body).toMatchObject({ recorded: 3, problems: 0 });
    const inv = await invoices();
    expect(inv.map((i) => [i.supplier_name, i.supplier_kind, i.invoice_no, i.currency, i.total, i.match_status, i.status, i.source])).toEqual([
      ['GULF STAR SHIPPING LINE LLC', 'carrier', 'GSL-INV-26-0412', 'USD', 4080, 'matched', 'checked', 'document'],
      ['SAMPLE PORT TERMINAL SERVICES WLL', 'terminal', 'SPT-26-8891', 'QAR', 3670, 'matched', 'checked', 'document'],
      ['SAMPLE ROAD HAULAGE LLC', 'haulier', 'SRH-5521', 'QAR', 1700, 'matched', 'checked', 'document'],
    ]);
    const by = (no: string) => inv.find((i) => i.invoice_no === no)!;
    expect((await lines(by('GSL-INV-26-0412').id)).map((l) => [l.description, l.result])).toEqual([['Ocean freight 40HC', 'ok'], ['Bunker adjustment factor', 'unexpected'], ['Documentation fee', 'unexpected']]);
    expect((await lines(by('SPT-26-8891').id)).map((l) => [l.description, l.result])).toEqual([['Terminal handling charge 40HC', 'over'], ['Storage 3 days', 'unexpected'], ['Customs duty paid on behalf of consignee', 'at_cost']]);
    expect((await lines(by('SRH-5521').id)).map((l) => [l.description, l.result])).toEqual([['Trucking Hamad Port to Doha warehouse', 'ok'], ['Waiting time 4 hours', 'unexpected']]);
  });
  it('each invoice with differences is a task for the file\'s owner, linking the invoice; nothing is posted', async () => {
    const t = await tasks();
    expect(t).toHaveLength(3);
    expect(t.map((x) => x.title).sort()).toEqual([
      expect.stringMatching(/GULF STAR SHIPPING LINE LLC invoice GSL-INV-26-0412 on J-26-00777: 2 lines differ/),
      expect.stringMatching(/SAMPLE PORT TERMINAL SERVICES WLL invoice SPT-26-8891 on J-26-00777: 2 lines differ/),
      expect.stringMatching(/SAMPLE ROAD HAULAGE LLC invoice SRH-5521 on J-26-00777: 1 line differ/),
    ].sort((a, b) => String(a).localeCompare(String(b))));
    expect((await invoices()).filter((i) => i.status === 'posted')).toEqual([]);
    expect((await acc.get('/tasks')).body.tasks.filter((x: { source: string }) => x.source === 'task')).toHaveLength(3);
  });
  it('running the pass again, or the same invoices arriving again, adds nothing', async () => {
    expect((await acc.post('/invoices/purchase/from-email', {})).body).toMatchObject({ recorded: 0, problems: 0 });
    await ingestMail(deps, mail(['SIN-108_supplier_invoice.pdf'], `Again, ${REF}`), { tenantId: T, actor: 'service:mail-worker', source: 'google' });
    expect((await acc.post('/invoices/purchase/from-email', {})).body).toMatchObject({ recorded: 0, problems: 0 });
    expect(await invoices()).toHaveLength(3);
    expect(await tasks()).toHaveLength(3);
  });
});

describe('a document the pass cannot use is shown to Accounts, not lost', () => {
  const field = (n: number, d: string, amt: string): Record<string, [string, 'text' | 'money']> => ({ [`invoice.lines[${n}].description`]: [d, 'text'], [`invoice.lines[${n}].amount`]: [amt, 'money'] });
  const base = (no: string, total: string): Record<string, [string, never]> => ({ 'parties.supplier_name': ['Dune Warehousing LLC', 'party_name'], 'refs.document_no': [no, 'reference'], 'charges.currency': ['QAR', 'currency'], 'charges.total_amount': [total, 'money'] } as never);
  it('lines that do not add up to the printed total: no invoice is made, a task says so', async () => {
    await addDocument(db, T, shipment, 'supplier_invoice', { ...base('DW-1', '999.00'), ...field(0, 'Storage 5 days', '500.00'), ...field(1, 'Handling', '100.00') } as never);
    expect((await acc.post('/invoices/purchase/from-email', {})).body).toMatchObject({ recorded: 0, problems: 1 });
    expect((await invoices()).some((i) => i.invoice_no === 'DW-1')).toBe(false);
    const note = (await acc.get('/invoices/intake')).body as Array<{ outcome: string; note: string }>;
    expect(note[0]).toMatchObject({ outcome: 'not_adding_up' });
    expect(note[0]!.note).toMatch(/add up to 600 QAR but the invoice says 999 QAR/);
    expect((await tasks()).some((x) => /needs a person/.test(x.title))).toBe(true);
  });
  it('a document with no readable supplier or lines is shown the same way', async () => {
    await addDocument(db, T, shipment, 'supplier_invoice', { 'refs.document_no': ['X-1', 'reference'] } as never);
    expect((await acc.post('/invoices/purchase/from-email', {})).body).toMatchObject({ recorded: 0, problems: 1 });
    expect(((await acc.get('/invoices/intake')).body as Array<{ outcome: string }>).map((x) => x.outcome).sort()).toEqual(['not_adding_up', 'unreadable']);
  });
  it('the same supplier invoice number read twice is a duplicate, said so', async () => {
    await addDocument(db, T, shipment, 'supplier_invoice', { ...base('SRH-5521', '300.00'), 'parties.supplier_name': ['SAMPLE ROAD HAULAGE LLC', 'party_name'], ...field(0, 'Waiting time 4 hours', '300.00') } as never);
    expect((await acc.post('/invoices/purchase/from-email', {})).body).toMatchObject({ recorded: 0, problems: 1 });
    expect(((await acc.get('/invoices/intake')).body as Array<{ outcome: string }>).map((x) => x.outcome)).toContain('duplicate');
  });
  it('a document still waiting for a person to confirm its figures is not used', async () => {
    await addDocument(db, T, shipment, 'supplier_invoice', { ...base('DW-REVIEW', '100.00'), ...field(0, 'Storage', '100.00') } as never, 'review');
    expect((await acc.post('/invoices/purchase/from-email', {})).body).toMatchObject({ recorded: 0, problems: 0 });
    expect((await invoices()).some((i) => i.invoice_no === 'DW-REVIEW')).toBe(false);
  });
  it('with no job reference the invoice is matched through the shipment the mail was filed on; with two jobs on it, a person is asked', async () => {
    await addDocument(db, T, shipment, 'supplier_invoice', { ...base('DW-2', '100.00'), ...field(0, 'Storage', '100.00') } as never);
    expect((await acc.post('/invoices/purchase/from-email', {})).body).toMatchObject({ recorded: 1 });
    expect((await invoices()).find((i) => i.invoice_no === 'DW-2')).toMatchObject({ match_status: 'matched', supplier_kind: 'warehouse' });
    await sql((t) => t.query(`INSERT INTO job (tenant_id, reference, current_department, stage, created_by, shipment_id) VALUES (app_current_tenant(), $1, 'sales', 's', 'test', $2)`, [`J-OTHER-${run}`, shipment]));
    await addDocument(db, T, shipment, 'supplier_invoice', { ...base('DW-3', '100.00'), ...field(0, 'Storage', '100.00') } as never);
    await acc.post('/invoices/purchase/from-email', {});
    expect((await invoices()).find((i) => i.invoice_no === 'DW-3')).toMatchObject({ match_status: 'unmatched' });
    expect((await tasks()).some((x) => /DW-3 came by email and no job matches/.test(x.title))).toBe(true);
  });
  it('only Accounts, Owners and Managers can read the intake or run the pass', async () => {
    expect((await sales.get('/invoices/intake')).status).toBe(403);
    expect((await sales.post('/invoices/purchase/from-email', {})).status).toBe(403);
  });
});
