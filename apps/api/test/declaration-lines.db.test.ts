import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { enableCountry, saveProfile } from '@marsa/module-workflow';
import { importTariff } from '@marsa/module-requirements';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';
import { addDocument } from './document-fixture.ts';

/** The goods lines of a declaration and its customs value, end to end: invoice lines proposed, a person confirms, the tariff edition of the job's country gives the rates, the estimate follows. */
const run = randomUUID().slice(0, 8);
let db: Db, T: string, api: Awaited<ReturnType<typeof startApi>>, O: Client, D: Client, jobId: string, shipmentId: string;
const sql = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);
const HS1 = '870323100001', HS2 = '123456789012';

beforeAll(async () => {
  db = await setupDb();
  T = await newTenant(db, 'Lines');
  api = await startApi(testDeps(db));
  O = await new Client(api.base).signIn((await newUser(db, T, 'owner', { email: `owner.${run}@us.example` })).email);
  await sql(async (t) => {
    await enableCountry(t, 'user:test', 'KW');
    const p = (await t.query(`SELECT fields FROM country_profile_version WHERE country = 'KW' AND version = 1`)).rows[0].fields;
    await saveProfile(t, 'user:test', 'KW', { ...p, customs_currency: { value: 'KWD', source: 'national currency', as_of: '2026-11-27' }, tariff_code_length: { value: 12, source: 'test', as_of: '2026-11-27' } }, null);
    await importTariff(t, 'test', { country: 'KW', name: `KW ${run}`, source: 'test tariff', effectiveFrom: '2026-01-01', text: `code,description_en,duty_percent,prohibited,unit,permit_authority\n${HS1},Cars,5,,u,\n${HS2},Widgets,10,,,\n690721000001,Ceramic floor tiles glazed,5,,m2,\n690721000002,Ceramic wall tiles unglazed,5,,m2,\n930120000001,Military weapons rocket launchers,0,yes,,Ministry of Interior\n`, audit: false });
  });
  D = await new Client(api.base).signIn((await newUser(db, T, 'customs_declarant', { department: 'customs', email: `declarant.${run}@us.example` })).email);
  jobId = (await O.post('/jobs/customs-request', { customer_name: 'Argus', customer_email: 'buyer@argus.example', direction: 'import', mode: 'FCL', origin_country: 'CN', destination_country: 'KW', commodity: 'Tiles' })).body.id;
  const shipment = await sql(async (t) => (await t.query(`INSERT INTO shipment (tenant_id, reference, direction, mode) VALUES (app_current_tenant(), $1, 'import', 'FCL') RETURNING id`, [`LN-${run}`])).rows[0].id as string);
  shipmentId = shipment;
  await sql((t) => t.query(`UPDATE job SET shipment_id = $2, destination_port = 'KWSAA' WHERE id = $1`, [jobId, shipment]));
  await addDocument(db, T, shipment, 'commercial_invoice', {
    'commercial.lines[0].description': ['Passenger cars', 'text'], 'commercial.lines[0].hs_code': ['8703.23.10.0001', 'hs_code'], 'commercial.lines[0].quantity': ['2', 'text'], 'commercial.lines[0].unit': ['pcs', 'text'], 'commercial.lines[0].amount': ['1,000.00', 'money'],
    'commercial.lines[1].description': ['Widgets', 'text'], 'commercial.lines[1].amount': ['1,000.00', 'money'], 'commercial.lines[1].net_weight_kg': ['50 KGS', 'weight_kg'],
  });
});
afterAll(async () => { await api.close(); await db.end(); });

