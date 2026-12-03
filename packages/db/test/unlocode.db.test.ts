import fs from 'node:fs';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyUnlocode, MIN_FULL_ROWS } from '../src/unlocode-apply.ts';
import { parseUnlocodeCsv, type UnlocodeRow } from '../src/unlocode-import.ts';
import { appDb, closeDbs } from '../../../tools/dev/testkit.ts';
import { UNLOCODE_SEED_PATH } from '../../kernel/src/reference-data/index.ts';

let c: pg.Client;
const SYN = ['ZY', 'ZX', 'ZW', 'ZV', 'ZU', 'ZT', 'ZS', 'ZR'];
const clean = async () => {
  await c.query(`DELETE FROM ref_unlocode WHERE country = ANY($1) OR country = 'ZZ'`, [SYN]);
  await c.query(`DELETE FROM ref_unlocode WHERE source IN ('seed', 'unlocode') AND code NOT IN (SELECT locode FROM company_port_alias)`).catch(() => {});
  await c.query(`DELETE FROM ref_dataset WHERE name = 'unlocode'`);
};
const seed = () => parseUnlocodeCsv(fs.readFileSync(UNLOCODE_SEED_PATH, 'utf8'));
const row = (code: string, name: string, extra: Partial<UnlocodeRow> = {}): UnlocodeRow => ({ code, country: code.slice(0, 2), name, nameAscii: name, subdivision: null, functions: '1-------', status: 'AI', iata: null, coordinates: null, change: '', ...extra });

beforeAll(async () => { c = new pg.Client({ connectionString: process.env.DATABASE_OWNER_URL }); await c.connect(); await clean(); });
afterAll(async () => { await clean(); await c.end(); await closeDbs(); });

describe('loading the seed', () => {
  it('adds every place once, marks nothing complete, and a second load changes nothing', async () => {
    const p = seed();
    expect(p.problemCount).toBe(0);
    const a = await applyUnlocode(c, p.rows, { version: 'seed-test', source: 'seed' });
    expect(a).toMatchObject({ added: p.rows.length - 1, changed: 0, complete: false });   // INNSA is listed twice
    expect(await applyUnlocode(c, p.rows, { version: 'seed-test', source: 'seed' })).toMatchObject({ added: 0, changed: 0, unchanged: a.places });
    expect((await c.query(`SELECT is_complete FROM ref_dataset WHERE name = 'unlocode'`)).rows[0].is_complete).toBe(false);
  });
});

describe('looking places up as the app role', () => {
  it('by code', async () => {
    const r = (await appDb().query(`SELECT code, country, name, name_ascii, functions, status, coordinates, source FROM ref_unlocode WHERE code = 'AEJEA'`)).rows[0];
    expect(r).toMatchObject({ country: 'AE', name: 'Jebel Ali', functions: '1-------', status: 'QQ', source: 'seed' });
    expect((await appDb().query(`SELECT coordinates FROM ref_unlocode WHERE code = 'QARLF'`)).rows[0].coordinates).toBe('2556N 05132E');
  });
  it('by name (case-insensitive), with the diacritic-free name kept too', async () => {
    expect((await appDb().query(`SELECT code FROM ref_unlocode WHERE lower(name) = 'doha'`)).rows.map((x) => x.code)).toEqual(['QADOH']);
    expect((await appDb().query(`SELECT code FROM ref_unlocode WHERE lower(name) = 'hamburg' ORDER BY code`)).rows.map((x) => x.code)).toEqual(['DEHAM', 'USHAM']);
  });
  it('by function: airports are position 4, border crossings position 8', async () => {
    const air = (await appDb().query(`SELECT code FROM ref_unlocode WHERE substr(functions, 4, 1) = '4' AND country = 'AE' ORDER BY code`)).rows.map((x) => x.code);
    expect(air).toEqual(['AEAUH', 'AEDWC', 'AEDXB', 'AESHJ']);
    expect((await appDb().query(`SELECT code FROM ref_unlocode WHERE substr(functions, 8, 1) = 'B'`)).rows.map((x) => x.code)).toEqual(['BHKFC']);
  });
  it('by IATA: only a few rows carry one; one code can name two places; a Gulf airport has none', async () => {
    const by = async (i: string) => (await appDb().query(`SELECT code FROM ref_unlocode WHERE iata = $1 ORDER BY code`, [i])).rows.map((x) => x.code);
    expect(await by('ICN')).toEqual(['KRINC']);     // the seaport row, not the airport row KRICN
    expect(await by('BOM')).toEqual(['INCSI']);     // not INBOM
    expect(await by('ABE')).toEqual(['USAWN', 'USBEX']);
    for (const none of ['DOH', 'DXB', 'JED', 'RUH', 'KWI', 'BAH', 'MCT', 'LHR', 'JFK', 'HKG']) expect(await by(none), none).toEqual([]);
  });
  it('the app role cannot change the table', async () => {
    await expect(appDb().query(`UPDATE ref_unlocode SET name = 'x' WHERE code = 'QADOH'`)).rejects.toThrow(/permission denied/);
    await expect(appDb().query(`INSERT INTO ref_unlocode (code, country, name) VALUES ('ZZAAA', 'ZZ', 'x')`)).rejects.toThrow(/permission denied/);
  });
});

