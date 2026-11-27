import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { enableCountry, saveProfile } from '@marsa/module-workflow';
import { importTariff } from '@marsa/module-requirements';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';
import { addDocument } from './document-fixture.ts';

/** The goods lines of a declaration and its customs value, end to end: invoice lines proposed, a person confirms, the tariff edition of the job's country gives the rates, the estimate follows. */
const run = randomUUID().slice(0, 8);
let db: Db, T: string, api: Awaited<ReturnType<typeof startApi>>, O: Client, jobId: string;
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
    await saveProfile(t, 'user:test', 'KW', { ...p, customs_currency: { value: 'KWD', source: 'national currency', as_of: '2026-11-27' } }, null);
    await importTariff(t, 'test', { country: 'KW', name: `KW ${run}`, source: 'test tariff', effectiveFrom: '2026-01-01', text: `code,description_en,duty_percent\n${HS1},Cars,5\n${HS2},Widgets,10\n`, audit: false });
  });
  jobId = (await O.post('/jobs/customs-request', { customer_name: 'Argus', customer_email: 'buyer@argus.example', direction: 'import', mode: 'FCL', origin_country: 'CN', destination_country: 'KW', commodity: 'Tiles' })).body.id;
  const shipment = await sql(async (t) => (await t.query(`INSERT INTO shipment (tenant_id, reference, direction, mode) VALUES (app_current_tenant(), $1, 'import', 'FCL') RETURNING id`, [`LN-${run}`])).rows[0].id as string);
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
  const val = { incoterm: 'FOB', currency: 'USD', freight: null, insurance: null, other_costs: null, other_note: null, exchange_rate: null, rate_source: null, rate_date: null };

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
