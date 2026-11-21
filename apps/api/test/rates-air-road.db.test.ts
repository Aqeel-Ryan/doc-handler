import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/**
 * Air and road quotes through the real routes, on SYNTHETIC sheets (fixtures/rates/sample-air-*.csv, sample-road-*.csv): the same import wizard, normalisation, Incoterm build and margin rules as sea.
 * Every expected figure is worked by hand in a comment. Nothing here is a real rate.
 */
let db: Db, T: string, api: Awaited<ReturnType<typeof startApi>>;
let sales: Client, owner: Client;
const run = randomUUID().slice(0, 6);
const NOW = new Date('2026-11-20T10:00:00Z');
const fx = (f: string) => fs.readFileSync(path.resolve(import.meta.dirname, '../../../fixtures/rates', f));
const sql = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);
const form = (file: Buffer, name: string, fields: Record<string, string>) => { const f = new FormData(); f.set('file', new Blob([file]), name); for (const [k, v] of Object.entries(fields)) f.set(k, v); return f; };
let seq = 0;
async function job(o: Record<string, unknown>) {
  const f = { origin_country: 'KR', destination_country: 'QA', incoterm: 'FOB', customer_name: 'Argus Trading', customer_email: 'buyer@argus.example', ...o };
  const cols = Object.keys(f);
  return sql(async (t) => (await t.query(`INSERT INTO job (tenant_id, reference, current_department, stage, created_by, direction, ${cols.join(', ')}) VALUES (app_current_tenant(), $1, 'sales', 'sourcing', 'test', 'import', ${cols.map((_, i) => `$${i + 2}`).join(', ')}) RETURNING id`, [`AR-${run}-${++seq}`, ...Object.values(f)])).rows[0].id as string);
}
const build = (id: string) => sales.post(`/jobs/${id}/quotes/build-from-sheets`, {});
type Opt = { total: number; currency: string; warnings: string[]; lines: Array<{ label: string; section: string; total: number; basis: string; qty: number }> };
/** Imports a CSV through the wizard exactly as a person does: preview (suggested columns), validate, commit. */
async function importSheet(file: string, dataset: 'rates' | 'surcharges', extra: Record<string, string>) {
  const buf = fx(file);
  const pre = await sales.req('POST', '/rates/import/preview', form(buf, file, { dataset }));
  expect(pre.status).toBe(200);
  const mapping = JSON.stringify(pre.body.suggested);
  const v = await sales.req('POST', '/rates/import/validate', form(buf, file, { dataset, mapping, defaults: '{}' }));
  const c = await sales.req('POST', '/rates/import/commit', form(buf, file, { dataset, mapping, defaults: '{}', ...extra }));
  return { pre: pre.body, v: v.body, c: c.body, status: c.status };
}
let airPartner: string, roadPartner: string, airSheet: string, roadSheet: string;

beforeAll(async () => {
  db = await setupDb(); T = await newTenant(db, 'AirRoad');
  api = await startApi(testDeps(db, () => NOW));
  sales = await new Client(api.base).signIn((await newUser(db, T, 'sales_manager')).email);
  owner = await new Client(api.base).signIn((await newUser(db, T, 'owner')).email);
  airPartner = await sql(async (t) => (await t.query(`INSERT INTO freight_partner (tenant_id, name, kind) VALUES (app_current_tenant(), $1, 'other') RETURNING id`, [`Sample Air Cargo ${run}`])).rows[0].id as string);
  roadPartner = await sql(async (t) => (await t.query(`INSERT INTO freight_partner (tenant_id, name, kind) VALUES (app_current_tenant(), $1, 'haulier') RETURNING id`, [`Sample Haulage ${run}`])).rows[0].id as string);
});
afterAll(async () => { await api.close(); await db.end(); });

