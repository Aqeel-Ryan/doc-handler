import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { chaseTick, closePdfEngine, quoteHtml, quotePdfData, rates, renderQuotePdf } from '@marsa/module-workflow';
import { PdfTextLayerOcr } from '@marsa/platform';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/**
 * Phase 7 through the real routes, on SYNTHETIC rate sheets (fixtures/rates): the import wizard, quotes built only from imported sheets (FCL and LCL, surcharges, Incoterm), margin
 * rules hidden from roles without margin.view, the bilingual PDF, the archive and win rate, expiry, and the booking made when a customer accepts.
 */
let db: Db, T: string, api: Awaited<ReturnType<typeof startApi>>;
let owner: Client, sales: Client, coord: Client, ops: Client, fin: Client;
let coordId: string, salesId: string;
const run = randomUUID().slice(0, 6);
const NOW = new Date('2026-11-20T10:00:00Z');
const xlsx = fs.readFileSync(path.resolve(import.meta.dirname, '../../../fixtures/rates/sample-rates.xlsx'));
const sql = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);
let partner: string, sheetId: string, argus: string;
const form = (file: Buffer, name: string, fields: Record<string, string>) => { const f = new FormData(); f.set('file', new Blob([file]), name); for (const [k, v] of Object.entries(fields)) f.set(k, v); return f; };
const RATE_MAP = { mode: 0, origin_port: 1, destination_port: 2, container_type: 3, amount: 4, currency: 5, minimum: 6, transit_days: 7, carrier: 8, valid_from: 9, valid_to: 10, notes: 11 };
const SUR_MAP = { code: 0, name: 1, section: 2, basis: 3, amount: 4, currency: 5, mode: 6 };
let seq = 0;
async function job(o: Record<string, unknown> = {}) {
  const f = { mode: 'FCL', origin_port: 'Jebel Ali', origin_country: 'AE', destination_port: 'Hamad Port', destination_country: 'QA', container_type: '40HC', container_count: 2, incoterm: 'FOB', customer_name: 'Argus Trading', customer_email: 'buyer@argus.example', commodity: 'Spare parts', ready_date: '2026-12-01', ...o };
  const ref = `QJ-${run}-${++seq}`;
  const cols = Object.keys(f);
  return sql(async (t) => (await t.query(`INSERT INTO job (tenant_id, reference, current_department, stage, created_by, direction, ${cols.join(', ')}) VALUES (app_current_tenant(), $1, 'sales', 'sourcing', 'test', 'import', ${cols.map((_, i) => `$${i + 2}`).join(', ')}) RETURNING id`, [ref, ...Object.values(f)])).rows[0].id as string);
}
const build = (id: string) => sales.post(`/jobs/${id}/quotes/build-from-sheets`, {});
const quotes = (id: string) => sql(async (t) => (await t.query(`SELECT id, status, total_amount::float8 AS total, currency, charges, rate_line_id, notes FROM partner_quote WHERE job_id = $1 ORDER BY received_at`, [id])).rows as Array<{ id: string; status: string; total: number; currency: string; charges: Array<{ section: string; total: number; currency: string; label: string }>; rate_line_id: string | null; notes: string }>);

beforeAll(async () => {
  db = await setupDb(); T = await newTenant(db, 'Rates');
  api = await startApi(testDeps(db, () => NOW));
  const mk = async (r: 'owner' | 'sales_manager' | 'sales_coordinator' | 'operations' | 'finance') => { const u = await newUser(db, T, r, r === 'sales_coordinator' ? { department: 'sales' } : {}); if (r === 'sales_coordinator') coordId = u.id; if (r === 'sales_manager') salesId = u.id; return new Client(api.base).signIn(u.email); };
  owner = await mk('owner'); sales = await mk('sales_manager'); coord = await mk('sales_coordinator'); ops = await mk('operations'); fin = await mk('finance');
  partner = await sql(async (t) => (await t.query(`INSERT INTO freight_partner (tenant_id, name, kind) VALUES (app_current_tenant(), $1, 'shipping_line') RETURNING id`, [`Alpha Lines (synthetic) ${run}`])).rows[0].id as string);
  argus = await sql(async (t) => (await t.query(`INSERT INTO client (tenant_id, name, name_key, emails, created_by) VALUES (app_current_tenant(), 'Argus Trading', $1, '{buyer@argus.example}', 'test') RETURNING id`, [`argustrading${run}`])).rows[0].id as string);
  await sql((t) => t.query(`INSERT INTO client (tenant_id, name, name_key, emails, created_by) VALUES (app_current_tenant(), 'Zenith Foods', $1, '{ap@zenith.example}', 'test')`, [`zenithfoods${run}`]));
});
afterAll(async () => { await closePdfEngine(); await api.close(); await db.end(); });

