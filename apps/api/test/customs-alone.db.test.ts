import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { PROFILE_TEMPLATES } from '@marsa/kernel';
import { closePdfEngine, enableCountry, handleInboundMail, saveProfile, type MailText } from '@marsa/module-workflow';
import { importTariff } from '@marsa/module-requirements';
import { seedTenant } from '../../../tools/scripts/seed.ts';
import { routes } from './support/route-table.ts';
import { assertNoLeak, closeOwner, snapshot, type Snapshot } from './support/tenant-leak.ts';
import { Client, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/**
 * Scenario 16 of Part B: Customs ALONE (no Sales, Operations or Accounts). A customs request by email -> a job -> the draft -> the checks -> the declarant's confirmation of the code ->
 * four-eyes approval -> the filing pack (CSV, Excel and PDF) -> the filing and the result recorded -> the charges summary CSV. At every step no route of another module answers, and nothing of
 * another module is created.
 */
const run = randomUUID().slice(0, 8);
let db: Db, api: Awaited<ReturnType<typeof startApi>>, T: string, O: Client, D1: Client, D2: Client;
let before: Snapshot;   // every company's row count in every tenant table, once the company is set up
const NOW = new Date('2026-11-28T09:00:00Z');
const sql = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);
const mail = (o: Partial<MailText> & { subject: string; body: string }): MailText => ({ messageId: `<${randomUUID()}@customer.test>`, from: 'sara@argus.example', fromName: 'Sara Khan', to: ['customs@gulf.test'], date: NOW, inReplyTo: [], references: [], ...o } as MailText);
const line = { description_en: 'Floor tiles', description_ar: null, hs_code: '690721000001', origin_country: 'CN', quantity: 10, unit: 'M2', value: 1000, net_weight_kg: 500, permits: [] };
const OTHERS = routes.filter((r) => r.module !== 'core' && r.module !== 'customs');

/** Every route of the four modules this company does not have answers "not part of your plan"; a few are tried as each person. */
async function noOtherModule(who: Client[], what: string) {
  for (const c of who) for (const r of OTHERS) expect((await c.req(r.method, r.url, r.method === 'GET' ? undefined : {})).status, `${what}: ${r.method} ${r.url} (${r.module})`).toBe(403);
}
const foreignRows = () => sql(async (t) => (await t.query(`SELECT (SELECT count(*) FROM customer_quote) + (SELECT count(*) FROM booking) + (SELECT count(*) FROM customer_invoice) + (SELECT count(*) FROM purchase_invoice) AS n`)).rows[0].n as number);

beforeAll(async () => {
  db = await setupDb(); api = await startApi(testDeps(db, () => NOW));
  T = randomUUID();
  await seedTenant(db, T, `Customs alone ${run}`, { modules: ['customs'] });
  O = await new Client(api.base).signIn((await newUser(db, T, 'owner', { email: `owner.${run}@alone.example` })).email);
  D1 = await new Client(api.base).signIn((await newUser(db, T, 'customs_declarant', { department: 'customs', email: `d1.${run}@alone.example` })).email);
  D2 = await new Client(api.base).signIn((await newUser(db, T, 'customs_declarant', { department: 'customs', email: `d2.${run}@alone.example` })).email);
  await sql(async (t) => {
    await enableCountry(t, 'user:test', 'MA');
    // a country of its own for this test (tariff editions are shared by every test), with the Qatar template's rules
    await saveProfile(t, 'user:test', 'MA', Object.fromEntries(Object.entries(PROFILE_TEMPLATES.QA!).map(([k, v]) => [k, v])) as never, null);
    await importTariff(t, 'test', { country: 'MA', name: `MA ${run}`, source: 'test', effectiveFrom: '2026-01-01', audit: false, text: `code,description_en,description_ar,duty_percent\n690721000001,Ceramic floor tiles ${run},أخرى,5\n` });
  });
  before = await snapshot();
}, 120_000);
afterAll(async () => { await closePdfEngine(); await api.close(); await closeOwner(); await db.end(); });

