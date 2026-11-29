import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { PROFILE_TEMPLATES } from '@marsa/kernel';
import { runCustomsChecks } from '@marsa/module-requirements';
import { customsEvalContext, enableCountry, handleInboundMail, manifestTick, saveProfile, type MailText } from '@marsa/module-workflow';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';
import { addDocument } from './document-fixture.ts';

/**
 * Country logic lives in the country profile. First, the report asked for: the manifest task (72 and 24 hours) and the 48-hour intake deadline used to be written into the engine and so applied to
 * Qatar and UAE jobs too, which was a bug: a Qatar or UAE job got a Saudi manifest task. Now they come from the profile of the job's clearance country, and a profile that has none has none.
 */
const NOW = new Date('2026-11-28T09:00:00Z');
let db: Db, T: string, api: Awaited<ReturnType<typeof startApi>>, O: Client, D: Client;
const sql = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);
const line = { description_en: 'Floor tiles', description_ar: null, hs_code: '690721000001', origin_country: 'CN', quantity: 10, unit: 'M2', value: 1000, net_weight_kg: 500, permits: [] };

async function job(port: string, country: string, etaHours: number) {
  const jobId = (await O.post('/jobs/customs-request', { customer_name: 'Argus', customer_email: 'b@argus.example', direction: 'import', mode: 'FCL', origin_country: 'CN', destination_country: country, commodity: 'Tiles' })).body.id as string;
  const shipment = await sql(async (t) => (await t.query(`INSERT INTO shipment (tenant_id, reference, direction, mode) VALUES (app_current_tenant(), $1, 'import', 'FCL') RETURNING id`, [`PD-${randomUUID().slice(0, 8)}`])).rows[0].id as string);
  await sql((t) => t.query(`UPDATE job SET shipment_id = $2, destination_port = $3 WHERE id = $1`, [jobId, shipment, port]));
  await sql((t) => t.query(`INSERT INTO deadline (tenant_id, shipment_id, kind, due_at, timezone) VALUES (app_current_tenant(), $1, 'eta_final', $2, 'UTC')`, [shipment, new Date(NOW.getTime() + etaHours * 3_600_000)]));
  return { jobId, shipment };
}
const check = async (jobId: string, rule: string, subject = '') => ((await O.get(`/jobs/${jobId}/declaration/lines`)).body.checks as Array<{ rule_id: string; subject_key: string; status: string; title: string; detail: string }>).find((c) => c.rule_id === rule && c.subject_key === subject);

beforeAll(async () => {
  db = await setupDb(); T = await newTenant(db, 'ProfileDriven'); api = await startApi(testDeps(db, () => NOW));
  O = await new Client(api.base).signIn((await newUser(db, T, 'owner')).email);
  D = await new Client(api.base).signIn((await newUser(db, T, 'customs_declarant', { department: 'customs' })).email);
  await sql(async (t) => { for (const c of ['QA', 'AE', 'SA']) await enableCountry(t, 'user:test', c); });
});
afterAll(async () => { await api.close(); await db.end(); });

describe('the manifest task is the clearance country’s own', () => {
  it('a Saudi job gets it; a Qatar job and a UAE job do not (they used to)', async () => {
    const sa = await job('SADMM', 'SA', 60), qa = await job('QAHMD', 'QA', 60), ae = await job('AEJEA', 'AE', 60);
    expect(await sql((t) => manifestTick(t, sa.jobId, NOW))).toEqual(['manifest task']);
    expect(await sql((t) => manifestTick(t, qa.jobId, NOW))).toEqual([]);
    expect(await sql((t) => manifestTick(t, ae.jobId, NOW))).toEqual([]);
  });
  it('the window is the profile’s number, not a constant: with 48 hours instead of 72 the task waits', async () => {
    await sql(async (t) => { const p = (await t.query(`SELECT fields FROM country_profile_version WHERE country = 'SA' AND region = '' ORDER BY version DESC LIMIT 1`)).rows[0].fields; await saveProfile(t, 'user:test', 'SA', { ...p, manifest_task_starts_hours_before_arrival: { value: 48, source: 'test', as_of: '2026-11-28' } }, null); });
    const sa = await job('SADMM', 'SA', 60);
    expect(await sql((t) => manifestTick(t, sa.jobId, NOW))).toEqual([]);
    expect(await sql((t) => manifestTick(t, sa.jobId, new Date(NOW.getTime() + 15 * 3_600_000)))).toEqual(['manifest task']);
  });
});

describe('the intake deadline is the clearance country’s pre-filing hours, if it has any', () => {
  const mail = (ref: string): MailText => ({ messageId: `<${randomUUID()}@c.test>`, from: 'sara@argus.example', fromName: 'Sara', to: ['customs@x.test'], date: NOW, inReplyTo: [], references: [], subject: `[${ref}] customs documents`, body: 'Here are the customs documents for clearance.' } as MailText);
  const dueOf = async (jobId: string) => ((await sql((t) => t.query(`SELECT due_on FROM user_task WHERE link = $1 AND title LIKE 'New customs request%' ORDER BY created_at DESC LIMIT 1`, [`/jobs/${jobId}`]))).rows[0]?.due_on as Date | undefined);
  const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  it('Saudi Arabia (48 hours before arrival) due before the ETA; Qatar, which has no such rule, due the next day', async () => {
    // a company with Customs alone: its mail is customs requests
    await sql(async (t) => { await t.query(`UPDATE tenant_entitlement SET enabled = (module = 'customs'), status = CASE WHEN module = 'customs' THEN 'active' ELSE 'off' END`); });
    for (const [port, country, expect_] of [['SADMM', 'SA', '2026-11-28'], ['QAHMD', 'QA', '2026-11-29']] as const) {
      const j = await job(port, country, 30); // arrival in 30 hours: 48 hours before it is already past
      const ref = (await sql((t) => t.query(`SELECT reference FROM job WHERE id = $1`, [j.jobId]))).rows[0].reference as string;
      await handleInboundMail(db, T, mail(ref), { reader: null, now: NOW, mailbox: { address: 'customs@x.test', userId: null } } as never);
      const due = await dueOf(j.jobId);
      expect(due ? ymd(due) : null, `${country}`).toBe(expect_ === '2026-11-28' ? ymd(new Date(NOW.getTime() + 30 * 3_600_000 - 48 * 3_600_000)) : expect_);
    }
  });
});

