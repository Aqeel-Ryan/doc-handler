import { afterAll, beforeAll, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createPool, type Db } from '../src/index.ts';
import { migrate } from '../src/migrate.ts';

let db: Db;
beforeAll(async () => { await migrate(); db = createPool(); });
afterAll(async () => { await db.end(); });

it('the role constraint takes the new roles and refuses the merged one', async () => {
  const t = randomUUID();
  const c = await db.connect();
  try {
    await c.query('BEGIN');
    await c.query(`SELECT set_config('app.tenant_id', $1, true)`, [t]);
    await c.query(`INSERT INTO tenant (id, name, country) VALUES ($1, 'Roles 0051', 'QA')`, [t]);
    const ins = (role: string) => c.query(`INSERT INTO app_user (tenant_id, email, display_name, role, shipment_scope) VALUES ($1, $2, 'x', $3, 'all')`, [t, `${randomUUID()}@t.local`, role]);
    await ins('operations'); await ins('sales_coordinator');
    await c.query('SAVEPOINT s');
    await expect(ins('documentation')).rejects.toThrow(/app_user_role_check/);
    await c.query('ROLLBACK TO SAVEPOINT s');
  } finally { await c.query('ROLLBACK'); c.release(); }
});
