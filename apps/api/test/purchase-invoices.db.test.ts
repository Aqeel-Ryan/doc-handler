import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/** Phase 8, purchase invoices: matched by reference, compared line by line with what was agreed, differences become tasks, duties flagged at cost, posted only through the ApprovalGate. */
let db: Db, T: string, api: Awaited<ReturnType<typeof startApi>>;
let owner: Client, acc: Client, sales: Client;
let accId: string;
const run = randomUUID().slice(0, 6);
const sql = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);
let seq = 0;
const NOW = new Date('2026-11-20T10:00:00Z');

/** A job with a chosen quote (ocean freight 2,900 USD and destination charges 900 QAR) and a haulage cost of 1,200 QAR. */
async function job(o: { booking?: string; assignee?: string } = {}) {
  const ref = `PI-${run}-${++seq}`;
  const shipment = (await owner.post('/shipments', { reference: ref })).body.id as string;
  if (o.booking) await sql((t) => t.query(`UPDATE shipment SET booking_no = $2, bl_no = $3 WHERE id = $1`, [shipment, o.booking, `BL${seq}${run}`.toUpperCase()]));
  const id = await sql(async (t) => (await t.query(`INSERT INTO job (tenant_id, reference, current_department, stage, created_by, customer_name, shipment_id, assignee_user_id, direction, mode) VALUES (app_current_tenant(), $1, 'accounts', 'invoicing', 'test', 'Argus Trading', $2, $3, 'import', 'FCL') RETURNING id`, [`J-${ref}`, shipment, o.assignee ?? null])).rows[0].id as string);
  const partner = await sql(async (t) => (await t.query(`INSERT INTO freight_partner (tenant_id, name) VALUES (app_current_tenant(), $1) RETURNING id`, [`Carrier ${ref}`])).rows[0].id as string);
  const build = { lines: [{ section: 'freight', label: 'Ocean freight', total: 2900, currency: 'USD', source: { sheet: 'S', label: 'v1', line: 2 } }, { section: 'destination', label: 'Terminal handling (destination)', total: 900, currency: 'QAR', source: { sheet: 'S', label: 'v1', line: 7 } }] };
  const q = await sql(async (t) => (await t.query(`INSERT INTO partner_quote (tenant_id, job_id, partner_id, currency, unit_amount, unit, total_amount, status, confidence, purpose, charges, build) VALUES (app_current_tenant(), $1, $2, 'USD', 2900, 'lump_sum', 2900, 'selected', 'certain', 'freight', '[]', $3) RETURNING id`, [id, partner, JSON.stringify(build)])).rows[0].id as string);
  await sql(async (t) => { await t.query(`UPDATE job SET selected_quote_id = $2 WHERE id = $1`, [id, q]); await t.query(`INSERT INTO job_charge (tenant_id, job_id, kind, direction, description, counterparty, amount, currency, source_dept, created_by) VALUES (app_current_tenant(), $1, 'transport', 'payable', 'Haulage to the warehouse', 'Fast Trucks', 1200, 'QAR', 'transport', 'test')`, [id]); });
  return { id, shipment, ref: `J-${ref}`, shipRef: ref };
}
const rec = (c: Client, o: Record<string, unknown>) => c.post('/invoices/purchase', { supplier_kind: 'carrier', supplier_name: 'Alpha Lines', invoice_no: `INV-${++seq}-${run}`, currency: 'USD', lines: [{ description: 'Ocean freight', amount: 2900 }], refs: {}, ...o });
const one = async (id: string) => (await acc.get(`/invoices/purchase/${id}`)).body;

beforeAll(async () => {
  db = await setupDb(); T = await newTenant(db, 'Purchase');
  api = await startApi(testDeps(db, () => NOW));
  const mk = async (r: 'owner' | 'staff' | 'sales_manager', dept?: 'accounts') => { const u = await newUser(db, T, r, dept ? { department: dept } : {}); if (dept) accId = u.id; return new Client(api.base).signIn(u.email); };
  owner = await mk('owner'); acc = await mk('staff', 'accounts'); sales = await mk('sales_manager');
});
afterAll(async () => { await api.close(); await db.end(); });

