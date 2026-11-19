import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { registerCompany } from '@marsa/access';
import { createPool, withTenant, type Db } from '@marsa/db';
import { loadEnv } from '@marsa/db/env';
import { migrate } from '../../db/src/migrate.ts';
import { seedReferenceTables } from '../../../tools/scripts/seed.ts';
import { claimJobMessage, jobMessageHash, markJobMessageSent } from '../src/sales/send-state.ts';

/** Duplicate-send prevention for what Sales sends: a message is claimed once, sends exactly what the person read, and cannot go twice. */
loadEnv();
let db: Db;
let T: string;
let actor: { label: string; userId: string; role: 'owner'; functions: Array<'sales'> };
let mailboxId: string;
const tx = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);
const claim = (id: string, hash: string, cap = 50) => tx((t) => claimJobMessage(t, actor as never, id, { contentHash: hash, mailboxId, hourlyCap: cap, sandbox: false, ownerAddress: null }));

beforeAll(async () => {
  await migrate(); await seedReferenceTables(); db = createPool();
  const reg = await registerCompany(db, { companyName: 'Noor Freight', country: 'QA', ownerName: 'Noor', email: `${randomUUID()}@noor.test`, password: 'a-long-password-1' });
  T = reg.tenantId;
  actor = { label: `user:${reg.userId}`, userId: reg.userId, role: 'owner', functions: ['sales'] };
  mailboxId = randomUUID();
});
afterAll(async () => db.end());

async function draft(kind = 'customer_quote') {
  return tx(async (t) => {
    const job = (await t.query(`INSERT INTO job (tenant_id, reference, current_department, stage, created_by) VALUES (app_current_tenant(), $1, 'sales', 'quoting', 'test') RETURNING id`, [`JOB-${randomUUID().slice(0, 8)}`])).rows[0].id as string;
    const m = (await t.query(
      `INSERT INTO job_message (tenant_id, job_id, kind, to_addrs, subject, body, created_by) VALUES (app_current_tenant(), $1, $2, ARRAY['buyer@argus.example'], 'Quotation', 'Dear buyer', 'user:x') RETURNING id, to_addrs, cc_addrs, subject, body`, [job, kind])).rows[0];
    return { id: m.id as string, jobId: job, hash: jobMessageHash(m) };
  });
}

describe('a message goes out once', () => {
  it('a second claim of the same message is refused (a double click, or two workers)', async () => {
    const d = await draft();
    await claim(d.id, d.hash);
    await expect(claim(d.id, d.hash)).rejects.toThrow(/not ready to send/);
  });
  it('after it was sent it says so', async () => {
    const d = await draft();
    const m = await claim(d.id, d.hash);
    await tx((t) => markJobMessageSent(t, actor as never, m as never, { providerMessageId: 'p1', rfcId: '<x@y>', rfcIdHash: 'h'.repeat(64), sandbox: false }));
    await expect(claim(d.id, d.hash)).rejects.toThrow(/already been sent/);
  });
  it('it sends exactly what the person read: an edit after they opened it changes the hash and the claim is refused', async () => {
    const d = await draft();
    await tx((t) => t.query(`UPDATE job_message SET body = 'Dear buyer, a price that changed' WHERE id = $1`, [d.id]));
    await expect(claim(d.id, d.hash)).rejects.toThrow(/changed after you opened it/);
  });
  it('the reminder drafted by the chase goes through the same gate', async () => {
    const d = await draft('chase');
    await claim(d.id, d.hash);
    await expect(claim(d.id, d.hash)).rejects.toThrow(/not ready to send/);
  });
  it('the hourly cap and a missing address stop it too', async () => {
    const d = await draft();
    await expect(claim(d.id, d.hash, 0)).rejects.toThrow(/already sent 0 messages in the last hour/);
    const e = await draft();
    await tx((t) => t.query(`UPDATE job_message SET to_addrs = ARRAY[]::text[] WHERE id = $1`, [e.id]));
    const row = await tx(async (t) => (await t.query(`SELECT to_addrs, cc_addrs, subject, body FROM job_message WHERE id = $1`, [e.id])).rows[0]);
    await expect(claim(e.id, jobMessageHash(row))).rejects.toThrow(/Add an address/);
  });
});
