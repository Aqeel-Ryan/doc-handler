import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createUser, registerCompany, type Department } from '@marsa/access';
import { createPool, withTenant, type Db } from '@marsa/db';
import { loadEnv } from '@marsa/db/env';
import { migrate } from '../../db/src/migrate.ts';
import { seedReferenceTables } from '../../../tools/scripts/seed.ts';
import {
  clearanceCountry, createJob, replaceLines, customsTick, disableCountry, enableCountry, getDeclaration, handOff, overrideClearanceCountry, rulesForJob, saveProfile, setStage,
  type Actor, type FileSignalsLike,
} from '../src/index.ts';

/** Country profiles: one company with Qatar and Saudi Arabia on. The rules of one country never reach a job cleared in another, and a profile edit never changes a worksheet already prepared. */
loadEnv();
let db: Db, T: string;
const people: Record<string, Actor> = {};
const NOW = new Date('2026-11-12T08:00:00Z');
const tx = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);
const OWNER = 'user:owner-test';
const FACTS = { 'parties.consignee_name': 'ARGUS', 'cargo.goods_description': 'Tiles', 'commercial.total_amount': '1000', 'commercial.currency': 'USD' };
const sig = (): FileSignalsLike => ({ requiredKnown: true, received: 1, total: 1, missing: [], toReview: 0, problems: [], blocking: 0, etd: null, eta: null, documents: [{ label: 'Commercial invoice', state: 'complete' }], facts: FACTS, containers: [] } as unknown as FileSignalsLike);

async function jobAt(port: string | null, country: string) {
  const id = (await tx((t) => createJob(t, people.sales!, { customer_name: 'Argus', customer_email: 'sara@argus.example', direction: 'import', mode: 'FCL', origin_country: 'CN', destination_country: country, destination_port: port ?? undefined, commodity: 'Tiles' } as never))).id;
  await tx((t) => setStage(t, people.sales!, id, 'booked'));
  await tx((t) => handOff(t, people.sales!, id, 'documentation'));
  await tx((t) => setStage(t, people.operations!, id, 'documents'));
  await tx((t) => handOff(t, people.operations!, id, 'operations'));
  await tx((t) => setStage(t, people.operations!, id, 'delivery_order'));
  await tx((t) => handOff(t, people.operations!, id, 'customs'));
  return id;
}

beforeAll(async () => {
  await migrate();
  await seedReferenceTables();
  db = createPool();
  T = (await registerCompany(db, { companyName: 'Gulf Freight', country: 'QA', ownerName: 'Noor', email: `${randomUUID()}@gulf.test`, password: 'a-long-password-1' })).tenantId;
  for (const d of ['sales', 'operations', 'customs'] as Department[]) {
    const id: string = await tx((t) => createUser(t, { email: `${d}.${randomUUID().slice(0, 6)}@gulf.test`, displayName: d, role: 'staff', department: d, password: 'a-long-password-1' }, 'test'));
    people[d] = { label: `user:${id}`, userId: id, role: 'staff', functions: d === 'operations' ? ['documentation', 'operations'] : [d] };
  }
  await tx(async (t) => { await enableCountry(t, OWNER, 'QA'); await enableCountry(t, OWNER, 'SA'); });
});
afterAll(async () => db.end());

