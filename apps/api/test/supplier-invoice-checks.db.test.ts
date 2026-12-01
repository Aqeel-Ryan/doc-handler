import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { encodeZatcaQr } from '@marsa/kernel';
import { enableCountry } from '@marsa/module-workflow';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/**
 * Supplier invoices from a real Saudi clearing agent's invoice: matched by references (never by amount or date), arithmetic and VAT per line, government fees as pass-through disbursements, the same
 * "per shipment" basis with different quantities, a cost that arrived after the customer was invoiced, the supplier's bank details stored once, the e-invoice QR, the VAT number's format. Anonymised data only.
 */
const run = randomUUID().slice(0, 6);
let db: Db, T: string, api: Awaited<ReturnType<typeof startApi>>, O: Client, A: Client, F: Client, S: Client;
const sql = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);
let seq = 0;
const NOW = new Date('2026-11-29T10:00:00Z');

async function job(o: { bl?: string; declaration?: string } = {}) {
  const ref = `SI-${run}-${++seq}`;
  const shipment = (await O.post('/shipments', { reference: ref })).body.id as string;
  if (o.bl) await sql((t) => t.query(`UPDATE shipment SET bl_no = $2 WHERE id = $1`, [shipment, o.bl]));
  const id = await sql(async (t) => (await t.query(`INSERT INTO job (tenant_id, reference, current_department, stage, created_by, customer_name, customer_email, shipment_id, direction, mode) VALUES (app_current_tenant(), $1, 'accounts', 'charges', 'test', 'Argus Trading', 'sara@argus.example', $2, 'import', 'FCL') RETURNING id`, [`J-${ref}`, shipment])).rows[0].id as string);
  if (o.declaration) await sql((t) => t.query(`INSERT INTO customs_declaration (tenant_id, job_id, status, declaration_no) VALUES (app_current_tenant(), $1, 'submitted', $2)`, [id, o.declaration]));
  return { id, ref: `J-${ref}` };
}
const rec = async (o: Record<string, unknown>) => { const r = await recRaw(o); if (r.status !== 200) throw new Error(`record failed ${r.status}: ${JSON.stringify(r.body)}`); return r; };
const recRaw = (o: Record<string, unknown>) => A.post('/invoices/purchase', { supplier_kind: 'terminal', supplier_name: 'Gulf Port Services', invoice_no: `GP-${++seq}-${run}`, currency: 'SAR', lines: [{ description: 'Terminal handling', amount: 1000, tax_amount: 150 }], refs: {}, ...o });
const one = async (id: string) => (await A.get(`/invoices/purchase/${id}`)).body;
const rules = async (id: string) => ((await one(id)).findings as Array<{ rule_id: string; subject_key: string; severity: string; title: string; detail: string; decision: string | null }>).map((f) => `${f.rule_id}${f.subject_key ? `@${f.subject_key}` : ''}`);

beforeAll(async () => {
  db = await setupDb(); T = await newTenant(db, 'SupplierChecks'); api = await startApi(testDeps(db, () => NOW));
  O = await new Client(api.base).signIn((await newUser(db, T, 'owner')).email);
  A = await new Client(api.base).signIn((await newUser(db, T, 'staff', { department: 'accounts' })).email);
  F = await new Client(api.base).signIn((await newUser(db, T, 'finance')).email);
  S = await new Client(api.base).signIn((await newUser(db, T, 'sales_manager')).email);
  await sql((t) => enableCountry(t, 'user:test', 'SA'));
});
afterAll(async () => { await api.close(); await db.end(); });

