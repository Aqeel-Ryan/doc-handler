import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '../src/index.ts';
import { appDb, closeDbs, makeCompany, makeRfq, makeUser, operatorDb, ownerDb } from '../../../tools/dev/testkit.ts';

/**
 * ROUND 7.1, decision 73: THE OPERATOR CANNOT READ A COMPANY'S CONTENT, by the database's own grants (not by a route's good behaviour).
 *  - the operator's role (spot_operator) has a grant on the operator's own tables and the sign-in counters, and on NO other table;
 *  - the company's role (spot_app) has no grant on any operator table, and may only READ company_access;
 *  - the operator reads a company only through three fixed functions whose results are counts, dates, and the company's name and country;
 *  - the operator log can be neither changed nor deleted by anyone the application runs as.
 */
afterAll(closeDbs);

const OPERATOR_TABLES = ['operator_account', 'operator_mfa', 'operator_session', 'operator_challenge', 'operator_company', 'operator_action'];
const MARK = `zebra-${randomUUID().slice(0, 8)}`;
let operatorId = '', A = '', B = '';

beforeAll(async () => {
  operatorId = (await operatorDb().query(`INSERT INTO operator_account (email, password_hash) VALUES ($1, 'x') RETURNING id`, [`op-${MARK}@marsa.test`])).rows[0].id;
  A = await makeCompany(`Alpha ${MARK}`); B = await makeCompany(`Bravo ${MARK}`);
  for (const [t, name] of [[A, 'Alpha'], [B, 'Bravo']] as const) {
    await withTenant(appDb(), t, async (tx) => {
      const u1 = await makeUser(tx, 'coordinator'), u2 = await makeUser(tx, 'owner');
      expect(u2).toBeTruthy();
      await makeRfq(tx, { assignee: u1, createdBy: u1 });
      const r2 = await makeRfq(tx, { assignee: u1, createdBy: u1 });
      await tx.query(`UPDATE rfq SET status = 'won' WHERE id = $1`, [r2]);
      await tx.query(`INSERT INTO customer (tenant_id, name, name_norm) VALUES (app_current_tenant(), $1, $2)`, [`Customer ${MARK} ${name}`, `customer ${MARK} ${name}`.toLowerCase()]);
      await tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address) VALUES (app_current_tenant(), $1, 'personal', 'imap', $2)`, [u1, `box-${name}-${MARK}@content.test`.toLowerCase()]);
      await tx.query(`INSERT INTO llm_usage (tenant_id, task, model, status, cost) VALUES (app_current_tenant(), 'x', 'm', 'ok', $1)`, [name === 'Alpha' ? 1.5 : 2.25]);
    });
  }
});

describe('grants', () => {
  it('the operator role can touch the operator tables and the sign-in counters, and no other table at all', async () => {
    const rows = (await ownerDb().query(`SELECT c.relname AS t, has_table_privilege('spot_operator', c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') AS any_priv
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'f') ORDER BY 1`)).rows as Array<{ t: string; any_priv: boolean }>;
    expect(rows.length).toBeGreaterThan(80);
    expect(rows.filter((r) => r.any_priv).map((r) => r.t).sort()).toEqual([...OPERATOR_TABLES, 'rate_hit'].sort());
  });
  it('the operator role has no SELECT on any company content table, and no column-level grant either', async () => {
    for (const t of ['rfq', 'rfq_lane', 'rfq_message', 'customer', 'customer_contact', 'freight_partner', 'partner_quote', 'app_user', 'mailbox', 'audit_entry', 'llm_usage', 'alert', 'company', 'company_setting', 'company_access', 'auth_credential', 'auth_session', 'company_directory'])
      await expect(operatorDb().query(`SELECT * FROM ${t}`), t).rejects.toThrow(/permission denied/);
    expect((await ownerDb().query(`SELECT count(*)::int AS n FROM information_schema.column_privileges WHERE grantee = 'spot_operator' AND table_name NOT IN (${[...OPERATOR_TABLES, 'rate_hit'].map((t) => `'${t}'`).join(', ')})`)).rows[0].n).toBe(0);
  });
  it('the operator role cannot read a company even by setting the company (row-level security is not what keeps it out)', async () => {
    const c = await operatorDb().connect();
    try {
      await c.query('BEGIN'); await c.query(`SELECT set_config('app.tenant_id', $1, true)`, [A]);
      await expect(c.query(`SELECT * FROM rfq`)).rejects.toThrow(/permission denied/);
      await c.query('ROLLBACK');
    } finally { c.release(); }
  });
  it('the company role has no grant on any operator table, and may only read company_access (never write it)', async () => {
    for (const t of OPERATOR_TABLES) {
      expect((await ownerDb().query(`SELECT has_table_privilege('spot_app', $1, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE') AS p`, [t])).rows[0].p, t).toBe(false);
      await expect(appDb().query(`SELECT * FROM ${t}`), t).rejects.toThrow(/permission denied/);
    }
    expect((await ownerDb().query(`SELECT has_table_privilege('spot_app', 'company_access', 'SELECT') AS r, has_table_privilege('spot_app', 'company_access', 'INSERT, UPDATE, DELETE') AS w`)).rows[0]).toEqual({ r: true, w: false });
    await expect(withTenant(appDb(), A, (tx) => tx.query(`UPDATE company_access SET access_end = '2099-01-01'`))).rejects.toThrow(/permission denied/);
  });
  it('the fixed functions run for the operator role only', async () => {
    for (const f of ['operator_health()', 'operator_register_company(uuid, uuid, text, date, date)', 'operator_change_access(uuid, uuid, text, date, date)', 'operator_mark_sample(uuid, uuid)']) {
      const r = (await ownerDb().query(`SELECT has_function_privilege('spot_operator', $1, 'EXECUTE') AS op, has_function_privilege('spot_app', $1, 'EXECUTE') AS app, has_function_privilege('public', $1, 'EXECUTE') AS pub`, [f])).rows[0];
      expect(r, f).toEqual({ op: true, app: false, pub: false });
    }
  });
  it('the operator role is not a superuser and does not bypass row-level security', async () => {
    const r = (await ownerDb().query(`SELECT rolsuper, rolbypassrls, rolcreaterole, rolcreatedb FROM pg_roles WHERE rolname = 'spot_operator'`)).rows[0];
    expect(r).toEqual({ rolsuper: false, rolbypassrls: false, rolcreaterole: false, rolcreatedb: false });
  });
});