describe('the clearance country is derived from the port, and its profile is the only one used', () => {
  it('a Dammam job gets the Saudi rules and a Hamad job the Qatar rules; neither leaks into the other', async () => {
    const dammam = await jobAt('SADMM', 'SA');
    const hamad = await jobAt('QAHMD', 'QA');
    const sa = await tx((t) => rulesForJob(t, dammam));
    const qa = await tx((t) => rulesForJob(t, hamad));
    expect(sa).toMatchObject({ status: 'ok', country: 'SA', source: 'port' });
    expect(qa).toMatchObject({ status: 'ok', country: 'QA', source: 'port' });
    if (sa.status !== 'ok' || qa.status !== 'ok') throw new Error('rules expected');
    expect(sa.profile.fields.system_name!.value).toBe('FASAH');
    expect(sa.profile.fields.manifest_hours_before_arrival_far!.value).toBe(72);
    expect(qa.profile.fields.system_name!.value).toBe('Al Nadeeb');
    expect(Object.keys(qa.profile.fields)).not.toContain('manifest_hours_before_arrival_far');
    expect(Object.keys(qa.profile.fields)).not.toContain('declaration_statuses');
  });

  it('a Jebel Ali job with the UAE not turned on says "No rules configured", and applies nothing', async () => {
    const jebel = await jobAt('AEJEA', 'AE');
    const r = await tx((t) => rulesForJob(t, jebel));
    expect(r).toEqual({ status: 'no_rules', country: 'AE', message: 'No rules configured for the United Arab Emirates.', source: 'port' });
    await tx((t) => customsTick(t, jebel, sig(), null, NOW));
    const d = (await tx((t) => getDeclaration(t, jebel)))!;
    expect(d.country).toBe('AE');
    expect(d.profile_version_id).toBeNull();
    expect(d.warnings).toContain('No rules configured for the United Arab Emirates.');
  });

  it('a job whose port cannot be read has no country, and says so', async () => {
    const none = await jobAt(null, 'QA');
    expect((await tx((t) => clearanceCountry(t, none))).country).toBeNull();
    expect((await tx((t) => rulesForJob(t, none))).status).toBe('no_rules');
  });

  it('turning a country off stops its profile loading, and its versions are kept', async () => {
    await tx((t) => enableCountry(t, OWNER, 'KW'));
    const kw = await jobAt('KWSAA', 'KW');
    expect((await tx((t) => rulesForJob(t, kw))).status).toBe('ok');
    await tx((t) => disableCountry(t, OWNER, 'KW'));
    expect((await tx((t) => rulesForJob(t, kw))).status).toBe('no_rules');
    await tx((t) => enableCountry(t, OWNER, 'KW'));
    expect((await tx(async (t) => (await t.query(`SELECT count(*)::int AS n FROM country_profile_version WHERE country = 'KW'`)).rows[0].n))).toBe(1);
  });
});

describe('overriding the country', () => {
  it('is recorded on the job and in the audit log, needs a reason, and can be undone', async () => {
    const id = await jobAt('QAHMD', 'QA');
    await expect(tx((t) => overrideClearanceCountry(t, people.customs!, id, 'SA', ' '))).rejects.toMatchObject({ code: 'invalid' });
    await expect(tx((t) => overrideClearanceCountry(t, people.sales!, id, 'SA', 'I want Saudi rules'))).rejects.toMatchObject({ code: 'forbidden' });
    await tx((t) => overrideClearanceCountry(t, people.customs!, id, 'SA', 'Cleared at the Saudi land border'));
    expect(await tx((t) => clearanceCountry(t, id))).toMatchObject({ country: 'SA', source: 'override', reason: 'Cleared at the Saudi land border' });
    expect(await tx((t) => rulesForJob(t, id))).toMatchObject({ status: 'ok', country: 'SA', source: 'override' });
    const a = await tx(async (t) => (await t.query(`SELECT data FROM audit_entry WHERE action = 'customs.country_override' AND entity_id = $1`, [id])).rows);
    expect(a).toHaveLength(1);
    expect(a[0].data).toMatchObject({ from: 'QA', to: 'SA', reason: 'Cleared at the Saudi land border' });
    await tx((t) => overrideClearanceCountry(t, people.customs!, id, null, 'It came by sea after all'));
    expect(await tx((t) => clearanceCountry(t, id))).toMatchObject({ country: 'QA', source: 'port' });
  });
});

