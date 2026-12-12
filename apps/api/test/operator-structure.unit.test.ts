import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * ROUND 7.1, decision 73: BUILT SO THAT IT CANNOT BE OTHERWISE. No operator route can return a company's content, and the code that serves them cannot reach it.
 * Three walls, each tested:
 *   1. THE DATABASE: the operator's role has no grant on any company table (packages/db/test/operator.db.test.ts reads the grants and the functions' result types);
 *   2. THE FIXED FUNCTIONS: the only code that reads a company for the operator (packages/access/src/operator/fixed.ts) touches only the operator's own tables and three SQL functions;
 *   3. THE ROUTES (this file): the operator's controller and guard import nothing that reads company data, hold no SQL, and pass the app's pool to exactly one call (adding a company, which creates).
 * A new route that needs more has to change this test, in plain view.
 */
const ROOT = resolve(import.meta.dirname, '../../..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
const OP_DIR = 'apps/api/src/modules/operator';
const files = readdirSync(join(ROOT, OP_DIR)).filter((f) => f.endsWith('.ts')).map((f) => `${OP_DIR}/${f}`);
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');

const ALLOWED_IMPORTS = [/^@nestjs\/common$/, /^express$/, /^zod$/, /^node:crypto$/, /^@spot\/access$/, /^\.\.\/\.\.\/common\/(auth\.guard|deps|errors|zod)\.ts$/, /^\.\/operator\.guard\.ts$/];
const importsOf = (src: string): string[] => [...strip(src).matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]!);

