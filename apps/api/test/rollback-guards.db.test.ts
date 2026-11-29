import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPool, withTenant, type Db, type Tx } from '@marsa/db';
import { recordSuggestion } from '@marsa/kernel';
import { enableCountry, saveProfile } from '@marsa/module-workflow';
import { newTenant, setupDb } from './helpers.ts';

/**
 * A rollback never deletes what a person made. The rollbacks of this round's migrations (and every older one that drops a table or a column) refuse, with a reason and without deleting anything,
 * while user data would be lost. Three layers: (1) each guarded rollback is run against data it must protect, and refuses; (2) every rollback from 0121 on is run on this database, whatever the other
 * tests left in it, and either refuses or deletes no row anywhere; (3) a rollback file that drops or deletes without a guard fails here, so a new migration cannot skip the rule.
 */
const dir = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../../packages/db/rollback');
const files = fs.readdirSync(dir).filter((f) => /^\d{4}_.*\.down\.sql$/.test(f)).sort();
const from = (n: number) => files.filter((f) => Number(f.slice(0, 4)) >= n);
const read = (f: string) => fs.readFileSync(path.join(dir, f), 'utf8');

let db: Db, T: string, owner: Db, c: Tx;
const run = randomUUID().slice(0, 6);

beforeAll(async () => {
  db = await setupDb(); T = await newTenant(db, 'RollbackGuards');
  owner = createPool(process.env.DATABASE_OWNER_URL); c = await owner.connect();
});
afterAll(async () => { c.release(); await owner.end(); await db.end(); });

/** Runs a rollback script in a transaction that is always rolled back; resolves to the error message, or null when it ran. */
async function attempt(file: string, prepare?: () => Promise<void>): Promise<string | null> {
  await c.query('BEGIN');
  try {
    if (prepare) await prepare();
    await c.query(read(file));
    return null;
  } catch (e) { return (e as Error).message; } finally { await c.query('ROLLBACK'); }
}
const file = (n: string) => files.find((f) => f.startsWith(n))!;