describe('the bloc, the conformity scheme, the code length and the permits come from the profile', () => {
  async function tn(fields: Record<string, unknown>) {
    const j = await job('TNTUN', 'TN', 100);
    await sql(async (t) => {
      await enableCountry(t, 'user:test', 'TN');
      await saveProfile(t, 'user:test', 'TN', Object.fromEntries(Object.entries({ customs_currency: 'TND', ...fields }).map(([k, v]) => [k, { value: v, source: 'test', as_of: '2026-11-28' }])) as never, null);
    });
    await D.req('PUT', `/jobs/${j.jobId}/declaration/lines`, { lines: [{ ...line, origin_country: 'MA' }] });
    return j;
  }
  it('a country with no bloc has no bloc-origin rule; one that lists a bloc has it', async () => {
    const none = await tn({});
    expect(await check(none.jobId, 'CUSTOMS.origin.gcc_certificate', 'origin:MA')).toBeUndefined();
    const withBloc = await tn({ bloc_name: 'the Maghreb union', bloc_countries: ['TN', 'MA', 'DZ'] });
    const c = await check(withBloc.jobId, 'CUSTOMS.origin.gcc_certificate', 'origin:MA');
    expect(c?.status).toBe('fail');
    expect(c?.title).toBe('the Maghreb union-origin goods (MA) have a the Maghreb union certificate of origin');
  });
  it('a country names its own conformity scheme and the rule ids and words follow it', async () => {
    const j = await tn({ conformity_scheme: 'ConfMark', conformity_required_from: '2020-01-01', conformity_shipment_doc: 'saber_shipment_certificate', conformity_product_doc: 'saber_product_certificate', conformity_authority_pattern: 'confmark' });
    const c = await check(j.jobId, 'CUSTOMS.confmark.shipment_certificate');
    expect(c).toMatchObject({ status: 'fail', title: 'A ConfMark shipment certificate is on the file' });
    expect(await check(j.jobId, 'CUSTOMS.saber.shipment_certificate')).toBeUndefined();
    await addDocument(db, T, j.shipment, 'saber_shipment_certificate', { 'refs.invoice_no': ['INV-1', 'text'] });
    await D.req('PUT', `/jobs/${j.jobId}/declaration/lines`, { lines: [{ ...line, origin_country: 'MA' }] });
    expect((await check(j.jobId, 'CUSTOMS.confmark.shipment_certificate'))?.status).toBe('pass');
  });
  it('the code length is the profile’s: a line of another length is refused, and when the profile changes under a saved line the check fails with both lengths; a profile with none says so; an unknown duty base says so, never silently', async () => {
    const j = await tn({ tariff_code_length: 12, duty_base: 'transaction value' });
    expect((await check(j.jobId, 'CUSTOMS.profile.duty_base'))?.detail).toMatch(/CIF or FOB/);
    expect(await check(j.jobId, 'CUSTOMS.code.length', 'line:1')).toBeUndefined();
    // the profile now says 10: the saved 12-digit line fails, naming both; a new 12-digit line is refused at the door
    await sql((t) => saveProfile(t, 'user:test', 'TN', { customs_currency: { value: 'TND', source: 'test', as_of: '2026-11-28' }, tariff_code_length: { value: 10, source: 'test', as_of: '2026-11-28' } } as never, null));
    await sql(async (t) => { await runCustomsChecks(t, j.jobId, await customsEvalContext(t, j.jobId, NOW)); });
    expect((await check(j.jobId, 'CUSTOMS.code.length', 'line:1'))).toMatchObject({ status: 'fail', detail: expect.stringMatching(/12 digits.*uses 10/) });
    expect((await D.req('PUT', `/jobs/${j.jobId}/declaration/lines`, { lines: [{ ...line, origin_country: 'MA' }] })).status).toBe(400);
    expect((await D.req('PUT', `/jobs/${j.jobId}/declaration/lines`, { lines: [{ ...line, origin_country: 'MA', hs_code: '6907210000' }] })).status).toBe(200);
    expect(await check(j.jobId, 'CUSTOMS.code.length', 'line:1')).toBeUndefined();
    const none = await tn({ tariff_code_length: null });
    expect((await check(none.jobId, 'CUSTOMS.profile.code_length'))).toMatchObject({ status: 'fail', title: expect.stringMatching(/no code length/) });
  });
  it('the templates of Qatar, the UAE and Saudi Arabia carry the bloc; only Saudi Arabia carries the scheme and the manifest windows', () => {
    for (const c of ['QA', 'AE', 'SA']) expect(PROFILE_TEMPLATES[c]!.bloc_countries!.value).toEqual(['QA', 'AE', 'SA', 'KW', 'BH', 'OM']);
    expect(PROFILE_TEMPLATES.QA!.conformity_scheme).toBeUndefined();
    expect(PROFILE_TEMPLATES.AE!.manifest_task_starts_hours_before_arrival).toBeUndefined();
    expect(PROFILE_TEMPLATES.SA!.conformity_scheme!.value).toBe('SABER');
  });
});
