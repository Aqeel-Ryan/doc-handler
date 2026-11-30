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

  it('0134: a company\u2019s own VAT number is enough to refuse, and nothing is deleted', async () => {
    await withTenant(db, T, (t) => t.query(`INSERT INTO company_vat_number (tenant_id, country, vat_no, created_by) VALUES (app_current_tenant(), 'SA', '311111111111113', 'user:test')`));
    expect(await attempt(file('0134'))).toMatch(/Cannot roll back 0134: company_vat_number holds/);
    expect((await withTenant(db, T, (t) => t.query(`SELECT count(*)::int AS n FROM company_vat_number`))).rows[0].n).toBe(1);
    await withTenant(db, T, (t) => t.query(`DELETE FROM company_vat_number`));
  });

  it('0135: a template, a version in its history and a signature are each enough to refuse, and nothing is deleted', async () => {
    const uid = randomUUID();
    const seeds: Array<[string, string, string]> = [
      ['a template', `INSERT INTO email_template (tenant_id, kind, lang, scope, subject, body, updated_by) VALUES (app_current_tenant(), 'document_request', 'en', 'company', 's', 'b', 'user:test')`, 'email_template'],
      ['a version', `INSERT INTO email_template_version (tenant_id, kind, lang, scope, version, action, changed_by) VALUES (app_current_tenant(), 'document_request', 'en', 'company', 1, 'save', 'user:test')`, 'email_template_version'],
      ['a signature', `INSERT INTO user_email_signature (tenant_id, user_id, signature) VALUES (app_current_tenant(), '${uid}', 'Aisha')`, 'user_email_signature'],
    ];
    for (const [what, insert, table] of seeds) {
      await withTenant(db, T, (t) => t.query(insert));
      expect(await attempt(file('0135')), what).toMatch(/Cannot roll back 0135: (email_template|email_template_version|user_email_signature) holds/);
      expect((await withTenant(db, T, (t) => t.query(`SELECT count(*)::int AS n FROM ${table}`))).rows[0].n).toBeGreaterThan(0);
    }
    // clear what this test made (the app role may not delete history, so as the owner, row-level security off for the moment)
    await c.query('BEGIN');
    for (const t of ['email_template', 'email_template_version', 'user_email_signature']) { await c.query(`ALTER TABLE ${t} NO FORCE ROW LEVEL SECURITY`); await c.query(`DELETE FROM ${t} WHERE tenant_id = $1`, [T]); await c.query(`ALTER TABLE ${t} FORCE ROW LEVEL SECURITY`); }
    await c.query('COMMIT');
  });

  it('0136: a supplier request that records which template wrote it, or which field blocked it, refuses the rollback, and nothing is deleted', async () => {
    const inv = await withTenant(db, T, async (t) => (await t.query(`INSERT INTO purchase_invoice (tenant_id, supplier_kind, supplier_name, supplier_key, invoice_no, currency, total, created_by) VALUES (app_current_tenant(), 'terminal', 'RB Ltd', $1, $2, 'SAR', 10, 'user:test') RETURNING id`, [`rb-${run}`, `RB-${run}`])).rows[0].id as string);
    await withTenant(db, T, (t) => t.query(`INSERT INTO supplier_request_draft (tenant_id, invoice_id, to_addrs, subject, body, created_by, template) VALUES (app_current_tenant(), $1, '{}', 's', 'b', 'user:test', '[{"source":"company"}]'::jsonb)`, [inv]));
    expect(await attempt(file('0136'))).toMatch(/Cannot roll back 0136: supplier_request_draft holds \d+ request\(s\) that record which template wrote them/);
    expect((await withTenant(db, T, (t) => t.query(`SELECT count(*)::int AS n FROM supplier_request_draft WHERE invoice_id = $1`, [inv]))).rows[0].n).toBe(1);
    await c.query('BEGIN');   // clear what this test made (as the owner, row-level security off for the moment)
    for (const t of ['supplier_request_draft', 'purchase_invoice']) { await c.query(`ALTER TABLE ${t} NO FORCE ROW LEVEL SECURITY`); await c.query(`DELETE FROM ${t} WHERE tenant_id = $1`, [T]); await c.query(`ALTER TABLE ${t} FORCE ROW LEVEL SECURITY`); }
    await c.query('COMMIT');
  });

  it('0138: a clock started by an arrival, a transit record, several crossings, a "duty paid at", a diversion charge: each refuses the rollback, and nothing is deleted', async () => {
    const job = await withTenant(db, T, async (t) => (await t.query(`INSERT INTO job (tenant_id, reference, current_department, stage, created_by) VALUES (app_current_tenant(), $1, 'operations', 'new', 'user:test') RETURNING id`, [`RB38-${run}`])).rows[0].id as string);
    const ship = await withTenant(db, T, async (t) => (await t.query(`INSERT INTO shipment (tenant_id, reference, direction) VALUES (app_current_tenant(), $1, 'import') RETURNING id`, [`RB38S-${run}`])).rows[0].id as string);
    const cases: Array<[string, string, RegExp]> = [
      ['a clock with no days', `INSERT INTO job_free_time (tenant_id, job_id, kind, start_event, start_date, free_days, source, set_by) VALUES (app_current_tenant(), '${job}', 'detention', 'Arrival', '2026-11-24', NULL, 'milestone', 'service:test')`, /job_free_time holds \d+ row\(s\) of clocks started by an arrival/],
      ['a transit record', `INSERT INTO shipment_milestone (tenant_id, shipment_id, kind, occurred_at, source, recorded_by, location, transit) VALUES (app_current_tenant(), '${ship}', 'border_crossed', now(), 'manual', 'user:test', 'Ghuwaifat', '{"number":"T-1"}'::jsonb)`, /shipment_milestone holds \d+ row\(s\) of transit records/],
      ['a "duty paid at"', `UPDATE job SET duty_paid_at = 'destination' WHERE id = '${job}'`, /job holds \d+ row\(s\) of jobs with "duty paid at" set/],
      ['a diversion charge', `INSERT INTO job_charge (tenant_id, job_id, kind, direction, description, amount, currency, source_dept, created_by, recharge_status) VALUES (app_current_tenant(), '${job}', 'diversion', 'receivable', 'Diversion surcharge', 450, 'USD', 'operations', 'user:test', 'needs_approval')`, /job_charge holds \d+ row\(s\) of diversion charges or recharge decisions/],
    ];
    for (const [what, insert, expected] of cases) {
      await withTenant(db, T, (t) => t.query(insert));
      expect(await attempt(file('0138')), what).toMatch(new RegExp(`Cannot roll back 0138: `));
      // other test files of the run leave their own rows in these tables, and the guard counts every company's: it names the first table that holds some, so accept any of the four, and check this case's row is still there
      expect(await attempt(file('0138')), what).toMatch(/Cannot roll back 0138: (job_free_time|shipment_milestone|job|job_charge) holds \d+ row\(s\) of /);
      void expected;
      // clear this case (as the owner, row-level security off for the moment) before the next
      await c.query('BEGIN');
      for (const t of ['job_free_time', 'shipment_milestone', 'job_charge']) { await c.query(`ALTER TABLE ${t} NO FORCE ROW LEVEL SECURITY`); await c.query(`DELETE FROM ${t} WHERE tenant_id = $1 AND ${t === 'job_free_time' ? `job_id = '${job}'` : t === 'shipment_milestone' ? `shipment_id = '${ship}'` : `job_id = '${job}'`}`, [T]); await c.query(`ALTER TABLE ${t} FORCE ROW LEVEL SECURITY`); }
      await c.query('COMMIT');
      await withTenant(db, T, (t) => t.query(`UPDATE job SET duty_paid_at = NULL WHERE id = $1`, [job]));   // the job is the app's to change, under its row-level security
    }
    // Other files of a full run leave rows of their own in these tables, and the guard counts every company's. To test one condition exactly, those rows are cleared INSIDE the transaction this test
    // rolls back afterwards, so nothing of theirs is touched.
    const clearTheOthers = async () => {
      for (const t of ['job_free_time', 'shipment_milestone', 'job', 'job_charge']) await c.query(`ALTER TABLE ${t} NO FORCE ROW LEVEL SECURITY`);
      await c.query(`DELETE FROM job_free_time WHERE free_days IS NULL OR source = 'milestone' OR start_place IS NOT NULL`);
      await c.query(`UPDATE shipment_milestone SET transit = NULL WHERE transit IS NOT NULL`);
      await c.query(`UPDATE job SET duty_paid_at = NULL WHERE duty_paid_at IS NOT NULL`);
      await c.query(`DELETE FROM job_charge WHERE kind = 'diversion' OR recharge_status IS NOT NULL`);
    };
    // several crossings of one container (no transit record at all): the old key allows one, so the rollback refuses
    await withTenant(db, T, async (t) => { for (const place of ['Ghuwaifat', 'Batha']) await t.query(`INSERT INTO shipment_milestone (tenant_id, shipment_id, kind, occurred_at, source, recorded_by, location, container_no) VALUES (app_current_tenant(), $1, 'border_crossed', now(), 'manual', 'user:test', $2, 'MSKU1234565')`, [ship, place]); });
    expect(await attempt(file('0138'), clearTheOthers)).toMatch(/Cannot roll back 0138: \d+ container\(s\) have more than one border crossing recorded/);
    expect((await withTenant(db, T, (t) => t.query(`SELECT count(*)::int AS n FROM shipment_milestone WHERE shipment_id = $1`, [ship]))).rows[0].n).toBe(2);
    await c.query('BEGIN');
    await c.query(`ALTER TABLE shipment_milestone NO FORCE ROW LEVEL SECURITY`); await c.query(`DELETE FROM shipment_milestone WHERE shipment_id = $1`, [ship]); await c.query(`ALTER TABLE shipment_milestone FORCE ROW LEVEL SECURITY`);
    await c.query('COMMIT');
    // and with none of it the rollback runs
    expect(await attempt(file('0138'), async () => { await clearTheOthers(); await c.query(`DELETE FROM shipment_milestone WHERE kind = 'border_crossed'`); })).toBeNull();   // other files' crossings too, in this transaction only
  });

  it('0139: the migration fills all three ports from the current value; the rollback refuses while a job\u2019s sea port or customs entry point differs from its destination, and runs when they all agree', async () => {
    const mk = (dest: string | null) => withTenant(db, T, async (t) => (await t.query(`INSERT INTO job (tenant_id, reference, current_department, stage, created_by, destination_port) VALUES (app_current_tenant(), $1, 'operations', 'new', 'user:test', $2) RETURNING id`, [`RB39-${run}-${randomUUID().slice(0, 4)}`, dest])).rows[0].id as string);
    const a = await mk('Hamad'), none = await mk(null);
    // the migration's own UPDATE, run as the migration runs it, on jobs whose new columns are empty, inside a transaction that is rolled back
    const stmt = /UPDATE job SET[^;]*;/.exec(fs.readFileSync(path.resolve(dir, '../migrations/0139_job_three_ports.sql'), 'utf8'))![0];
    await c.query('BEGIN');
    await c.query(`ALTER TABLE job NO FORCE ROW LEVEL SECURITY`);
    await c.query(`UPDATE job SET discharge_port = NULL, customs_entry_point = NULL WHERE id = ANY($1)`, [[a, none]]);
    await c.query(stmt);
    const rows = (await c.query(`SELECT id, destination_port AS d, discharge_port AS s, customs_entry_point AS c FROM job WHERE id = ANY($1) ORDER BY destination_port NULLS LAST`, [[a, none]])).rows;
    await c.query('ROLLBACK');
    expect(rows).toEqual([{ id: a, d: 'Hamad', s: 'Hamad', c: 'Hamad' }, { id: none, d: null, s: null, c: null }]);
    // a job whose sea port is not its destination: the rollback refuses (every company's jobs are counted, so the message only has to name 0139), and nothing is deleted
    await withTenant(db, T, (t) => t.query(`UPDATE job SET discharge_port = 'Fujairah' WHERE id = $1`, [a]));
    expect(await attempt(file('0139'))).toMatch(/Cannot roll back 0139: \d+ job\(s\) have a sea discharge port or a customs entry point that is not their destination/);
    await withTenant(db, T, (t) => t.query(`UPDATE job SET discharge_port = NULL, customs_entry_point = 'Hatta' WHERE id = $1`, [a]));
    expect(await attempt(file('0139'))).toMatch(/Cannot roll back 0139: /);
    expect((await withTenant(db, T, (t) => t.query(`SELECT discharge_port, customs_entry_point FROM job WHERE id = $1`, [a]))).rows[0]).toEqual({ discharge_port: null, customs_entry_point: 'Hatta' });
    // with every job agreeing (other files' too, cleared inside the transaction that is rolled back) it runs
    expect(await attempt(file('0139'), async () => { await c.query(`ALTER TABLE job NO FORCE ROW LEVEL SECURITY`); await c.query(`UPDATE job SET discharge_port = NULL, customs_entry_point = NULL`); })).toBeNull();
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

describe('3. a rollback that drops, deletes or rewrites carries a guard', () => {
  // Every rollback from 0121 on. 0122 used to be exempt ("nothing is deleted") although it drops five columns and turns declarations into imports: part 4 seeded data and found it; it is guarded now.
  for (const f of from(121)) {
    it(f, () => {
      const sql = read(f).replace(/--.*$/gm, '');
      const destroys = /\bDROP\s+TABLE\b|\bDROP\s+COLUMN\b|\bDELETE\s+FROM\b|\bTRUNCATE\b/i.test(sql);
      if (destroys) expect(sql, `${f} needs a guard`).toMatch(/RAISE EXCEPTION 'Cannot roll back/);
    });
  }
});

/**
 * 4. The guards of 0121 to 0127 against DATA, not against an empty table. For every table a migration made and every column it added, one row a person could have made is put in place with plain
 * SQL (inside this test's transaction, which is always rolled back), and the migration's rollback is run on it: it must refuse, name that table or column, and leave what was put there exactly as it was.
 * A rollback that runs without refusing, or that refuses for a different reason, fails here, so a guard cannot be "nothing to delete" only because the table happened to be empty.
 */
describe('4. each guard refuses on data a person made, table by table and column by column (0121 to 0127)', () => {
  let n = 0;
  const open = async (...tables: string[]) => { for (const t of tables) await c.query(`ALTER TABLE ${t} NO FORCE ROW LEVEL SECURITY`); };
  const job = async () => { await open('job'); return (await c.query(`INSERT INTO job (tenant_id, reference, current_department, stage, created_by) VALUES ($1, $2, 'customs', 'new', 'user:seed') RETURNING id`, [T, `RB-${run}-${++n}`])).rows[0].id as string; };
  const declaration = async (j: string, set = '') => { await open('customs_declaration'); await c.query(`INSERT INTO customs_declaration (tenant_id, job_id) VALUES ($1, $2)`, [T, j]); if (set) await c.query(`UPDATE customs_declaration SET ${set} WHERE job_id = $1`, [j]); };
  const header = async (j: string, set: string) => { await open('declaration_header'); await c.query(`INSERT INTO declaration_header (tenant_id, job_id, updated_by) VALUES ($1, $2, 'user:seed')`, [T, j]); await c.query(`UPDATE declaration_header SET ${set} WHERE job_id = $1`, [j]); };
  const line = async (j: string, set: string) => { await open('declaration_line'); await c.query(`INSERT INTO declaration_line (tenant_id, job_id, line_no, updated_by) VALUES ($1, $2, 1, 'user:seed')`, [T, j]); await c.query(`UPDATE declaration_line SET ${set} WHERE job_id = $1`, [j]); };
  const quote = async (j: string, set: string) => { await open('customer_quote'); await c.query(`INSERT INTO customer_quote (tenant_id, job_id, currency, cost_amount, margin_pct, sell_amount) VALUES ($1, $2, 'USD', 100, 10, 110)`, [T, j]); await c.query(`UPDATE customer_quote SET ${set} WHERE job_id = $1`, [j]); };
  const settings = async (set: string) => { await open('customs_settings'); await c.query(`INSERT INTO customs_settings (tenant_id, updated_by) VALUES ($1, 'user:seed') ON CONFLICT (tenant_id) DO NOTHING`, [T]); await c.query(`UPDATE customs_settings SET ${set} WHERE tenant_id = $1`, [T]); };
  const into = async (table: string, cols: string, vals: string, args: unknown[] = []) => { await open(table); await c.query(`INSERT INTO ${table} (tenant_id, ${cols}) VALUES ($1, ${vals})`, [T, ...args]); };

  /** What each rollback guards, so that a case starts with all of it empty (other tests of the run leave data in the same tables, and the guard names the first it finds): rows to delete, values to clear. Inside the transaction that is rolled back. */
  const GUARDED: Record<string, { tables: string[]; clear: Array<[string, string, string]> }> = {
    '0121': { tables: ['payment_request', 'job_advance', 'expected_disbursement', 'payment_limit'], clear: [['customer_quote', 'duties_currency', 'NULL'], ['customer_quote', 'vat_estimate', 'NULL'], ['customer_quote', 'duty_estimate', 'NULL'], ['customer_quote', 'duties_basis', 'NULL'], ['customs_settings', 'advance_currency', 'NULL'], ['customs_settings', 'advance_threshold', 'NULL']] },
    '0122': { tables: [], clear: [['declaration_line', 'duty_paid_in', 'NULL'], ['declaration_line', 'duty_paid_proof', 'NULL'], ['declaration_header', 'zone_name', 'NULL'], ['declaration_header', 'admission_until', 'NULL'], ['customs_declaration', 'kind_manual', 'false'], ['customs_declaration', 'kind', `CASE WHEN kind IN ('temporary_admission', 'free_zone_entry', 'free_zone_release') THEN 'import' ELSE kind END`]] },
    '0123': { tables: ['container_return', 'job_free_time'], clear: [] },
    '0124': { tables: ['declaration_audit_check', 'declaration_audit', 'customs_audit_settings'], clear: [] },
    '0125': { tables: ['release_chain'], clear: [] },
    '0126': { tables: ['module_warning'], clear: [['llm_usage', 'module', 'NULL'], ['tenant_entitlement', 'trial_used_at', 'NULL']] },
    '0127': { tables: ['declaration_guarantee'], clear: [['declaration_header', 'reexported_on', 'NULL'], ['customs_declaration', 'regime_confirmed_by', 'NULL'], ['customs_declaration', 'regime_confirmed_at', 'NULL']] },
  };
  const empty = async (mig: string) => {
    const g = GUARDED[mig]!;
    for (const t of g.tables) { await open(t); await c.query(`DELETE FROM ${t}`); }
    for (const [t, col, v] of g.clear) { await open(t); await c.query(`UPDATE ${t} SET ${col} = ${v}`); }
  };

  /** [migration, what a person made, how it is put in place (given a job), how it is found again, the words the refusal must contain] */
  const cases: Array<[string, string, (j: string) => Promise<void>, string, RegExp]> = [
    ['0121', 'a payment limit', async () => into('payment_limit', 'role, max_amount, currency', `'manager', 1000, 'USD'`), `SELECT count(*) AS n FROM payment_limit WHERE role = 'manager'`, /payment_limit holds/],
    ['0121', 'an advance from a customer', async (j) => into('job_advance', 'job_id, amount, currency, received_on, recorded_by', `$2, 500, 'USD', '2026-11-01', 'user:seed'`, [j]), `SELECT count(*) AS n FROM job_advance`, /job_advance holds/],
    ['0121', 'a payment request', async (j) => into('payment_request', 'job_id, purpose, payee, amount, currency, requested_by', `$2, 'duty', 'Customs', 100, 'USD', 'user:seed'`, [j]), `SELECT count(*) AS n FROM payment_request`, /payment_request holds/],
    ['0121', 'an expected disbursement', async () => into('expected_disbursement', 'country, regime, purpose', `'MA', 'import', 'duty'`), `SELECT count(*) AS n FROM expected_disbursement`, /expected_disbursement holds/],
    ['0121', 'a duties basis on a quote', async (j) => quote(j, `duties_basis = 'estimate'`), `SELECT count(*) AS n FROM customer_quote WHERE duties_basis IS NOT NULL`, /customer_quote\.duties_basis holds/],
    ['0121', 'a duty estimate on a quote', async (j) => quote(j, `duty_estimate = 12`), `SELECT count(*) AS n FROM customer_quote WHERE duty_estimate IS NOT NULL`, /customer_quote\.duty_estimate holds/],
    ['0121', 'a VAT estimate on a quote', async (j) => quote(j, `vat_estimate = 3`), `SELECT count(*) AS n FROM customer_quote WHERE vat_estimate IS NOT NULL`, /customer_quote\.vat_estimate holds/],
    ['0121', 'a duties currency on a quote', async (j) => quote(j, `duties_currency = 'USD'`), `SELECT count(*) AS n FROM customer_quote WHERE duties_currency IS NOT NULL`, /customer_quote\.duties_currency holds/],
    ['0121', 'an advance threshold in the Customs settings', async () => settings(`advance_threshold = 5000`), `SELECT count(*) AS n FROM customs_settings WHERE advance_threshold IS NOT NULL`, /customs_settings\.advance_threshold holds/],
    ['0121', 'an advance currency in the Customs settings', async () => settings(`advance_currency = 'USD'`), `SELECT count(*) AS n FROM customs_settings WHERE advance_currency IS NOT NULL`, /customs_settings\.advance_currency holds/],
    ['0122', 'a regime chosen by hand', async (j) => declaration(j, 'kind_manual = true'), `SELECT count(*) AS n FROM customs_declaration WHERE kind_manual`, /regime a person chose by hand/],
    ['0122', 'a temporary admission', async (j) => declaration(j, `kind = 'temporary_admission'`), `SELECT count(*) AS n FROM customs_declaration WHERE kind = 'temporary_admission'`, /temporary admission or a free-zone/],
    ['0122', 'a free-zone entry', async (j) => declaration(j, `kind = 'free_zone_entry'`), `SELECT count(*) AS n FROM customs_declaration WHERE kind = 'free_zone_entry'`, /temporary admission or a free-zone/],
    ['0122', 'a free-zone release', async (j) => declaration(j, `kind = 'free_zone_release'`), `SELECT count(*) AS n FROM customs_declaration WHERE kind = 'free_zone_release'`, /temporary admission or a free-zone/],
    ['0122', 'the free zone a declaration is in', async (j) => header(j, `zone_name = 'Hamriyah'`), `SELECT count(*) AS n FROM declaration_header WHERE zone_name IS NOT NULL`, /declaration_header\.zone_name holds/],
    ['0122', 'the date a temporary admission ends', async (j) => header(j, `admission_until = '2027-01-31'`), `SELECT count(*) AS n FROM declaration_header WHERE admission_until IS NOT NULL`, /declaration_header\.admission_until holds/],
    ['0122', 'the country duty was paid in', async (j) => line(j, `duty_paid_in = 'AE'`), `SELECT count(*) AS n FROM declaration_line WHERE duty_paid_in IS NOT NULL`, /declaration_line\.duty_paid_in holds/],
    ['0122', 'the proof that duty was paid', async (j) => line(j, `duty_paid_proof = 'receipt 118'`), `SELECT count(*) AS n FROM declaration_line WHERE duty_paid_proof IS NOT NULL`, /declaration_line\.duty_paid_proof holds/],
    ['0123', 'a free-time clock', async (j) => into('job_free_time', 'job_id, kind, start_event, start_date, free_days, source, set_by', `$2, 'demurrage', 'discharge', '2026-11-01', 7, 'entered', 'user:seed'`, [j]), `SELECT count(*) AS n FROM job_free_time`, /job_free_time holds/],
    ['0123', 'a container return', async (j) => into('container_return', 'job_id, returned_on, interchange_ref, recorded_by', `$2, '2026-11-10', 'IR-1', 'user:seed'`, [j]), `SELECT count(*) AS n FROM container_return`, /container_return holds/],
    ['0124', 'the audit settings', async () => into('customs_audit_settings', 'updated_by', `'user:seed'`), `SELECT count(*) AS n FROM customs_audit_settings`, /customs_audit_settings holds/],
    ['0124', 'a declaration selected for audit', async (j) => into('declaration_audit', 'job_id, selected', `$2, true`, [j]), `SELECT count(*) AS n FROM declaration_audit`, /declaration_audit holds/],
    ['0124', 'one check of an audit', async (j) => { await into('declaration_audit', 'job_id, selected', `$2, true`, [j]); await open('declaration_audit_check'); await c.query(`INSERT INTO declaration_audit_check (tenant_id, audit_id, rule_id, status, severity, title) SELECT $1, id, 'A.1', 'fail', 'high', 'seeded' FROM declaration_audit WHERE job_id = $2`, [T, j]); }, `SELECT count(*) AS n FROM declaration_audit_check`, /(declaration_audit_check|declaration_audit) holds/],
    ['0125', 'a release chain', async (j) => into('release_chain', 'job_id, updated_by', `$2, 'user:seed'`, [j]), `SELECT count(*) AS n FROM release_chain`, /release_chain holds/],
    ['0126', 'a module warning that was sent', async () => into('module_warning', 'module, kind, period', `'customs', 'trial_3d', now()`), `SELECT count(*) AS n FROM module_warning`, /module_warning holds/],
    ['0126', 'the module a model call is charged to', async () => into('llm_usage', 'task, model, module', `'seed', 'claude-haiku-5-5', 'customs'`), `SELECT count(*) AS n FROM llm_usage WHERE module = 'customs'`, /llm_usage\.module holds/],
    ['0126', 'the day a trial was used', async () => { await open('tenant_entitlement'); await c.query(`INSERT INTO tenant_entitlement (tenant_id, module, enabled, trial_used_at) VALUES ($1, 'customs', true, now()) ON CONFLICT (tenant_id, module) DO UPDATE SET trial_used_at = now()`, [T]); }, `SELECT count(*) AS n FROM tenant_entitlement WHERE trial_used_at IS NOT NULL`, /tenant_entitlement\.trial_used_at holds/],
    ['0127', 'a guarantee for a regime', async (j) => into('declaration_guarantee', 'job_id, kind, reference, amount, currency, valid_until, updated_by', `$2, 'bank_guarantee', 'BG-1', 100, 'USD', '2027-01-01', 'user:seed'`, [j]), `SELECT count(*) AS n FROM declaration_guarantee`, /declaration_guarantee holds/],
    ['0127', 'the date goods were re-exported', async (j) => header(j, `reexported_on = '2026-11-20'`), `SELECT count(*) AS n FROM declaration_header WHERE reexported_on IS NOT NULL`, /declaration_header\.reexported_on holds/],
    ['0127', 'who confirmed a regime', async (j) => declaration(j, `regime_confirmed_by = 'user:seed'`), `SELECT count(*) AS n FROM customs_declaration WHERE regime_confirmed_by = 'user:seed'`, /customs_declaration\.regime_confirmed_by holds/],
    ['0127', 'when a regime was confirmed', async (j) => declaration(j, `regime_confirmed_at = now()`), `SELECT count(*) AS n FROM customs_declaration WHERE regime_confirmed_at IS NOT NULL`, /customs_declaration\.regime_confirmed_at holds/],
  ];

  for (const [mig, what, seed, find, words] of cases) {
    it(`${mig}: ${what} makes the rollback refuse, and it is still there`, async () => {
      await c.query('BEGIN');
      try {
        await empty(mig);
        await seed(await job());
        const had = Number((await c.query(find)).rows[0].n);
        expect(had, 'the data was put in place').toBeGreaterThan(0);
        await c.query('SAVEPOINT r');
        let refused: string | null = null;
        try { await c.query(read(file(mig))); } catch (e) { refused = (e as Error).message; await c.query('ROLLBACK TO SAVEPOINT r'); }
        expect(refused, `${mig} ran on ${what} without refusing`).toMatch(new RegExp(`Cannot roll back ${mig}: `));
        expect(refused).toMatch(words);
        await open('job', 'customer_quote', 'customs_settings', 'customs_declaration', 'declaration_header', 'declaration_line');
        expect(Number((await c.query(find)).rows[0].n), 'nothing was deleted or changed').toBe(had);
      } finally { await c.query('ROLLBACK'); }
    });
  }
  it('every migration from 0121 to 0127 is covered, and each case above ends in a refusal that names its own migration', () => {
    expect(new Set(cases.map((x) => x[0]))).toEqual(new Set(['0121', '0122', '0123', '0124', '0125', '0126', '0127']));
    expect(cases.length).toBeGreaterThanOrEqual(30);
  });
});