describe('goods lines', () => {
  it('the invoice’s lines are proposed, not saved; a person confirms them and fills what the invoice lacks', async () => {
    const found = (await O.get(`/jobs/${jobId}/declaration/lines/from-invoice`)).body as Array<Record<string, unknown>>;
    expect(found).toHaveLength(2);
    expect(found[0]).toMatchObject({ description_en: 'Passenger cars', hs_code: HS1, quantity: 2, unit: 'PCS', value: 1000 });
    expect(found[1]).toMatchObject({ description_en: 'Widgets', hs_code: null, value: 1000, net_weight_kg: 50 });
    expect((await O.get(`/jobs/${jobId}/declaration/lines`)).body.lines).toHaveLength(0);
    found[1]!.hs_code = HS2;
    found[1]!.description_ar = 'أدوات';
    expect((await O.req('PUT', `/jobs/${jobId}/declaration/lines`, { lines: found })).status).toBe(200);
    const saved = (await O.get(`/jobs/${jobId}/declaration/lines`)).body.lines;
    expect(saved.map((l: { line_no: number }) => l.line_no)).toEqual([1, 2]);
    expect(saved[1].description_ar).toBe('أدوات');
  });

  it('a code that is not 12 digits, an origin that is not two letters or a negative value is refused', async () => {
    const line = { description_en: 'x', description_ar: null, hs_code: null, origin_country: null, quantity: null, unit: null, value: 1, net_weight_kg: null };
    expect((await O.req('PUT', `/jobs/${jobId}/declaration/lines`, { lines: [{ ...line, hs_code: '8703' }] })).status).toBe(400);
    expect((await O.req('PUT', `/jobs/${jobId}/declaration/lines`, { lines: [{ ...line, origin_country: 'CHN' }] })).status).toBeGreaterThanOrEqual(400);
    expect((await O.req('PUT', `/jobs/${jobId}/declaration/lines`, { lines: [{ ...line, value: -5 }] })).status).toBeGreaterThanOrEqual(400);
    expect((await O.get(`/jobs/${jobId}/declaration/lines`)).body.lines).toHaveLength(2); // nothing was lost by the refused saves
  });
});

describe('customs value and estimate', () => {
  const val = { incoterm: 'FOB', currency: 'USD', freight: null, insurance: null, other_costs: null, other_note: null, exchange_rate: null, rate_source: null, rate_date: null, origin_charges: null, inland_place: false, place_beyond_port: false, post_arrival_transport: null, included_duty_vat: null, shown_separately: false, separately_evidence: null };

  it('with nothing entered it names what is missing and estimates nothing', async () => {
    await O.req('PUT', `/jobs/${jobId}/declaration/valuation`, val);
    const e = (await O.get(`/jobs/${jobId}/declaration/lines`)).body.estimate;
    expect(e.cif).toBeNull();
    expect(e.duty).toBeNull();
    expect(e.problems).toEqual(expect.arrayContaining(['Freight is not entered, and FOB does not include it.', 'Insurance is not entered, and FOB does not include it.', expect.stringMatching(/No exchange rate from USD to KWD/)]));
  });

  it('an exchange rate needs its source and date', async () => {
    expect((await O.req('PUT', `/jobs/${jobId}/declaration/valuation`, { ...val, exchange_rate: 0.3 })).status).toBe(400);
  });

  it('with freight, insurance and a sourced rate: CIF and the duty per line from the country’s tariff edition', async () => {
    expect((await O.req('PUT', `/jobs/${jobId}/declaration/valuation`, { ...val, freight: 100, insurance: 20, exchange_rate: 0.5, rate_source: 'Central bank bulletin', rate_date: '2026-11-20' })).status).toBe(200);
    const b = (await O.get(`/jobs/${jobId}/declaration/lines`)).body;
    expect(b.estimate.cif).toBe(1060); // (2000 + 100 + 20) x 0.5
    expect(b.estimate.lines.map((l: { duty: number }) => l.duty)).toEqual([26.5, 53]); // 530 x 5%, 530 x 10%
    expect(b.estimate.duty).toBe(79.5);
    expect(b.estimate.vat).toBeNull();
    expect(b.tariff.every((t: { legacy: boolean }) => !t.legacy)).toBe(true);
  });

  it('import VAT appears only once the Owner has configured the rate for the country', async () => {
    await sql(async (t) => {
      const p = (await t.query(`SELECT fields FROM country_profile_version WHERE country = 'KW' ORDER BY version DESC LIMIT 1`)).rows[0].fields;
      await saveProfile(t, 'user:test', 'KW', { ...p, import_vat_percent: { value: 5, source: 'Authority circular (test)', as_of: '2026-11-27' } }, null);
    });
    const e = (await O.get(`/jobs/${jobId}/declaration/lines`)).body.estimate;
    expect(e.vat).toBe(56.98); // (1060 + 79.5) x 5%
  });
});

const body = { incoterm: 'EXW', currency: 'USD', freight: 100, insurance: 20, other_costs: null, other_note: null, exchange_rate: 0.5, rate_source: 'Central bank bulletin', rate_date: '2026-11-20', origin_charges: null, inland_place: false, place_beyond_port: false, post_arrival_transport: null, included_duty_vat: null, shown_separately: false, separately_evidence: null };
const est = async () => (await O.get(`/jobs/${jobId}/declaration/lines`)).body;