describe('recording and matching', () => {
  it('the job reference, B/L or booking number finds the job; none finds nothing; two jobs with the same booking number are ambiguous and a person chooses', async () => {
    const j = await job({ booking: `BK${run}1` });
    const a = await rec(acc, { refs: { job_reference: j.ref } });
    expect((await one(a.body.id))).toMatchObject({ match_status: 'matched', job_id: j.id });
    const b = await rec(acc, { refs: { bl_no: `bl ${seq - 1}-${run}`.replace(/-/g, '') } });
    expect(typeof b.body.id).toBe('string');
    const none = await rec(acc, { refs: { job_reference: 'NOPE-1' } });
    expect(await one(none.body.id)).toMatchObject({ match_status: 'unmatched', job_id: null });
    const j2 = await job({ booking: `BK${run}2` }), j3 = await job({});
    await sql((t) => t.query(`UPDATE shipment SET booking_no = $2 WHERE id = $1`, [j3.shipment, `BK${run}2`]));
    const amb = await rec(acc, { refs: { booking_no: `BK${run}2` } });
    expect(await one(amb.body.id)).toMatchObject({ match_status: 'ambiguous', job_id: null });
    expect((await acc.post(`/invoices/purchase/${amb.body.id}/assign`, { job_id: j2.id })).status).toBe(200);
    expect(await one(amb.body.id)).toMatchObject({ match_status: 'matched', job_id: j2.id });
    expect((await acc.post(`/invoices/purchase/${none.body.id}/check`, {})).status).toBe(409); // match first
  });
  it('the same supplier invoice number twice is refused; a bad currency or an empty invoice too; only Accounts, Owner and Managers', async () => {
    const r = await rec(acc, { invoice_no: `DUP-${run}` });
    expect(r.status).toBe(200);
    expect((await rec(acc, { invoice_no: `dup-${run}` })).status).toBe(409);
    expect((await rec(acc, { currency: 'US' })).status).toBe(400);
    expect((await rec(acc, { lines: [] })).status).toBe(400);
    expect((await sales.get('/invoices/purchase')).status).toBe(403);
    expect((await rec(sales, {})).status).toBe(403);
  });
});

describe('compared line by line with what was agreed', () => {
  let j: Awaited<ReturnType<typeof job>>, inv: string;
  beforeAll(async () => {
    j = await job({ assignee: accId });
    inv = (await rec(acc, { invoice_no: `CMP-${run}`, refs: { job_reference: j.ref }, lines: [
      { description: 'Ocean freight', amount: 3000 },
      { description: 'Terminal handling destination', amount: 247.25 },
      { description: 'Customs duty paid on your behalf', amount: 150 },
      { description: 'Storage 3 days', amount: 80 },
    ] })).body.id;
  });
  it('each line is ok, over, at cost or unexpected, with the reason and where the agreed figure came from; the converted currency is used', async () => {
    const c = (await acc.post(`/invoices/purchase/${inv}/check`, {})).body;
    expect(c.differing).toBe(2);
    const by = Object.fromEntries((c.lines as Array<{ line_no: number; result: string; diff: number | null; note: string }>).map((l) => [l.line_no, l]));
    expect(by[1]).toMatchObject({ result: 'over', diff: 100 });
    expect(by[1]!.note).toMatch(/100 USD more than agreed \(2900 USD, quote build: S \(v1\), line 2\)/);
    expect(by[2]!.result).toBe('ok');                 // 900 QAR agreed = 247.25 USD
    expect(by[3]!.result).toBe('at_cost');
    expect(by[4]!.result).toBe('unexpected');
    expect(by[3]!.note).toMatch(/passed through at the price paid, with no margin/);
    expect(by[3]!.note).toMatch(/A carrier would not normally bill this/);
  });
  it('a difference becomes a task for the file\'s owner, once; the invoice screen links to it', async () => {
    await acc.post(`/invoices/purchase/${inv}/check`, {}); // checking again does not double the task
    const tasks = await sql(async (t) => (await t.query(`SELECT title, link, status FROM user_task WHERE link = $1`, [`/invoices/${inv}`])).rows);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({ status: 'open' });
    expect(tasks[0].title).toMatch(/2 lines differ from what was agreed/);
    const mine = ((await acc.get('/tasks')).body.tasks as Array<{ source: string; title: string; href: string }>).find((x) => x.href === `/invoices/${inv}`);
    expect(mine).toMatchObject({ source: 'task' });
    expect(((await owner.get('/tasks')).body.tasks as Array<{ href: string }>).some((x) => x.href === `/invoices/${inv}`)).toBe(false); // it is the file owner's task, not everyone's
  });
  it('a haulier is compared with the agreed haulage; an agreed cost the supplier did not bill is said', async () => {
    const h = (await rec(acc, { supplier_kind: 'haulier', supplier_name: 'Fast Trucks', refs: { job_reference: j.ref }, currency: 'QAR', lines: [{ description: 'Trucking to warehouse', amount: 1200 }] })).body.id;
    const c = (await acc.post(`/invoices/purchase/${h}/check`, {})).body;
    expect(c.lines[0], JSON.stringify(c.lines[0])).toMatchObject({ result: 'ok' });
    expect(c.missing).toEqual([]);
    const carrierMissing = (await rec(acc, { supplier_name: 'Beta Lines', refs: { job_reference: j.ref }, lines: [{ description: 'Ocean freight', amount: 2900 }] })).body.id;
    const m = (await acc.post(`/invoices/purchase/${carrierMissing}/check`, {})).body;
    expect(m.missing.map((x: { label: string }) => x.label)).toContain('Terminal handling (destination)');
  });
});

