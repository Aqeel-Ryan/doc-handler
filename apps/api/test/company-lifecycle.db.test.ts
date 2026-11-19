import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CapturingMailer, createOperator } from '@marsa/access';
import { createPool, purgeTenantData, withTenant, type Db } from '@marsa/db';
import { MemoryObjectStore } from '@marsa/platform';
import { setSystemMailer } from '../src/common/system-mailer.ts';
import { Client, PASSWORD, setupDb, startApi, testDeps } from './helpers.ts';

/** Leaving a company, an Owner closing it, and the platform operator (the app owner), through the real routes. */

let db: Db;
let api: Awaited<ReturnType<typeof startApi>>;
const OP_EMAIL = `op.${randomUUID().slice(0, 8)}@marsa-platform.test`;
const OP_PASSWORD = 'operator password 123';

beforeAll(async () => {
  process.env.REGISTER_LIMIT_PER_HOUR = '1000';
  db = await setupDb();
  api = await startApi(testDeps(db));
  setSystemMailer(mailer);
  await createOperator(db, OP_EMAIL, 'The Operator', OP_PASSWORD);
});
afterAll(async () => { await api.close(); await db.end(); });

const uniq = () => Math.random().toString(36).slice(2, 10);
const mailer = new CapturingMailer();
/** The person follows the link in their confirmation email (a new account cannot sign in again before that). */
async function confirmEmail(email: string) {
  const link = mailer.lastLink(email);
  expect(link, `a confirmation email to ${email}`).toBeTruthy();
  expect((await new Client(api.base).post(`/auth/verify-email/${link!.split('/').pop()}`)).status).toBe(200);
}

async function company(name = 'Lifecycle Freight') {
  const email = `owner.${uniq()}@life.test`;
  const owner = new Client(api.base);
  expect((await owner.post('/auth/register', { company_name: name, country: 'QA', owner_name: 'First Owner', email, password: PASSWORD })).status).toBe(200);
  const tenantId = (await owner.get('/me')).body.tenant.id as string;
  await confirmEmail(email);
  return { owner, ownerEmail: email, tenantId, name };
}

async function addPerson(owner: Client, role: 'owner' | 'staff', department?: string) {
  const email = `p.${uniq()}@life.test`;
  const dept = (await owner.get('/company/departments')).body.departments[0].id as string;
  const inv = await owner.post('/team/invites', { email, role, ...(role === 'staff' ? { department_id: dept } : {}) });
  expect(inv.status, JSON.stringify(inv.body)).toBe(201);
  const c = new Client(api.base);
  expect((await c.post(`/auth/invite/${inv.body.token}`, { display_name: `${role} ${department ?? ''}`.trim(), password: PASSWORD })).status).toBe(200);
  await confirmEmail(email);
  return { c, email, id: (await c.get('/me')).body.user.id as string };
}

const signIn = (email: string, password = PASSWORD) => new Client(api.base).post('/auth/sign-in', { email, password });

async function operator() {
  const c = new Client(api.base);
  const r = await c.post('/operator/sign-in', { email: OP_EMAIL, password: OP_PASSWORD });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  const csrf = c.cookies.get('marsa_operator_csrf')!;
  const post = (path: string, body: unknown = {}) => c.post(path, body, { 'x-csrf-token': csrf });
  return { c, post, csrf };
}

describe('a person leaves the company', () => {
  it('asks for the password, deactivates the account, signs them out everywhere, and the history stays', async () => {
    const { owner } = await company();
    const p = await addPerson(owner, 'staff');
    expect((await p.c.post('/account/leave', { password: 'not it' })).status).toBe(400);
    expect((await p.c.get('/me')).status).toBe(200); // a wrong password changes nothing
    expect((await p.c.post('/account/leave', { password: PASSWORD })).status).toBe(200);
    expect((await p.c.get('/me')).status).toBe(401);
    expect((await signIn(p.email)).status).toBe(400); // cannot sign in any more
    const row = (await owner.get('/team')).body.users.find((u: { id: string }) => u.id === p.id);
    expect(row).toMatchObject({ status: 'deactivated' });
    // The Owner can bring them back, which clears the reason.
    expect((await owner.req('PATCH', `/team/users/${p.id}`, { status: 'active' })).status).toBe(200);
    expect((await signIn(p.email)).status).toBe(200);
  });

  it('an Owner who is not the last one may leave; the only Owner may not, and is told what to do', async () => {
    const { owner } = await company();
    const second = await addPerson(owner, 'owner');
    expect((await owner.post('/account/leave', { password: PASSWORD })).status).toBe(200); // the first Owner goes; the second remains
    expect((await second.c.get('/me')).status).toBe(200);
    const r = await second.c.post('/account/leave', { password: PASSWORD });
    expect(r.status).toBe(403);
    expect(r.body.message).toMatch(/only Owner.*close the company/i);
    expect((await second.c.get('/me')).status).toBe(200);
  });
});

