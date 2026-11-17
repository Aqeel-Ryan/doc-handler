/**
 * TELEGRAM T2: migration 0035_telegram_channel applies, rolls back and applies again, and its checks accept a Telegram
 * row while refusing a phone-shaped Telegram address and a numeric WhatsApp address. Runs inside one transaction as the
 * schema owner and rolls it back at the end, so the shared test database keeps its schema and its schema_migration rows.
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadEnv } from '../src/env.ts';
import { migrate } from '../src/migrate.ts';

loadEnv();
const here = path.dirname(fileURLToPath(import.meta.url));
const UP = fs.readFileSync(path.join(here, '../migrations/0035_telegram_channel.sql'), 'utf8');
const DOWN = fs.readFileSync(path.join(here, '../rollback/0035_telegram_channel.down.sql'), 'utf8');

let c: pg.Client;
beforeAll(async () => {
  await migrate();
  c = new pg.Client({ connectionString: process.env.DATABASE_OWNER_URL });
  await c.connect();
});
afterAll(async () => c.end());

const table = async () => (await c.query(`SELECT to_regclass('public.channel_link_token') AS t`)).rows[0].t as string | null;
const checks = async () => (await c.query(
  `SELECT conrelid::regclass::text AS t, conname FROM pg_constraint
    WHERE contype = 'c' AND conrelid::regclass::text IN ('person_channel','channel_message','channel_registry','agent_decision','ingest_envelope')
      AND (pg_get_constraintdef(oid) LIKE '%whatsapp%' OR pg_get_constraintdef(oid) LIKE '%manual_upload%')
    ORDER BY 1, 2`)).rows.map((r) => `${r.t}.${r.conname}`);

/** A tenant and a user, inside the open transaction, for the rows below. */
async function seed() {
  const t = randomUUID();
  await c.query(`SELECT set_config('app.tenant_id', $1, true)`, [t]);
  await c.query(`INSERT INTO tenant (id, name, country) VALUES ($1, 'tg-0035', 'QA')`, [t]);
  const u = (await c.query(`INSERT INTO app_user (tenant_id, email, display_name, role, shipment_scope) VALUES ($1, 'tg-0035@example.test', 'T G', 'owner', 'all') RETURNING id`, [t])).rows[0].id as string;
  return { t, u };
}
const channel = (t: string, u: string, kind: string, address: string) =>
  c.query(`INSERT INTO person_channel (tenant_id, user_id, kind, address, created_by) VALUES ($1, $2, $3, $4, 'test')`, [t, u, kind, address]);

describe('0035_telegram_channel', () => {
  it('is applied by the runner', async () => {
    expect((await c.query(`SELECT 1 FROM schema_migration WHERE name = '0035_telegram_channel.sql'`)).rowCount).toBe(1);
    expect(await table()).toBe('channel_link_token');
  });

  it('accepts a Telegram row and refuses a mismatched address', async () => {
    await c.query('BEGIN');
    try {
      const { t, u } = await seed();
      await c.query('SAVEPOINT a');
      await channel(t, u, 'telegram', '123456789'); // accepted
      await c.query('ROLLBACK TO a');
      for (const [kind, address] of [['telegram', '+97455512345'], ['telegram', '0123'], ['telegram', 'sim:x'], ['whatsapp', '123456789']] as const) {
        await c.query('SAVEPOINT b');
        await expect(channel(t, u, kind, address), `${kind} ${address}`).rejects.toThrow(/person_channel_address_check/);
        await c.query('ROLLBACK TO b');
      }
      await channel(t, u, 'whatsapp', '+97455512345'); // WhatsApp unchanged
      await c.query('SAVEPOINT s');
      await expect(channel(t, u, 'signal', '+97455512346')).rejects.toThrow(/person_channel_kind_check/);
      await c.query('ROLLBACK TO s');
    } finally {
      await c.query('ROLLBACK');
    }
  });

  it('takes telegram in the other tables', async () => {
    await c.query('BEGIN');
    try {
      const { t, u } = await seed();
      await c.query(`INSERT INTO ingest_envelope (tenant_id, source, provider_message_id, raw_object_key) VALUES ($1, 'telegram', 'telegram:telegram:1:2', 'k')`, [t]);
      await c.query(`INSERT INTO channel_registry (kind, address_hash, tenant_id) VALUES ('telegram', 'h-0035', $1)`, [t]);
      await c.query(`INSERT INTO channel_link_token (token_hash, tenant_id, user_id, kind, expires_at) VALUES ('th-0035', $1, $2, 'telegram', now() + interval '15 minutes')`, [t, u]);
      await c.query('SAVEPOINT s');
      await expect(c.query(`INSERT INTO channel_link_token (token_hash, tenant_id, user_id, kind, expires_at) VALUES ('th2', $1, $2, 'whatsapp', now())`, [t, u])).rejects.toThrow();
      await c.query('ROLLBACK TO s');
    } finally {
      await c.query('ROLLBACK');
    }
  });

  it('rolls back cleanly and applies again with the same checks', async () => {
    const before = await checks();
    await c.query('BEGIN');
    try {
      // Telegram data in two companies' worth of tables: the rollback removes it (it lifts forced row-level security for that).
      const { t, u } = await seed();
      await channel(t, u, 'telegram', '555000999');
      await c.query(`INSERT INTO ingest_envelope (tenant_id, source, provider_message_id, raw_object_key) VALUES ($1, 'telegram', 'telegram:telegram:9:9', 'k')`, [t]);
      await c.query(`INSERT INTO channel_registry (kind, address_hash, tenant_id) VALUES ('telegram', 'h-0035-down', $1)`, [t]);
      await c.query(DOWN);
      expect(await table()).toBeNull();
      expect((await c.query(`SELECT count(*)::int AS n FROM person_channel WHERE kind = 'telegram'`)).rows[0].n).toBe(0);
      expect((await c.query(`SELECT count(*)::int AS n FROM channel_registry WHERE kind = 'telegram'`)).rows[0].n).toBe(0);
      expect((await c.query(`SELECT source FROM ingest_envelope WHERE provider_message_id = 'telegram:telegram:9:9'`)).rows).toEqual([{ source: 'api' }]);
      expect((await c.query(`SELECT relforcerowsecurity FROM pg_class WHERE relname = 'person_channel'`)).rows[0].relforcerowsecurity).toBe(true);
      await c.query(DOWN); // harmless twice
      await c.query(UP);
      expect(await checks()).toEqual(before);
      expect(await table()).toBe('channel_link_token');
    } finally {
      await c.query('ROLLBACK');
    }
    expect(await table()).toBe('channel_link_token');
  });
});