describe('the rate sheet import wizard (Excel, mapping, validation report)', () => {
  it('reads the workbook: its sheets, the headers, a sample, and a suggested column for each field', async () => {
    const p = await sales.req('POST', '/rates/import/preview', form(xlsx, 'rates.xlsx', { dataset: 'rates' }));
    expect(p.body).toMatchObject({ sheets: ['Rates', 'Surcharges'], sheet: 'Rates', rows: 8 });
    expect(p.body.suggested).toMatchObject({ mode: 0, origin_port: 1, destination_port: 2, container_type: 3, amount: 4, currency: 5, minimum: 6, transit_days: 7, carrier: 8, valid_from: 9, valid_to: 10, notes: 11 });
    const s = await sales.req('POST', '/rates/import/preview', form(xlsx, 'rates.xlsx', { dataset: 'surcharges', sheet: 'Surcharges' }));
    expect(s.body).toMatchObject({ sheet: 'Surcharges', rows: 5, suggested: { code: 0, name: 1, section: 2, basis: 3, amount: 4, currency: 5, mode: 6 } });
    expect((await sales.req('POST', '/rates/import/preview', form(xlsx, 'rates.xlsx', { sheet: 'Nope' }))).status).toBe(400);
  });
  it('only Sales, Owner and Managers import; Operations and Finance are refused', async () => {
    for (const c of [ops, fin]) expect((await c.req('POST', '/rates/import/preview', form(xlsx, 'rates.xlsx', {}))).status).toBe(403);
  });
  it('the validation report names every row: ok, warned, skipped, and says why; a wrong mapping is refused before anything is read', async () => {
    const v = await sales.req('POST', '/rates/import/validate', form(xlsx, 'rates.xlsx', { dataset: 'rates', mapping: JSON.stringify(RATE_MAP), defaults: '{}' }));
    expect(v.status).toBe(200);
    expect(v.body).toMatchObject({ total: 8, skip: 3 });
    const skipped = (v.body.rows as Array<{ status: string; messages: string[] }>).filter((r) => r.status === 'skip').map((r) => r.messages.join(' '));
    expect(skipped.join('\n')).toMatch(/Mode “XYZ” is not FCL, LCL, AIR, FTL or LTL/);
    expect(skipped.join('\n')).toMatch(/“n\/a” is not a number above zero/);
    expect(skipped.join('\n')).toMatch(/Valid-to is before valid-from/);
    expect(JSON.stringify(v.body.rows)).toMatch(/expired on 2026-10-31: kept, but it will not be used/);
    expect((await sales.req('POST', '/rates/import/validate', form(xlsx, 'rates.xlsx', { dataset: 'rates', mapping: JSON.stringify({ ...RATE_MAP, amount: 1 }), defaults: '{}' }))).status).toBe(400); // two fields on one column
    expect((await sales.req('POST', '/rates/import/validate', form(xlsx, 'rates.xlsx', { dataset: 'rates', mapping: JSON.stringify({ origin_port: 1 }), defaults: '{}' }))).status).toBe(400); // no amount column
  });
  it('commits the good rows as a sheet for a partner; the same file twice is refused; surcharges attach once', async () => {
    const meta = JSON.stringify({ partner_id: partner, name: 'Alpha FCL/LCL GCC', label: 'Nov 2026', kind: 'contract' });
    const c = await sales.req('POST', '/rates/import/commit', form(xlsx, 'rates.xlsx', { dataset: 'rates', mapping: JSON.stringify(RATE_MAP), defaults: '{}', meta }));
    expect(c.body).toMatchObject({ rates: 5, skipped: 3, supersedes: null });
    sheetId = c.body.id;
    expect((await sales.req('POST', '/rates/import/commit', form(xlsx, 'rates.xlsx', { dataset: 'rates', mapping: JSON.stringify(RATE_MAP), defaults: '{}', meta }))).status).toBe(409);
    const s = await sales.req('POST', '/rates/import/commit', form(xlsx, 'rates.xlsx', { dataset: 'surcharges', sheet: 'Surcharges', mapping: JSON.stringify(SUR_MAP), defaults: '{}', sheet_id: sheetId }));
    expect(s.body).toMatchObject({ surcharges: 5 });
    expect((await sales.req('POST', '/rates/import/commit', form(xlsx, 'rates.xlsx', { dataset: 'surcharges', sheet: 'Surcharges', mapping: JSON.stringify(SUR_MAP), defaults: '{}', sheet_id: sheetId }))).status).toBe(409);
    const list = (await sales.get('/rates/sheets')).body as Array<{ id: string; rate_rows: number; surcharge_rows: number; partner: string; lanes: number; ends: string }>;
    const mine = list.find((x) => x.id === sheetId)!;
    expect(mine).toMatchObject({ rate_rows: 5, surcharge_rows: 5, lanes: 2, ends: '2027-01-31' });
  });
});

