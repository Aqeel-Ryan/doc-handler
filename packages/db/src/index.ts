import pg from 'pg';

export type Db = pg.Pool;
export type Tx = pg.PoolClient;

// NUMERIC -> JS number. Our numerics are confidences, money and rates well inside double precision.
pg.types.setTypeParser(1700, (v) => (v === null ? null : Number(v)));

export function createPool(connectionString = process.env.DATABASE_URL): Db {
  if (!connectionString) throw new Error('DATABASE_URL is not set');
  return new pg.Pool({ connectionString, max: Number(process.env.PG_POOL_MAX ?? 10) });
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Runs fn in a transaction scoped to one company. app.tenant_id is set with SET LOCAL semantics
 * (set_config(..., true)) so it cannot leak to the next user of the pooled connection.
 * Every domain query goes through here; row-level security does the filtering.
 */
export async function withTenant<T>(db: Db, tenantId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  if (!UUID_RE.test(tenantId)) throw new Error(`invalid tenant id: ${tenantId}`);
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** Shared reference data only (ref_* tables) and the pre-sign-in tables. Never use for company data. */
export async function withoutTenant<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    return await fn(client);
  } finally {
    client.release();
  }
}
export * from './runtime-role.ts';
export * as rateLimit from './rate-limit.ts';
export * from './unlocode.ts';
export * from './code-lists.ts';
export * from './dictionary.ts';
