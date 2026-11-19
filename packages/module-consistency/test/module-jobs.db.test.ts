import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createPool, withTenant, type Db } from '@marsa/db';
import { handleJob, type Deps } from '../src/index.ts';
import { migrate } from '../../db/src/migrate.ts';
import { seedTenant } from '../../../tools/scripts/seed.ts';

let db: Db;
beforeAll(async () => { await migrate(); db = createPool(); });
afterAll(async () => { await db.end(); });

it('a company without the Document check module has no document read and no shipment reconciled', async () => {
  const t = randomUUID();
  await seedTenant(db, t, `NoDocs ${t.slice(0, 6)}`, { modules: ['inbox'] });
  let touched = false;
  const deps = { db, now: () => new Date(), store: { get: async () => { touched = true; throw new Error('should not run'); } } } as unknown as Deps;
  await expect(handleJob(deps, { type: 'extract', tenantId: t, documentVersionId: randomUUID() } as never)).resolves.toBeUndefined();
  await expect(handleJob(deps, { type: 'reconcile', tenantId: t, shipmentId: randomUUID() } as never)).resolves.toBeUndefined();
  expect(touched).toBe(false);
  const n = await withTenant(db, t, async (tx) => Number((await tx.query(`SELECT count(*) AS n FROM extraction`)).rows[0].n));
  expect(n).toBe(0);
});