describe('a quote built only from the imported sheets', () => {
  it('FCL, FOB: freight x containers + freight surcharges (a fixed one and a percentage) become the all-in; destination charges are kept as a charge line; every number points at the sheet and line', async () => {
    const id = await job();
    const r = await build(id);
    expect(r.body).toMatchObject({ created: 1 });
    expect(r.body.options[0]).toMatchObject({ partner: expect.stringContaining('Alpha Lines'), currency: 'USD', total: 3285 }); // 2 x 1450 + BAF 2 x 120 + 5% of 2900
    const q = (await quotes(id))[0]!;
    expect(q).toMatchObject({ status: 'received', total: 3285, currency: 'USD' });
    expect(q.rate_line_id).toBeTruthy();
    expect(q.charges.find((c) => c.section === 'destination')).toMatchObject({ currency: 'QAR', total: 900 });
    expect(q.notes).toMatch(/From rate sheet “Alpha FCL\/LCL GCC” \(Nov 2026\), line \d+/);
    const lines = r.body.options[0].lines as Array<{ label: string; source: { sheet: string; line: number; kind: string } }>;
    expect(lines.every((l) => l.source.sheet === 'Alpha FCL/LCL GCC' && l.source.line >= 2)).toBe(true);
    expect(lines.map((l) => l.label)).toEqual(expect.arrayContaining(['Ocean freight', 'Bunker adjustment', 'Low sulphur surcharge', 'Terminal handling (destination)']));
  });
  it('the Incoterm decides what the quote must carry: EXW also needs origin charges (the sheet has them); CIF needs only destination', async () => {
    const exw = (await build(await job({ incoterm: 'EXW' }))).body.options[0];
    expect(exw.lines.map((l: { section: string }) => l.section)).toContain('origin');
    expect(exw.warnings).toEqual([]);
    const lcl = await build(await job({ mode: 'LCL', container_type: null, container_count: null, volume_cbm: 9, incoterm: 'FOB' }));
    const o = lcl.body.options[0];
    expect(o).toMatchObject({ total: 342 }); // 38 x 9 cbm; the minimum (76) does not apply
    expect(o.lines.find((l: { label: string }) => l.label.startsWith('Terminal handling LCL'))).toMatchObject({ total: 162, currency: 'QAR' }); // 18 QAR x 9 cbm
    const small = await build(await job({ mode: 'LCL', container_type: null, container_count: null, volume_cbm: 1, incoterm: 'FOB' }));
    expect(small.body.options[0]).toMatchObject({ total: 76 }); // the sheet's minimum
    expect(small.body.options[0].warnings.join(' ')).toMatch(/minimum charge/);
  });
  it('a rate that is missing is reported, never filled in: no lane, no such container type, expired rates, no container type on the job', async () => {
    const none = (await build(await job({ origin_port: 'Colombo', origin_country: 'LK' }))).body;
    expect(none).toMatchObject({ created: 0, notes: [expect.stringMatching(/No rate for Colombo \(LKCMB\) to Hamad Port \(QAHMD\) \(FCL\)/)] });
    const unknown = (await build(await job({ origin_port: 'Mumbai', origin_country: 'IN' }))).body; // not in the reference table: a question, not a guess
    expect(unknown).toMatchObject({ created: 0, ports: [{ field: 'origin', raw: 'Mumbai' }], notes: [expect.stringMatching(/Confirm which port “Mumbai” is/)] });
    const wrongType = (await build(await job({ container_type: '40GP' }))).body;
    expect(wrongType.created).toBe(0);
    expect(wrongType.skipped[0].reason).toMatch(/No 40GP rate on this lane \(it has 20GP, 40HC\)/);
    const noType = (await build(await job({ container_type: null }))).body;
    expect(noType.skipped[0].reason).toMatch(/job has no container type/);
    // a lane whose only rates have expired (its own sheet)
    const p2 = await sql(async (t) => (await t.query(`INSERT INTO freight_partner (tenant_id, name) VALUES (app_current_tenant(), $1) RETURNING id`, [`Old Lines ${run}`])).rows[0].id as string);
    await sql(async (t) => {
      const sid = (await t.query(`INSERT INTO rate_sheet (tenant_id, partner_id, name, label, file_sha256, rate_rows, uploaded_by) VALUES (app_current_tenant(), $1, 'Old', 'v0', $2, 1, 'test') RETURNING id`, [p2, 'e'.repeat(64)])).rows[0].id as string;
      await t.query(`INSERT INTO rate_line (tenant_id, sheet_id, mode, origin_port, origin_key, origin_country, destination_port, destination_key, destination_country, container_type, amount, currency, valid_to, source_line) VALUES (app_current_tenant(), $1, 'FCL', 'Karachi', 'karachi', 'PK', 'Hamad Port', 'hamad', 'QA', '40HC', 2000, 'USD', '2026-11-10', 2)`, [sid]);
    });
    const gone = (await build(await job({ origin_port: 'Karachi', origin_country: 'PK' }))).body;
    expect(gone.created).toBe(0);
    expect(gone.skipped[0].reason).toMatch(/expired or not started/);
  });
  it('a rebuild makes the earlier sheet-built quote stale; a person without the right cannot build', async () => {
    const id = await job();
    await build(id); await build(id);
    expect((await quotes(id)).map((q) => q.status)).toEqual(['stale', 'received']);
    expect((await fin.post(`/jobs/${id}/quotes/build-from-sheets`, {})).status).toBeGreaterThanOrEqual(403);
  });
});

