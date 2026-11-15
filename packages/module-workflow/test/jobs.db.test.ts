import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createUser, registerCompany, type Department, type Role } from '@marsa/access';
import { createPool, withTenant, type Db } from '@marsa/db';
import { loadEnv } from '@marsa/db/env';
import { migrate } from '../../db/src/migrate.ts';
import { seedReferenceTables } from '../../../tools/scripts/seed.ts';
import { createJob, getJob, handOff, listJobs, queueCounts, setStage, WorkflowError, type Actor } from '../src/index.ts';

loadEnv();
let db: Db;
let A: string;
let B: string;

const actor = (role: Role, department: Department | null, id: string = randomUUID()): Actor => ({ label: `user:${id}`, userId: id, role, functions: department === "operations" ? ["documentation", "operations"] : department ? [department] : [] });
const tx = <T>(tenant: string, fn: Parameters<typeof withTenant<T>>[2]) => withTenant(db, tenant, fn);

async function tenantOf(email: string): Promise<string> {
  const s = await registerCompany(db, { companyName: `Forwarder ${email.slice(0, 6)}`, country: 'QA', ownerName: 'Owner', email, password: 'a-long-password-1' });
  return s.tenantId;
}

let sales: Actor, ops: Actor, accounts: Actor, owner: Actor, other: Actor;

beforeAll(async () => {
  await migrate();
  await seedReferenceTables();
  db = createPool();
  A = await tenantOf(`${randomUUID()}@a.test`);
  B = await tenantOf(`${randomUUID()}@b.test`);
  // Real people, so the job's assignee foreign key is satisfied.
  const mk = async (role: Role, department: Department | null) => {
    const id = await tx(A, (t) => createUser(t, { email: `${randomUUID()}@a.test`, displayName: `${role} ${department}`, role, department, password: 'a-long-password-1' }, 'test'));
    return actor(role, department, id);
  };
  sales = await mk('staff', 'sales');
  ops = await mk('staff', 'operations');
  accounts = await mk('staff', 'accounts');
  owner = await mk('manager', null);
  other = actor('owner', null);
});
afterAll(async () => db.end());

const enquiry = { customer_name: 'Argus Middle East', direction: 'import' as const, mode: 'LCL' as const, origin_country: 'KR', destination_country: 'QA', commodity: 'Auto parts' };

describe('registration', () => {
  it('a company registers itself and gets an Owner, a sandbox on, no one else’s data', async () => {
    const r = await tx(A, async (t) => ({
      users: (await t.query(`SELECT role, department FROM app_user`)).rows,
      sandbox: (await t.query(`SELECT sandbox_mode FROM company_setting`)).rows[0]?.sandbox_mode,
    }));
    expect(r.users.filter((u) => u.role === 'owner')).toHaveLength(1);
    expect(r.sandbox).toBe(true);
    const bUsers = await tx(B, async (t) => (await t.query(`SELECT count(*)::int AS n FROM app_user`)).rows[0].n);
    expect(bUsers).toBe(1);
  });

  it('refuses a second company on the same email, and a team member without a department', async () => {
    const email = `${randomUUID()}@c.test`;
    await tenantOf(email);
    await expect(tenantOf(email)).rejects.toThrow(/already uses/);
    await expect(tx(A, (t) => createUser(t, { email: `${randomUUID()}@a.test`, displayName: 'No dept', role: 'staff', password: 'a-long-password-1' }, 'test'))).rejects.toThrow(/department/i);
  });
});

