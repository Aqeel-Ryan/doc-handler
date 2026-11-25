import { AsyncLocalStorage } from 'node:async_hooks';
import pg from 'pg';

export type Db = pg.Pool;
export type Tx = pg.PoolClient;

// NUMERIC -> JS number. Our numerics are confidences, money and rates well inside double precision.
pg.types.setTypeParser(1700, (v) => (v === null ? null : Number(v)));

export function createPool(connectionString = process.env.DATABASE_URL): Db {
  if (!connectionString) throw new Error('DATABASE_URL is not set');
  return new pg.Pool({ connectionString, max: Number(process.env.PG_POOL_MAX ?? 10) });
}

/**
 * Who is asking, for per-person shipment visibility (migration 0007). The API runs every signed-in
 * request inside viewer.run({ userId, scope }); withTenant then sets app.user_id / app.shipment_scope
 * and row-level security hides shipments the person may not see. Outside a viewer (workers, scripts,
 * service logins, and the API's own writes after it has checked visibility) nothing is restricted
 * beyond the tenant.
 */
export interface Viewer { userId: string | null; scope: 'all' | 'assigned' }
export const viewer = new AsyncLocalStorage<Viewer>();
/** Runs fn without a viewer: tenant-wide. Only after the caller has checked visibility itself. */
export const withoutViewer = <T>(fn: () => T): T => viewer.exit(fn);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Runs fn in a transaction scoped to one tenant. app.tenant_id is set with SET LOCAL semantics
 * (set_config(..., true)) so it cannot leak to the next user of the pooled connection.
 * Every domain query in the system goes through here; RLS does the filtering.
 */
export async function withTenant<T>(db: Db, tenantId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  if (!UUID_RE.test(tenantId)) throw new Error(`invalid tenant id: ${tenantId}`);
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
    const v = viewer.getStore();
    if (v) {
      if (v.scope !== 'all' && v.scope !== 'assigned') throw new Error(`invalid shipment scope: ${String(v.scope)}`);
      if (v.scope === 'assigned' && !v.userId) throw new Error('assigned scope needs a user');
      await client.query(`SELECT set_config('app.user_id', $1, true), set_config('app.shipment_scope', $2, true)`, [v.userId ?? '', v.scope]);
    }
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

/** Global reference data only (ref_* tables). Never use for tenant data. */
export async function withoutTenant<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    return await fn(client);
  } finally {
    client.release();
  }
}
export { purgeTenantData } from './purge-tenant.ts';
export * from './unlocode-import.ts';
export * from './unlocode-apply.ts';