describe('margin rules: most specific wins, suggested not applied, hidden without margin.view', () => {
  let jobArgus: string, jobOther: string, jobLcl: string;
  beforeAll(async () => {
    jobArgus = await job(); jobOther = await job({ customer_name: 'Zenith Foods', customer_email: 'ap@zenith.example' }); jobLcl = await job({ mode: 'LCL', container_type: null, container_count: null, volume_cbm: 9, customer_name: 'Zenith Foods', customer_email: 'ap@zenith.example' });
    for (const id of [jobArgus, jobOther, jobLcl]) await build(id);
    for (const id of [jobArgus, jobOther, jobLcl]) { const q = (await quotes(id)).find((x) => x.status === 'received')!; await sql((t) => t.query(`UPDATE job SET selected_quote_id = $2 WHERE id = $1`, [id, q.id])); }
  });
  const suggestion = async (id: string) => { const r = await owner.get(`/jobs/${id}/sales`); return r.body.margin_suggestion as { pct: number; why: string } | null; };
  it('with no rule there is no suggestion (the company default is only a starting value)', async () => { expect(await suggestion(jobArgus)).toBeNull(); });
  it('rules are made by those who may manage margins; a rule needs a condition; the same rule twice is refused; a bad percentage is refused', async () => {
    expect((await fin.post('/margin-rules', { mode: 'FCL', margin_pct: 8 })).status).toBe(403);
    expect((await ops.post('/margin-rules', { mode: 'FCL', margin_pct: 8 })).status).toBeGreaterThanOrEqual(403);
    expect((await sales.post('/margin-rules', { margin_pct: 8 })).status).toBe(400);
    expect((await sales.post('/margin-rules', { mode: 'FCL', margin_pct: 120 })).status).toBe(400);
    expect((await sales.post('/margin-rules', { mode: 'FCL', margin_pct: 8 })).status).toBe(200);
    expect((await sales.post('/margin-rules', { mode: 'FCL', margin_pct: 9 })).status).toBe(409);
    await sales.post('/margin-rules', { origin_country: 'AE', destination_country: 'QA', margin_pct: 10, note: 'GCC lane' });
    await sales.post('/margin-rules', { client_id: argus, margin_pct: 12 });
    await sales.post('/margin-rules', { client_id: argus, partner_id: partner, margin_pct: 15 });
  });
  it('the most specific rule that matches wins: customer + line over customer over lane over mode', async () => {
    expect(await suggestion(jobArgus)).toMatchObject({ pct: 15, why: expect.stringMatching(/customer Argus Trading, line Alpha Lines/) });
    expect(await suggestion(jobOther)).toMatchObject({ pct: 10, why: expect.stringMatching(/Margin rule: from AE, to QA = 10%/) });
    expect(await suggestion(jobLcl)).toMatchObject({ pct: 10 }); // the FCL rule does not apply to LCL
  });
  it('switching a rule off falls back to the next one; the suggestion is not applied: Sales still confirms the margin', async () => {
    const rules = (await sales.get('/margin-rules')).body as Array<{ id: string; margin_pct: number; client_id: string | null; partner_id: string | null }>;
    const top = rules.find((r) => r.margin_pct === 15)!;
    await sales.post(`/margin-rules/${top.id}/active`, { active: false });
    expect(await suggestion(jobArgus)).toMatchObject({ pct: 12 });
    const r = await owner.post(`/jobs/${jobArgus}/customer-quote`, {}); // no margin typed: nothing is drafted
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.body)).toMatch(/Confirm the margin for this shipment/);
    expect((await owner.post(`/jobs/${jobArgus}/customer-quote`, { margin_pct: 12 })).status).toBe(200);
  });
  it('people without margin.view never see rules, suggestions, cost or margin', async () => {
    expect((await coord.get('/margin-rules')).status).toBe(404);
    await sql((t) => t.query(`UPDATE job SET assignee_user_id = $2 WHERE id = $1`, [jobArgus, salesId]));
    expect((await owner.post(`/team/coordinators/${coordId}`, { sales_manager_ids: [salesId] })).status).toBe(200);
    const cv = await coord.get(`/jobs/${jobArgus}/sales`);
    expect(cv.status).toBe(200);
    const v = cv.body;
    expect(v.margin_suggestion).toBeUndefined();
    expect(v.margin).toBeNull();
    expect(JSON.stringify(v.customer_quote)).not.toMatch(/cost_amount|margin_pct|cost_basis/);
    const sellerView = (await owner.get(`/jobs/${jobArgus}/sales`)).body;
    expect(sellerView.customer_quote).toMatchObject({ margin_pct: 12 });
  });
});