describe('the fixed functions return counts, dates and names only', () => {
  it('every column the health function returns is a number, a date, a flag, an id, or the company\'s name, country and the Admin\'s address', async () => {
    const t = (await ownerDb().query(`SELECT pg_get_function_result('operator_health()'::regprocedure) AS r`)).rows[0].r as string;
    const cols = t.replace(/^TABLE\(|\)$/g, '').split(', ').map((c) => c.trim().split(' '));
    const names = cols.map((c) => c[0]);
    const types = Object.fromEntries(cols.map((c) => [c[0], c.slice(1).join(' ')]));
    const TEXT_OK = ['name', 'country', 'admin_email'];
    for (const n of names) {
      const ty = types[n!]!;
      expect(['uuid', 'text', 'date', 'boolean', 'integer', 'timestamp with time zone', 'numeric'], `${n}: ${ty}`).toContain(ty);
      if (ty === 'text') expect(TEXT_OK, n).toContain(n);
    }
    expect(names).toEqual(['company_id', 'name', 'country', 'admin_email', 'access_start', 'access_end', 'suspended', 'users', 'mailboxes_connected', 'rfq_open', 'rfq_paused', 'rfq_won', 'rfq_lost', 'rfq_expired', 'rfq_cancelled', 'last_activity', 'spend_30d', 'spend_total', 'is_sample']);   // round 7.5: the sample flag, the only new column
  });

  it('registering a company lists it with its dates; the figures are the true counts; no content comes back', async () => {
    await operatorDb().query(`SELECT operator_register_company($1, $2, 'admin@alpha.test', '2026-01-01', '2026-12-31')`, [operatorId, A]);
    await operatorDb().query(`SELECT operator_register_company($1, $2, 'admin@bravo.test', '2026-02-01', '2026-11-30')`, [operatorId, B]);
    const rows = (await operatorDb().query(`SELECT * FROM operator_health()`)).rows;
    const a = rows.find((r) => r.company_id === A), b = rows.find((r) => r.company_id === B);
    expect(a).toMatchObject({ name: `Alpha ${MARK}`, country: 'QA', admin_email: 'admin@alpha.test', suspended: false, users: 2, mailboxes_connected: 1, rfq_open: 1, rfq_won: 1, rfq_lost: 0, spend_total: 1.5, spend_30d: 1.5 });
    expect(b).toMatchObject({ name: `Bravo ${MARK}`, users: 2, rfq_open: 1, rfq_won: 1, spend_total: 2.25 });   // each company counts only its own
    expect(String(a.access_start)).toContain('2026');
    const blob = JSON.stringify(rows);
    for (const secret of [`Customer ${MARK}`, 'RFQ-2026-', `content.test`, 'coordinator', 'FCL']) expect(blob, secret).not.toContain(secret);
  });

  it('the operator can end, extend, suspend and lift; every change is one line of the log, made with the change', async () => {
    const run = (c: string, change: string, end: string | null, today = '2026-06-01') => operatorDb().query(`SELECT * FROM operator_change_access($1, $2, $3, $4::date, $5::date)`, [operatorId, c, change, end, today]);
    await run(A, 'suspend', null);
    await expect(run(A, 'suspend', null)).rejects.toThrow(/already suspended/);
    await run(A, 'lift', null);
    await expect(run(A, 'lift', null)).rejects.toThrow(/not suspended/);
    await expect(run(A, 'extend', '2026-12-01')).rejects.toThrow(/after the current end date/);
    await run(A, 'extend', '2027-03-31');
    await run(A, 'end', null);
    await expect(run(A, 'end', null)).rejects.toThrow(/already ended/);
    const period = await withTenant(appDb(), A, async (tx) => (await tx.query(`SELECT to_char(access_end, 'YYYY-MM-DD') AS e, suspended FROM company_access`)).rows[0]);
    expect(period).toEqual({ e: '2026-06-01', suspended: false });
    const log = (await operatorDb().query(`SELECT action, company_name FROM operator_action WHERE company_id = $1 ORDER BY id`, [A])).rows.map((r) => r.action);
    expect(log).toEqual(['company.added', 'access.suspend', 'access.lift', 'access.extend', 'access.end']);
    // B was never touched
    expect((await withTenant(appDb(), B, async (tx) => (await tx.query(`SELECT to_char(access_end, 'YYYY-MM-DD') AS e FROM company_access`)).rows[0])).e).toBe('2026-11-30');
  });
  it('an unknown operator cannot change anything', async () => {
    await expect(operatorDb().query(`SELECT * FROM operator_change_access($1, $2, 'suspend', NULL, '2026-06-01')`, [randomUUID(), B])).rejects.toThrow(/No such operator/);
  });
});

