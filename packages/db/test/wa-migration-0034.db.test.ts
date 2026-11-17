/**
 * V-CH4: migration 0034_chat_intake rolls back and applies again. Runs inside one transaction as the schema owner and
 * rolls it back at the end, so the shared test database keeps its schema and its schema_migration rows.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadEnv } from '../src/env.ts';
import { migrate } from '../src/migrate.ts';

loadEnv();
const here = path.dirname(fileURLToPath(import.meta.url));
const UP = fs.readFileSync(path.join(here, '../migrations/0034_chat_intake.sql'), 'utf8');
const DOWN = fs.readFileSync(path.join(here, '../rollback/0034_chat_intake.down.sql'), 'utf8');

let c: pg.Client;
beforeAll(async () => {
  await migrate();
  c = new pg.Client({ connectionString: process.env.DATABASE_OWNER_URL });
  await c.connect();
});
afterAll(async () => c.end());

const table = async () => (await c.query(`SELECT to_regclass('public.chat_intake') AS t`)).rows[0].t as string | null;
const shape = async () => ({
  rls: (await c.query(`SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = 'chat_intake'`)).rows[0],
  policies: (await c.query(`SELECT policyname FROM pg_policies WHERE tablename = 'chat_intake' ORDER BY 1`)).rows.map((r) => r.policyname),
  grants: (await c.query(`SELECT privilege_type FROM information_schema.role_table_grants WHERE table_name = 'chat_intake' AND grantee = 'marsa_app' ORDER BY 1`)).rows.map((r) => r.privilege_type),
  indexes: (await c.query(`SELECT indexname FROM pg_indexes WHERE tablename = 'chat_intake' ORDER BY 1`)).rows.map((r) => r.indexname),
});

describe('0034_chat_intake', () => {
  it('is applied by the runner', async () => {
    expect((await c.query(`SELECT 1 FROM schema_migration WHERE name = '0034_chat_intake.sql'`)).rowCount).toBe(1);
    expect(await table()).toBe('chat_intake');
  });

  it('rolls back cleanly and applies again with the same shape', async () => {
    const before = await shape();
    expect(before.rls).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
    expect(before.policies).toEqual(['tenant_isolation']);
    expect(before.grants).toEqual(['INSERT', 'SELECT', 'UPDATE']); // no DELETE for the app role
    await c.query('BEGIN');
    try {
      await c.query(DOWN);
      expect(await table()).toBeNull();
      expect((await c.query(`SELECT count(*)::int AS n FROM pg_policies WHERE tablename = 'chat_intake'`)).rows[0].n).toBe(0);
      await c.query(DOWN); // IF EXISTS: running it twice is harmless
      await c.query(UP);
      expect(await shape()).toEqual(before);
    } finally {
      await c.query('ROLLBACK');
    }
    expect(await table()).toBe('chat_intake');
  });
});