describe('customs value corrections', () => {
  it('EXW adds the origin charges that are entered, and names them as missing when they are not', async () => {
    await O.req('PUT', `/jobs/${jobId}/declaration/valuation`, body);
    expect((await est()).estimate.problems.join(' ')).toMatch(/Origin charges .* are not entered, and EXW does not include them/);
    await O.req('PUT', `/jobs/${jobId}/declaration/valuation`, { ...body, origin_charges: 150 });
    const e = (await est()).estimate;
    expect(e.originAdded).toBe(150);
    expect(e.cif).toBe(1135); // (2000 + 150 + 100 + 20) x 0.5
  });

  it('DDP with the delivery and the duty shown separately on the invoice: they are taken out', async () => {
    await O.req('PUT', `/jobs/${jobId}/declaration/valuation`, { ...body, incoterm: 'DDP', freight: null, insurance: null, post_arrival_transport: 200, included_duty_vat: 300, shown_separately: true, separately_evidence: 'page 2, lines 8-9' });
    const b = await est();
    expect(b.estimate.deducted).toBe(500);
    expect(b.estimate.cif).toBe(750);
    expect(b.checks.find((c: { rule_id: string }) => c.rule_id === 'CUSTOMS.value.delivery_not_separate').status).toBe('pass');
  });

  it('DDP with them not shown separately: nothing is deducted, a finding says so, and it appears in the problems list', async () => {
    await O.req('PUT', `/jobs/${jobId}/declaration/valuation`, { ...body, incoterm: 'DDP', freight: null, insurance: null, post_arrival_transport: 200, included_duty_vat: 300, shown_separately: false });
    const b = await est();
    expect(b.estimate.deducted).toBe(0);
    expect(b.estimate.cif).toBe(1000);
    const c = b.checks.find((x: { rule_id: string }) => x.rule_id === 'CUSTOMS.value.delivery_not_separate');
    expect(c).toMatchObject({ status: 'fail', severity: 'high' });
    const f = await sql(async (t) => (await t.query(`SELECT severity, state FROM finding WHERE shipment_id = $1 AND rule_id = 'CUSTOMS.value.delivery_not_separate'`, [shipmentId])).rows);
    expect(f).toEqual([{ severity: 'warning', state: 'open' }]);
    // showing them separately closes it
    await O.req('PUT', `/jobs/${jobId}/declaration/valuation`, { ...body, incoterm: 'DDP', freight: null, insurance: null, post_arrival_transport: 200, included_duty_vat: 300, shown_separately: true, separately_evidence: 'page 2' });
    expect((await sql(async (t) => (await t.query(`SELECT state FROM finding WHERE shipment_id = $1 AND rule_id = 'CUSTOMS.value.delivery_not_separate'`, [shipmentId])).rows[0].state))).toBe('resolved');
  });

  it('FOB uninsured: insurance is required unless the Owner has filled the country’s deemed-insurance field', async () => {
    await O.req('PUT', `/jobs/${jobId}/declaration/valuation`, { ...body, incoterm: 'FOB', insurance: null });
    expect((await est()).estimate.problems).toContain('Insurance is not entered, and FOB does not include it.');
    await sql(async (t) => {
      const p = (await t.query(`SELECT fields FROM country_profile_version WHERE country = 'KW' ORDER BY version DESC LIMIT 1`)).rows[0].fields;
      await saveProfile(t, 'user:test', 'KW', { ...p, deemed_insurance_when_not_insured: { value: 1, source: 'Authority circular (test)', as_of: '2026-11-27' } }, null);
    });
    const e = (await est()).estimate;
    expect(e.insuranceAdded).toBe(20);
    expect(e.cif).toBe(1060);
    expect(e.notes.join(' ')).toMatch(/deemed insurance/);
  });
});

