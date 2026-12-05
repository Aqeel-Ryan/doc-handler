import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * A MIGRATION THAT CHANGES DATA IN A COMPANY TABLE MUST SET THE COMPANY (docs/records/MIGRATIONS-RLS-AUDIT.md).
 *
 * The migration runner connects as the schema owner, which has no BYPASSRLS, and every company table is FORCE row-level security
 * (policy: tenant_id = app_current_tenant()). With no company set, a plain UPDATE / DELETE changes 0 rows, an INSERT ... SELECT reads 0 rows,
 * and nothing complains. On an empty database that is invisible; on a database that already holds a company it silently skips the backfill.
 * Migration 0038 shows the cure: walk company_directory (no row-level security) and `set_config('app.tenant_id', <company>, true)` for each company in turn.
 *
 * The rule checked here: a migration file that is NOT on the audited list below, and that holds an UPDATE / DELETE / INSERT / TRUNCATE / MERGE on a company table
 * (or an INSERT / UPDATE that reads one), must ALSO set app.tenant_id, and set it BEFORE its first such statement. The list of company tables is not typed here:
 * it is every table given to app_enable_tenant_rls(...) in the migrations themselves.
 * Not looked at: CREATE FUNCTION bodies (they run later, inside a request that has a company), comments, and ALTER TABLE ... ADD COLUMN ... DEFAULT
 * (Postgres fills the default itself, not through row-level security).
 */

const DIR = resolve(import.meta.dirname, '../migrations');

/** The migrations audited on 5 Dec 2026 (0001 to 0040). Anything else, in particular every number from 0041 on, is checked. */
const AUDITED = new Set([
  '0001_spot.sql', '0002_alias_source.sql', '0003_intake.sql', '0004_lane_mode_unknown.sql', '0005_name_confirm_and_hold.sql', '0006_triage_label.sql', '0007_sourcing.sql',
  '0008_ledger_provider_ref.sql', '0009_compare_quote_send_sanctions.sql', '0010_incomplete_choice.sql', '0012_after_sending.sql', '0015_destination_tariff.sql', '0016_rate_sheets.sql',
  '0017_fx_rates.sql', '0018_volumetric_divisor.sql', '0019_quote_evidence.sql', '0020_coverage_confirm.sql', '0022_quote_lanes.sql', '0023_image_reads.sql', '0024_payment_terms.sql',
  '0025_rfq_parties.sql', '0026_image_rfq.sql', '0027_aqeel.sql', '0028_mail_visibility.sql', '0029_aqeel_polish_off.sql', '0031_customer_address_and_kept_sentences.sql',
  '0033_reply_file_not_stored.sql', '0034_account_lockout_notice.sql', '0035_roles.sql', '0036_approvals.sql', '0037_mailbox_mail_tier.sql', '0038_inbox_3b_refs_and_purge.sql',
  '0039_rfq_user_view.sql', '0040_rfq_signal.sql',
]);

/**
 * The audited migrations that the rule would fail, with why they are accepted. They ran (or would run) against an empty database, the product has no deployed company, and a migration
 * is never edited (migrations-locked.unit.test.ts). If either of these were ever run on a database that holds companies, its backfill would silently do nothing: see the audit record.
 */
const KNOWN_UNSAFE: Record<string, string> = {
  '0022_quote_lanes.sql': 'backfills partner_quote.lane_ids and rfq_message.lane_ids with a plain UPDATE; 0 rows on a populated database (accepted: no deployed company)',
  '0031_customer_address_and_kept_sentences.sql': 'backfills rfq.customer_email_source / confirmed_at and cuts kept sentences with plain UPDATEs; 0 rows on a populated database, and the CHECKs added after it would then fail the migration if an old row is too long (accepted: no deployed company)',
};

/** Comments out; CREATE FUNCTION bodies out (they run inside a request, not in the migration). */
export function clean(sql: string): string {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n]*/g, ' ')
    .replace(/CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION[\s\S]*?\$(\w*)\$[\s\S]*?\$\1\$/gi, ' ');
}