describe('9. matching: by what identifies the shipment, never by amount or date', () => {
  it('the customs declaration number finds the job; the supplier’s own job number is stored on it and finds it next time', async () => {
    const j = await job({ declaration: `DEC-${run}-1` });
    const a = await rec({ refs: { declaration_no: `dec ${run} 1`.replace(' ', '-').replace(' ', '-') } });
    expect(await one(a.body.id)).toMatchObject({ match_status: 'matched', job_id: j.id });
    // matched by our reference, carrying the supplier's own number: the number is now kept on the job
    const b = await rec({ refs: { job_reference: j.ref, supplier_job_no: `SJ-${run}/77` } });
    expect(await one(b.body.id)).toMatchObject({ match_status: 'matched', job_id: j.id });
    expect((await sql((t) => t.query(`SELECT ref FROM job_supplier_ref WHERE job_id = $1`, [j.id]))).rows).toEqual([{ ref: `SJ-${run}/77` }]);
    expect((await sql((t) => t.query(`SELECT count(*)::int AS n FROM job_event WHERE job_id = $1 AND kind = 'accounts.supplier_ref'`, [j.id]))).rows[0].n).toBe(1);
    // a later invoice from the same supplier with only that number finds the job
    const c = await rec({ refs: { supplier_job_no: `sj ${run} 77`.replace(/ /g, '-').replace(`-${run}-77`, `-${run}/77`) } });
    expect(await one(c.body.id)).toMatchObject({ match_status: 'matched', job_id: j.id });
    // another supplier's identical number is not this job
    const d = await rec({ supplier_name: 'Other Terminal', refs: { supplier_job_no: `SJ-${run}/77` } });
    expect(await one(d.body.id)).toMatchObject({ match_status: 'unmatched', job_id: null });
  });
  it('the same amount and date on a job is not a match: with no reference it is unmatched', async () => {
    await job({ declaration: `DEC-${run}-2` });
    const r = await rec({ invoice_date: '2026-11-20', lines: [{ description: 'Terminal handling', amount: 1000, tax_amount: 150 }] });
    expect(await one(r.body.id)).toMatchObject({ match_status: 'unmatched', job_id: null });
  });
  it('an invoice that matches no job is a task for Accounts and a drafted request to the supplier for the bill of lading or declaration number; with no saved contact the task asks for one; assigning cancels it', async () => {
    const r = await rec({ supplier_name: 'Lonely Lines', refs: {} });
    const inv = await one(r.body.id);
    expect(inv.supplier_request).toMatchObject({ status: 'draft', to_addrs: [], subject: expect.stringMatching(/which shipment/i) });
    expect(inv.supplier_request.body).toMatch(/bill of lading number or the customs declaration number/);
    expect((await sql((t) => t.query(`SELECT count(*)::int AS n FROM user_task WHERE link = $1 AND title LIKE '%add a contact at Lonely Lines to ask'`, [`/invoices/${r.body.id}`]))).rows[0].n).toBeGreaterThan(0);
    expect((await sql((t) => t.query(`SELECT count(*)::int AS n FROM job_message WHERE kind LIKE '%request%' AND created_at > now() - interval '1 minute'`))).rows[0].n).toBe(0); // nothing is queued to send by itself
    const r2 = await rec({ supplier_name: 'Lonely Lines', refs: {} });
    const j = await job();
    await A.post(`/invoices/purchase/${r2.body.id}/assign`, { job_id: j.id });
    expect((await one(r2.body.id)).supplier_request).toMatchObject({ status: 'cancelled' });
  });
});