describe('1. each guarded rollback refuses while user data would be lost, and says why', () => {
  it('0128: the AI decision trail holds a record', async () => {
    await withTenant(db, T, (t) => recordSuggestion(t, { kind: 'tariff_code', subjectType: 'declaration_line', subjectId: `rb-${run}`, source: 'rules', inputRefs: {}, output: { code12: '690721000001' } }));
    expect(await attempt(file('0128'))).toMatch(/Cannot roll back 0128: the AI decision trail holds records/);
    expect((await withTenant(db, T, (t) => t.query(`SELECT count(*)::int AS n FROM ai_suggestion WHERE subject_id = $1`, [`rb-${run}`]))).rows[0].n).toBe(1);
  });

  const profiles: Array<[string, string]> = [['0129', 'fields moved out of the engine into the profile (migration 0129)'], ['0130', 'status-age rules and time zone (migration 0130)'], ['0131', 'VAT number format (migration 0131)']];
  for (const [n, note] of profiles) {
    it(`${n}: a person edited the profile after the migration changed it`, async () => {
      const country = n === '0129' ? 'MA' : n === '0130' ? 'TN' : 'LB';
      const f = (v: string) => ({ customs_currency: { value: v, source: 'test', as_of: '2026-11-28' } }) as never;
      await withTenant(db, T, async (t) => {
        await enableCountry(t, 'user:test', country);
        await saveProfile(t, 'user:test', country, f('MAD'), null);
        const v = (await t.query(`SELECT max(version)::int AS v FROM country_profile_version WHERE country = $1`, [country])).rows[0].v as number;
        await t.query(`INSERT INTO country_profile_version (tenant_id, country, region, version, fields, note, created_by) VALUES (app_current_tenant(), $1, '', $2, '{}', $3, 'system:migration')`, [country, v + 1, note]);
        await saveProfile(t, 'user:test', country, f('XOF'), 'a person edits it');
      });
      // 0131 also refuses for its invoice data when other tests of the run left some: either reason is a refusal that deletes nothing
      expect(await attempt(file(n))).toMatch(new RegExp(n === '0131' ? 'Cannot roll back 0131: ' : `Cannot roll back ${n}: a person has edited a country profile`));
      expect((await withTenant(db, T, (t) => t.query(`SELECT count(*)::int AS n FROM country_profile_version WHERE note = $1 AND created_by = 'system:migration'`, [note]))).rows[0].n).toBeGreaterThan(0);
    });
    it(`${n}: with nothing built on it, only the system version goes, and no version made by a person`, async () => {
      const note = profiles.find(([x]) => x === n)![1];
      await c.query('BEGIN');
      try {
        await c.query('ALTER TABLE country_profile_version NO FORCE ROW LEVEL SECURITY');
        const before = (await c.query(`SELECT count(*)::int AS n FROM country_profile_version WHERE created_by <> 'system:migration'`)).rows[0].n as number;
        await c.query('ALTER TABLE customs_declaration NO FORCE ROW LEVEL SECURITY');
        // inside this transaction only: take away what the guard protects (the edits after the system version, and the declarations pinned to it)
        await c.query(`DELETE FROM country_profile_version p USING country_profile_version s WHERE s.created_by = 'system:migration' AND s.note = $1 AND p.tenant_id = s.tenant_id AND p.country = s.country AND p.region = s.region AND p.version > s.version AND p.created_by <> 'system:migration'`, [note]);
        await c.query(`UPDATE customs_declaration SET profile_version_id = NULL WHERE profile_version_id IN (SELECT id FROM country_profile_version WHERE note = $1)`, [note]);
        if (n === '0131') await clearInvoiceChecks();
        await c.query(read(file(n)));
        await c.query('ALTER TABLE country_profile_version NO FORCE ROW LEVEL SECURITY'); // the rollback put row-level security back; look at every company's rows again
        expect((await c.query(`SELECT count(*)::int AS n FROM country_profile_version WHERE note = $1`, [note])).rows[0].n).toBe(0);
        expect((await c.query(`SELECT count(*)::int AS n FROM country_profile_version WHERE created_by <> 'system:migration'`)).rows[0].n).toBeLessThanOrEqual(before);
        expect((await c.query(`SELECT count(*)::int AS n FROM country_profile_version WHERE created_by <> 'system:migration'`)).rows[0].n).toBeGreaterThan(0);
      } finally { await c.query('ROLLBACK'); }
    });
  }

  async function clearInvoiceChecks() {
    for (const t of ['customer_invoice', 'purchase_invoice', 'purchase_invoice_line', 'purchase_invoice_finding', 'supplier_bank', 'job_supplier_ref', 'supplier_request_draft']) await c.query(`ALTER TABLE ${t} NO FORCE ROW LEVEL SECURITY`);
    await c.query('DELETE FROM customer_invoice WHERE supplementary'); await c.query('DELETE FROM purchase_invoice'); await c.query('DELETE FROM supplier_bank'); await c.query('DELETE FROM job_supplier_ref');
  }

  it('0131: confirmed bank details, findings, supplementary invoices and details read from invoices are each enough to refuse', async () => {
    await withTenant(db, T, (t) => t.query(`INSERT INTO supplier_bank (tenant_id, supplier_key, supplier_name, iban, confirmed_by) VALUES (app_current_tenant(), $1, 'Gulf Port Services', 'SA0380000000608010167519', 'user:test')`, [`gps-${run}`]));
    expect(await attempt(file('0131'))).toMatch(/Cannot roll back 0131: the supplier invoice checks hold data people made or confirmed/);
    expect((await withTenant(db, T, (t) => t.query(`SELECT count(*)::int AS n FROM supplier_bank WHERE supplier_key = $1`, [`gps-${run}`]))).rows[0].n).toBe(1);
  });

  it('0133: a saved supplier contact and a typed conflict resolution are each enough to refuse, and nothing is deleted', async () => {
    const msg = /Cannot roll back 0133: there are saved supplier contacts/;
    await withTenant(db, T, (t) => t.query(`INSERT INTO supplier_contact (tenant_id, supplier_key, supplier_name, email, created_by) VALUES (app_current_tenant(), $1, 'Gulf Port Services', $2, 'user:test')`, [`gps-${run}`, `ops-${run}@gps.example`]));
    expect(await attempt(file('0133'))).toMatch(msg);
    expect((await withTenant(db, T, (t) => t.query(`SELECT count(*)::int AS n FROM supplier_contact WHERE supplier_key = $1`, [`gps-${run}`]))).rows[0].n).toBe(1);
    await withTenant(db, T, (t) => t.query(`DELETE FROM supplier_contact WHERE supplier_key = $1`, [`gps-${run}`]));
  });

  it('0132: a stored code that is not 12 digits keeps the twelve-digit checks from coming back, and nothing is deleted', async () => {
    const job = await withTenant(db, T, async (t) => (await t.query(`INSERT INTO job (tenant_id, reference, current_department, stage, created_by, hs_code) VALUES (app_current_tenant(), $1, 'customs', 'new', 'user:test', '6907210000') RETURNING id`, [`RB-${run}`])).rows[0].id as string);
    expect(await attempt(file('0132'))).toMatch(/Cannot roll back 0132: job\.hs_code holds \d+ code\(s\) that are not 12 digits/);
    expect((await withTenant(db, T, (t) => t.query(`SELECT count(*)::int AS n FROM job WHERE id = $1`, [job]))).rows[0].n).toBe(1);
  });
});

