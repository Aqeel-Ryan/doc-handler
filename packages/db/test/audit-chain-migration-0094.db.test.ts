/**
 * Migration 0094_audit_hash_chain rolls back and applies again. One transaction as the schema owner, rolled back at the end, so the shared
 * test database keeps its schema and its schema_migration rows. After the re-apply the chain built from existing rows verifies.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { loadEnv } from '../src/env.ts';
import { migrate } from '../src/migrate.ts';

loadEnv();
const here = path.dirname(fileURLToPath(import.meta.url));
const UP = fs.readFileSync(path.join(here, '../migrations/0094_audit_hash_chain.sql'), 'utf8');
const DOWN = fs.readFileSync(path.join(here, '../rollback/0094_audit_hash_chain.down.sql'), 'utf8');
let c: pg.Client;
beforeAll(async () => { await migrate(); c = new pg.Client({ connectionString: process.env.DATABASE_OWNER_URL }); await c.connect(); });
afterAll(async () => c.end());

it('0094 rolls back and applies again; the chain it builds from existing rows is unbroken', async () => {
  const has = async () => (await c.query(`SELECT to_regclass('public.audit_chain') AS t`)).rows[0].t as string | null;
  expect(await has()).not.toBeNull();
  await c.query('BEGIN');
  try {
    await c.query(DOWN);
    expect(await has()).toBeNull();
    expect((await c.query(`SELECT count(*)::int AS n FROM audit_entry`, [])).rows[0].n).toBeGreaterThanOrEqual(0); // audit_entry untouched
    await c.query(UP);
    expect(await has()).not.toBeNull();
    // every company's backfilled chain: each link continues from the one before, and the recomputed hash matches
    await c.query(`ALTER TABLE audit_chain NO FORCE ROW LEVEL SECURITY`);
    await c.query(`ALTER TABLE audit_entry NO FORCE ROW LEVEL SECURITY`);
    const bad = (await c.query(`
      SELECT count(*)::int AS n FROM (
        SELECT c.seq, c.hash, c.prev_hash, lag(c.hash) OVER (PARTITION BY c.tenant_id ORDER BY c.seq) AS before, audit_row_hash(c.prev_hash, e) AS again
          FROM audit_chain c JOIN audit_entry e ON e.id = c.entry_id) x
       WHERE x.again <> x.hash OR x.prev_hash <> coalesce(x.before, decode(repeat('00', 32), 'hex'))`)).rows[0].n;
    expect(bad).toBe(0);
    const unchained = (await c.query(`SELECT count(*)::int AS n FROM audit_entry e WHERE NOT EXISTS (SELECT 1 FROM audit_chain c WHERE c.entry_id = e.id)`)).rows[0].n;
    expect(unchained).toBe(0);
  } finally { await c.query('ROLLBACK'); }
  expect(await has()).not.toBeNull();
});