describe('scenario 16: Customs alone, end to end', () => {
  let jobId = '';

  it('the company has Customs and nothing else: the person is told so and no other module is offered', async () => {
    for (const c of [O, D1, D2]) expect((await c.get('/me')).body.modules).toEqual(['customs']);
    await noOtherModule([O, D1], 'before any work');
  });

  it('1. a customs request by email opens a job in Customs and lands with each declarant under Needs review, with its deadline', async () => {
    const out = await handleInboundMail(db, T, mail({ subject: 'Please clear our tiles at Casablanca', body: 'We need customs clearance for 1x40HC of ceramic floor tiles from Shanghai, arriving next week.' }), { reader: null, now: NOW, mailbox: { address: 'customs@gulf.test', userId: null } } as never);
    expect(out).toMatchObject({ kind: 'enquiry', note: 'customs request' });
    jobId = (out as { jobId: string }).jobId;
    const shipment = await sql(async (t) => (await t.query(`INSERT INTO shipment (tenant_id, reference, direction, mode) VALUES (app_current_tenant(), $1, 'import', 'FCL') RETURNING id`, [`ALONE-${run}`])).rows[0].id as string);
    // what the sender's text and attachments would have given the job once read: where it goes
    await sql((t) => t.query(`UPDATE job SET shipment_id = $2, destination_port = 'MACAS', destination_country = 'MA', origin_country = 'CN', direction = 'import', mode = 'FCL' WHERE id = $1`, [jobId, shipment]));
    for (const d of [D1, D2]) {
      const mine = ((await d.get('/tasks')).body.tasks ?? (await d.get('/tasks')).body.items ?? []) as Array<{ title: string; module: string; segment?: string; deadline: string | null }>;
      const t = mine.find((x) => x.title.startsWith('New customs request'));
      expect(t, 'the declarant has the request').toBeTruthy();
      expect(t).toMatchObject({ module: 'customs', segment: 'review' });
      expect(t!.deadline).toBeTruthy();
    }
    expect((await sql((t) => t.query(`SELECT current_department FROM job WHERE id = $1`, [jobId]))).rows[0].current_department).toBe('customs');
  });

  it('2. the declarant prepares the draft; the checks run and say what they found, with the estimate from the loaded tariff', async () => {
    const val = await D1.req('PUT', `/jobs/${jobId}/declaration/valuation`, { incoterm: 'CIF', currency: 'QAR', freight: null, insurance: null, other_costs: null, other_note: null, exchange_rate: null, rate_source: null, rate_date: null, origin_charges: null, inland_place: false, place_beyond_port: false, post_arrival_transport: null, included_duty_vat: null, shown_separately: false, separately_evidence: null }); expect(val.status, JSON.stringify(val.body)).toBe(200);
    expect((await D1.req('PUT', `/jobs/${jobId}/declaration/lines`, { lines: [line] })).status).toBe(200);
    const v = (await D1.get(`/jobs/${jobId}/declaration/lines`)).body;
    expect(v.checks.length).toBeGreaterThan(3);
    expect(v.checks.every((c: { rule_id: string }) => typeof c.rule_id === 'string')).toBe(true);
    expect(v.estimate.duty).toBe(50); // 1000 at the loaded 5%
    await noOtherModule([D1], 'while drafting');
  });

  it('3. only a declarant confirms the code: the Owner is refused, the declarant is not', async () => {
    expect((await O.post(`/jobs/${jobId}/declaration/lines/confirm`, { items: [{ line_no: 1 }] })).status).toBe(403);
    expect((await D1.post(`/jobs/${jobId}/declaration/lines/confirm`, { items: [{ line_no: 1 }] })).status).toBe(200);
  });

  it('4. four-eyes: the preparer cannot approve; the other declarant does; the filing pack then comes as CSV, Excel and a bilingual PDF', async () => {
    await sql((t) => t.query(`UPDATE customs_declaration SET status = 'ready', missing = '{}' WHERE job_id = $1`, [jobId]));
    expect((await D1.post(`/jobs/${jobId}/declaration/approve`, {})).status).toBe(403);
    expect((await O.post(`/jobs/${jobId}/declaration/approve`, {})).status).toBe(403);
    expect((await D2.post(`/jobs/${jobId}/declaration/approve`, {})).status).toBe(200);
    const pack = await D2.get(`/jobs/${jobId}/declaration/filing-pack`);
    expect(pack.status).toBe(200);
    expect(pack.body.lines).toHaveLength(1);
    expect(await (await D2.getRaw(`/jobs/${jobId}/declaration/filing-pack.csv`)).text()).toContain('"line","1","hs_code"');
    expect(Buffer.from(await (await D2.getRaw(`/jobs/${jobId}/declaration/filing-pack.xlsx`)).arrayBuffer()).subarray(0, 2).toString()).toBe('PK');
    const pdf = await D2.getRaw(`/jobs/${jobId}/declaration/filing-pack.pdf`);
    expect(pdf.status).toBe(200);
    expect(Buffer.from(await pdf.arrayBuffer()).subarray(0, 4).toString()).toBe('%PDF');
    await noOtherModule([D2], 'at the filing pack');
  });

  it('5. the approver files it by hand in the national system and records the number; the result is recorded: duty and VAT paid, the lane, release', async () => {
    expect((await D2.post(`/jobs/${jobId}/declaration/filed`, { declaration_no: 'QA-2026-0001' })).status).toBe(200);
    expect((await D2.post(`/jobs/${jobId}/declaration/duty-paid`, { amount: 50, currency: 'QAR', vat_amount: 2.5, receipt_ref: 'RCPT-1' })).status).toBe(200);
    expect((await D2.post(`/jobs/${jobId}/declaration/released`, {})).status).toBe(200);
    const d = (await sql((t) => t.query(`SELECT status, declaration_no, duty_amount FROM customs_declaration WHERE job_id = $1`, [jobId]))).rows[0];
    expect(d).toMatchObject({ status: 'released', declaration_no: 'QA-2026-0001' });
    expect(Number(d.duty_amount)).toBe(50);
  });

  it('6. the charges summary comes as a CSV with the duty and the VAT, and nothing was invoiced because Accounts is not there', async () => {
    const res = await O.getRaw(`/jobs/${jobId}/charges.csv`);
    expect(res.status).toBe(200);
    const csv = await res.text();
    expect(csv).toMatch(/^kind,direction,description,counterparty,amount,currency,department,recorded/);
    expect(csv).toMatch(/Customs duty/);
    expect(csv).toMatch(/Import VAT/);
    expect(csv).toContain('"customs"');
    expect(Number(await foreignRows())).toBe(0); // no quote, booking, customer or supplier invoice exists
  });

  it('7. at the end, still nothing of another module answers, and the scheduled pass runs only the Customs work', async () => {
    await noOtherModule([O, D1, D2], 'at the end');
    const events = (await sql((t) => t.query(`SELECT DISTINCT department FROM job_event WHERE job_id = $1 AND department IS NOT NULL`, [jobId]))).rows.map((r) => r.department);
    expect(events.every((d) => d === 'customs')).toBe(true);
  });

  it('8. the generic leak check: over the whole scenario no other company\u2019s rows changed in any tenant table, and this company gained rows only in the shared core\u2019s tables and Customs\u2019', async () => {
    assertNoLeak(before, await snapshot(), T, 'customs');
  });
});