describe('10 and 11. arithmetic, VAT and government fees', () => {
  it('quantity times price, VAT per line and the invoice total are checked; each wrong one is a high finding with the figures', async () => {
    const ok = await rec({ lines: [{ description: 'Terminal handling', amount: 1000, tax_amount: 150, qty: 2, unit_price: 500, vat_percent: 15 }], stated_total: 1150, stated_vat: 150 });
    expect(await rules(ok.body.id)).toEqual([]);
    const bad = await rec({ lines: [{ description: 'Terminal handling', amount: 1000, tax_amount: 140, qty: 2, unit_price: 450, vat_percent: 15 }], stated_total: 1200, stated_vat: 150 });
    const f = (await one(bad.body.id)).findings as Array<{ rule_id: string; severity: string; detail: string }>;
    expect(f.map((x) => x.rule_id).sort()).toEqual(['SUP.line.arithmetic', 'SUP.line.vat', 'SUP.total.amount', 'SUP.total.vat']);
    expect(f.every((x) => x.severity === 'high')).toBe(true);
    expect(f.find((x) => x.rule_id === 'SUP.line.arithmetic')!.detail).toBe('2 x 450 = 900 SAR, but the line says 1000 SAR.');
    expect(f.find((x) => x.rule_id === 'SUP.total.amount')!.detail).toMatch(/The invoice says 1200 SAR; its lines add up to 1140 SAR/);
  });
  it('a government fee (a FASAH port due) is a pass-through disbursement with no VAT; VAT on it is a high finding; it is posted at cost', async () => {
    const clean = await rec({ lines: [{ description: 'FASAH port dues', amount: 300 }, { description: 'Terminal handling', amount: 1000, tax_amount: 150, vat_percent: 15 }] });
    const fc = (await one(clean.body.id)).findings as Array<{ rule_id: string; subject_key: string; severity: string }>;
    expect(fc).toEqual([expect.objectContaining({ rule_id: 'SUP.line.government_fee', subject_key: 'line:1', severity: 'info' })]);
    const taxed = await rec({ lines: [{ description: 'Port dues (government fee)', amount: 300, tax_amount: 45, vat_percent: 15 }] });
    const ft = (await one(taxed.body.id)).findings as Array<{ rule_id: string; severity: string; detail: string }>;
    expect(ft).toEqual([expect.objectContaining({ rule_id: 'SUP.line.government_fee', severity: 'high' })]);
    expect(ft[0]!.detail).toMatch(/carries no VAT, but the line has 45 SAR of tax/);
    expect(ft.some((x) => x.rule_id === 'SUP.line.vat')).toBe(false); // not also called a VAT mismatch: a fee has no VAT at all
    const j = await job({ declaration: `DEC-${run}-g` });
    const g = await rec({ refs: { declaration_no: `DEC-${run}-g` }, lines: [{ description: 'FASAH port dues', amount: 300 }] });
    await A.post(`/invoices/purchase/${g.body.id}/check`, {});
    expect(((await one(g.body.id)).lines as Array<{ result: string }>)[0]!.result).toBe('at_cost');
    void j;
  });
  it('lines on the same “per shipment” basis with different quantities are a warning', async () => {
    const r = await rec({ lines: [{ description: 'Documentation', amount: 100, qty: 1, unit_price: 100, basis: 'per shipment' }, { description: 'Customs clearance', amount: 600, qty: 3, unit_price: 200, basis: 'Per Shipment' }, { description: 'Handling', amount: 50, qty: 5, unit_price: 10, basis: 'per container' }] });
    const f = ((await one(r.body.id)).findings as Array<{ rule_id: string; severity: string; detail: string }>).find((x) => x.rule_id === 'SUP.basis.quantity')!;
    expect(f).toMatchObject({ severity: 'medium' });
    expect(f.detail).toMatch(/Lines 1 \(1\), 2 \(3\) are all charged per shipment/);
    const same = await rec({ lines: [{ description: 'Documentation', amount: 100, qty: 1, unit_price: 100, basis: 'per shipment' }, { description: 'Customs clearance', amount: 200, qty: 1, unit_price: 200, basis: 'per shipment' }] });
    expect(await rules(same.body.id)).toEqual([]);
  });
});