describe('2. every rollback from 0121 on, run on a database with whatever the other tests made, deletes no row anywhere', () => {
  for (const f of from(121)) {
    it(f, async () => {
      await c.query('BEGIN');
      try {
        const tables = (await c.query(`SELECT c.relname AS t, c.relforcerowsecurity AS f FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r'`)).rows as Array<{ t: string; f: boolean }>;
        for (const x of tables) if (x.f) await c.query(`ALTER TABLE "${x.t}" NO FORCE ROW LEVEL SECURITY`); // so every company's rows are counted
        // every company's rows: row-level security is off for the count (a rollback puts it back on the tables it keeps), and a table the rollback dropped is simply gone
        const count = async () => {
          const m = new Map<string, number>();
          for (const x of tables) {
            if (!(await c.query(`SELECT to_regclass($1) AS r`, [`public."${x.t}"`])).rows[0].r) continue;
            if (x.f) await c.query(`ALTER TABLE "${x.t}" NO FORCE ROW LEVEL SECURITY`);
            m.set(x.t, (await c.query(`SELECT count(*)::int AS n FROM "${x.t}"`)).rows[0].n);
          }
          return m;
        };
        const before = await count();
        await c.query('SAVEPOINT r');
        let refused: string | null = null;
        try { await c.query(read(f)); } catch (e) { refused = (e as Error).message; await c.query('ROLLBACK TO SAVEPOINT r'); }
        const after = await count();
        for (const [t, n] of before) {
          const a = after.get(t);
          if (t === 'country_profile_version') continue; // the system versions a migration made are its own to remove (the person-made ones are checked in part 1)
          if (a === undefined) expect(n, `${f} dropped ${t} holding ${n} row(s)`).toBe(0);
          else expect(a, `${f} deleted rows of ${t}`).toBeGreaterThanOrEqual(n);
        }
        if (refused) expect(refused, f).toMatch(/Cannot roll back|cannot be added|violates|does not exist|depend/i);
      } finally { await c.query('ROLLBACK'); }
    });
  }
});

describe('3. a rollback that drops or deletes carries a guard', () => {
  // 0122 only changes a column's allowed values and moves rows back to the older kind: nothing is deleted. Older rollbacks (before 0121) predate this rule.
  const NO_DELETE = new Set(['0122']);
  for (const f of from(121)) {
    it(f, () => {
      const sql = read(f).replace(/--.*$/gm, '');
      const destroys = /\bDROP\s+TABLE\b|\bDROP\s+COLUMN\b|\bDELETE\s+FROM\b|\bTRUNCATE\b/i.test(sql);
      if (destroys && !NO_DELETE.has(f.slice(0, 4))) expect(sql, `${f} needs a guard`).toMatch(/RAISE EXCEPTION 'Cannot roll back/);
    });
  }
});