describe('the operator log is append only', () => {
  it('the operator role can add and read, but not change or delete; the app role cannot touch it; even the owner is stopped by the trigger', async () => {
    const id = (await operatorDb().query(`SELECT id FROM operator_action ORDER BY id LIMIT 1`)).rows[0].id;
    await expect(operatorDb().query(`UPDATE operator_action SET action = 'x' WHERE id = $1`, [id])).rejects.toThrow(/permission denied/);
    await expect(operatorDb().query(`DELETE FROM operator_action WHERE id = $1`, [id])).rejects.toThrow(/permission denied/);
    await expect(operatorDb().query(`TRUNCATE operator_action`)).rejects.toThrow(/permission denied/);
    for (const sql of [`SELECT * FROM operator_action`, `INSERT INTO operator_action (operator_id, operator_email, action) VALUES ('${operatorId}', 'x', 'x')`, `UPDATE operator_action SET action = 'x'`, `DELETE FROM operator_action`]) await expect(appDb().query(sql), sql).rejects.toThrow(/permission denied/);
    await expect(ownerDb().query(`UPDATE operator_action SET action = 'x' WHERE id = $1`, [id])).rejects.toThrow(/append-only/);
    await expect(ownerDb().query(`DELETE FROM operator_action WHERE id = $1`, [id])).rejects.toThrow(/append-only/);
    await expect(ownerDb().query(`TRUNCATE operator_action`)).rejects.toThrow(/append-only/);
  });
});