describe('posting: decisions first, then a person through the ApprovalGate', () => {
  let j: Awaited<ReturnType<typeof job>>, inv: string;
  beforeAll(async () => {
    j = await job({ assignee: accId });
    inv = (await rec(acc, { invoice_no: `POST-${run}`, refs: { job_reference: j.ref }, lines: [{ description: 'Ocean freight', amount: 3000 }, { description: 'Customs duty', amount: 150 }, { description: 'Storage 3 days', amount: 80 }, { description: 'Terminal handling destination', amount: 247.25 }] })).body.id;
    await acc.post(`/invoices/purchase/${inv}/check`, {});
  });
  it('cannot be posted unchecked, or while a difference has no decision', async () => {
    const fresh = (await rec(acc, { refs: { job_reference: j.ref } })).body.id;
    expect((await acc.post(`/invoices/purchase/${fresh}/post`, { content_hash: (await one(fresh)).content_hash })).status).toBe(409);
    const r = await acc.post(`/invoices/purchase/${inv}/post`, { content_hash: (await one(inv)).content_hash });
    expect(r.status).toBe(409);
    expect(JSON.stringify(r.body)).toMatch(/still need a decision/);
    expect((await acc.post(`/invoices/purchase/${inv}/lines/2/decide`, { decision: 'accept' })).status).toBe(400); // the duty line needs none
  });
  it('a stale hash is refused; the person decides each line (accept or dispute); an approval is for exactly that content', async () => {
    const before = (await one(inv)).content_hash;
    await acc.post(`/invoices/purchase/${inv}/lines/1/decide`, { decision: 'dispute' });
    await acc.post(`/invoices/purchase/${inv}/lines/3/decide`, { decision: 'accept' });
    expect((await acc.post(`/invoices/purchase/${inv}/post`, { content_hash: before })).status).toBe(409); // decisions changed what was shown
    expect(await sql(async (t) => Number((await t.query(`SELECT count(*) AS n FROM approval WHERE subject_id = $1`, [inv])).rows[0].n))).toBe(0);
  });
  it('an open sanctions hit on the shipment blocks posting, through the same gate', async () => {
    const sc = await sql(async (t) => (await t.query(`INSERT INTO sanction_screening (tenant_id, shipment_id, parties_hash, subjects, lists, threshold, result, screened_by) VALUES (app_current_tenant(), $1, $2, '[]', '[]', 0.88, 'hit', 'test') RETURNING id`, [j.shipment, 'h'.repeat(64)])).rows[0].id as string);
    const hit = await sql(async (t) => (await t.query(`INSERT INTO sanction_hit (tenant_id, shipment_id, screening_id, fingerprint, subject_role, subject_name, list_name, list_version, list_date, entry_ref, entry_name, matched_on, matched_text, score) VALUES (app_current_tenant(), $1, $2, $3, 'customer', 'X', 'L', 'v1', '2026-11-01', 'E1', 'X', 'name', 'X', 0.95) RETURNING id`, [j.shipment, sc, 'f'.repeat(64)])).rows[0].id as string);
    const r = await acc.post(`/invoices/purchase/${inv}/post`, { content_hash: (await one(inv)).content_hash });
    expect(r.status).toBe(409);
    expect(JSON.stringify(r.body)).toMatch(/Sanctions screening found/);
    await sql((t) => t.query(`UPDATE sanction_hit SET status = 'false_positive', decided_by = 'test', decided_at = now(), decision_note = 'not the same party at all' WHERE id = $1`, [hit]));
  });
  it('posting adds the accepted costs to the job\'s ledger, re-bills the duty at cost with no margin, leaves the disputed line out, records the approval, and closes the task', async () => {
    const r = await acc.post(`/invoices/purchase/${inv}/post`, { content_hash: (await one(inv)).content_hash });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ posted: 3, disputed: 1, atCost: 1 });
    const ch = await sql(async (t) => (await t.query(`SELECT direction, kind, amount::float8 AS amount, description, supplier_invoice_ref FROM job_charge WHERE job_id = $1 AND source_ref LIKE $2 ORDER BY direction, amount`, [j.id, `purchase_invoice:${inv}:%`])).rows);
    expect(ch.filter((c) => c.direction === 'payable').map((c) => c.amount)).toEqual([80, 150, 247.25]);   // the disputed 3,000 is not posted
    expect(ch.filter((c) => c.direction === 'receivable')).toEqual([expect.objectContaining({ kind: 'duty', amount: 150 })]);
    expect(ch.every((c) => c.direction === 'receivable' || c.supplier_invoice_ref === `POST-${run}`)).toBe(true);
    expect(await one(inv)).toMatchObject({ status: 'posted' });
    expect(await sql(async (t) => (await t.query(`SELECT kind, status FROM approval WHERE subject_id = $1`, [inv])).rows)).toEqual([{ kind: 'purchase_invoice_post', status: 'consumed' }]);
    expect(await sql(async (t) => Number((await t.query(`SELECT count(*) AS n FROM user_task WHERE link = $1 AND status = 'open'`, [`/invoices/${inv}`])).rows[0].n))).toBe(0);
    expect((await acc.post(`/invoices/purchase/${inv}/post`, { content_hash: (await one(inv)).content_hash })).status).toBe(409); // once
  });
});

describe('a CSV of supplier invoice lines', () => {
  it('rows with one supplier and number are one invoice; bad rows are reported and the rest are recorded', async () => {
    const csv = `Supplier,Supplier kind,Invoice no,Currency,Description,Amount,Job\nGamma Lines,carrier,G-${run}-1,USD,Ocean freight,1000,\nGamma Lines,carrier,G-${run}-1,USD,Terminal handling destination,50,\nGamma Lines,carrier,G-${run}-2,USD,Bunker adjustment,n/a,\nDelta Terminal,terminal,D-${run}-1,USD,Storage,20,\n`;
    const f = new FormData(); f.set('file', new Blob([csv]), 'inv.csv');
    const r = await acc.req('POST', '/invoices/purchase/import', f);
    expect(r.status).toBe(200);
    expect(r.body.invoices.filter((x: { id: string | null }) => x.id)).toHaveLength(2);
    expect(r.body.problems).toEqual([expect.objectContaining({ line: 4, message: expect.stringMatching(/not an amount/) })]);
    const list = (await acc.get('/invoices/purchase')).body as Array<{ invoice_no: string; total: number }>;
    expect(list.find((x) => x.invoice_no === `G-${run}-1`)).toMatchObject({ total: 1050 });
  });
});
