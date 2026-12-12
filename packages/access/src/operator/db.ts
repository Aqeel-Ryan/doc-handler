import { createPool, type Db } from '@spot/db';

/**
 * The operator's database connection: a different database ROLE (spot_operator, OPERATOR_DATABASE_URL), not the app's. The role has grants on the operator's own tables and on five fixed functions
 * (migration 0076) and on NOTHING of a company. The type is a brand: a function that takes an OperatorDb cannot be given the app's pool by mistake, and the other way round.
 */
export type OperatorDb = Db & { readonly __operatorRole: true };

export function createOperatorPool(connectionString = process.env.OPERATOR_DATABASE_URL): OperatorDb {
  if (!connectionString) throw new Error('OPERATOR_DATABASE_URL is not set');
  const was = process.env.PG_POOL_MAX;
  process.env.PG_POOL_MAX = process.env.PG_POOL_MAX_OPERATOR ?? '3';
  try { return createPool(connectionString) as OperatorDb; } finally { if (was === undefined) delete process.env.PG_POOL_MAX; else process.env.PG_POOL_MAX = was; }
}