describe('the operator\'s routes (controller and guard)', () => {
  it('there are exactly two files, and they import only what is on the allowed list (no @spot/db, no intake, no mail, no company service)', () => {
    expect(files.sort()).toEqual([`${OP_DIR}/operator.controller.ts`, `${OP_DIR}/operator.guard.ts`]);
    for (const f of files) for (const i of importsOf(read(f))) expect(ALLOWED_IMPORTS.some((r) => r.test(i)), `${f} imports ${i}`).toBe(true);
  });
  it('and from @spot/access they take the operator\'s functions only (never createCompany, withTenant, a session or a team function)', () => {
    const OK = new Set(['AuthError', 'operatorActions', 'operatorAddCompany', 'operatorAddSampleCompany', 'operatorBeginSignIn', 'operatorChangeAccess', 'operatorCompanies', 'operatorCompleteMfa', 'operatorConfirmSetup', 'operatorSendAdminLink', 'webOrigin', 'operatorSignOut', 'operatorStartSetup', 'operatorSession', 'sameHash', 'OperatorInputError', 'OperatorSession', 'OperatorSignedIn']);
    for (const f of files) {
      for (const m of strip(read(f)).matchAll(/import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*'@spot\/access'/g)) {
        for (const name of m[1]!.split(',').map((x) => x.replace(/^\s*type\s+/, '').trim()).filter(Boolean)) expect(OK.has(name), `${f} takes ${name} from @spot/access`).toBe(true);
      }
    }
  });
  it('they hold no SQL and open no company transaction', () => {
    for (const f of files) {
      const s = strip(read(f));
      expect(s, f).not.toMatch(/\.query\s*\(/);
      expect(s, f).not.toMatch(/\bwithTenant\b|\bwithoutTenant\b|\bapp\.tenant_id\b/);
      expect(s, f).not.toMatch(/\b(SELECT|INSERT|UPDATE|DELETE)\b\s+\w*\s*(FROM|INTO|SET)\b/i);
    }
  });
  it('the app\'s database pool is passed to exactly three calls: operatorAddCompany and operatorAddSampleCompany (each creates the company and its first invitation, and returns an id and whether the link was emailed) and operatorSendAdminLink (a fresh invitation, emailed, never returned)', () => {
    const s = strip(read(`${OP_DIR}/operator.controller.ts`));
    const uses = [...s.matchAll(/deps\.db\b/g)];
    expect(uses).toHaveLength(3);   // round 7.5 adds "Add a sample company" (the same as adding a company, plus the sample flag and the made-up data); round 7.2 adds the fresh sign-up link for a company's Admin (it makes an invitation and emails it; the link is never returned)
    expect(s).toMatch(/operatorAddCompany\(this\.db\(\),\s*this\.deps\.db,/);
    expect(s).toMatch(/operatorAddSampleCompany\(this\.db\(\),\s*this\.deps\.db,/);
    expect(s).toMatch(/operatorSendAdminLink\(this\.db\(\),\s*this\.deps\.db,/);
    expect(strip(read(`${OP_DIR}/operator.guard.ts`))).not.toMatch(/deps\.db\b/);
  });
  it('every handler answers with what a fixed function returned, an id, a flag, or the operator\'s own address (never a value read from the request into a company)', () => {
    const s = strip(read(`${OP_DIR}/operator.controller.ts`));
    const returns = [...s.matchAll(/return\s+([^;\n]+)/g)].map((m) => m[1]!.trim());
    // each return is one of the known shapes
    for (const r of returns) expect(/^(http\(|await operator(Companies|Actions|AddCompany|AddSampleCompany|StartSetup)\(|this\.start\(res,|\{ (companies|actions|ok|step|operator)\b|\{ ok: true \}|this\.change\(|await this\.change|\{ step: |s\.kind|new Coded|clientIp|t;|this\.deps\.operatorDb|\{ step: 'signed_in')/.test(r) || /^\{ ok: true \}$/.test(r) || r.startsWith('{ step:') || r.startsWith('http(') || r === 't' || r === 'this.deps.operatorDb' || r.startsWith('clientIp(') || r.startsWith('{ operator:'), r).toBe(true);
  });
  it('only app.module.ts registers the operator controller, and only when the operator\'s connection exists; no company controller imports the operator module', () => {
    const src = 'apps/api/src';
    const walk = (d: string): string[] => readdirSync(join(ROOT, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${d}/${e.name}`) : e.name.endsWith('.ts') ? [`${d}/${e.name}`] : []));
    const users = walk(src).filter((f) => !f.startsWith(OP_DIR) && /modules\/operator/.test(read(f)));
    expect(users).toEqual([`${src}/app.module.ts`]);
    expect(read(`${src}/app.module.ts`)).toMatch(/deps\.operatorDb \? \[OperatorController\] : \[\]/);
    expect(read(`${src}/app.module.ts`)).not.toMatch(/CONTROLLERS = \[[^\]]*OperatorController/);
  });
});

describe('the fixed functions (packages/access/src/operator)', () => {
  const FIXED = 'packages/access/src/operator/fixed.ts';
  const sqlOf = (src: string): string[] => [...strip(src).matchAll(/`([^`]*(?:SELECT|INSERT|UPDATE|DELETE)[^`]*)`/g)].map((m) => m[1]!);
  const OPERATOR_OBJECTS = /^(operator_[a-z_]+|rate_hit)$/;

  it('fixed.ts: every SQL statement reads only the operator\'s own tables and the three fixed SQL functions', () => {
    const stmts = sqlOf(read(FIXED));
    expect(stmts.length).toBeGreaterThanOrEqual(5);
    expect(stmts.filter((q) => /auth_token/.test(q))).toHaveLength(2);   // only the revoke of a failed company's invitation (a failed registration, and a failed sample company: round 7.5)
    for (const q of stmts) {
      for (const m of q.matchAll(/\b(?:FROM|JOIN|INTO|UPDATE)\s+([a-z_][a-z0-9_]*)/gi)) expect(m[1]!.toLowerCase() === 'set' || OPERATOR_OBJECTS.test(m[1]!.toLowerCase()) || m[1]!.toLowerCase() === 'auth_token', `${m[1]} in: ${q}`).toBe(true);
      for (const m of q.matchAll(/SELECT\s+(?:\*\s+FROM\s+)?([a-z_][a-z0-9_]*)\s*\(/gi)) expect(['operator_health', 'operator_register_company', 'operator_change_access', 'operator_mark_sample'], q).toContain(m[1]!.toLowerCase());
    }
    // the one company transaction in this file revokes the Admin invitation of a company whose registration failed (it leaves nothing usable); nothing here reads a company
    expect((strip(read(FIXED)).match(/\bwithTenant\(/g) ?? []).length).toBe(3);   // the revoke of a failed company's invitation, the same for a failed sample company (round 7.5), and the fresh Admin invitation (round 7.2)
    expect(strip(read(FIXED))).not.toMatch(/\bwithoutTenant\b|app\.tenant_id/);
  });
  it('fixed.ts: the only company code it calls is createCompany, with the app\'s pool, when adding a company', () => {
    const imports = importsOf(read(FIXED));
    expect(imports.sort()).toEqual(['../access-period.ts', '../account-mail.ts', '../auth.ts', '../company.ts', './db.ts', '@spot/db', '@spot/kernel'].sort());
    const calls = [...strip(read(FIXED)).matchAll(/\b(createCompany|createInvite|acceptInvite|sessionUser|beginSignIn)\s*\(/g)].map((m) => m[1]);
    expect(calls).toEqual(['createCompany', 'createInvite', 'createInvite']);   // (round 7.5: the same link for a sample company is made with the Owner role, an Admin sees no RFQ)
      // createInvite: only the fresh sign-up link for the registered Admin address (round 7.2)
  });
  it('account.ts: the operator\'s sign-in touches only the operator\'s tables and the sign-in counters, never a company\'s', () => {
    for (const f of ['packages/access/src/operator/account.ts']) {
      for (const q of sqlOf(read(f))) for (const m of q.matchAll(/\b(?:FROM|JOIN|INTO|UPDATE)\s+([a-z_][a-z0-9_]*)/gi)) expect(m[1]!.toLowerCase() === 'set' || OPERATOR_OBJECTS.test(m[1]!.toLowerCase()), `${m[1]} in: ${q}`).toBe(true);
      expect(strip(read(f))).not.toMatch(/\bwithTenant\b|\bwithoutTenant\b/);
    }
  });
  it('the operator folder holds nothing else, and the operator\'s connection type cannot be the app\'s pool', () => {
    expect(readdirSync(join(ROOT, 'packages/access/src/operator')).sort()).toEqual(['account.ts', 'db.ts', 'fixed.ts', 'index.ts']);
    expect(read('packages/access/src/operator/db.ts')).toMatch(/__operatorRole: true/);
  });
});

describe('the SQL functions\' own definitions (migration 0076)', () => {
  const sql = read('packages/db/migrations/0076_operator_console.sql');
  it('all three are SECURITY DEFINER with a fixed search path, refused to everyone but spot_operator', () => {
    for (const f of ['operator_health', 'operator_register_company', 'operator_change_access']) {
      const def = sql.match(new RegExp(`CREATE FUNCTION ${f}\\([\\s\\S]*?\\$\\$;?`))?.[0] ?? '';
      expect(def, f).toMatch(/SECURITY DEFINER SET search_path = public, pg_temp/);
    }
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION operator_health\(\)[\s\S]*FROM PUBLIC, spot_app;/);
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION operator_health\(\)[\s\S]*TO spot_operator;/);
  });
  it('the migration grants the operator\'s role no company table (every GRANT ... TO spot_operator names operator tables or rate_hit only)', () => {
    for (const m of strip(sql).matchAll(/GRANT\s+([^;]*?)\s+ON\s+(?:SEQUENCE\s+)?([^;]*?)\s+TO\s+spot_operator/gi)) {
      if (/^(SCHEMA|FUNCTION)\b/i.test(m[2]!)) continue;
      for (const t of m[2]!.split(',').map((x) => x.trim())) expect(/^(operator_[a-z_]+|rate_hit|operator_action_id_seq)$/.test(t), t).toBe(true);
    }
  });
});