describe('each department sees only its own workflow', () => {
  let jobId: string;

  it('Sales creates a job; Operations and Accounts cannot see or open it', async () => {
    const job = await tx(A, (t) => createJob(t, sales, enquiry));
    jobId = job.id;
    expect(job.reference).toMatch(/^JOB-\d{4}-0001$|^JOB-\d{4}-\d{4}$/);
    expect(job.current_department).toBe('sales');
    expect((await tx(A, (t) => listJobs(t, sales))).map((j) => j.id)).toContain(jobId);
    for (const who of [ops, accounts]) {
      expect(await tx(A, (t) => listJobs(t, who))).toEqual([]);
      expect(await tx(A, (t) => listJobs(t, who, 'handed_on'))).toEqual([]);
      expect(await tx(A, (t) => getJob(t, who, jobId))).toBeNull();
      expect(await tx(A, (t) => queueCounts(t, who))).toEqual({});
    }
    await expect(tx(A, (t) => setStage(t, ops, jobId, 'sourcing'))).rejects.toMatchObject({ code: 'not_found' });
  });

  it('Owner / Manager see every department; another company sees nothing', async () => {
    expect((await tx(A, (t) => listJobs(t, owner))).map((j) => j.id)).toContain(jobId);
    expect(await tx(B, (t) => listJobs(t, other))).toEqual([]);
    expect(await tx(B, (t) => getJob(t, other, jobId))).toBeNull();
  });

  it('only Sales starts a job; a team member with no department sees nothing', async () => {
    await expect(tx(A, (t) => createJob(t, ops, enquiry))).rejects.toBeInstanceOf(WorkflowError);
    expect(await tx(A, (t) => listJobs(t, actor('staff', null)))).toEqual([]);
  });

  it('cannot hand on before the department’s last step; then hands to Documentation and opens the shipment file', async () => {
    await expect(tx(A, (t) => handOff(t, sales, jobId, 'documentation'))).rejects.toMatchObject({ code: 'conflict' });
    await expect(tx(A, (t) => handOff(t, sales, jobId, 'accounts'))).rejects.toMatchObject({ code: 'invalid' });
    await tx(A, (t) => setStage(t, sales, jobId, 'booked'));
    const r = await tx(A, (t) => handOff(t, sales, jobId, 'documentation', 'Booked with MSC, sailing 20 Nov'));
    expect(r.job.current_department).toBe('documentation');
    expect(r.job.stage).toBe('file_opened');
    expect(r.job.status).toBe('open'); // Sales' win is on the timeline; the job stays open until Accounts closes it
    expect(r.shipmentId).toBeTruthy();
    const ship = await tx(A, async (t) => (await t.query(`SELECT reference, direction, mode, origin_country, destination_country FROM shipment WHERE id = $1`, [r.shipmentId])).rows[0]);
    expect(ship).toMatchObject({ reference: r.job.reference, direction: 'import', mode: 'LCL', origin_country: 'KR', destination_country: 'QA' });
  });

  it('after the hand-off: Operations has it, Sales follows it read-only, Accounts still cannot see it', async () => {
    expect((await tx(A, (t) => listJobs(t, ops))).map((j) => j.id)).toContain(jobId);
    expect((await tx(A, (t) => listJobs(t, sales))).map((j) => j.id)).not.toContain(jobId);
    const followed = (await tx(A, (t) => listJobs(t, sales, 'handed_on'))).find((j) => j.id === jobId);
    expect(followed?.access).toBe('view');
    const d = await tx(A, (t) => getJob(t, sales, jobId));
    expect(d?.handoffs).toHaveLength(1);
    // Sales sees its own steps only; Operations' timeline events are not shown to it.
    expect(d?.events.every((e) => e.department === null || e.department === 'sales')).toBe(true);
    await expect(tx(A, (t) => setStage(t, sales, jobId, 'quote'))).rejects.toBeInstanceOf(WorkflowError);
    expect(await tx(A, (t) => getJob(t, accounts, jobId))).toBeNull();
  });

  it('Documentation works it and can return it to Sales; forward targets are limited', async () => {
    const d = await tx(A, (t) => getJob(t, ops, jobId));
    expect(d?.can_hand_to.sort()).toEqual(['operations', 'sales']);
    await expect(tx(A, (t) => handOff(t, ops, jobId, 'accounts'))).rejects.toMatchObject({ code: 'invalid' });
    await tx(A, (t) => setStage(t, ops, jobId, 'documents'));
    const back = await tx(A, (t) => handOff(t, ops, jobId, 'sales', 'Customer changed the consignee'));
    expect(back.job.current_department).toBe('sales');
  });

  it('one email makes one job, however often it is read', async () => {
    const mailId = randomUUID();
    const bot: Actor = { label: 'service:mail-worker', userId: null, role: 'staff', functions: ['sales'] };
    await tx(A, (t) => createJob(t, bot, enquiry, { source: 'email', sourceMailId: mailId }));
    await expect(tx(A, (t) => createJob(t, bot, enquiry, { source: 'email', sourceMailId: mailId }))).rejects.toMatchObject({ code: 'conflict' });
  });
});
