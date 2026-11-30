// Seeds reference data (as schema owner) and the Phase 1 development tenant (as the app role, under RLS).
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { createUser, hashPassword, type Department, type Role } from '@marsa/access';
import { createPool, withTenant } from '@marsa/db';
import { loadEnv } from '../../packages/db/src/env.ts';
import { MODULES, readCsv, type ModuleName } from '@marsa/kernel';
import { importRules, parseRulesFile } from '@marsa/module-workflow';

loadEnv();
export const DEV_TENANT_ID = '00000000-0000-4000-8000-000000000001';

export async function seedReferenceTables(ownerUrl = process.env.DATABASE_OWNER_URL!) {
  const c = new pg.Client({ connectionString: ownerUrl });
  await c.connect();
  try {
    await c.query('BEGIN');
    for (const r of readCsv('unlocode.csv')) {
      await c.query(`INSERT INTO ref_unlocode (code, country, name, timezone, functions) VALUES ($1, $2, $3, $4, $5)
        ON CONFLICT (code) DO UPDATE SET country = EXCLUDED.country, timezone = EXCLUDED.timezone, source = 'seed', functions = COALESCE(EXCLUDED.functions, ref_unlocode.functions),
          name = (SELECT string_agg(n, '|' ORDER BY o) FROM (SELECT n, min(o) AS o FROM unnest(string_to_array(EXCLUDED.name, '|') || string_to_array(ref_unlocode.name, '|')) WITH ORDINALITY AS u(n, o) GROUP BY n) x)`,
        [r.code, r.country, r.names, r.timezone || null, r.functions || null]);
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

export async function seedTenant(db: pg.Pool, tenantId: string, name: string, opts: { requirements?: boolean; modules?: readonly ModuleName[] } = {}) {
  await withTenant(db, tenantId, async (tx) => {
    await tx.query(`INSERT INTO tenant (id, name, country) VALUES ($1, $2, 'QA') ON CONFLICT (id) DO NOTHING`, [tenantId, name]);
    // Every module on by default; a test or pilot turns individual ones off with opts.modules.
    for (const module of MODULES) {
      const enabled = opts.modules ? opts.modules.includes(module) : module === 'customs' ? (opts.requirements ?? true) : true;
      await tx.query(`INSERT INTO tenant_entitlement (tenant_id, module, enabled) VALUES ($1, $2, $3)
        ON CONFLICT (tenant_id, module) DO UPDATE SET enabled = EXCLUDED.enabled`, [tenantId, module, enabled]);
    }
    // Fallback checklist used when Module 1 is not licensed.
    await tx.query(`INSERT INTO lane_checklist (tenant_id, direction, destination_country, doc_types)
      VALUES ($1, 'import', 'QA', $2) ON CONFLICT DO NOTHING`,
      [tenantId, ['commercial_invoice', 'packing_list', 'certificate_of_origin', 'final_bill_of_lading']]);
  });
  // The company's document requirements live in its rules store, not in code. Dev and tests load the Qatar import set from a fixture, as a company would upload it.
  const customsOn = opts.modules ? opts.modules.includes('customs') : (opts.requirements ?? true);
  if (customsOn) {
    const bytes = fs.readFileSync(path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..', 'fixtures/rules/qatar-import-documents.csv'));
    const p = parseRulesFile(bytes);
    await importRules(db, tenantId, { name: 'Qatar import documents (fixture)', version: 'fixture', sha256: p.sha256, rules: p.rules }, 'system:seed').catch((e) => { if (!/already uploaded/.test(String(e.message))) throw e; });
  }
}

/** Development accounts. Existing shipments are NOT assigned to anyone (they stay unassigned). */
export const DEV_ACCOUNTS: Array<{ key: string; email: string; name: string; role: Role; department?: Department }> = [
  { key: 'owner', email: 'owner@marsa.local', name: 'Owner (dev)', role: 'owner' },
  { key: 'sales.a', email: 'sales.a@marsa.local', name: 'Sales A (dev)', role: 'sales_manager' },
  { key: 'sales.b', email: 'sales.b@marsa.local', name: 'Sales B (dev)', role: 'sales_manager' },
  // One team member per department, for walking a job through the whole workflow.
  { key: 'dept.sales', email: 'sales@marsa.local', name: 'Sales (dev)', role: 'staff', department: 'sales' },
  { key: 'dept.operations', email: 'operations@marsa.local', name: 'Operations (dev)', role: 'staff', department: 'operations' },
  { key: 'dept.customs', email: 'customs@marsa.local', name: 'Customs (dev)', role: 'staff', department: 'customs' },
  { key: 'dept.transport', email: 'transport@marsa.local', name: 'Transport (dev)', role: 'staff', department: 'transport' },
  { key: 'dept.accounts', email: 'accounts@marsa.local', name: 'Accounts (dev)', role: 'staff', department: 'accounts' },
];
export const CREDENTIALS_FILE = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..', '.local-credentials');

/**
 * DEVELOPMENT ONLY. Creates the dev accounts with random passwords and writes them to .local-credentials
 * (git-ignored, mode 600). Never prints a password. An account already listed in the file keeps its
 * password; any other existing dev account gets a new one. Refuses to run in production.
 */
export async function seedDevUsers(db: pg.Pool, tenantId = DEV_TENANT_ID, file = CREDENTIALS_FILE): Promise<string[]> {
  if (process.env.NODE_ENV === 'production') throw new Error('seedDevUsers refused: NODE_ENV=production');
  const known = new Map<string, string>();
  if (fs.existsSync(file)) {
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      const m = line.match(/^([\w.]+)=\s*(\S+)\s+(\S+)/);
      if (m) known.set(m[2]!, m[3]!);
    }
  }
  const lines = ['# MARSA development accounts. Generated by pnpm db:seed. Never commit this file.', '# key= email password'];
  const changed: string[] = [];
  await withTenant(db, tenantId, async (tx) => {
    await tx.query(`INSERT INTO company_setting (tenant_id) VALUES ($1) ON CONFLICT (tenant_id) DO NOTHING`, [tenantId]);
    for (const a of DEV_ACCOUNTS) {
      const existing = (await tx.query(`SELECT id FROM app_user WHERE email = $1`, [a.email])).rows[0];
      let password = known.get(a.email);
      if (!existing) {
        password = randomBytes(15).toString('base64url');
        await createUser(tx, { email: a.email, displayName: a.name, role: a.role, password, verified: true, department: a.department }, 'system:seed');
        changed.push(a.email);
      } else if (!password) {
        password = randomBytes(15).toString('base64url');
        await tx.query(`UPDATE auth_credential SET password_hash = $2, failed_count = 0, locked_until = NULL WHERE user_id = $1`, [existing.id, await hashPassword(password)]);
        changed.push(a.email);
      }
      lines.push(`${a.key}= ${a.email} ${password}`);
    }
  });
  fs.writeFileSync(file, `${lines.join('\n')}\n`, { mode: 0o600 });
  return changed;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await seedReferenceTables();
  const db = createPool();
  await seedTenant(db, DEV_TENANT_ID, 'Demo Forwarder W.L.L');
  if (process.env.NODE_ENV !== 'production') {
    const changed = await seedDevUsers(db);
    console.log(`dev accounts: ${DEV_ACCOUNTS.map((a) => a.email).join(', ')} (passwords in .local-credentials${changed.length ? `; new for ${changed.join(', ')}` : ''})`);
  }
  await db.end();
  console.log(`seeded reference data and tenant ${DEV_TENANT_ID}`);
}