describe('12. a cost that arrived after the customer was invoiced', () => {
  it('Accounts on: a high finding with the amount, and a supplementary invoice drafted for exactly that cost, beside the first', async () => {
    const j = await job({ declaration: `DEC-${run}-late` });
    await sql((t) => t.query(`INSERT INTO customer_invoice (tenant_id, job_id, invoice_no, status, currency, lines, total, issued_at, due_date) VALUES (app_current_tenant(), $1, $2, 'issued', 'SAR', '[]', 5000, now() - interval '2 days', now()::date + 28)`, [j.id, `INV-LATE-${run}`]));
    await sql((t) => t.query(`UPDATE customer_invoice SET issued_at = now() - interval '1 day' WHERE job_id = $1`, [j.id]));
    const r = await rec({ refs: { declaration_no: `DEC-${run}-late` }, lines: [{ description: 'Demurrage', amount: 400, tax_amount: 60 }] });
    const f = ((await one(r.body.id)).findings as Array<{ rule_id: string; severity: string; title: string }>).find((x) => x.rule_id === 'SUP.cost_not_billed')!;
    expect(f).toMatchObject({ severity: 'high', title: 'Cost not billed: SAR 460' });
    expect((await S.post(`/invoices/purchase/${r.body.id}/bill-late-cost`, {})).status).toBe(403); // Accounts only
    const b = await A.post(`/invoices/purchase/${r.body.id}/bill-late-cost`, {});
    expect(b.status, JSON.stringify(b.body)).toBe(200);
    expect(b.body).toMatchObject({ via: 'supplementary_invoice', amount: 460, currency: 'SAR', invoiceNo: expect.stringMatching(/-S$/) });
    const inv = (await sql((t) => t.query(`SELECT invoice_no, status, total, supplementary, source_purchase_invoice FROM customer_invoice WHERE job_id = $1 ORDER BY created_at`, [j.id]))).rows;
    expect(inv).toHaveLength(2);
    expect(inv[0]).toMatchObject({ invoice_no: `INV-LATE-${run}`, status: 'issued', supplementary: false });
    expect(inv[1]).toMatchObject({ status: 'draft', supplementary: true, source_purchase_invoice: r.body.id });
    expect(Number(inv[1]!.total)).toBe(460);
    expect((await A.post(`/invoices/purchase/${r.body.id}/bill-late-cost`, {})).status).toBe(409); // once
    // the first invoice is still the job's live invoice
    expect((await A.get(`/jobs/${j.id}/accounts`)).body.invoice).toMatchObject({ invoice_no: `INV-LATE-${run}` });
  });
  it('an invoice that arrives before the customer is invoiced is not late', async () => {
    const j = await job({ declaration: `DEC-${run}-early` });
    const r = await rec({ refs: { declaration_no: `DEC-${run}-early` } });
    expect(await rules(r.body.id)).not.toContain('SUP.cost_not_billed');
    void j;
  });
});

describe('13. the supplier’s bank details are stored once and never changed by an invoice', () => {
  const bank = { iban: 'SA0380000000608010167519', holder: 'Gulf Port Services Co' };
  it('only an Owner or Finance confirms them; a first invoice with details is told so; the same details pass; different details are a critical finding that blocks posting until an Owner or Finance decides', async () => {
    const first = await rec({ supplier_name: 'Bank Test Co', bank });
    expect(await rules(first.body.id)).toEqual(['SUP.bank.new']);
    expect((await A.req('PUT', '/suppliers/bank', { supplier_name: 'Bank Test Co', ...bank })).status).toBe(403); // an accounts person does not confirm
    expect((await F.req('PUT', '/suppliers/bank', { supplier_name: 'Bank Test Co', ...bank })).status).toBe(200);
    expect(await rules(first.body.id)).toEqual([]); // looked at again: now it is the details on file
    expect((await A.get('/suppliers/bank?name=Bank Test Co')).body).toMatchObject({ iban: bank.iban, confirmed_by: expect.stringMatching(/^user:/) });
    const same = await rec({ supplier_name: 'BANK TEST CO.', bank: { iban: 'sa03 8000 0000 6080 1016 7519' } });
    expect(await rules(same.body.id)).toEqual([]);
    const other = await rec({ supplier_name: 'Bank Test Co', bank: { iban: 'SA4420000001234567891234' } });
    const f = (await one(other.body.id)).findings as Array<{ id: string; rule_id: string; severity: string; detail: string }>;
    expect(f).toEqual([expect.objectContaining({ rule_id: 'SUP.bank.changed', severity: 'critical' })]);
    expect(f[0]!.detail).toMatch(/On file \(confirmed by user:.*\): SA0380000000608010167519\. On this invoice: SA4420000001234567891234/);
    expect((await F.get('/suppliers/bank?name=Bank Test Co')).body.iban).toBe(bank.iban); // never auto-updated
    // posting is stopped until it is decided by an Owner or Finance
    const j = await job({ declaration: `DEC-${run}-bank` });
    await A.post(`/invoices/purchase/${other.body.id}/assign`, { job_id: j.id });
    await A.post(`/invoices/purchase/${other.body.id}/check`, {});
    const view = await one(other.body.id);
    const post = await A.post(`/invoices/purchase/${other.body.id}/post`, { content_hash: view.content_hash });
    expect(post.status).toBe(409);
    expect(JSON.stringify(post.body)).toMatch(/critical finding/);
    expect((await A.post(`/invoices/purchase/${other.body.id}/findings/${f[0]!.id}/decide`, { decision: 'overridden', reason: 'confirmed by phone' })).status).toBe(403);
    expect((await F.post(`/invoices/purchase/${other.body.id}/findings/${f[0]!.id}/decide`, { decision: 'overridden', reason: '' })).status).toBe(400);
    expect((await F.post(`/invoices/purchase/${other.body.id}/findings/${f[0]!.id}/decide`, { decision: 'overridden', reason: 'the supplier changed bank and told us by phone on a number we hold' })).status).toBe(200);
    expect(((await one(other.body.id)).findings as Array<{ decision: string; decision_reason: string }>)[0]).toMatchObject({ decision: 'overridden', decision_reason: expect.stringMatching(/phone/) });
    expect((await F.get('/suppliers/bank?name=Bank Test Co')).body.iban).toBe(bank.iban); // an override does not rewrite the details on file either
  });
});

