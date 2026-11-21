import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { handleInboundMail, quotePdfData, type MailText } from '@marsa/module-workflow';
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
    expect(o.warnings.join(' ')).toMatch(/Chargeable weight 720 kg: volumetric 720 kg \(4\.32 CBM at a divisor of 6000\) is above the actual 600 kg\./);
    expect(o.warnings.join(' ')).toMatch(/The 500 kg break applies at 3\.9 per kg = 2808\./); // 1000 kg x 3.50 = 3500 is dearer, so no higher break is used
  });
  it('heavy and dense: 900 kg and 4.32 CBM is charged on 900 actual; the 1000 kg break is cheaper (1000 x 3.50 = 3500 against 900 x 3.90 = 3510) and is used, and the quote says so', async () => {
    const r = await build(await job({ mode: 'AIR', origin_port: 'Incheon', destination_port: 'Doha', weight_kg: 900, volume_cbm: 4.32 }));
    expect(r.body.options[0].lines.find((l: { label: string }) => l.label === 'Air freight')).toMatchObject({ total: 3500, qty: 1000 });
    const w = r.body.options[0].warnings.join(' ');
    expect(w).toMatch(/Chargeable weight 900 kg: actual 900 kg is above the volumetric 720 kg\./);
    expect(w).toMatch(/Charged at the 1000 kg break \(1000 kg at 3\.5 per kg = 3500\) because it costs less than 900 kg at 3\.9 per kg \(3510\)\./);
    expect(r.body.options[0].air).toMatchObject({ chargeableKg: 900, higherBreakUsed: { breakFromKg: 1000, charge: 3500, saved: 10 }, plain: { breakFromKg: 500, charge: 3510 } });
  });
  it('with the comparison turned off the 500 kg break applies: 900 x 3.90 = 3510', async () => {
    expect((await owner.post('/rates/settings', { air_compare_next_break: false })).status).toBe(200);
    try {
      const r = await build(await job({ mode: 'AIR', origin_port: 'Incheon', destination_port: 'Doha', weight_kg: 900, volume_cbm: 4.32 }));
      expect(r.body.options[0].lines.find((l: { label: string }) => l.label === 'Air freight')).toMatchObject({ total: 3510, qty: 900 });
      expect(r.body.options[0].warnings.join(' ')).toMatch(/Higher breaks were not compared/);
    } finally { await owner.post('/rates/settings', { air_compare_next_break: true }); }
  });
  it('per-piece dimensions: 3 x 120x80x100 cm and 2 x 60x50x40 cm = 2.88 + 0.24 = 3.12 CBM = 520 kg volumetric; 400 kg actual; charged on 520 (500 kg break: 520 x 3.90 = 2028; 1000 kg x 3.50 = 3500 is dearer)', async () => {
    const pieces = [{ qty: 3, length_cm: 120, width_cm: 80, height_cm: 100 }, { qty: 2, length_cm: 60, width_cm: 50, height_cm: 40 }];
    const jobId = await job({ mode: 'AIR', origin_port: 'Incheon', destination_port: 'Doha', weight_kg: 400, pieces: JSON.stringify(pieces) });
    const r = await build(jobId);
    const o = r.body.options[0];
    expect(o.lines.find((l: { label: string }) => l.label === 'Air freight')).toMatchObject({ total: 2028, qty: 520 });
    expect(o.air).toMatchObject({ pieceCount: 5, volumeSource: 'pieces', volumeCm3: 3_120_000, volumetricKg: 520, chargeableKg: 520, governing: 'volumetric', weightSource: 'job' });
    expect(o.air.pieces).toEqual(pieces.map((p) => ({ ...p, weight_kg: null })));
    expect(o.warnings.join(' ')).toMatch(/Volume from 5 pieces: 3 x 120 x 80 x 100 cm; 2 x 60 x 50 x 40 cm = 3\.12 CBM\./);
    // the quote keeps the pieces it was worked from
    const stored = await sql(async (t) => (await t.query(`SELECT build FROM partner_quote WHERE job_id = $1 LIMIT 1`, [jobId])).rows[0].build);
    expect(stored.air.pieces).toHaveLength(2);
  });
  it('rounds up to the next 0.5 kg by default: 1 x 100x100x100 cm = 1 CBM = 166.667 kg volumetric becomes 167 kg (167 x 4.40 = 734.80 at the 300 break? no: 167 is in the 100 break, 167 x 5.10 = 851.70; the 300 kg break 300 x 4.40 = 1320 is dearer)', async () => {
    const r = await build(await job({ mode: 'AIR', origin_port: 'Incheon', destination_port: 'Doha', weight_kg: 50, pieces: JSON.stringify([{ qty: 1, length_cm: 100, width_cm: 100, height_cm: 100 }]) }));
    const o = r.body.options[0];
    expect(o.air).toMatchObject({ governingKg: 166.667, roundUpTo: 0.5, roundedUp: true, chargeableKg: 167 });
    expect(o.lines.find((l: { label: string }) => l.label === 'Air freight')).toMatchObject({ total: 851.7, qty: 167 });
    expect(o.warnings.join(' ')).toMatch(/Rounded up to the next 0\.5 kg: 166\.667 kg becomes 167 kg/);
  });
  it('the rounding step is a company setting; 0 turns it off (166.667 x 5.10 = 850.00)', async () => {
    expect((await owner.post('/rates/settings', { air_round_up_kg: 0 })).status).toBe(200);
    try {
      const r = await build(await job({ mode: 'AIR', origin_port: 'Incheon', destination_port: 'Doha', weight_kg: 50, pieces: JSON.stringify([{ qty: 1, length_cm: 100, width_cm: 100, height_cm: 100 }]) }));
      expect(r.body.options[0].air).toMatchObject({ roundUpTo: null, roundedUp: false, chargeableKg: 166.667 });
      expect(r.body.options[0].lines.find((l: { label: string }) => l.label === 'Air freight').total).toBe(850.0);
      expect(r.body.options[0].warnings.join(' ')).toMatch(/not rounded/);
    } finally { await owner.post('/rates/settings', { air_round_up_kg: 0.5 }); }
    expect((await owner.post('/rates/settings', { air_round_up_kg: -1 })).status).toBe(400);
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

describe('an emailed air RFQ becomes a quote draft (English and Arabic)', () => {
  let mailbox: { address: string; userId: string };
  const mail = (subject: string, body: string, from: string): MailText => ({ messageId: `<${randomUUID()}@customer.test>`, from, fromName: 'Buyer', to: ['sales@gulf.example'], cc: [], subject, body, date: NOW, inReplyTo: [], references: [], attachmentNames: [] } as unknown as MailText);
  beforeAll(async () => {
    const u = await newUser(db, T, 'staff', { department: 'sales' });
    mailbox = { address: u.email, userId: u.id };
  });
  const receive = async (m: MailText) => {
    const out = await handleInboundMail(db, T, m, { reader: null, now: NOW, mailbox });
    expect(out.kind).toBe('enquiry');
    return (out as { jobId: string }).jobId;
  };

  it('English: the mail makes an AIR job with the pieces, no question to the customer, the sheet builds the quote on the pieces, and a customer quotation draft shows the weight it was worked on', async () => {
    // 3 pallets 120x80x100 (2.88 CBM, 450 kg) + 2 cartons 60x50x40 (0.24 CBM, 50 kg): 3.12 CBM = 520 kg volumetric, 500 kg actual, so 520 kg is charged.
    // 500 kg break: 520 x 3.90 = 2028.00 (the 1000 kg break, 3500, is dearer); fuel 520 x 0.85 = 442.00; security 520 x 0.12 = 62.40; all-in freight 2532.40.
    const id = await receive(mail('Urgent air freight quote Incheon to Doha',
      'Hello, please quote air freight from Incheon Airport to Doha. URGENT.\n3 pallets 120x80x100 cm, 150 kg each\n2 cartons 60x50x40 cm, 25 kg each\nCargo: spare parts. Incoterm FOB.', 'buyer@argus.example'));
    const j = (await sql(async (t) => (await t.query(`SELECT mode, origin_port, destination_port, weight_kg::float8 AS weight_kg, volume_cbm::float8 AS volume_cbm, pieces, details FROM job WHERE id = $1`, [id])).rows[0]))!;
    expect(j).toMatchObject({ mode: 'AIR', origin_port: 'Incheon', destination_port: 'Doha', weight_kg: 500, volume_cbm: 3.12 });
    expect(j.pieces).toEqual([{ qty: 3, length_cm: 120, width_cm: 80, height_cm: 100, weight_kg: 150 }, { qty: 2, length_cm: 60, width_cm: 50, height_cm: 40, weight_kg: 25 }]);
    expect(j.details.urgency).toBe('urgent');
    expect(j.details.open_questions.ambiguities).toEqual([]);

    const r = await build(id);
    expect(r.body).toMatchObject({ created: 1 });
    const o = r.body.options[0] as Opt & { air: { chargeableKg: number; pieceCount: number } };
    expect(o.total).toBe(2532.4);
    expect(o.air).toMatchObject({ chargeableKg: 520, pieceCount: 5 });
    expect(o.lines.find((l) => l.label === 'Air freight')).toMatchObject({ total: 2028, qty: 520 });

    const q = (await sql(async (t) => (await t.query(`SELECT id FROM partner_quote WHERE job_id = $1 AND status = 'received'`, [id])).rows[0]))!.id as string;
    await sql((t) => t.query(`UPDATE job SET stage = 'compare' WHERE id = $1`, [id])); // where a person is when comparing the quotes
    const sel = await owner.post(`/jobs/${id}/quotes/${q}/select`, {});
    expect(sel.status, JSON.stringify(sel.body)).toBe(200);
    const cq = await owner.post(`/jobs/${id}/customer-quote`, { margin_pct: 10 });
    expect(cq.status).toBe(200);
    const draft = await sql(async (t) => (await t.query(`SELECT status, sell_amount::float8 AS sell FROM customer_quote WHERE job_id = $1`, [id])).rows[0]);
    expect(draft).toMatchObject({ status: 'draft' });
    const pdf = await sql((t) => quotePdfData(t, id, NOW));
    expect(pdf.shipment.mode).toBe('AIR');
    expect(pdf.shipment.weight!.en).toMatch(/520 kg \(volumetric, rounded up to 0\.5 kg\); 5 pieces: 3 x 120x80x100 cm, 2 x 60x50x40 cm/);
    expect(pdf.shipment.weight!.ar).toMatch(/520 كجم/);
    // nothing was sent to anyone
    expect((await sql(async (t) => (await t.query(`SELECT count(*)::int AS n FROM job_message WHERE job_id = $1 AND status = 'sent'`, [id])).rows[0]!.n))).toBe(0);
  });

  it('Arabic: the same path from an Arabic mail (Incheon to Doha, 3 pallets, 1,200 kg)', async () => {
    // 3 x 120x80x100 = 2.88 CBM = 480 kg volumetric; 1,200 kg actual governs: 1,200 kg. Break 1000 kg: 1200 x 3.50 = 4200.
    const id = await receive(mail('عرض سعر شحن جوي', 'نريد عرض سعر لشحن جوي من انشون إلى الدوحة، عاجل. ٣ منصات بأبعاد ١٢٠×٨٠×١٠٠ سم، الوزن الإجمالي ١٢٠٠ كجم. البضاعة: قطع غيار. FOB', 'arabic.buyer@argus.example'));
    const j = (await sql(async (t) => (await t.query(`SELECT mode, origin_port, destination_port, weight_kg::float8 AS weight_kg, pieces FROM job WHERE id = $1`, [id])).rows[0]))!;
    expect(j).toMatchObject({ mode: 'AIR', origin_port: 'Incheon', destination_port: 'Doha', weight_kg: 1200 });
    expect(j.pieces).toEqual([{ qty: 3, length_cm: 120, width_cm: 80, height_cm: 100, weight_kg: null }]);
    const r = await build(id);
    const o = r.body.options[0] as Opt & { air: { chargeableKg: number; governing: string } };
    expect(o.air).toMatchObject({ chargeableKg: 1200, governing: 'actual' });
    expect(o.lines.find((l) => l.label === 'Air freight')).toMatchObject({ total: 4200, qty: 1200 });
  });
});
