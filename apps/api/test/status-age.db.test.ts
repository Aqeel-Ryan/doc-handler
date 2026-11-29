import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { PROFILE_TEMPLATES } from '@marsa/kernel';
import { enableCountry, statusAgeTick } from '@marsa/module-workflow';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/** Status-age escalation from the country profile: the four rules of the Saudi clearance procedure, the same code for any country, nothing for a country whose profile has none. */
let db: Db, T: string, api: Awaited<ReturnType<typeof startApi>>, O: Client, D: Client, ownerId: string, declId: string;
const sql = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);
const line = { description_en: 'Floor tiles', description_ar: null, hs_code: '690721000001', origin_country: 'CN', quantity: 10, unit: 'M2', value: 1000, net_weight_kg: 500, permits: [] };
const at = (s: string) => new Date(s);

async function job(port: string, country: string, status: string, since: string) {
  const jobId = (await O.post('/jobs/customs-request', { customer_name: 'Argus', customer_email: 'b@argus.example', direction: 'import', mode: 'FCL', origin_country: 'CN', destination_country: country, commodity: 'Tiles' })).body.id as string;
  await sql((t) => t.query(`UPDATE job SET destination_port = $2 WHERE id = $1`, [jobId, port]));
  await D.req('PUT', `/jobs/${jobId}/declaration/lines`, { lines: [line] });
  await sql((t) => t.query(`UPDATE customs_declaration SET status = 'submitted', national_status = $2, national_status_at = $3 WHERE job_id = $1`, [jobId, status, since]));
  return jobId;
}
const tasks = async (jobId: string) => (await sql((t) => t.query(`SELECT u.role, t.title, t.detail FROM user_task t JOIN app_user u ON u.id = t.user_id WHERE t.link = $1 AND t.created_by = 'service:status-age' ORDER BY t.created_at`, [`/jobs/${jobId}`]))).rows as Array<{ role: string; title: string; detail: string }>;

beforeAll(async () => {
  db = await setupDb(); T = await newTenant(db, 'StatusAge'); api = await startApi(testDeps(db));
  const ou = await newUser(db, T, 'owner'); ownerId = ou.id; O = await new Client(api.base).signIn(ou.email);
  const du = await newUser(db, T, 'customs_declarant', { department: 'customs' }); declId = du.id; D = await new Client(api.base).signIn(du.email);
  await sql(async (t) => { for (const c of ['SA', 'QA']) await enableCountry(t, 'user:test', c); });
});
afterAll(async () => { await api.close(); await db.end(); });

