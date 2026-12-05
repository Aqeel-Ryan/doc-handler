import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptInvite, createCompany, inviteInfo, signIn, sessionUser } from '../src/index.ts';
import { createPool, withTenant, type Db } from '@spot/db';
import { connect, newCompany, newUser, outcome, PASSWORD, uniqueEmail } from './helpers.ts';

let db: Db;
beforeAll(() => { db = connect(); });
afterAll(async () => { await db.end(); });

describe('createCompany', () => {
  it('makes the company, its settings, its branding and an Admin invite, and audits it', async () => {
    const email = uniqueEmail('founder');
    const c = await createCompany(db, { name: ' ABC Freight ', country: 'qa', adminEmail: email.toUpperCase(), adminName: 'A Founder' }, 'system:cli');
    expect(c.tenantId).toMatch(/^[0-9a-f-]{36}$/);
    expect(c.inviteExpiresAt.getTime()).toBeGreaterThan(Date.now() + 6 * 86_400_000);
    await withTenant(db, c.tenantId, async (tx) => {
      expect((await tx.query(`SELECT id, tenant_id, name, country FROM company`)).rows).toEqual([{ id: c.tenantId, tenant_id: c.tenantId, name: 'ABC Freight', country: 'QA' }]);
      expect((await tx.query(`SELECT managers_enabled, mfa_required, aqeel_enabled, approval_markup_policy, partner_protection_enabled FROM company_setting`)).rows).toEqual([{ managers_enabled: false, mfa_required: false, aqeel_enabled: true, approval_markup_policy: 'none', partner_protection_enabled: false }]);
      expect((await tx.query(`SELECT count(*)::int AS n FROM company_branding`)).rows[0].n).toBe(1);
      expect((await tx.query(`SELECT count(*)::int AS n FROM app_user`)).rows[0].n).toBe(0);
      const a = (await tx.query(`SELECT actor, data FROM audit_entry WHERE action = 'company.created'`)).rows[0];
      expect(a.actor).toBe('system:cli');
      expect(a.data).toMatchObject({ name: 'ABC Freight', country: 'QA', admin_email: email, admin_name: 'A Founder' });
    });
    expect((await db.query(`SELECT 1 FROM company_directory WHERE tenant_id = $1`, [c.tenantId])).rowCount).toBe(1);
    expect(await inviteInfo(db, c.inviteToken)).toMatchObject({ email, role: 'admin', tenantId: c.tenantId, companyName: 'ABC Freight' });
    const s = await acceptInvite(db, c.inviteToken, 'A Founder', PASSWORD);
    expect(await sessionUser(db, s.sessionToken)).toMatchObject({ role: 'admin', email, displayName: 'A Founder', tenantId: c.tenantId });
    expect(await outcome(signIn(db, email, PASSWORD, { ip: '10.0.0.5' }))).toBe('ok');
  });
  it('refuses bad input and an email that already has an account; a failed creation leaves no company', async () => {
    const { owner } = await newCompany(db, 'Taken Co');
    const bad = (c: Partial<Parameters<typeof createCompany>[1]>) => outcome(createCompany(db, { name: 'X', country: 'QA', adminEmail: uniqueEmail(), ...c }, 'system:cli'));
    expect(await bad({ name: '   ' })).toBe('invalid');
    expect(await bad({ country: 'QAT' })).toBe('invalid');
    expect(await bad({ adminEmail: 'nope' })).toBe('invalid');
    expect(await bad({ adminEmail: owner.email })).toBe('exists');
    const before = Number((await db.query(`SELECT count(*) AS n FROM company_directory`)).rows[0].n);
    expect(await bad({ adminEmail: owner.email })).toBe('exists');
    expect(Number((await db.query(`SELECT count(*) AS n FROM company_directory`)).rows[0].n)).toBe(before);
  });
});