describe('the quotation PDF (bilingual, branded, no cost and no margin)', () => {
  it('shows the sell price split over what the Incoterm makes ours, adding up to the total; never the cost, the margin, the partner or the sheet', async () => {
    const id = await job({ incoterm: 'FOB', customer_name: 'أرغوس الشرق الأوسط' });
    await build(id);
    const q = (await quotes(id)).find((x) => x.status === 'received')!;
    await sql((t) => t.query(`UPDATE job SET selected_quote_id = $2 WHERE id = $1`, [id, q.id]));
    await owner.post(`/jobs/${id}/customer-quote`, { margin_pct: 20 });
    const data = await sql((t) => quotePdfData(t, id, NOW));
    const total = data.lines.reduce((a, l) => Math.round((a + l.amount) * 100) / 100, 0);
    expect(total).toBe(data.quote.total);
    expect(data.lines.map((l) => l.labelEn)).toEqual(['Ocean freight', 'Destination charges']);
    expect(data.lines.every((l) => /[؀-ۿ]/.test(l.labelAr))).toBe(true);
    const flat = JSON.stringify(data);
    expect(flat).not.toMatch(/margin|cost|Alpha Lines|Alpha FCL|rate_line|build|3285/i);
    const pdf = await owner.getRaw(`/jobs/${id}/quote.pdf`);
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get('content-type')).toBe('application/pdf');
    const bytes = Buffer.from(await pdf.arrayBuffer());
    expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
    const text = (await new PdfTextLayerOcr().extract(new Uint8Array(bytes), 'application/pdf')).pages.flatMap((p) => p.blocks.map((b) => b.text)).join(' ');
    expect(text).toMatch(/Quotation/);
    expect(text).toMatch(/[\uFE70-\uFEFF]/); // shaped Arabic (a text layer reads Arabic as presentation forms; the order is checked by eye, see docs/guides/quotes)
    expect(text).toMatch(new RegExp(data.quote.total.toLocaleString('en-US', { minimumFractionDigits: 2 }).replace('.', '\\.')));
    expect(text).not.toMatch(/3,285|Alpha Lines|margin/i);
  });
  it('branding: colour, Arabic name, contact, terms the company wrote (none by default) and a PNG logo; only Owner/Manager set it', async () => {
    expect((await sales.post('/settings/branding', { brand_color: '#112233' })).status).toBeGreaterThanOrEqual(403);
    expect((await owner.post('/settings/branding', { brand_color: 'blue' })).status).toBe(400);
    expect((await owner.post('/settings/branding', { brand_color: '#112233', brand_name_ar: 'ريتس للشحن', brand_contact: 'Doha · sales@example.com', quote_terms_en: 'Subject to space.', quote_terms_ar: 'خاضع للتوفر.' })).status).toBe(200);
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40)]);
    expect((await owner.req('POST', '/settings/branding/logo', form(Buffer.from('not an image'), 'x.png', {}))).status).toBe(400);
    expect((await owner.req('POST', '/settings/branding/logo', form(png, 'logo.png', {}))).status).toBe(200);
    expect((await owner.get('/settings/branding')).body).toMatchObject({ brand_color: '#112233', has_logo: true, brand_logo_type: 'image/png' });
    const id = (await sql(async (t) => (await t.query(`SELECT job_id FROM customer_quote ORDER BY created_at DESC LIMIT 1`)).rows[0].job_id)) as string;
    const d = await sql((t) => quotePdfData(t, id, NOW));
    expect(d.brand).toMatchObject({ color: '#112233', nameAr: 'ريتس للشحن', termsEn: 'Subject to space.', logo: { type: 'image/png' } });
  });
});