/** The tables given to app_enable_tenant_rls('...') in any of the migrations (the definition of the function itself has no literal). */
export function tenantTablesOf(texts: string[]): Set<string> {
  const out = new Set<string>();
  for (const t of texts) for (const m of clean(t).matchAll(/app_enable_tenant_rls\(\s*'(?:public\.)?"?([a-z_][a-z0-9_]*)"?'\s*\)/gi)) out.add(m[1]!.toLowerCase());
  return out;
}

const TENANT_SET = /set_config\(\s*'app\.tenant_id'|\bSET\s+(?:LOCAL\s+)?app\.tenant_id\b/i;
const name = (raw: string) => raw.replace(/^public\./i, '').replace(/"/g, '').toLowerCase();

export interface Finding { statement: string; table: string; why: string }

/**
 * What is wrong with one migration's text, given the company tables. Empty = fine.
 * A target that is not a name (a %s or %I inside a format(), a $1) counts as a company table: it cannot be shown to be anything else.
 */
export function problemsOf(sql: string, tenantTables: Set<string>): Finding[] {
  const text = clean(sql);
  const out: Finding[] = [];
  const setAt = text.search(TENANT_SET);
  let offset = 0;
  for (const piece of text.split(';')) {
    const at = offset;
    offset += piece.length + 1;
    const stmt = piece.replace(/\s+/g, ' ').trim();
    const target = /\bUPDATE\s+(?:ONLY\s+)?([\w."%$]+)\s+SET\b/i.exec(stmt) ?? /\bDELETE\s+FROM\s+(?:ONLY\s+)?([\w."%$]+)/i.exec(stmt)
      ?? /\bINSERT\s+INTO\s+([\w."%$]+)/i.exec(stmt) ?? /\bTRUNCATE\s+(?:TABLE\s+)?(?:ONLY\s+)?([\w."%$]+)/i.exec(stmt) ?? /\bMERGE\s+INTO\s+([\w."%$]+)/i.exec(stmt);
    if (!target) continue;
    const t = name(target[1]!);
    const unknown = /^[%$]/.test(t);
    let why = '';
    if (unknown || tenantTables.has(t)) why = `changes company table "${unknown ? '(name built at run time)' : t}"`;
    else if (/^(INSERT|UPDATE)\b/i.test(target[0])) {
      // an INSERT or UPDATE of another table that READS a company table gets 0 rows from it without a company set
      const read = [...stmt.matchAll(/\b(?:FROM|JOIN|USING)\s+([\w."]+)/gi)].map((m) => name(m[1]!)).find((x) => tenantTables.has(x));
      if (read) why = `reads company table "${read}" while changing "${t}"`;
    }
    if (!why) continue;
    if (setAt === -1) out.push({ statement: stmt.slice(0, 90), table: t, why: `${why}, and the file never sets app.tenant_id` });
    else if (setAt > at + piece.search(/\S|$/)) out.push({ statement: stmt.slice(0, 90), table: t, why: `${why}, before the file first sets app.tenant_id` });
  }
  return out;
}

const files = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort();
const texts = new Map(files.map((f) => [f, readFileSync(join(DIR, f), 'utf8')]));
const TENANT = tenantTablesOf([...texts.values()]);

describe('migrations that change company data set the company', () => {
  it('the company tables are read from the migrations (a floor, so a broken parse cannot pass everything)', () => {
    expect(TENANT.size).toBeGreaterThan(40);
    for (const t of ['rfq', 'partner_quote', 'rfq_message', 'inbound_ledger', 'triage_item', 'app_user', 'lane_review', 'company_setting']) expect(TENANT.has(t), t).toBe(true);
    expect(TENANT.has('ref_unlocode')).toBe(false);
    expect(TENANT.has('company_directory')).toBe(false);
  });

  it('every migration after the audited ones (0041 and up, or any file not on the audited list) sets app.tenant_id before it changes a company table', () => {
    const bad: string[] = [];
    for (const f of files) {
      if (AUDITED.has(f)) continue;
      for (const p of problemsOf(texts.get(f)!, TENANT)) bad.push(`${f}: "${p.statement}" ${p.why}. Walk company_directory and set_config('app.tenant_id', <company>, true) first (see 0038).`);
    }
    expect(bad, 'The migration role has no BYPASSRLS and company tables are FORCE row-level security: a bare data statement changes 0 rows on a populated database.').toEqual([]);
  });

  it('the audited list still means what the audit said: only 0022 and 0031 would fail the rule, and every other audited file passes (0038 sets the company per company)', () => {
    const failing = files.filter((f) => AUDITED.has(f) && problemsOf(texts.get(f)!, TENANT).length > 0);
    expect(failing).toEqual(Object.keys(KNOWN_UNSAFE).sort());
    for (const reason of Object.values(KNOWN_UNSAFE)) expect(reason.length).toBeGreaterThan(20);
    expect(problemsOf(texts.get('0038_inbox_3b_refs_and_purge.sql')!, TENANT)).toEqual([]);
  });

  it('every audited name is still a file (the audit list is not stale)', () => {
    for (const f of AUDITED) expect(files, f).toContain(f);
  });
});

describe('the checker itself (fixtures, not real migrations)', () => {
  const T = new Set(['rfq', 'partner_quote', 'app_user']);

  it('a bare UPDATE on a company table fails', () => {
    const sql = `-- 0099 backfill\nALTER TABLE rfq ADD COLUMN lane_note text;\nUPDATE rfq SET lane_note = 'x' WHERE lane_note IS NULL;`;
    const p = problemsOf(sql, T);
    expect(p).toHaveLength(1);
    expect(p[0]!.table).toBe('rfq');
    expect(p[0]!.why).toMatch(/never sets app\.tenant_id/);
  });

  it('a bare DELETE, INSERT, TRUNCATE and an INSERT ... SELECT that reads a company table all fail', () => {
    expect(problemsOf(`DELETE FROM app_user WHERE status = 'gone';`, T)).toHaveLength(1);
    expect(problemsOf(`INSERT INTO partner_quote (id) VALUES (1);`, T)).toHaveLength(1);
    expect(problemsOf(`TRUNCATE TABLE rfq;`, T)).toHaveLength(1);
    const copy = problemsOf(`INSERT INTO some_report (id) SELECT r.id FROM rfq r;`, T);
    expect(copy).toHaveLength(1);
    expect(copy[0]!.why).toMatch(/reads company table "rfq"/);
  });

  it('the same statement per company passes (the 0038 pattern)', () => {
    const sql = `DO $$
DECLARE t uuid;
BEGIN
  FOR t IN SELECT tenant_id FROM company_directory LOOP
    PERFORM set_config('app.tenant_id', t::text, true);
    UPDATE rfq SET lane_note = 'x' WHERE lane_note IS NULL;
    INSERT INTO partner_quote (id) SELECT id FROM rfq;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;`;
    expect(problemsOf(sql, T)).toEqual([]);
  });

  it('setting the company AFTER the statement does not count', () => {
    const sql = `UPDATE rfq SET a = 1;\nSELECT set_config('app.tenant_id', '', true);`;
    const p = problemsOf(sql, T);
    expect(p).toHaveLength(1);
    expect(p[0]!.why).toMatch(/before the file first sets/);
  });

  it('a table with no row-level security, comments, function bodies and column defaults are not flagged', () => {
    const sql = `-- UPDATE rfq SET a = 1;\n/* DELETE FROM rfq; */
INSERT INTO ref_currency (code) VALUES ('AED');
UPDATE ref_unlocode SET name = 'x' WHERE code = 'AEAUH';
ALTER TABLE rfq ADD COLUMN flag boolean NOT NULL DEFAULT false;
CREATE FUNCTION f() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN UPDATE app_user SET a = 1; RETURN NEW; END $$;
CREATE TRIGGER x BEFORE UPDATE ON rfq FOR EACH ROW EXECUTE FUNCTION f();
REVOKE UPDATE, DELETE ON rfq FROM spot_app;`;
    expect(problemsOf(sql, T)).toEqual([]);
  });

  it('a statement whose table name is built at run time is treated as a company table', () => {
    const sql = `DO $$ BEGIN EXECUTE format('UPDATE %I SET a = 1', 'rfq'); END $$;`;
    expect(problemsOf(sql, T)).toHaveLength(1);
  });

  it('a made-up migration file name outside the audited list is checked (0041 and up)', () => {
    const next = ['0041_anything.sql', '0100_x.sql'];
    for (const f of next) expect(AUDITED.has(f)).toBe(false);
  });
});
