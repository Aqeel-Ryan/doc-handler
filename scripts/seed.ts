// Seeds reference data (as schema owner) and the Phase 1 development tenant (as the app role, under RLS).
import pg from 'pg';
import { createPool, withTenant } from '@marsa/db';
import { loadEnv } from '../packages/db/src/env.ts';
import { readCsv } from '@marsa/kernel';

loadEnv();
export const DEV_TENANT_ID = '00000000-0000-4000-8000-000000000001';

export async function seedReferenceTables(ownerUrl = process.env.DATABASE_OWNER_URL!) {
  const c = new pg.Client({ connectionString: ownerUrl });
  await c.connect();
  try {
    await c.query('BEGIN');
    for (const r of readCsv('unlocode.csv')) {
      await c.query(`INSERT INTO ref_unlocode (code, country, name, timezone) VALUES ($1, $2, $3, $4)
        ON CONFLICT (code) DO UPDATE SET country = EXCLUDED.country, name = EXCLUDED.name, timezone = EXCLUDED.timezone`,
        [r.code, r.country, r.names, r.timezone || null]);
    }
    for (const r of readCsv('scac.csv')) await c.query(`INSERT INTO ref_scac VALUES ($1, $2) ON CONFLICT (code) DO NOTHING`, [r.code, r.name]);
    for (const r of readCsv('currency.csv')) await c.query(`INSERT INTO ref_currency VALUES ($1, $2, $3) ON CONFLICT (code) DO NOTHING`, [r.code, r.name, Number(r.minor_units)]);
    for (const r of readCsv('fx.csv')) {
      await c.query(`INSERT INTO ref_fx_rate VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`, [r.base, r.quote, Number(r.rate), r.valid_from, r.source]);
    }
    for (const name of ['unlocode', 'scac', 'currency']) {
      await c.query(`INSERT INTO ref_dataset (name, is_complete, version) VALUES ($1, false, 'seed-2026-10')
        ON CONFLICT (name) DO NOTHING`, [name]);
    }
    await c.query('COMMIT');
  } finally {
    await c.end();
  }
}

export async function seedTenant(db: pg.Pool, tenantId: string, name: string, opts: { requirements?: boolean } = {}) {
  await withTenant(db, tenantId, async (tx) => {
    await tx.query(`INSERT INTO tenant (id, name, country) VALUES ($1, $2, 'QA') ON CONFLICT (id) DO NOTHING`, [tenantId, name]);
    for (const [module, enabled] of [['consistency', true], ['requirements', opts.requirements ?? true], ['tracking', false]] as const) {
      await tx.query(`INSERT INTO tenant_entitlement (tenant_id, module, enabled) VALUES ($1, $2, $3)
        ON CONFLICT (tenant_id, module) DO UPDATE SET enabled = EXCLUDED.enabled`, [tenantId, module, enabled]);
    }
    // Fallback checklist used when Module 1 is not licensed.
    await tx.query(`INSERT INTO lane_checklist (tenant_id, direction, destination_country, doc_types)
      VALUES ($1, 'import', 'QA', $2) ON CONFLICT DO NOTHING`,
      [tenantId, ['commercial_invoice', 'packing_list', 'certificate_of_origin', 'final_bill_of_lading']]);
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await seedReferenceTables();
  const db = createPool();
  await seedTenant(db, DEV_TENANT_ID, 'Demo Forwarder W.L.L');
  await db.end();
  console.log(`seeded reference data and tenant ${DEV_TENANT_ID}`);
}