describe('importing the real table over the seed', () => {
  it('updates a seed row, keeps its time zone, never touches a person\'s own row, never deletes a row the file lacks', async () => {
    await c.query(`UPDATE ref_unlocode SET timezone = 'Asia/Qatar' WHERE code = 'QADOH'`);
    await c.query(`INSERT INTO ref_unlocode (code, country, name, source) VALUES ('ZZMAN', 'ZZ', 'Own Depot', 'manual'), ('ZZOLD', 'ZZ', 'Old Row', 'unlocode')`);
    const before = Number((await c.query(`SELECT count(*) AS n FROM ref_unlocode`)).rows[0].n);
    const r = await applyUnlocode(c, [row('QADOH', 'Doha', { functions: '1--45---', iata: 'DOH' }), row('ZZMAN', 'Overwritten?'), row('ZZNEW', 'New Place')], { version: '2025-1', full: false });
    expect(r).toMatchObject({ added: 1, changed: 1, kept: 1, complete: false });
    expect((await c.query(`SELECT iata, timezone, source FROM ref_unlocode WHERE code = 'QADOH'`)).rows[0]).toEqual({ iata: 'DOH', timezone: 'Asia/Qatar', source: 'unlocode' });
    expect((await c.query(`SELECT name, source FROM ref_unlocode WHERE code = 'ZZMAN'`)).rows[0]).toEqual({ name: 'Own Depot', source: 'manual' });
    expect(Number((await c.query(`SELECT count(*) AS n FROM ref_unlocode`)).rows[0].n)).toBe(before + 1);
    expect((await c.query(`SELECT 1 FROM ref_unlocode WHERE code = 'ZZOLD'`)).rowCount).toBe(1);
  });
  it('run again, it changes nothing and leaves loaded_at alone', async () => {
    const stamp = async () => (await c.query(`SELECT loaded_at::text AS t, version FROM ref_dataset WHERE name = 'unlocode'`)).rows[0];
    const rows = [row('QADOH', 'Doha', { functions: '1--45---', iata: 'DOH' }), row('ZZNEW', 'New Place')];
    const a = await stamp();
    expect(await applyUnlocode(c, rows, { version: '2025-1', full: false })).toMatchObject({ added: 0, changed: 0, unchanged: 2 });
    expect(await stamp()).toEqual(a);
  });
  it('a partial file never marks the table complete; only a full table does, and a later partial load does not undo it', async () => {
    expect((await c.query(`SELECT is_complete FROM ref_dataset WHERE name = 'unlocode'`)).rows[0].is_complete).toBe(false);
    const codes = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
    const big: UnlocodeRow[] = [];
    for (const cc of SYN) for (const a of codes) for (const b of codes) for (const d of codes) { if (big.length < MIN_FULL_ROWS) big.push(row(`${cc}${a}${b}${d}`, `P${big.length}`)); }
    expect(await applyUnlocode(c, big.slice(0, 500), { version: 'x', full: true })).toMatchObject({ complete: false });
    expect(await applyUnlocode(c, big, { version: '2025-1', full: false })).toMatchObject({ complete: false });
    const full = await applyUnlocode(c, big, { version: '2025-1', full: true, sha256: 'a'.repeat(64) });
    expect(full).toMatchObject({ complete: true, added: 0, changed: 0 });
    expect((await c.query(`SELECT is_complete, version FROM ref_dataset WHERE name = 'unlocode'`)).rows[0]).toEqual({ is_complete: true, version: '2025-1 sha256:aaaaaaaaaaaa' });
    await applyUnlocode(c, [row('ZZNEW', 'New Place')], { version: 'partial', full: false });
    expect((await c.query(`SELECT is_complete, version FROM ref_dataset WHERE name = 'unlocode'`)).rows[0].is_complete).toBe(true);
  });
});