describe('won, lost, expired: the archive and the win rate', () => {
  it('accepting makes the booking (once) from the job; declining keeps the reason; a sent quote past its date expires; the win rate counts the decided ones', async () => {
    const won = await job(), lost = await job(), lapsed = await job({ customer_name: 'Zenith Foods', customer_email: 'ap@zenith.example' });
    for (const id of [won, lost, lapsed]) {
      await build(id);
      const q = (await quotes(id)).find((x) => x.status === 'received')!;
      await sql((t) => t.query(`UPDATE job SET selected_quote_id = $2 WHERE id = $1`, [id, q.id]));
      expect((await owner.post(`/jobs/${id}/customer-quote`, { margin_pct: 10 })).status).toBe(200);
      await sql((t) => t.query(`UPDATE customer_quote SET status = 'sent' WHERE job_id = $1 AND status = 'draft'`, [id]));
    }
    // accepted: the booking is made from the job and the quotation
    expect((await owner.post(`/jobs/${won}/customer-accepted`, {})).status).toBe(200);
    const bk = await sql(async (t) => (await t.query(`SELECT b.* FROM booking b JOIN customer_quote q ON q.id = b.customer_quote_id WHERE q.job_id = $1`, [won])).rows);
    expect(bk).toHaveLength(1);
    expect(bk[0]).toMatchObject({ job_id: won, origin_port: 'Jebel Ali', destination_port: 'Hamad Port', mode: 'FCL', container_type: '40HC', container_count: 2, incoterm: 'FOB', client_name: 'Argus Trading' });
    expect(['draft', 'needs_info', 'ready']).toContain(bk[0].status);
    await owner.post(`/jobs/${won}/customer-accepted`, {}); // again: not a second booking
    expect(await sql(async (t) => Number((await t.query(`SELECT count(*) AS n FROM booking WHERE job_id = $1`, [won])).rows[0].n))).toBe(1);
    // declined with a reason
    expect((await owner.post(`/jobs/${lost}/customer-declined`, { reason: 'Found a cheaper line' })).status).toBe(200);
    // expired: sent, validity passed
    await sql((t) => t.query(`UPDATE customer_quote SET valid_until = '2026-11-10' WHERE job_id = $1`, [lapsed]));
    expect(await rates.expireQuotes(db, T, NOW)).toBeGreaterThanOrEqual(1);
    expect(await rates.expireQuotes(db, T, NOW)).toBe(0); // only once
    const a = (await owner.get('/quotes/archive')).body as { rows: Array<{ status: string; lost_reason: string | null; margin_pct?: number }>; stats: { won: number; lost: number; expired: number; winRatePct: number | null; lostReasons: Array<{ reason: string }> } };
    expect(a.stats.won).toBeGreaterThanOrEqual(1);
    expect(a.stats.lost).toBeGreaterThanOrEqual(1);
    expect(a.stats.expired).toBeGreaterThanOrEqual(1);
    expect(a.stats.winRatePct).toBeCloseTo((a.stats.won / (a.stats.won + a.stats.lost + a.stats.expired)) * 100, 0);
    expect(a.stats.lostReasons.map((r) => r.reason)).toContain('Found a cheaper line');
    expect(a.rows.find((r) => r.status === 'rejected')!.lost_reason).toBe('Found a cheaper line');
    expect(a.rows[0]!.margin_pct).toBeDefined();
    // without margin.view the archive has no margin
    const c = (await coord.get('/quotes/archive')).body as { rows: Array<Record<string, unknown>> };
    expect(c.rows.length).toBeGreaterThan(0);
    expect(c.rows.every((r) => !('margin_pct' in r))).toBe(true);
    expect((await ops.get('/quotes/archive')).status).toBe(404);
    expect((await owner.get('/quotes/archive?status=expired')).body.rows.every((r: { status: string }) => r.status === 'expired')).toBe(true);
  });
});

describe('contract-rate expiry and follow-ups', () => {
  it('a sheet nearing its end alerts the sales people once; once it has ended it says so, once; the window is a setting', async () => {
    const alpha = () => sales.get('/alerts?filter=all').then((r) => (r.body as Array<{ kind: string; data: { sheet: string; state: string; days: number; ends: string } }>).filter((a) => a.kind === 'rate_expiring' && a.data.sheet === 'Alpha FCL/LCL GCC'));
    const old = await rates.rateExpiryTick(db, T, NOW);   // the lane-less 'Old' sheet from above ended on 10 Nov
    expect(old).toBeGreaterThanOrEqual(3);
    expect(await alpha()).toHaveLength(0);                  // Alpha ends 31 Jan 2027: not inside 14 days
    expect((await sales.post('/rates/settings', { rate_expiry_warn_days: 90 })).status).toBe(200);
    expect(await rates.rateExpiryTick(db, T, NOW)).toBeGreaterThanOrEqual(3); // owner, sales manager, coordinator
    expect(await rates.rateExpiryTick(db, T, NOW)).toBe(0);
    const mine = await alpha();
    expect(mine).toHaveLength(1);
    expect(mine[0]!.data).toMatchObject({ state: 'expiring', ends: '2027-01-31' });
    expect(await rates.rateExpiryTick(db, T, new Date('2027-02-05T10:00:00Z'))).toBeGreaterThanOrEqual(3);
    expect((await alpha()).map((a) => a.data.state).sort()).toEqual(['expired', 'expiring']);
    expect((await fin.post('/rates/settings', { rate_expiry_warn_days: 5 })).status).toBe(403);
  });
  it('a sent quotation with no answer gets a follow-up DRAFT (never sent by itself); sending it is a person\'s click through the ApprovalGate', async () => {
    const id = await job();
    await build(id);
    const q = (await quotes(id)).find((x) => x.status === 'received')!;
    await sql((t) => t.query(`UPDATE job SET selected_quote_id = $2 WHERE id = $1`, [id, q.id]));
    await owner.post(`/jobs/${id}/customer-quote`, { margin_pct: 10 });
    await sql((t) => t.query(`UPDATE job_message SET status = 'sent', sent_at = $2 WHERE job_id = $1 AND kind = 'customer_quote'`, [id, new Date(NOW.getTime() - 10 * 86_400_000)]));
    const did = await sql((t) => chaseTick(t, NOW));
    expect(did.join(' ')).toMatch(/drafted/i);
    const d = await sql(async (t) => (await t.query(`SELECT status, kind, chase_of FROM job_message WHERE job_id = $1 AND chase_of IS NOT NULL`, [id])).rows);
    expect(d).toEqual([expect.objectContaining({ status: 'draft', kind: 'chase' })]);
  });
});

