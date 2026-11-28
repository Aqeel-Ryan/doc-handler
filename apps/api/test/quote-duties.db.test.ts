import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { customerKey, productKey } from '@marsa/kernel';
import { enableCountry, saveProfile } from '@marsa/module-workflow';
import { importTariff } from '@marsa/module-requirements';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/** Duties and taxes on a customer quotation: only where the company pays customs for the customer; an estimate with a confirmed code, "at cost" without; never added to the price, never with margin. */
const run = randomUUID().slice(0, 8);
let db: Db, T: string, api: Awaited<ReturnType<typeof startApi>>, S: Client, salesId: string;
const sql = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);
let seq = 0;

async function salesJob(o: { incoterm: string; commodity?: string; cargoValue?: number | null; customer?: string; port?: string }) {
  const ref = `QD-${run}-${++seq}`;
  const id = await sql(async (t) => (await t.query(`INSERT INTO job (tenant_id, reference, current_department, stage, created_by, customer_name, customer_email, direction, mode, origin_country, destination_country, destination_port, incoterm, commodity, cargo_value, cargo_currency, status, assignee_user_id)
    VALUES (app_current_tenant(), $1, 'sales', 'compare', 'test', $2, 'b@argus.example', 'import', 'FCL', 'CN', 'JO', $3, $4, $5, $6, 'USD', 'open', $7) RETURNING id`, [ref, o.customer ?? `Duty Customer ${run}`, o.port ?? 'JOAQJ', o.incoterm, o.commodity ?? 'Ceramic floor tiles', o.cargoValue === undefined ? 10000 : o.cargoValue, salesId])).rows[0].id as string);
  const partner = await sql(async (t) => (await t.query(`INSERT INTO freight_partner (tenant_id, name) VALUES (app_current_tenant(), $1) RETURNING id`, [`Carrier ${ref}`])).rows[0].id as string);
  const q = await sql(async (t) => (await t.query(`INSERT INTO partner_quote (tenant_id, job_id, partner_id, currency, unit_amount, unit, total_amount, status, confidence, purpose, charges, valid_until) VALUES (app_current_tenant(), $1, $2, 'USD', 2000, 'lump_sum', 2000, 'selected', 'certain', 'freight', '[]', now() + interval '30 days') RETURNING id`, [id, partner])).rows[0].id as string);
  await sql((t) => t.query(`UPDATE job SET selected_quote_id = $2 WHERE id = $1`, [id, q]));
  return id;
}
const quote = async (jobId: string, o: Record<string, unknown> = {}) => {
  const r = await S.post(`/jobs/${jobId}/customer-quote`, { margin_pct: 20, ...o });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  const row = await sql(async (t) => (await t.query(`SELECT q.sell_amount, q.cost_amount, q.duties_basis, q.duty_estimate, q.vat_estimate, m.body FROM customer_quote q JOIN job_message m ON m.id = q.message_id WHERE q.job_id = $1 AND q.status <> 'superseded'`, [jobId])).rows[0]);
  return { sell: Number(row.sell_amount), cost: Number(row.cost_amount), basis: row.duties_basis as string | null, duty: row.duty_estimate == null ? null : Number(row.duty_estimate), vat: row.vat_estimate == null ? null : Number(row.vat_estimate), body: row.body as string };
};

beforeAll(async () => {
  db = await setupDb(); T = await newTenant(db, 'QuoteDuties'); api = await startApi(testDeps(db));
  const su = await newUser(db, T, 'sales_manager', { department: 'sales' }); salesId = su.id;
  S = await new Client(api.base).signIn(su.email);
  await sql(async (t) => {
    await enableCountry(t, 'user:test', 'JO');
    await saveProfile(t, 'user:test', 'JO', { customs_currency: { value: 'USD', source: 'test', as_of: '2026-11-28' }, import_vat_percent: { value: 10, source: 'test', as_of: '2026-11-28' } }, null);
    await importTariff(t, 'test', { country: 'JO', name: `JO ${run}`, source: 'test', effectiveFrom: '2026-01-01', audit: false, text: `code,description_en,duty_percent\n690721000001,Ceramic floor tiles ${run},5\n` });
    await t.query(`INSERT INTO customer_product (tenant_id, customer_key, description_key, description_en, hs_code, confirmed_by) VALUES (app_current_tenant(), $1, $2, 'Ceramic floor tiles', '690721000001', 'user:test')`, [customerKey(`Duty Customer ${run}`), productKey('Ceramic floor tiles')]);
  });
});
afterAll(async () => { await api.close(); await db.end(); });

describe('duties and taxes on a quotation', () => {
  it('DDP with goods value, description and a code the customer’s library confirmed: an estimate from the loaded tariff, the country’s VAT and this quotation’s own freight', async () => {
    const q = await quote(await salesJob({ incoterm: 'DDP' }));
    expect(q.basis).toBe('estimate');
    const cif = 10000 + q.sell;                       // goods + this quotation's freight (same currency)
    expect(q.duty).toBeCloseTo(cif * 0.05, 1);
    expect(q.vat).toBeCloseTo((cif + cif * 0.05) * 0.10, 1);
    expect(q.body).toMatch(/Duties and taxes \(estimate\): customs duty about USD .* and import VAT about USD/);
    expect(q.body).toMatch(/690721000001/);
    expect(q.body).toMatch(/passed on at cost, as customs charges them, without any margin/);
  });

  it('the margin is never added to duties and taxes: the price is the same with and without them', async () => {
    const ddp = await quote(await salesJob({ incoterm: 'DDP' }));
    const fob = await quote(await salesJob({ incoterm: 'FOB' }));
    expect(ddp.cost).toBe(fob.cost);
    expect(ddp.sell).toBe(fob.sell);
    expect(ddp.sell).toBeCloseTo(ddp.cost * 1.2, 2);
  });

  it('on other terms there is no duty line at all; "clearance included" brings it back', async () => {
    const fob = await quote(await salesJob({ incoterm: 'FOB' }));
    expect(fob.basis).toBeNull();
    expect(fob.body).not.toMatch(/Duties and taxes/);
    expect(fob.body).not.toMatch(/customs duty on this cargo is estimated/);
    const cleared = await quote(await salesJob({ incoterm: 'FOB' }), { clearance_included: true });
    expect(cleared.basis).toBe('estimate');
  });

  it('unknown goods, no confirmed code or no goods value: "at cost", with no amount', async () => {
    const noCode = await quote(await salesJob({ incoterm: 'DDP', commodity: 'Mystery goods' }));
    expect(noCode).toMatchObject({ basis: 'at_cost', duty: null, vat: null });
    expect(noCode.body).toMatch(/Duties and taxes: at cost\. We will invoice what customs charges, exactly as paid and without any margin\. \(no 12-digit tariff code is confirmed/);
    const noValue = await quote(await salesJob({ incoterm: 'DDP', cargoValue: null }));
    expect(noValue.basis).toBe('at_cost');
    const noRules = await quote(await salesJob({ incoterm: 'DDP', port: 'XXXXX' }));
    expect(noRules.basis).toBe('at_cost');
    expect(noRules.body).toMatch(/no customs rules are set up/);
  });
});