describe('4. confirming bank details: who, why, and what the record shows', () => {
  it('"confirm new details" takes the details from the invoice, needs a reason, is for an Owner or Finance, replaces the record, and the audit log keeps the old and the new with the reason', async () => {
    const a = { iban: 'SA0380000000608010167519', holder: 'Reasoned Co' }, b = { iban: 'SA4420000001234567891234', holder: 'Reasoned Co' };
    expect((await F.req('PUT', '/suppliers/bank', { supplier_name: 'Reasoned Co', ...a })).status).toBe(200);          // the first time: no reason needed
    const inv = await rec({ supplier_name: 'Reasoned Co', bank: b });
    expect((await one(inv.body.id)).findings).toEqual([expect.objectContaining({ rule_id: 'SUP.bank.changed', severity: 'critical' })]);
    expect((await A.post(`/invoices/purchase/${inv.body.id}/bank/confirm`, { reason: 'phoned the supplier' })).status).toBe(403); // not Accounts staff
    expect((await F.post(`/invoices/purchase/${inv.body.id}/bank/confirm`, { reason: '' })).status).toBe(400);
    expect((await F.req('PUT', '/suppliers/bank', { supplier_name: 'Reasoned Co', ...b })).status).toBe(400);              // typing the new details over the old ones needs a reason too
    expect((await F.get('/suppliers/bank?name=Reasoned Co')).body.iban).toBe(a.iban);
    expect((await F.post(`/invoices/purchase/${inv.body.id}/bank/confirm`, { reason: 'confirmed by phone with the supplier’s accountant' })).status).toBe(200);
    expect((await F.get('/suppliers/bank?name=Reasoned Co')).body).toMatchObject({ iban: b.iban, confirm_reason: 'confirmed by phone with the supplier’s accountant', confirmed_by: expect.stringMatching(/^user:/) });
    expect((await one(inv.body.id)).findings).toEqual([]);                                                               // compared against the confirmed record: it now agrees
    const audit = (await sql((t) => t.query(`SELECT action, data FROM audit_entry WHERE action = 'supplier.bank_changed' AND data->>'supplier' = 'Reasoned Co'`))).rows;
    expect(audit).toHaveLength(1);
    expect(audit[0]!.data).toMatchObject({ reason: expect.stringMatching(/phone/), from: { iban: a.iban }, to: { iban: b.iban } });
    // the supplier screen lists the supplier with what is on file
    const sup = ((await F.get('/suppliers')).body as Array<{ name: string; iban: string; confirm_reason: string }>).find((x) => x.name === 'Reasoned Co');
    expect(sup).toMatchObject({ iban: b.iban, confirm_reason: expect.stringMatching(/phone/) });
  });
});