describe('tariff codes: help, confirmation and the product library', () => {
  const line = (d: string, hs: string | null) => ({ description_en: d, description_ar: null, hs_code: hs, origin_country: 'CN', quantity: 10, unit: 'M2', value: 1000, net_weight_kg: null });
  const help = async (n: number) => (await est()).help.find((h: { line_no: number }) => h.line_no === n);

  it('suggestions come only from the loaded tariff, top three with why and certainty, and nothing is pre-selected', async () => {
    await O.req('PUT', `/jobs/${jobId}/declaration/lines`, { lines: [line('ceramic floor tiles', null), line('Quantum flux capacitor', null)] });
    const a = await help(1);
    expect(a.suggestions[0]).toMatchObject({ code12: '690721000001', certainty: 'high' });
    expect(a.suggestions[0].why).toMatch(/Matches/);
    expect(a.suggestions.length).toBeLessThanOrEqual(3);
    expect((await est()).lines[0].hs_code).toBeNull(); // not pre-selected
    const novel = await help(2);
    expect(novel.suggestions).toEqual([]);
    expect(novel.needs_specialist).toBe(true);
  });

  it('sensitive goods are flagged needs specialist judgement even when a line matches', async () => {
    await O.req('PUT', `/jobs/${jobId}/declaration/lines`, { lines: [line('military weapons rocket launchers', null)] });
    const h = await help(1);
    expect(h.needs_specialist).toBe(true);
    expect(h.suggestions[0]).toMatchObject({ code12: '930120000001', prohibited: true });
  });

  it('a shorter code than the country’s is flagged with "find the 12-digit code" and the full codes under it are offered', async () => {
    await O.req('PUT', `/jobs/${jobId}/declaration/lines`, { lines: [line('ceramic tiles', '69072100')] });
    const r = await O.get(`/jobs/${jobId}/declaration/code-check?code=69072100`);
    expect(r.body.status).toBe('short_code');
    expect(r.body.message).toMatch(/Find the 12-digit code/);
    expect(r.body.candidates.map((c: { code12: string }) => c.code12)).toEqual(['690721000001', '690721000002']);
    expect((await O.get(`/jobs/${jobId}/declaration/code-check?code=999999999999`)).body.status).toBe('not_in_tariff');
  });

  it('only the declarant confirms a code: the Owner and a preparer are refused, the declarant is not', async () => {
    await O.req('PUT', `/jobs/${jobId}/declaration/lines`, { lines: [line('ceramic floor tiles', '690721000001')] });
    expect((await O.post(`/jobs/${jobId}/declaration/lines/confirm`, { items: [{ line_no: 1 }] })).status).toBe(403);
    expect((await O.post(`/jobs/${jobId}/hs-code`, { code: '690721000001' })).status).toBe(403);
    expect((await D.post(`/jobs/${jobId}/declaration/lines/confirm`, { items: [{ line_no: 1 }] })).status).toBe(200);
    expect((await est()).lines[0].code_confirmed_by).toMatch(/^user:/);
    expect((await D.post(`/jobs/${jobId}/hs-code`, { code: '690721000001' })).status).toBe(200);
  });

  it('changing a confirmed code clears the confirmation', async () => {
    await O.req('PUT', `/jobs/${jobId}/declaration/lines`, { lines: [line('ceramic floor tiles', '690721000002')] });
    expect((await est()).lines[0].code_confirmed_by).toBeNull();
  });

  it('a confirmed code goes into the customer’s library, is shown first as "used before", and a different code then needs a reason', async () => {
    await O.req('PUT', `/jobs/${jobId}/declaration/lines`, { lines: [line('ceramic floor tiles', '690721000001')] });
    await D.post(`/jobs/${jobId}/declaration/lines/confirm`, { items: [{ line_no: 1 }] });
    await O.req('PUT', `/jobs/${jobId}/declaration/lines`, { lines: [line('Floor tiles, ceramic', '690721000002')] }); // same product, said another way
    const h = await help(1);
    expect(h.library).toMatchObject({ code12: '690721000001' });
    expect((await D.post(`/jobs/${jobId}/declaration/lines/confirm`, { items: [{ line_no: 1 }] })).status).toBe(400);
    expect((await D.post(`/jobs/${jobId}/declaration/lines/confirm`, { items: [{ line_no: 1, reason: 'Unglazed variant per the datasheet' }] })).status).toBe(200);
    const lib = (await O.get(`/jobs/${jobId}/customer-customs`)).body;
    expect(lib.products.map((p: { code12: string }) => p.code12)).toEqual(['690721000002']); // the confirmed override replaced the library's code
  });

  it('standing instructions are versioned, edited by Owner, Manager or declarant, applied, and shown where they influenced a value', async () => {
    const put = (c: Client, rules: unknown[]) => c.req('PUT', `/jobs/${jobId}/customer-customs/instructions`, { text: 'Always insure at 1%', rules });
    expect((await put(O, [{ kind: 'insurance_percent', value: 1 }, { kind: 'product_code', match: 'ceramic floor tiles', code: '690721000001' }])).status).toBe(200);
    expect((await put(D, [{ kind: 'insurance_percent', value: 2 }])).status).toBe(200);
    const c = (await O.get(`/jobs/${jobId}/customer-customs`)).body;
    expect(c.history.map((h: { version: number }) => h.version)).toEqual([2, 1]);
    await O.req('PUT', `/jobs/${jobId}/declaration/valuation`, { ...body, incoterm: 'FOB', insurance: null });
    expect((await est()).estimate.insuranceAdded).toBe(20); // the standing instruction (2% of the 1000 on the one line) wins over the profile's 1%
  });
});
