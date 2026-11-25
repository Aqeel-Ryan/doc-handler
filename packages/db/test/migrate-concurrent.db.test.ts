import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { concurrentIndexNames, migrate } from '../src/migrate.ts';

/** A failed CREATE INDEX CONCURRENTLY leaves an INVALID index. The runner must find it, drop it and say so, and must never have dropped the old index (that statement comes after). */
const OWNER = process.env.DATABASE_OWNER_URL ?? '';
let c: pg.Client;
const dirs: string[] = [];
const mk = (name: string, sql: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mig-')); dirs.push(d); fs.writeFileSync(path.join(d, name), sql); return d; };
const indexes = async () => (await c.query(`SELECT c.relname, i.indisvalid FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid JOIN pg_class t ON t.oid = i.indrelid WHERE t.relname = 'mig_scratch'`)).rows as Array<{ relname: string; indisvalid: boolean }>;

beforeAll(async () => { await migrate(OWNER); c = new pg.Client({ connectionString: OWNER }); await c.connect(); });
afterAll(async () => {
  await c.query(`DROP TABLE IF EXISTS mig_scratch`); await c.query(`DELETE FROM schema_migration WHERE name LIKE 'zz_test_%'`); await c.end();
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
});

const setupSql = `-- no-transaction
DROP TABLE IF EXISTS mig_scratch;
--;;
CREATE TABLE mig_scratch (a int, b int);
--;;
CREATE UNIQUE INDEX old_uq ON mig_scratch (a);
--;;
INSERT INTO mig_scratch VALUES (1, 7), (2, 7);
--;;
`;

describe('a failed CONCURRENTLY build', () => {
  it('reads the names of the indexes a migration builds', () => {
    expect(concurrentIndexNames('CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS x_uq ON t (a);\nCREATE INDEX CONCURRENTLY y_ix ON t (b);\nCREATE INDEX z ON t (c);')).toEqual(['x_uq', 'y_ix']);
  });
  it('is detected, the INVALID index is dropped, the old index is never dropped, the migration is not recorded, and the message says so', async () => {
    // the duplicate values in b make the unique build fail; the DROP of the old index comes after it and must never run
    const dir = mk('zz_test_1_bad.sql', `${setupSql}CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS new_uq ON mig_scratch (b);\n--;;\nDROP INDEX IF EXISTS old_uq;\n`);
    await expect(migrate(OWNER, dir)).rejects.toThrow(/new_uq.*INVALID|INVALID.*new_uq/s);
    const err = await migrate(OWNER, dir).catch((e: Error) => e.message);
    expect(err).toMatch(/was dropped|were dropped|it was dropped/);
    expect(err).toMatch(/not recorded/);
    expect(err).toMatch(/still in place/);
    const idx = await indexes();
    expect(idx.map((i) => i.relname)).toContain('old_uq');            // the old index was never dropped
    expect(idx.map((i) => i.relname)).not.toContain('new_uq');        // and the failed one is gone (no INVALID leftover)
    expect(idx.every((i) => i.indisvalid)).toBe(true);
    expect((await c.query(`SELECT 1 FROM schema_migration WHERE name = 'zz_test_1_bad.sql'`)).rowCount).toBe(0);
  });
  it('a leftover INVALID index from an earlier failure does not make IF NOT EXISTS skip the build: it is cleared first, then the index is built and the old one dropped', async () => {
    await c.query(`DROP TABLE IF EXISTS mig_scratch`);
    await c.query(`CREATE TABLE mig_scratch (a int, b int)`);
    await c.query(`CREATE UNIQUE INDEX old_uq ON mig_scratch (a)`);
    await c.query(`INSERT INTO mig_scratch VALUES (1, 7), (2, 7)`);
    await c.query(`CREATE UNIQUE INDEX CONCURRENTLY new_uq ON mig_scratch (b)`).catch(() => undefined);   // fails and leaves new_uq INVALID
    expect((await indexes()).find((i) => i.relname === 'new_uq')?.indisvalid).toBe(false);
    await c.query(`UPDATE mig_scratch SET b = a`);
    const dir = mk('zz_test_2_good.sql', `-- no-transaction\nCREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS new_uq ON mig_scratch (b);\n--;;\nDROP INDEX IF EXISTS old_uq;\n`);
    expect(await migrate(OWNER, dir)).toEqual(['zz_test_2_good.sql']);
    const idx = await indexes();
    expect(idx.find((i) => i.relname === 'new_uq')?.indisvalid).toBe(true);
    expect(idx.map((i) => i.relname)).not.toContain('old_uq');
  });
});
