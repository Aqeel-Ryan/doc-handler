import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '../src/migrate.ts';
import { applyUnlocode } from '../src/unlocode-apply.ts';
import { parseUnlocodeCsv } from '../src/unlocode-import.ts';

/** The importer: idempotent, records source and version, keeps the seed's curated names and time zones on top. Uses the made-up country ZZ so it touches no real port. */
let c: pg.Client;
const META = { version: 'test-1', url: 'file:///test.zip', sha256: 'abc' };
const csv = (extra = '') => `,ZZ,,.NOWHERE,,,,,,,,\n,ZZ,AAA,Alpha Port,Alpha Port,,1-------,AI,0101,,,\n,ZZ,BBB,Beta Port,Beta Port,,1-------,AI,0101,,,\n${extra}`;
beforeAll(async () => {
  await migrate(process.env.DATABASE_OWNER_URL);
  c = new pg.Client({ connectionString: process.env.DATABASE_OWNER_URL }); await c.connect();
  await c.query(`DELETE FROM ref_unlocode WHERE country = 'ZZ'`);
  await c.query(`INSERT INTO ref_unlocode (code, country, name, timezone, source) VALUES ('ZZAAA', 'ZZ', 'ALPHA|ALFA PORT', 'Asia/Qatar', 'seed')`);
});
afterAll(async () => { await c.query(`DELETE FROM ref_unlocode WHERE country = 'ZZ'`); await c.query(`DELETE FROM ref_dataset_load WHERE version = 'test-1'`); await c.end(); });

describe('importing the UN/LOCODE table', () => {
  it('adds new places (source "unlocode"), gives a seeded one more names without touching its time zone or source, and logs the run', async () => {
    const p = parseUnlocodeCsv(csv());
    const r = await applyUnlocode(c, p.rows, 1, META);
    expect(r).toMatchObject({ added: 1, changed: 1, unchanged: 0, skipped: 1 });
    const rows = (await c.query(`SELECT code, name, timezone, source FROM ref_unlocode WHERE country = 'ZZ' ORDER BY code`)).rows;
    expect(rows.map(({ code, name, timezone, source }) => ({ code, name, timezone, source }))).toEqual([
      { code: 'ZZAAA', name: 'ALPHA|ALFA PORT|ALPHA PORT', timezone: 'Asia/Qatar', source: 'seed' },
      { code: 'ZZBBB', name: 'BETA PORT', timezone: null, source: 'unlocode' },
    ]);
    expect((await c.query(`SELECT is_complete, version FROM ref_dataset WHERE name = 'unlocode'`)).rows[0]).toMatchObject({ is_complete: true, version: 'test-1' });
    expect((await c.query(`SELECT source_url, source_sha256, rows_added, rows_changed FROM ref_dataset_load WHERE version = 'test-1'`)).rows[0]).toMatchObject({ source_url: 'file:///test.zip', source_sha256: 'abc', rows_added: 1, rows_changed: 1 });
  });
  it('run again, it changes nothing (and still logs the run)', async () => {
    const r = await applyUnlocode(c, parseUnlocodeCsv(csv()).rows, 1, META);
    expect(r).toMatchObject({ added: 0, changed: 0, unchanged: 2 });
    expect((await c.query(`SELECT count(*)::int AS n FROM ref_dataset_load WHERE version = 'test-1'`)).rows[0].n).toBe(2);
  });
  it('a place listed twice under one code (a subordinate name) has one set of names, and a rerun still changes nothing', async () => {
    const twice = csv(',ZZ,CCC,Gamma Apt/Zeta,Gamma Apt/Zeta,,4-------,AI,0101,,,\n,ZZ,CCC,Zeta-Gamma Apt,Zeta-Gamma Apt,,4-------,AI,0101,,,\n');
    const a = await applyUnlocode(c, parseUnlocodeCsv(twice).rows, 0, META);
    expect(a.added).toBe(1);
    expect((await c.query(`SELECT name FROM ref_unlocode WHERE code = 'ZZCCC'`)).rows[0].name).toBe('GAMMA APT/ZETA|ZETA-GAMMA APT');
    expect(await applyUnlocode(c, parseUnlocodeCsv(twice).rows, 0, META)).toMatchObject({ added: 0, changed: 0 });
  });
  it('a later release with a new name for a place adds it; nothing is ever removed', async () => {
    const r = await applyUnlocode(c, parseUnlocodeCsv(csv(',ZZ,BBB,Beta Harbour,Beta Harbour,,1-------,AI,0101,,,\n')).rows, 0, META);
    expect(r.changed).toBeGreaterThanOrEqual(1);
    expect((await c.query(`SELECT name FROM ref_unlocode WHERE code = 'ZZBBB'`)).rows[0].name).toBe('BETA PORT|BETA HARBOUR');
  });
});
