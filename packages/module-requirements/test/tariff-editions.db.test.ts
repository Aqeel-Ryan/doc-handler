import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { registerCompany } from '../../access/src/index.ts';
import { createPool, withTenant, type Db } from '@marsa/db';
import { loadEnv } from '@marsa/db/env';
import { migrate } from '../../db/src/migrate.ts';
import { importTariff, LEGACY_EDITION_NAME, LEGACY_RATE_NOTE, listEditions, lookupTariffFor, parseTariffCsv, TariffImportError } from '../src/index.ts';

loadEnv();
let db: Db, T: string;
const tx = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);
const run = randomUUID().slice(0, 6);
const csv = (rows: string[]) => `code,description_en,duty_percent\n${rows.join('\n')}`;
const A = csv(['8703.23.10.0001,Cars A,5', '123456789012,Widgets,free']);
const B = csv(['870323100001,Cars B,10', '123456789012,Widgets,7.5']);

beforeAll(async () => {
  await migrate();
  db = createPool();
  T = (await registerCompany(db, { companyName: `Tariff Co ${run}`, country: 'QA', ownerName: 'T', email: `${randomUUID()}@t.test`, password: 'a-long-password-1' })).tenantId;
});
afterAll(async () => db.end());

describe('reading a tariff file', () => {
  it('every code must be exactly the country’s length (here 12); the problems say which row', () => {
    const p = parseTariffCsv(csv(['870323100001,ok,5', '8703231000,short,5', '87032310000A,letters,5', '870323100001,again,5', '111111111111,bad duty,abc']), 12);
    expect(p.lines.map((l) => l.code12)).toEqual(['870323100001']);
    expect(p.problems).toEqual(['Row 3: "8703231000" is not a 12-digit code.', 'Row 4: "87032310000A" is not a 12-digit code.', 'Row 5: 870323100001 appears twice.', 'Row 6: the duty is not a number.']);
  });
  it('dots and spaces in a code are removed; "free" is 0', () => {
    const p = parseTariffCsv(csv(['8703.23.10 0001,Cars,free']), 12);
    expect(p.lines[0]).toMatchObject({ code12: '870323100001', duty_percent: 0 });
  });
  it('a file with no code column is refused', () => { expect(parseTariffCsv('a,b\n1,2').problems[0]).toMatch(/must name the columns/); });
});

describe('per-code columns', () => {
  it('unit, permit authority and notes are kept and returned with a code', () => {
    const p = parseTariffCsv('code,description_en,duty_percent,unit,permit_authority,notes\n222222222222,Fish,5,KG,Ministry of Municipality,Chilled only\n');
    expect(p.lines[0]).toMatchObject({ uom: 'KG', authority: 'Ministry of Municipality', notes: 'Chilled only' });
  });
});

describe('editions and versions', () => {
  it('a file with a bad row imports nothing', async () => {
    await expect(tx((t) => importTariff(t, 'test', { country: 'QA', name: 'Bad', source: 'x', effectiveFrom: '2026-01-01', text: csv(['12,short,1']) }))).rejects.toBeInstanceOf(TariffImportError);
    expect((await tx((t) => listEditions(t))).filter((e) => e.name === 'Bad')).toHaveLength(0);
  });

  it('the old tariff is one edition of unknown source, with no dates, and answers only where a country has no edition of its own', async () => {
    const legacy = (await tx((t) => listEditions(t))).find((e) => e.legacy)!;
    expect(legacy).toMatchObject({ name: LEGACY_EDITION_NAME, effective_from: null, effective_to: null, country: null });
    const r = await tx((t) => lookupTariffFor(t, 'LB', '020110000001', new Date('2026-06-01')));
    expect(r.status).toBe('found');
    expect(r.edition!.name).toBe(LEGACY_EDITION_NAME);
    expect(r.rate_note).toBe(LEGACY_RATE_NOTE);
  });

  it('the source address is kept as its own field and must be a web address', async () => {
    await expect(tx((t) => importTariff(t, 'test', { country: 'EG', name: 'Bad url', source: 'x', effectiveFrom: '2026-01-01', text: A, sourceUrl: 'not a url' }))).rejects.toMatchObject({ code: 'invalid' });
    await tx((t) => importTariff(t, 'test', { country: 'EG', name: `EG ${run}`, source: 'Authority, tariff book', sourceUrl: 'https://example.org/om-tariff.csv', effectiveFrom: '2026-01-01', text: csv(['999999999999,Oman thing,3']) }));
    expect((await tx((t) => listEditions(t))).find((e) => e.name === `EG ${run}`)!.source_url).toBe('https://example.org/om-tariff.csv');
  });

  it('an imported edition answers for its country from its date; a newer one closes it; older ones are kept', async () => {
    await tx((t) => importTariff(t, 'test', { country: 'QA', name: `QA tariff ${run} (A)`, source: 'Customs authority, tariff book 2026', effectiveFrom: '2026-01-01', text: A }));
    const a = await tx((t) => lookupTariffFor(t, 'QA', '8703.23.10.0001', new Date('2026-06-01')));
    expect(a).toMatchObject({ status: 'found', rate_note: null, line: { description_en: 'Cars A', duty_percent: 5 } });
    expect(a.edition!.legacy).toBe(false);
    await expect(tx((t) => importTariff(t, 'test', { country: 'QA', name: 'Same file', source: 'x', effectiveFrom: '2027-01-01', text: A }))).rejects.toMatchObject({ code: 'conflict' });
    await expect(tx((t) => importTariff(t, 'test', { country: 'QA', name: 'Older', source: 'x', effectiveFrom: '2025-06-01', text: B }))).rejects.toMatchObject({ code: 'conflict' });
    await tx((t) => importTariff(t, 'test', { country: 'QA', name: `QA tariff ${run} (B)`, source: 'Customs authority, tariff book 2027', effectiveFrom: '2027-01-01', text: B }));
    expect((await tx((t) => lookupTariffFor(t, 'QA', '870323100001', new Date('2026-12-31')))).line!.duty_percent).toBe(5);
    expect((await tx((t) => lookupTariffFor(t, 'QA', '870323100001', new Date('2027-01-01')))).line!.duty_percent).toBe(10);
    const eds = (await tx((t) => listEditions(t))).filter((e) => e.country === 'QA' && e.name.includes(run));
    expect(eds.map((e) => [e.effective_from, e.effective_to])).toEqual(expect.arrayContaining([['2026-01-01', '2026-12-31'], ['2027-01-01', null]]));
  });

  it('a code missing from the country’s own edition is "not found" there, never answered from the old tariff or another country', async () => {
    const r = await tx((t) => lookupTariffFor(t, 'QA', '020110000001', new Date('2027-06-01')));
    expect(r.status).toBe('not_found');
    expect(r.edition!.legacy).toBe(false);
  });

  it('a day before any edition of the country falls back to the old tariff, marked as unknown', async () => {
    const r = await tx((t) => lookupTariffFor(t, 'QA', '020110000001', new Date('2025-01-01')));
    expect(r.edition!.legacy).toBe(true);
    expect(r.rate_note).toBe(LEGACY_RATE_NOTE);
  });
});