describe('one company cannot see or write another', () => {
  let A: { tenantId: string; owner: { id: string; email: string } }, B: typeof A, bCoordinator: { id: string; email: string };
  beforeAll(async () => {
    A = await newCompany(db, 'Company A');
    B = await newCompany(db, 'Company B');
    bCoordinator = await newUser(db, B.tenantId, 'coordinator');
  });

  it('with app.tenant_id set to A, B\'s people, company, settings and invites are invisible', async () => {
    await withTenant(db, A.tenantId, async (tx) => {
      expect((await tx.query(`SELECT id FROM app_user WHERE tenant_id = $1`, [B.tenantId])).rowCount).toBe(0);
      expect((await tx.query(`SELECT id FROM app_user WHERE id = $1`, [bCoordinator.id])).rowCount).toBe(0);
      expect((await tx.query(`SELECT id FROM company WHERE id = $1`, [B.tenantId])).rowCount).toBe(0);
      expect((await tx.query(`SELECT tenant_id FROM company_setting WHERE tenant_id = $1`, [B.tenantId])).rowCount).toBe(0);
      const mine = (await tx.query(`SELECT DISTINCT tenant_id FROM app_user`)).rows.map((r) => r.tenant_id);
      expect(mine).toEqual([A.tenantId]);
      expect((await tx.query(`SELECT 1 FROM audit_entry WHERE tenant_id = $1`, [B.tenantId])).rowCount).toBe(0);
    });
  });
  it('inserting a person, a setting or a company row with B\'s tenant_id is refused', async () => {
    const insertUser = () => withTenant(db, A.tenantId, (tx) => tx.query(
      `INSERT INTO app_user (tenant_id, email, display_name, role) VALUES ($1, $2, 'Intruder', 'coordinator')`, [B.tenantId, uniqueEmail('intruder')]));
    await expect(insertUser()).rejects.toThrow(/row-level security/);
    await expect(withTenant(db, A.tenantId, (tx) => tx.query(`INSERT INTO company (id, name) VALUES ($1, 'Fake')`, [B.tenantId]))).rejects.toThrow();
    await expect(withTenant(db, A.tenantId, (tx) => tx.query(`INSERT INTO user_mfa (user_id, tenant_id, secret_ciphertext) VALUES ($1, $2, 'x')`, [bCoordinator.id, B.tenantId]))).rejects.toThrow(/row-level security/);
  });
  it('A cannot update or delete B\'s rows (zero rows touched)', async () => {
    await withTenant(db, A.tenantId, async (tx) => {
      expect((await tx.query(`UPDATE app_user SET display_name = 'Hacked' WHERE id = $1`, [bCoordinator.id])).rowCount).toBe(0);
      expect((await tx.query(`DELETE FROM app_user WHERE id = $1`, [bCoordinator.id])).rowCount).toBe(0);
    });
    const name = await withTenant(db, B.tenantId, async (tx) => (await tx.query(`SELECT display_name FROM app_user WHERE id = $1`, [bCoordinator.id])).rows[0].display_name);
    expect(name).toBe('Test coordinator');
  });
  it('with no company set, a query sees nothing and an insert is refused (fails closed)', async () => {
    expect((await db.query(`SELECT id FROM app_user`)).rowCount).toBe(0);
    await expect(db.query(`INSERT INTO app_user (tenant_id, email, display_name, role) VALUES ($1, $2, 'Nobody', 'owner')`, [A.tenantId, uniqueEmail('x')])).rejects.toThrow(/row-level security/);
  });
  it('the invite of a new company is for that company, and a person of A signs in to A', async () => {
    const info = await inviteInfo(db, (await createCompany(db, { name: 'Company C', country: 'AE', adminEmail: uniqueEmail('c') }, 'system:test')).inviteToken);
    expect(info.tenantId).not.toBe(A.tenantId);
    const s = await signIn(db, A.owner.email, PASSWORD, { ip: '10.0.0.6' });
    expect((await sessionUser(db, s.sessionToken))?.tenantId).toBe(A.tenantId);
  });
});


describe('a new company starts with the starter place aliases', () => {
  it('adds the starter set where the table holds the place, marks it "starter", and the rest of the set is skipped, never invented', async () => {
    const own = createPool(process.env.DATABASE_OWNER_URL);
    // the test database holds only a few UN/LOCODE rows: add two of the starter places for this test (owner role; shared reference data), and remove them again below
    await own.query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ('OMSOH','OM','Sohar','1-------','test'), ('SAJUB','SA','Jubail','1-------','test') ON CONFLICT DO NOTHING`);
    const c = await createCompany(db, { name: 'Starter Co', country: 'QA', adminEmail: uniqueEmail('starter') }, 'system:test');
    const rows = await withTenant(db, c.tenantId, async (tx) => (await tx.query(`SELECT alias_norm, locode, source FROM company_port_alias ORDER BY alias_norm`)).rows);
    await withTenant(db, c.tenantId, (tx) => tx.query(`DELETE FROM company_port_alias`));
    await own.query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code IN ('OMSOH','SAJUB')`);
    await own.end();
    const byKey = new Map(rows.map((r) => [r.alias_norm as string, r]));
    expect(byKey.get('sohar port')).toMatchObject({ locode: 'OMSOH', source: 'starter' });
    expect(byKey.get('jubail port')).toMatchObject({ locode: 'SAJUB', source: 'starter' });
    expect(byKey.get('jubail commercial port')).toMatchObject({ locode: 'SAJUB', source: 'starter' });
    expect(byKey.has('doha port')).toBe(false);   // stays a question
    expect(rows.every((r) => r.source === 'starter')).toBe(true);
    expect(rows.length).toBeLessThan(10);         // only the places that exist in this small table
  });
});