describe('ports by UN/LOCODE: names, codes and the company\'s confirmed aliases', () => {
  const MAP = { mode: 0, origin_port: 1, destination_port: 2, container_type: 3, amount: 4, currency: 5, valid_to: 6 };
  const sheet = Buffer.from('Mode,POL,POD,Type,Rate,Cur,Valid to\nFCL,AEJEA,Hamad,20GP,700,USD,2027-02-28\nFCL,Jebel Ali,QAHMD,40GP,1100,USD,2027-02-28\nFCL,AEJEA,Hamad Container Terminal,40HC,1300,USD,2027-02-28\n');
  let p2: string;
  beforeAll(async () => { p2 = await sql(async (t) => (await t.query(`INSERT INTO freight_partner (tenant_id, name) VALUES (app_current_tenant(), $1) RETURNING id`, [`Code Lines ${run}`])).rows[0].id as string); });
  const validate = () => sales.req('POST', '/rates/import/validate', form(sheet, 'codes.csv', { dataset: 'rates', mapping: JSON.stringify(MAP), defaults: '{}' }));
  it('codes and reference names match by themselves; an unknown name is a question with suggestions, and the import waits for a person', async () => {
    const v = await validate();
    expect(v.body.ports).toEqual([expect.objectContaining({ raw: 'Hamad Container Terminal', rows: 1, suggestions: expect.arrayContaining([expect.objectContaining({ code: 'QAHMD' })]) })]);
    const meta = JSON.stringify({ partner_id: p2, name: 'Codes', label: 'v1' });
    const c = await sales.req('POST', '/rates/import/commit', form(sheet, 'codes.csv', { dataset: 'rates', mapping: JSON.stringify(MAP), defaults: '{}', meta }));
    expect(c.status).toBe(409);
    expect(JSON.stringify(c.body)).toMatch(/Confirm these ports first: Hamad Container Terminal\. MARSA does not guess a port/);
  });
  it('a person confirms the suggestion: it is saved as the company\'s alias and matches from then on; a code not in the table is refused', async () => {
    expect((await sales.post('/ports/aliases', { alias: 'Hamad Container Terminal', code: 'XXZZZ' })).status).toBe(400);
    expect((await sales.post('/ports/aliases', { alias: 'Hamad Container Terminal', code: 'QAHMD' })).status).toBe(200);
    expect((await validate()).body.ports).toEqual([]);
    const meta = JSON.stringify({ partner_id: p2, name: 'Codes', label: 'v1' });
    const c = await sales.req('POST', '/rates/import/commit', form(sheet, 'codes.csv', { dataset: 'rates', mapping: JSON.stringify(MAP), defaults: '{}', meta }));
    expect(c.body).toMatchObject({ rates: 3 });
    const codes = await sql(async (t) => (await t.query(`SELECT DISTINCT origin_code, destination_code FROM rate_line WHERE sheet_id = $1`, [c.body.id])).rows);
    expect(codes).toEqual([{ origin_code: 'AEJEA', destination_code: 'QAHMD' }]);
    expect(((await sales.get('/ports/aliases')).body as Array<{ alias: string; code: string }>).find((a) => a.alias === 'Hamad Container Terminal')).toMatchObject({ code: 'QAHMD' });
  });
  it('a job written with a name, a code or a confirmed alias finds the same rates; an alias can say what the company means by a reference name', async () => {
    for (const [o, d] of [['AEJEA', 'QAHMD'], ['Jebel Ali Port', 'Hamad'], ['Dubai Jebel Ali', 'Hamad Container Terminal']]) {
      const r = (await build(await job({ origin_port: o, destination_port: d, container_type: '20GP' }))).body;
      expect(r.options.some((x: { partner: string; total: number }) => x.partner.startsWith('Code Lines') && x.total === 1400), `${o} -> ${d}`).toBe(true); // 2 x 700
    }
    // "Doha port" is QADOH in the reference table; this company means Hamad
    expect((await build(await job({ destination_port: 'Doha port', destination_country: null }))).body.notes.join(' ')).toMatch(/QADOH/);
    expect((await sales.post('/ports/aliases', { alias: 'Doha port', code: 'QAHMD' })).status).toBe(200);
    expect((await build(await job({ destination_port: 'Doha port', destination_country: null, container_type: '20GP' }))).body.created).toBeGreaterThan(0);
  });
  it('an uncertain port on a job is a question with suggestions; once confirmed, the quote builds', async () => {
    const id = await job({ destination_port: 'Hamad Terminal 2', destination_country: null, container_type: '20GP' });
    const q = (await build(id)).body;
    expect(q).toMatchObject({ created: 0, ports: [{ field: 'destination', raw: 'Hamad Terminal 2', suggestions: expect.arrayContaining([expect.objectContaining({ code: 'QAHMD' })]) }] });
    await sales.post('/ports/aliases', { alias: 'Hamad Terminal 2', code: 'QAHMD' });
    expect((await build(id)).body.created).toBeGreaterThan(0);
  });
  it('a margin rule port is stored as its code; an unknown one is refused with suggestions', async () => {
    const bad = await sales.post('/margin-rules', { destination_port: 'Hamad Terminal 3', margin_pct: 7 });
    expect(bad.status).toBe(400);
    expect(JSON.stringify(bad.body)).toMatch(/did you mean Hamad QAHMD/);
    expect((await sales.post('/margin-rules', { destination_port: 'Hamad', origin_port: 'Jebel Ali', margin_pct: 7 })).status).toBe(200);
    const rule = ((await sales.get('/margin-rules')).body as Array<{ origin_key: string; destination_key: string; margin_pct: number }>).find((r) => r.margin_pct === 7)!;
    expect(rule).toMatchObject({ origin_key: 'AEJEA', destination_key: 'QAHMD' });
  });
});