describe('an Owner closes the company', () => {
  it('needs the exact company name and the password, and an Owner', async () => {
    const { owner, name } = await company('Closing Freight');
    const staff = await addPerson(owner, 'staff');
    expect((await owner.post('/company/close', { company_name: 'Wrong name', password: PASSWORD })).status).toBe(400);
    expect((await owner.post('/company/close', { company_name: name, password: 'nope' })).status).toBe(400);
    expect((await staff.c.post('/company/close', { company_name: name, password: PASSWORD })).status).toBe(403);
    expect((await owner.get('/me')).status).toBe(200);
  });

  it('deactivates everyone, ends every session, blocks sign-in and invites and service logins, and starts the retention clock', async () => {
    const { owner, ownerEmail, tenantId, name } = await company('Gone Freight');
    const staff = await addPerson(owner, 'staff');
    const invite = (await owner.post('/team/invites', { email: `later.${uniq()}@life.test`, role: 'staff', department_id: (await owner.get('/company/departments')).body.departments[0].id })).body.token;
    const r = await owner.post('/company/close', { company_name: ` ${name.toUpperCase()} `, password: PASSWORD, reason: 'We merged with another firm' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.retention_days).toBe(30);
    expect(new Date(r.body.purge_after).getTime()).toBeGreaterThan(Date.now() + 29 * 86_400_000);
    expect((await owner.get('/me')).status).toBe(401);
    expect((await staff.c.get('/me')).status).toBe(401);
    for (const email of [ownerEmail, staff.email]) {
      const s = await signIn(email);
      expect(s.status).toBe(403);
      expect(s.body.message).toMatch(/closed/);
    }
    expect((await new Client(api.base).get(`/auth/invite/${invite}`)).status).toBe(404);
    const dir = (await db.query(`SELECT status, status_reason, purge_after FROM tenant_directory WHERE tenant_id = $1`, [tenantId])).rows[0];
    expect(dir).toMatchObject({ status: 'closed', status_reason: 'We merged with another firm' });
    const audit = await withTenant(db, tenantId, async (tx) => (await tx.query(`SELECT action FROM audit_entry WHERE action = 'company.closed'`)).rows);
    expect(audit).toHaveLength(1);
    // Data is kept: the people are still there, deactivated because the company closed.
    const kept = await withTenant(db, tenantId, async (tx) => (await tx.query(`SELECT status, deactivated_reason FROM app_user`)).rows);
    expect(kept.every((u) => u.status === 'deactivated' && u.deactivated_reason === 'company_closed')).toBe(true);
  });
});

describe('the platform operator', () => {
  it('has its own sign-in; a company session is not an operator session, and changes need the CSRF token', async () => {
    const { owner } = await company();
    expect((await owner.get('/operator/companies')).status).toBe(401); // a company Owner is not the operator
    expect((await new Client(api.base).post('/operator/sign-in', { email: OP_EMAIL, password: 'wrong wrong wrong' })).status).toBe(400);
    const op = await operator();
    expect((await op.c.get('/operator/me')).body).toMatchObject({ email: OP_EMAIL, display_name: 'The Operator' });
    const list = (await op.c.get('/operator/companies')).body as Array<{ id: string; name: string; status: string; owners: unknown[] }>;
    expect(list.length).toBeGreaterThan(0);
    const { tenantId } = await company('Visible Freight');
    const mine = (await op.c.get('/operator/companies')).body.find((c: { id: string }) => c.id === tenantId);
    expect(mine).toMatchObject({ name: 'Visible Freight', status: 'active' });
    expect(mine.owners).toHaveLength(1);
    expect((await op.c.post(`/operator/companies/${tenantId}/suspend`, { reason: 'no token' }, { 'x-csrf-token': 'wrong' })).status).toBe(403);
    expect((await op.c.get(`/operator/companies/${tenantId}`)).body.users).toHaveLength(1);
    // An operator session is not a company session.
    expect((await op.c.get('/me')).status).toBe(401);
    await op.post('/operator/sign-out');
    expect((await op.c.get('/operator/companies')).status).toBe(401);
  });

  it('removes a company’s Owner, even the last one, with a reason that lands in both audit trails; the company can still see who did it', async () => {
    const { owner, ownerEmail, tenantId } = await company('Owner Removal Freight');
    const op = await operator();
    const ownerId = (await owner.get('/me')).body.user.id as string;
    expect((await op.post(`/operator/companies/${tenantId}/users/${ownerId}/deactivate`, { reason: '' })).status).toBe(400);
    expect((await op.post(`/operator/companies/${tenantId}/users/${ownerId}/deactivate`, { reason: 'Fraud reported by the bank' })).status).toBe(200);
    expect((await owner.get('/me')).status).toBe(401);
    expect((await signIn(ownerEmail)).status).toBe(400);
    const own = await withTenant(db, tenantId, async (tx) => (await tx.query(`SELECT actor, data FROM audit_entry WHERE action = 'user.deactivated_by_operator'`)).rows[0]);
    expect(own.actor).toMatch(/^operator:/);
    expect(own.data.reason).toBe('Fraud reported by the bank');
    const plat = (await db.query(`SELECT action, data FROM platform_audit WHERE tenant_id = $1 AND action = 'user.deactivated'`, [tenantId])).rows[0];
    expect(plat.data).toMatchObject({ user_id: ownerId, reason: 'Fraud reported by the bank' });
    // And back.
    expect((await op.post(`/operator/companies/${tenantId}/users/${ownerId}/reactivate`, { reason: 'Cleared' })).status).toBe(200);
    expect((await signIn(ownerEmail)).status).toBe(200);
  });

  it('suspends, closes and reopens a company; reopening restores the people the closure deactivated but not those who had left', async () => {
    const { owner, ownerEmail, tenantId } = await company('Reopen Freight');
    const stayer = await addPerson(owner, 'staff');
    const leaver = await addPerson(owner, 'staff');
    await leaver.c.post('/account/leave', { password: PASSWORD });
    const op = await operator();

    expect((await op.post(`/operator/companies/${tenantId}/suspend`, { reason: 'Unpaid invoice' })).status).toBe(200);
    expect((await owner.get('/me')).status).toBe(401);
    const s = await signIn(ownerEmail);
    expect(s.status).toBe(403);
    expect(s.body.message).toMatch(/suspended/);
    expect((await op.post(`/operator/companies/${tenantId}/suspend`, { reason: 'again' })).status).toBe(400); // already suspended

    expect((await op.post(`/operator/companies/${tenantId}/reopen`, { reason: 'Paid' })).status).toBe(200);
    expect((await signIn(ownerEmail)).status).toBe(200);

    expect((await op.post(`/operator/companies/${tenantId}/close`, { reason: 'Asked to close by phone' })).status).toBe(200);
    expect((await signIn(stayer.email)).status).toBe(403);
    expect((await op.c.get(`/operator/companies/${tenantId}`)).body.company).toMatchObject({ status: 'closed' });
    expect((await op.post(`/operator/companies/${tenantId}/reopen`, { reason: 'Changed their mind' })).status).toBe(200);
    expect((await signIn(ownerEmail)).status).toBe(200);
    expect((await signIn(stayer.email)).status).toBe(200);
    expect((await signIn(leaver.email)).status).toBe(400); // they left on their own; closing and reopening does not undo that
    const trail = (await op.c.get(`/operator/companies/${tenantId}`)).body.trail.map((t: { action: string }) => t.action);
    expect(trail).toEqual(expect.arrayContaining(['company.suspend', 'company.reopen', 'company.close']));
  });

  it('cannot reopen a company whose data has been purged', async () => {
    const { tenantId } = await company('Purged Freight');
    await db.query(`UPDATE tenant_directory SET status = 'purged', purged_at = now() WHERE tenant_id = $1`, [tenantId]);
    const op = await operator();
    const r = await op.post(`/operator/companies/${tenantId}/reopen`, { reason: 'please' });
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/deleted/);
  });
});