describe('14 and 15. the Saudi e-invoice QR and the VAT number', () => {
  const qr = (o: Partial<Parameters<typeof encodeZatcaQr>[0]> = {}) => encodeZatcaQr({ seller: 'Gulf Port Services', vatNo: '300012345600003', timestamp: '2026-11-20T10:15:30Z', total: '1150.00', vat: '150.00', ...o });
  it('a QR that agrees with the invoice says nothing; each field that disagrees is its own high finding; an unreadable QR is one too', async () => {
    const agree = await rec({ seller_vat_no: '300012345600003', invoice_date: '2026-11-20', stated_total: 1150, stated_vat: 150, qr_payload: qr() });
    expect(await rules(agree.body.id)).toEqual([]);
    expect((await one(agree.body.id)).seller_country).toBe('SA'); // the e-invoice adapter knows whose it is
    const bad = await rec({ seller_vat_no: '300012345600003', invoice_date: '2026-11-21', stated_total: 1150, stated_vat: 150, qr_payload: qr({ seller: 'Another Company', vatNo: '300099999900003', total: '1250.00', vat: '160.00' }) });
    expect((await rules(bad.body.id)).sort()).toEqual(['SUP.qr.date', 'SUP.qr.seller', 'SUP.qr.total', 'SUP.qr.vat', 'SUP.qr.vat_number']);
    const f = ((await one(bad.body.id)).findings as Array<{ rule_id: string; severity: string; detail: string }>).find((x) => x.rule_id === 'SUP.qr.total')!;
    expect(f).toMatchObject({ severity: 'high' });
    expect(f.detail).toBe('The QR code says “1250”; the invoice as read says “1150”. One of them is wrong: ask the supplier.');
    const junk = await rec({ qr_payload: 'not a qr!' });
    expect(await rules(junk.body.id)).toEqual(['SUP.qr.unreadable']);
  });
  it('the VAT number is checked against the format in the profile of the supplier’s country: 15 digits, starting and ending with 3 for Saudi Arabia; another country with no format is not checked', async () => {
    const good = await rec({ seller_country: 'SA', seller_vat_no: '300012345600003' });
    expect(await rules(good.body.id)).toEqual([]);
    for (const bad of ['30001234560003', '400012345600003', '300012345600004', '3000123456O0003']) {
      const r = await rec({ seller_country: 'SA', seller_vat_no: bad });
      expect(await rules(r.body.id), bad).toEqual(['SUP.vat_number.format']);
    }
    const other = await rec({ seller_country: 'CN', seller_vat_no: '91440300MA5D9XXXXX' });
    expect(await rules(other.body.id)).toEqual(['SUP.vat_number.unchecked']);
    const f = ((await one((await rec({ seller_country: 'SA', seller_vat_no: '12345' })).body.id)).findings as Array<{ detail: string }>)[0]!;
    expect(f.detail).toMatch(/does not match what the SA profile gives \(\^3\[0-9\]\{13\}3\$\)/);
  });
});

describe('with Accounts off: supplier invoices are Accounts-only, so nothing here is reachable', () => {
  it('every supplier-invoice route is refused for a company without Accounts, and billing a late cost is refused too', async () => {
    const t2 = await newTenant(db, 'NoAccounts');
    await withTenant(db, t2, async (t) => { await t.query(`UPDATE tenant_entitlement SET enabled = false, status = 'off' WHERE module = 'accounts'`); await t.query(`UPDATE tenant_entitlement SET enabled = true, status = 'active' WHERE module = 'customs'`); });
    const c = await new Client(api.base).signIn((await newUser(db, t2, 'owner')).email);
    const body = { supplier_kind: 'terminal', supplier_name: 'Late Co', invoice_no: `L-${run}`, currency: 'SAR', lines: [{ description: 'Storage', amount: 200 }] };
    for (const [m, path] of [['POST', '/invoices/purchase'], ['GET', '/invoices/purchase'], ['PUT', '/suppliers/bank'], ['POST', `/invoices/purchase/${randomUUID()}/bill-late-cost`], ['POST', `/invoices/purchase/${randomUUID()}/request/send`], ['POST', '/suppliers/contacts']] as const) {
      const r = await c.req(m, path, m === 'GET' ? undefined : body);
      expect([402, 403], `${m} ${path}`).toContain(r.status);
    }
    const { billLateCost } = await import('@marsa/module-workflow');
    await expect(withTenant(db, t2, (t) => billLateCost(t, { label: 'user:t' }, randomUUID(), NOW))).rejects.toThrow();
  });
});