describe('profile versions', () => {
  it('an edit is a new version; a worksheet already prepared keeps the version it was prepared under, a new one gets the new version', async () => {
    const first = await jobAt('SADMM', 'SA');
    await tx((t) => customsTick(t, first, sig(), null, NOW));
    const before = (await tx((t) => getDeclaration(t, first)))!;
    expect(before.profile_version_id).not.toBeNull();
    const v1 = await tx(async (t) => (await t.query(`SELECT version, fields FROM country_profile_version WHERE id = $1`, [before.profile_version_id])).rows[0]);
    const saved = await tx((t) => saveProfile(t, OWNER, 'SA', { ...v1.fields, manifest_hours_before_arrival_far: { value: 48, source: 'Authority circular, checked by the Owner', as_of: '2026-12-01' } }, 'Confirmed with the authority'));
    expect(saved.version).toBe(v1.version + 1);
    await tx((t) => customsTick(t, first, sig(), null, NOW));
    expect((await tx((t) => getDeclaration(t, first)))!.profile_version_id).toBe(before.profile_version_id);
    const second = await jobAt('SADMM', 'SA');
    await tx((t) => customsTick(t, second, sig(), null, NOW));
    expect((await tx((t) => getDeclaration(t, second)))!.profile_version_id).toBe(saved.id);
    // the old version is unchanged, with its source and date
    expect((await tx(async (t) => (await t.query(`SELECT fields FROM country_profile_version WHERE id = $1`, [before.profile_version_id])).rows[0])).fields.manifest_hours_before_arrival_far.value).toBe(72);
  });

  it('every field needs its source, and a country must be on to be edited', async () => {
    await expect(tx((t) => saveProfile(t, OWNER, 'SA', { x_rule: { value: 1, source: ' ', as_of: null } }, null))).rejects.toMatchObject({ code: 'invalid' });
    await expect(tx((t) => saveProfile(t, OWNER, 'OM', {}, null))).rejects.toMatchObject({ code: 'conflict' });
  });

  it('the profile carries duty base, code length, weekend days and, for Saudi Arabia, the 48-hour pre-filing deadline; the Owner fills lanes, permit authorities and VAT', async () => {
    const sa = (await tx(async (t) => (await t.query(`SELECT fields FROM country_profile_version WHERE country = 'SA' AND version = 1`)).rows[0].fields)) as Record<string, { value: unknown }>;
    expect(sa.duty_base!.value).toBe('CIF');
    expect(sa.tariff_code_length!.value).toBe(12);
    expect(sa.pre_filing_deadline_hours!.value).toBe(48);
    expect(sa.weekend_days!.value).toEqual(['Fri', 'Sat']);
    const qa = (await tx(async (t) => (await t.query(`SELECT fields FROM country_profile_version WHERE country = 'QA' AND version = 1`)).rows[0].fields)) as Record<string, { value: unknown }>;
    expect(qa.pre_filing_deadline_hours).toBeUndefined(); // others blank until entered
    for (const k of ['import_vat_percent', 'inspection_lanes', 'permit_authorities', 'required_documents_import', 'deemed_insurance_when_not_insured']) expect(qa[k], k).toBeUndefined(); // no default
  });

  it('the starting templates mark every value as not confirmed with a source and date', async () => {
    const p = await tx(async (t) => (await t.query(`SELECT fields FROM country_profile_version WHERE country = 'SA' AND version = 1`)).rows[0].fields as Record<string, { source: string; as_of: string | null }>);
    for (const f of Object.values(p)) { expect(f.source.length).toBeGreaterThan(10); expect(f.as_of).toMatch(/^\d{4}-\d{2}-\d{2}$/); }
  });
});

describe('goods lines in the worksheet', () => {
  it('a line without its 12-digit code or value keeps the worksheet from being ready', async () => {
    const id = await jobAt('QAHMD', 'QA');
    const line = { description_en: 'Tiles', description_ar: null, origin_country: 'CN', quantity: 1, unit: 'PCS', net_weight_kg: null, permits: [] };
    await tx((t) => replaceLines(t, people.customs!, id, [{ ...line, hs_code: '690721000000', value: 100 }, { ...line, hs_code: null, value: null }]));
    await tx((t) => customsTick(t, id, sig(), null, NOW));
    const d = (await tx((t) => getDeclaration(t, id)))!;
    expect(d.missing).toEqual(expect.arrayContaining(['Goods line 2: tariff code', 'Goods line 2: value']));
    expect(d.status).toBe('draft');
  });
  it('lines are worked only while the job is in Customs', async () => {
    const id = (await tx((t) => createJob(t, people.sales!, { customer_name: 'Argus', customer_email: 'sara@argus.example', direction: 'import', mode: 'FCL', origin_country: 'CN', destination_country: 'QA', commodity: 'Tiles' } as never))).id;
    await expect(tx((t) => replaceLines(t, people.sales!, id, []))).rejects.toMatchObject({ code: 'invalid' });
  });
});