describe('the retention purge', () => {
  it('deletes a closed company’s data but keeps its audit trail and a blanked record; the emails can be used again; only closed companies', async () => {
    const owner = new Client(api.base);
    const email = `purge.${uniq()}@life.test`;
    await owner.post('/auth/register', { company_name: 'Purge Me Freight', country: 'QA', owner_name: 'Doomed', email, password: PASSWORD });
    const tenantId = (await owner.get('/me')).body.tenant.id as string;
    const dept = (await owner.get('/company/departments')).body.departments[0].id as string;
    const staff = await addPerson(owner, 'staff');
    await owner.post('/team/invites', { email: `pending.${uniq()}@life.test`, role: 'staff', department_id: dept });
    // A partner's reply with its rate sheet kept in object storage: it must go with the company.
    await owner.post('/partners/import', { csv: `partner,email,origin_country,destination_country\nPurge Partner,rates@purge${uniq()}.example,KR,QA\n` });
    const jid = (await owner.post('/jobs', { customer_name: 'B', customer_email: 'b@b.co', direction: 'import', mode: 'LCL', origin_country: 'KR', destination_country: 'QA' })).body.id as string;
    const store = new MemoryObjectStore();
    const key = `partner-replies/${tenantId}/sheet`;
    await store.put(key, new Uint8Array([1, 2, 3]));
    await withTenant(db, tenantId, async (tx) => {
      const pid = (await tx.query(`SELECT id FROM freight_partner LIMIT 1`)).rows[0].id;
      const rid = (await tx.query(`INSERT INTO partner_reply (tenant_id, job_id, partner_id, mail_hash, body, outcome) VALUES (app_current_tenant(), $1, $2, $3, 'USD 55/cbm', 'unread') RETURNING id`, [jid, pid, 'a'.repeat(64)])).rows[0].id;
      await tx.query(`INSERT INTO partner_reply_attachment (tenant_id, reply_id, job_id, filename, mime_type, size_bytes, sha256, object_key, scan) VALUES (app_current_tenant(), $1, $2, 'rates.pdf', 'application/pdf', 3, $3, $4, 'clean')`, [rid, jid, 'b'.repeat(64), key]);
    });
    const pool = createPool(process.env.DATABASE_OWNER_URL);
    try {
      await expect(purgeTenantData(pool, tenantId)).rejects.toThrow(/not closed/); // an active company is never purged
      await owner.post('/company/close', { company_name: 'Purge Me Freight', password: PASSWORD });
      const dry = await purgeTenantData(pool, tenantId, { dryRun: true });
      expect(dry.app_user).toBe(2);
      for (const t of ['partner_reply', 'late_request', 'user_alert']) expect(dry, `${t} is reached by the purge`).toHaveProperty(t); // partner mail and late-change text go with the company
      expect((await db.query(`SELECT status FROM tenant_directory WHERE tenant_id = $1`, [tenantId])).rows[0].status).toBe('closed'); // a dry run changes nothing
      expect(dry).toMatchObject({ partner_reply: 1, partner_reply_attachment: 1, object_storage_files: 1 });
      expect(store.objects.has(key)).toBe(true); // a dry run deletes no file either
      await expect(purgeTenantData(pool, tenantId)).rejects.toThrow(/needs the object store/); // never leaves the files behind silently
      expect((await db.query(`SELECT status FROM tenant_directory WHERE tenant_id = $1`, [tenantId])).rows[0].status).toBe('closed'); // refused: nothing was deleted
      const done = await purgeTenantData(pool, tenantId, { purgeObject: (k) => store.purge(k) });
      expect(done).toMatchObject({ app_user: 2, company_department: expect.any(Number), partner_reply: 1, partner_reply_attachment: 1, object_storage_files: 1 });
      expect(store.objects.has(key)).toBe(false); // the partner's file is gone with the company
      const dir = (await db.query(`SELECT status, name, purged_at FROM tenant_directory WHERE tenant_id = $1`, [tenantId])).rows[0];
      expect(dir).toMatchObject({ status: 'purged', name: expect.stringMatching(/^Closed company /) });
      expect(dir.purged_at).toBeTruthy();
      const left = await withTenant(db, tenantId, async (tx) => ({
        users: (await tx.query(`SELECT count(*)::int AS n FROM app_user`)).rows[0].n,
        audit: (await tx.query(`SELECT action FROM audit_entry WHERE action IN ('company.registered', 'company.closed', 'company.purged')`)).rows.map((r) => r.action).sort(),
      }));
      expect(left.users).toBe(0);
      expect(left.audit).toEqual(['company.closed', 'company.purged', 'company.registered']); // the audit trail survives
      expect((await signIn(email)).status).toBe(400); // the account is gone, not merely locked
      // The same address can start again.
      expect((await new Client(api.base).post('/auth/register', { company_name: 'Phoenix Freight', country: 'QA', owner_name: 'Doomed', email, password: PASSWORD })).status).toBe(200);
      expect((await signIn(staff.email)).status).toBe(400);
    } finally {
      await pool.end();
    }
  });
});
