/**
 * TELEGRAM T2: migration 0035_telegram_channel is applied, and its checks accept a Telegram
 * row while refusing a phone-shaped Telegram address and a numeric WhatsApp address. Runs inside one transaction as the
 * schema owner and rolls it back at the end, so the shared test database keeps its schema and its schema_migration rows.
 */
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadEnv } from '../src/env.ts';
import { migrate } from '../src/migrate.ts';

loadEnv();

let c: pg.Client;
beforeAll(async () => {
  await migrate();
  c = new pg.Client({ connectionString: process.env.DATABASE_OWNER_URL });
  await c.connect();
});
afterAll(async () => c.end());

const table = async () => (await c.query(`SELECT to_regclass('public.channel_link_token') AS t`)).rows[0].t as string | null;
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
      // 0059 let the same table serve WhatsApp; any other kind is still refused.
      await c.query(`INSERT INTO channel_link_token (token_hash, tenant_id, user_id, kind, expires_at) VALUES ('th2', $1, $2, 'whatsapp', now())`, [t, u]);
      await c.query('SAVEPOINT s');
      await expect(c.query(`INSERT INTO channel_link_token (token_hash, tenant_id, user_id, kind, expires_at) VALUES ('th3', $1, $2, 'signal', now())`, [t, u])).rejects.toThrow();
      await c.query('ROLLBACK TO s');
    } finally {
      await c.query('ROLLBACK');
    }
  });

  // The rollback of 0035 is no longer exercised here: 0035's own SQL also edits agent_decision, which migration 0058 dropped, so it cannot be
  // re-applied on today's schema. Rollbacks of 0058, 0059 and 0060 are tested in channels-migrations.db.test.ts.
});