describe('air: the wizard reads weight-break rows into one line per lane', () => {
  it('suggests the break column, reports the bad row, and commits 2 lines (the 9 rows of 2 lanes, one skipped)', async () => {
    const r = await importSheet('sample-air-rates.csv', 'rates', { meta: JSON.stringify({ partner_id: airPartner, name: 'Air weight breaks', label: 'Nov 2026', kind: 'contract' }) });
    expect(r.pre.suggested).toMatchObject({ mode: 0, origin_port: 1, destination_port: 2, break_from_kg: 3, amount: 4, currency: 5, minimum: 6 });
    expect(r.v).toMatchObject({ total: 9, skip: 1 });
    expect(JSON.stringify(r.v.rows)).toMatch(/Weight break “abc” is not a weight in kg/);
    expect(r.status).toBe(200);
    expect(r.c).toMatchObject({ rates: 2, skipped: 1 });
    airSheet = r.c.id;
    const lines = await sql(async (t) => (await t.query(`SELECT origin_key, breaks, minimum::float8 AS minimum, amount::float8 AS amount FROM rate_line WHERE sheet_id = $1 ORDER BY origin_key`, [airSheet])).rows);
    expect(lines).toHaveLength(2);
    expect(lines.find((l) => l.origin_key === 'incheon')).toMatchObject({ minimum: 150, amount: 6.8, breaks: [{ fromKg: 0, ratePerKg: 6.8 }, { fromKg: 45, ratePerKg: 5.9 }, { fromKg: 100, ratePerKg: 5.1 }, { fromKg: 300, ratePerKg: 4.4 }, { fromKg: 500, ratePerKg: 3.9 }, { fromKg: 1000, ratePerKg: 3.5 }] });
    const s = await importSheet('sample-air-surcharges.csv', 'surcharges', { sheet_id: airSheet });
    expect(s.c).toMatchObject({ surcharges: 4 });
  });
});

describe('air: the quote', () => {
  it('Incheon to Doha, 600 kg and 4.32 CBM: chargeable 720 kg (volumetric, divisor 6000), 500 kg break, per-kg surcharges, all-in freight', async () => {
    // 720 x 3.90 = 2808.00; fuel 720 x 0.85 = 612.00; security 720 x 0.12 = 86.40; all-in 3506.40; AWB fee 35 (origin) and handling 720 x 0.05 = 36 (destination) are charge lines
    const r = await build(await job({ mode: 'AIR', origin_port: 'Incheon', destination_port: 'Doha', weight_kg: 600, volume_cbm: 4.32 }));
    expect(r.body).toMatchObject({ created: 1 });
    const o = r.body.options[0] as Opt & { lines: Opt['lines'] };
    expect(o.lines.find((l) => l.label === 'Air freight')).toMatchObject({ total: 2808, basis: 'per_kg', qty: 720 });
    expect(o.lines.find((l) => l.label === 'Fuel surcharge')!.total).toBe(612);
    expect(o.lines.find((l) => l.label === 'Security surcharge')!.total).toBe(86.4);
    expect(o).toMatchObject({ total: 3506.4, currency: 'USD' });
    expect(o.lines.find((l) => l.label === 'Air waybill fee')).toMatchObject({ section: 'origin', total: 35 });
    expect(o.lines.find((l) => l.label === 'Destination handling')).toMatchObject({ section: 'destination', total: 36 });
    expect(o.warnings.join(' ')).toMatch(/Chargeable weight 720 kg \(volumetric: 4\.32 CBM at a divisor of 6000, above the actual 600\); the 500 kg break applies at 3\.9 per kg/);
  });
  it('heavy and dense: 900 kg and 4.32 CBM is charged on 900 actual (500 kg break: 900 x 3.90 = 3510)', async () => {
    const r = await build(await job({ mode: 'AIR', origin_port: 'Incheon', destination_port: 'Doha', weight_kg: 900, volume_cbm: 4.32 }));
    expect(r.body.options[0].lines.find((l: { label: string }) => l.label === 'Air freight')).toMatchObject({ total: 3510, qty: 900 });
    expect(r.body.options[0].warnings.join(' ')).toMatch(/Chargeable weight 900 kg \(actual: above the volumetric 720 kg\)/);
  });
  it('the volumetric divisor is a company setting: 5000 makes 4.32 CBM 864 kg (864 x 3.90 = 3369.60)', async () => {
    expect((await owner.post('/rates/settings', { volumetric_divisor: 5000 })).status).toBe(200);
    try {
      const r = await build(await job({ mode: 'AIR', origin_port: 'Incheon', destination_port: 'Doha', weight_kg: 600, volume_cbm: 4.32 }));
      expect(r.body.options[0].lines.find((l: { label: string }) => l.label === 'Air freight')).toMatchObject({ total: 3369.6, qty: 864 });
    } finally { await owner.post('/rates/settings', { volumetric_divisor: 6000 }); }
    expect((await owner.post('/rates/settings', { volumetric_divisor: 10 })).status).toBe(400);
  });
  it('the sheet minimum applies: Dubai to Doha, 30 kg x 2.10 = 63, below the 90 minimum', async () => {
    const r = await build(await job({ mode: 'AIR', origin_country: 'AE', origin_port: 'Dubai', destination_port: 'Doha', weight_kg: 30 }));
    expect(r.body.options[0].lines.find((l: { label: string }) => l.label === 'Air freight')!.total).toBe(90);
    expect(r.body.options[0].warnings.join(' ')).toMatch(/minimum charge \(90\)/);
  });
  it('a missing weight and volume is reported, never guessed; the Incoterm still decides what must be carried (EXW needs origin charges, the sheet has them)', async () => {
    const none = (await build(await job({ mode: 'AIR', origin_port: 'Incheon', destination_port: 'Doha' }))).body;
    expect(none).toMatchObject({ created: 0 });
    expect(none.skipped[0].reason).toMatch(/neither a weight nor a volume/);
    const exw = (await build(await job({ mode: 'AIR', incoterm: 'EXW', origin_port: 'Incheon', destination_port: 'Doha', weight_kg: 600, volume_cbm: 4.32 }))).body.options[0];
    expect(exw.warnings.join(' ')).not.toMatch(/incomplete/);
  });
});