describe('the PDF is rendered from HTML so Arabic and Latin mix on one line', () => {
  const sample = {
    brand: { name: 'Gulf Gate Logistics W.L.L', nameAr: 'غلف غيت للخدمات اللوجستية', color: '#0b5d66', contact: 'الدوحة · sales@example.com', termsEn: null, termsAr: 'وفق الحجز رقم BK-26-00017.', logo: null },
    quote: { reference: 'Q-26-00042', version: 2, date: '2026-11-20', validUntil: '2026-12-05', currency: 'QAR', total: 18450.5 },
    customer: 'شركة Argus Middle East W.L.L للتجارة',
    shipment: { mode: 'FCL', origin: 'Jebel Ali (AEJEA)', destination: 'ميناء حمد QAHMD', container: '2 x 40HC', cargo: 'قطع غيار Bosch طراز X-200', incoterm: 'FOB', readyDate: '2026-12-01', transitDays: 7 },
    lines: [{ labelEn: 'Ocean freight', labelAr: 'الشحن البحري 2 × 40HC', amount: 14200.25 }, { labelEn: 'Destination charges', labelAr: 'رسوم الوجهة في QAHMD', amount: 4250.25 }],
    notesAr: ['حاوية 40HC من AEJEA إلى QAHMD، المرجع Q-26-00042، بمبلغ QAR 18,450.50 لشركة Argus Middle East W.L.L.'],
  };
  it('every value is isolated with its own direction, the Arabic summary table runs right to left, and nothing is fetched', () => {
    const h = quoteHtml(sample);
    expect(h).toContain('<bdi dir="auto">شركة Argus Middle East W.L.L للتجارة</bdi>');
    expect(h).toContain('<bdi dir="auto">قطع غيار Bosch طراز X-200</bdi>');
    expect(h).toMatch(/<table class="price" dir="rtl">/);
    expect(h).toMatch(/<bdi dir="ltr">QAR 18,450\.50<\/bdi>/);
    expect(h).not.toMatch(/https?:\/\//); // fonts are embedded, nothing is loaded from outside
  });
  it('Chromium renders it: the mixed lines come out in the text with their codes, references and amounts intact', async () => {
    const bytes = await renderQuotePdf(sample);
    const text = (await new PdfTextLayerOcr().extract(new Uint8Array(bytes), 'application/pdf')).pages.flatMap((p) => p.blocks.map((b) => b.text)).join(' ');
    for (const token of ['40HC', 'QAHMD', 'AEJEA', 'Q-26-00042', 'QAR 18,450.50', 'Argus Middle East W.L.L', 'X-200', 'BK-26-00017', 'Bosch']) expect(text, token).toContain(token);
    expect(text).toMatch(/[\uFE70-\uFEFF]/); // the Arabic is there, shaped
  });
});
