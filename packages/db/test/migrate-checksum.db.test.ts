import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { loadEnv } from '../src/env.ts';
import { checksumOf, migrate, MigrationChanged } from '../src/migrate.ts';

loadEnv();
const url = process.env.DATABASE_OWNER_URL!;
const q = async <T>(sql: string, args: unknown[] = []) => { const c = new pg.Client({ connectionString: url }); await c.connect(); try { return (await c.query(sql, args)).rows as T[]; } finally { await c.end(); } };

describe('the migration runner against the test database', () => {
  it('stores a checksum for every applied migration, and it is the file\'s checksum', async () => {
    await migrate();
    const rows = await q<{ name: string; checksum: string | null }>('SELECT name, checksum FROM schema_migration ORDER BY name');
    const dir = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../migrations');
    expect(rows.length).toBeGreaterThan(20);
    for (const r of rows) expect(r.checksum, r.name).toBe(checksumOf(fs.readFileSync(path.join(dir, r.name), 'utf8')));
  });
  it('refuses to run when an applied migration was edited, and says which; runs again once it is put back', async () => {
    await migrate();
    const name = '0001_core.sql';
    const checksum = (await q<{ checksum: string }>('SELECT checksum FROM schema_migration WHERE name = $1', [name]))[0]!.checksum;
    await q('UPDATE schema_migration SET checksum = $2 WHERE name = $1', [name, 'edited-after-applied']);
    try {
      await expect(migrate()).rejects.toThrow(MigrationChanged);
      await expect(migrate()).rejects.toThrow(/0001_core\.sql/);
    } finally {
      await q('UPDATE schema_migration SET checksum = $2 WHERE name = $1', [name, checksum]);
    }
    await expect(migrate()).resolves.toEqual([]);
  });
  it('adopts a migration applied before checksums existed (null) with the current file', async () => {
    await migrate();
    const name = '0002_shipment_archive.sql';
    const checksum = (await q<{ checksum: string }>('SELECT checksum FROM schema_migration WHERE name = $1', [name]))[0]!.checksum;
    await q('UPDATE schema_migration SET checksum = NULL WHERE name = $1', [name]);
    await migrate();
    expect((await q<{ checksum: string }>('SELECT checksum FROM schema_migration WHERE name = $1', [name]))[0]!.checksum).toBe(checksum);
  });
  it('a new migration in a folder is applied once and recorded with its checksum', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mig-'));
    fs.writeFileSync(path.join(dir, '9999_probe.sql'), 'SELECT 1;');
    // an isolated folder holds only the probe: the runner records it and nothing else is touched
    await q(`DELETE FROM schema_migration WHERE name = '9999_probe.sql'`);
    expect(await migrate(url, dir)).toEqual(['9999_probe.sql']);
    expect((await q<{ checksum: string }>(`SELECT checksum FROM schema_migration WHERE name = '9999_probe.sql'`))[0]!.checksum).toBe(checksumOf('SELECT 1;'));
    fs.writeFileSync(path.join(dir, '9999_probe.sql'), 'SELECT 2;');
    await expect(migrate(url, dir)).rejects.toThrow(MigrationChanged);
    await q(`DELETE FROM schema_migration WHERE name = '9999_probe.sql'`);
  });
});