describe('road: FTL per truck and lane, LTL per kg, pallet or CBM, GCC border charges as sheet lines', () => {
  it('imports: 7 rows, one skipped (a flat part-load rate is not a basis), the equipment column carries the truck type', async () => {
    const r = await importSheet('sample-road-rates.csv', 'rates', { meta: JSON.stringify({ partner_id: roadPartner, name: 'GCC road', label: 'Nov 2026', kind: 'contract' }) });
    expect(r.pre.suggested).toMatchObject({ mode: 0, origin_port: 1, destination_port: 2, container_type: 3, amount: 4, basis: 5, currency: 6, minimum: 7 });
    expect(r.v).toMatchObject({ total: 7, skip: 1 });
    expect(JSON.stringify(r.v.rows)).toMatch(/A part-load rate is charged per kg, per pallet or per CBM/);
    expect(r.c).toMatchObject({ rates: 6, skipped: 1 });
    roadSheet = r.c.id;
    expect((await sql(async (t) => (await t.query(`SELECT count(*)::int AS n FROM rate_line WHERE sheet_id = $1 AND mode = 'FTL' AND container_type IN ('CURTAINSIDER', 'REEFER') AND basis = 'per_truck'`, [roadSheet])).rows[0].n))).toBe(3);
    expect((await importSheet('sample-road-surcharges.csv', 'surcharges', { sheet_id: roadSheet })).c).toMatchObject({ surcharges: 4 });
  });
  it('FTL Dubai to Doha, 2 curtainsiders: 2 x 3400 = 6800, fuel 5% of freight = 340 (all-in 7140), the GCC border charges are lines (2 x 250 = 500, customs document 120)', async () => {
    const r = await build(await job({ mode: 'FTL', origin_country: 'AE', origin_port: 'Dubai', destination_port: 'Doha', container_type: 'Curtainsider', container_count: 2 }));
    expect(r.body).toMatchObject({ created: 1 });
    const o = r.body.options[0] as Opt;
    expect(o).toMatchObject({ total: 7140, currency: 'AED' });
    expect(o.lines.find((l) => l.label.startsWith('Road freight'))).toMatchObject({ total: 6800, basis: 'per_truck', qty: 2 });
    expect(o.lines.find((l) => l.label === 'Border crossing (GCC)')).toMatchObject({ total: 500, section: 'other' });
    expect(o.lines.find((l) => l.label === 'Customs transit document')!.total).toBe(120);
  });
  it('a border charge is left out when the lane does not cross a border, and a truck type the sheet does not price is reported', async () => {
    const same = (await build(await job({ mode: 'FTL', origin_country: 'QA', destination_country: 'QA', origin_port: 'Doha', destination_port: 'Hamad Port', container_type: 'Curtainsider', container_count: 1 }))).body;
    expect(same.created).toBe(0); // no Doha to Hamad rate on this sheet
    const wrong = (await build(await job({ mode: 'FTL', origin_country: 'AE', origin_port: 'Dubai', destination_port: 'Doha', container_type: 'Flatbed', container_count: 1 }))).body;
    expect(wrong.skipped[0].reason).toMatch(/No FLATBED truck rate on this lane \(it has CURTAINSIDER, REEFER\)/);
  });
  it('LTL per kg with a minimum: 1800 kg x 0.42 = 756; 600 kg x 0.42 = 252 is below the 500 minimum', async () => {
    const big = (await build(await job({ mode: 'LTL', origin_country: 'AE', origin_port: 'Dubai', destination_port: 'Doha', weight_kg: 1800 }))).body.options[0] as Opt;
    expect(big.lines.find((l) => l.label.startsWith('Road freight'))).toMatchObject({ total: 756, basis: 'per_kg' });
    const small = (await build(await job({ mode: 'LTL', origin_country: 'AE', origin_port: 'Dubai', destination_port: 'Doha', weight_kg: 600 }))).body.options[0] as Opt;
    expect(small.lines.find((l) => l.label.startsWith('Road freight'))!.total).toBe(500);
    expect(small.warnings.join(' ')).toMatch(/minimum charge \(500\)/);
    expect(small.warnings.join(' ')).toMatch(/Border crossing \(GCC\) part load.*no pallet count/); // per pallet, and the job has no pallets: left out and said so
  });
  it('LTL per pallet and per CBM from the same haulier are two options, each priced on its own basis: 6 pallets x 135 = 810; 7.2 CBM x 88.50 = 637.20', async () => {
    const r = (await build(await job({ mode: 'LTL', origin_country: 'SA', origin_port: 'Dammam', destination_port: 'Doha', pallet_count: 6, volume_cbm: 7.2, weight_kg: 3000 }))).body;
    expect(r.created).toBe(2);
    const freight = (r.options as Opt[]).map((o) => o.lines.find((l) => l.label.startsWith('Road freight'))!).sort((a, b) => a.total - b.total);
    expect(freight.map((l) => [l.basis, l.total])).toEqual([['per_cbm', 637.2], ['per_pallet', 810]]);
  });
  it('part-load per pallet with no pallet count is reported, not guessed', async () => {
    const r = (await build(await job({ mode: 'LTL', origin_country: 'SA', origin_port: 'Dammam', destination_port: 'Doha', weight_kg: 3000 }))).body;
    expect(r.skipped.map((s: { reason: string }) => s.reason).join(' ')).toMatch(/no pallet count/);
  });
});