describe('the four Saudi rules are profile data', () => {
  it('the Saudi template carries them; the Qatar and UAE templates carry none', () => {
    expect((PROFILE_TEMPLATES.SA!.status_age_rules!.value as string[])).toHaveLength(4);
    expect(PROFILE_TEMPLATES.QA!.status_age_rules).toBeUndefined();
    expect(PROFILE_TEMPLATES.AE!.status_age_rules).toBeUndefined();
  });
  it('1. Under Inspection with no inspection slot after one working day: a task for the declarants and the Owners, once; with a slot recorded, none', async () => {
    const j = await job('SADMM', 'SA', 'Under Inspection', '2026-12-02T08:00:00Z'); // Wednesday 11:00 in Riyadh
    expect(await sql((t) => statusAgeTick(t, j, at('2026-12-03T07:00:00Z')))).toEqual([]);           // 23 working hours
    expect(await sql((t) => statusAgeTick(t, j, at('2026-12-03T08:30:00Z')))).toEqual(['escalated: No inspection slot yet']);
    expect((await tasks(j)).map((x) => x.role).sort()).toEqual(['customs_declarant', 'owner']);
    expect((await tasks(j))[0]!.title).toMatch(/: No inspection slot yet$/);
    expect(await sql((t) => statusAgeTick(t, j, at('2026-12-03T15:00:00Z')))).toEqual([]);           // once for this entry into the status
    const k = await job('SADMM', 'SA', 'Under Inspection', '2026-12-02T08:00:00Z');
    await sql((t) => t.query(`UPDATE customs_declaration SET inspection_at = now() WHERE job_id = $1`, [k]));
    expect(await sql((t) => statusAgeTick(t, k, at('2026-12-04T11:30:00Z')))).toEqual([]);
  });
  it('the weekend does not count: Thursday afternoon plus a Friday and a Saturday is still the same working day', async () => {
    const j = await job('SADMM', 'SA', 'Under Inspection', '2026-12-03T12:00:00Z'); // Thursday 15:00 in Riyadh
    expect(await sql((t) => statusAgeTick(t, j, at('2026-12-05T20:00:00Z')))).toEqual([]);           // Saturday evening
    expect(await sql((t) => statusAgeTick(t, j, at('2026-12-06T12:00:00Z')))).toEqual(['escalated: No inspection slot yet']); // Sunday 15:00
  });
  it('a day of the company’s holiday list does not count either', async () => {
    await sql((t) => t.query(`INSERT INTO public_holiday (tenant_id, day, name) VALUES (app_current_tenant(), '2026-12-09', 'Company holiday') ON CONFLICT DO NOTHING`));
    const j = await job('SADMM', 'SA', 'Under Inspection', '2026-12-08T08:00:00Z'); // Tuesday 11:00 in Riyadh
    expect(await sql((t) => statusAgeTick(t, j, at('2026-12-09T20:00:00Z')))).toEqual([]);           // Wednesday evening: without the holiday this is far past one working day
    expect(await sql((t) => statusAgeTick(t, j, at('2026-12-10T07:00:00Z')))).toEqual([]);           // Thursday 10:00: 23 working hours
    expect(await sql((t) => statusAgeTick(t, j, at('2026-12-10T08:30:00Z')))).toEqual(['escalated: No inspection slot yet']);
    await sql((t) => t.query(`DELETE FROM public_holiday WHERE day = '2026-12-09'`));
    const k = await job('SADMM', 'SA', 'Under Inspection', '2026-12-08T08:00:00Z');                   // the same job without the holiday is due on the Wednesday
    expect(await sql((t) => statusAgeTick(t, k, at('2026-12-09T08:30:00Z')))).toEqual(['escalated: No inspection slot yet']);
  });
  it('2. Waiting for Collection Fees: unpaid by the end of the local day', async () => {
    const j = await job('SADMM', 'SA', 'Waiting for Collection Fees', '2026-12-02T08:00:00Z');
    expect(await sql((t) => statusAgeTick(t, j, at('2026-12-02T20:59:00Z')))).toEqual([]);
    expect(await sql((t) => statusAgeTick(t, j, at('2026-12-02T21:01:00Z')))).toEqual(['escalated: Fees still unpaid at the end of the day']);
    const paid = await job('SADMM', 'SA', 'Waiting for Collection Fees', '2026-12-02T08:00:00Z');
    await sql((t) => t.query(`UPDATE customs_declaration SET duty_paid_at = now() WHERE job_id = $1`, [paid]));
    expect(await sql((t) => statusAgeTick(t, paid, at('2026-12-03T08:00:00Z')))).toEqual([]);
  });
  it('3. Ready to Print: port charges unpaid after one working day, unless a port payment is recorded as paid', async () => {
    const j = await job('SADMM', 'SA', 'Ready to Print', '2026-12-06T08:00:00Z'); // Sunday
    expect(await sql((t) => statusAgeTick(t, j, at('2026-12-07T07:00:00Z')))).toEqual([]);
    expect(await sql((t) => statusAgeTick(t, j, at('2026-12-07T09:00:00Z')))).toEqual(['escalated: Port charges unpaid after one working day']);
    const k = await job('SADMM', 'SA', 'Ready to Print', '2026-12-06T08:00:00Z');
    await sql((t) => t.query(`INSERT INTO payment_request (tenant_id, job_id, purpose, payee, amount, currency, status, requested_by, paid_by, paid_at, receipt_ref) VALUES (app_current_tenant(), $1, 'port', 'Port', 10, 'SAR', 'paid', 'user:t', 'user:t', now(), 'R')`, [k]));
    expect(await sql((t) => statusAgeTick(t, k, at('2026-12-08T09:00:00Z')))).toEqual([]);
  });
  it('4. Fully Released: no gate-out within one working day of the release tells the job’s people and the Owners', async () => {
    const j = await job('SADMM', 'SA', 'Fully Released', '2026-12-06T08:00:00Z');
    await sql((t) => t.query(`UPDATE job SET assignee_user_id = $2 WHERE id = $1`, [j, declId]));
    expect(await sql((t) => statusAgeTick(t, j, at('2026-12-07T09:00:00Z')))).toEqual(['escalated: No gate-out within one working day of the release']);
    expect((await tasks(j)).map((x) => x.role).sort()).toEqual(['customs_declarant', 'owner']);
    const k = await job('SADMM', 'SA', 'Fully Released', '2026-12-06T08:00:00Z');
    await sql((t) => t.query(`INSERT INTO release_chain (tenant_id, job_id, gate_out_at, updated_by) VALUES (app_current_tenant(), $1, now(), 'user:t')`, [k]));
    expect(await sql((t) => statusAgeTick(t, k, at('2026-12-08T09:00:00Z')))).toEqual([]);
  });
  it('the status coming round again is a new entry: it escalates again', async () => {
    const j = await job('SADMM', 'SA', 'Under Inspection', '2026-12-02T08:00:00Z');
    await sql((t) => statusAgeTick(t, j, at('2026-12-03T11:30:00Z')));
    await sql((t) => t.query(`UPDATE customs_declaration SET national_status_at = $2 WHERE job_id = $1`, [j, '2026-12-08T08:00:00Z']));
    expect(await sql((t) => statusAgeTick(t, j, at('2026-12-09T11:30:00Z')))).toEqual(['escalated: No inspection slot yet']);
  });
  it('a Qatar job in the same status, however long, has no rule to escalate', async () => {
    const j = await job('QAHMD', 'QA', 'Under Inspection', '2026-11-01T08:00:00Z');
    expect(await sql((t) => statusAgeTick(t, j, at('2026-12-20T08:00:00Z')))).toEqual([]);
    expect(await tasks(j)).toEqual([]);
  });
  it('the Owner and the declarant are the people who were told', () => { expect(ownerId).not.toBe(declId); });
});