describe('margin rules apply to air and road by mode, and the quote becomes a partner quote like any other', () => {
  it('a rule for AIR suggests its margin on an air job and not on a road job; the partner quote carries the sheet line', async () => {
    expect((await sales.post('/margin-rules', { mode: 'AIR', margin_pct: 12 })).status).toBe(200);
    const air = await job({ mode: 'AIR', origin_port: 'Incheon', destination_port: 'Doha', weight_kg: 600, volume_cbm: 4.32 });
    const road = await job({ mode: 'FTL', origin_country: 'AE', origin_port: 'Dubai', destination_port: 'Doha', container_type: 'Reefer', container_count: 1 });
    for (const id of [air, road]) {
      await build(id);
      const q = (await sql(async (t) => (await t.query(`SELECT id, rate_line_id, total_amount::float8 AS total FROM partner_quote WHERE job_id = $1 AND status = 'received'`, [id])).rows))[0]!;
      expect(q.rate_line_id).toBeTruthy();
      await sql((t) => t.query(`UPDATE job SET selected_quote_id = $2 WHERE id = $1`, [id, q.id]));
    }
    const s = async (id: string) => (await owner.get(`/jobs/${id}/sales`)).body.margin_suggestion as { pct: number; why: string } | null;
    expect(await s(air)).toMatchObject({ pct: 12 });
    expect(await s(road)).toBeNull();
  });
});
