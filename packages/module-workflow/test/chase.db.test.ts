import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createUser, registerCompany } from '@marsa/access';
import { createPool, withTenant, type Db } from '@marsa/db';
import { loadEnv } from '@marsa/db/env';
import { migrate } from '../../db/src/migrate.ts';
import { seedReferenceTables } from '../../../tools/scripts/seed.ts';
import { chaseTick, chaseMessage } from '../src/index.ts';

/** Chasing what nobody answered: a reminder is drafted (never sent), then another, then the people who have the job are told, once. A reply or a closed job stops it. */
loadEnv();
let db: Db;
let T: string;
let assignee: string, owner: string;
const T0 = new Date('2026-11-02T08:00:00Z');
const at = (hours: number) => new Date(T0.getTime() + hours * 3_600_000);
const tx = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);

async function job(status = 'open') {
  return tx(async (t) => (await t.query(
    `INSERT INTO job (tenant_id, reference, current_department, stage, created_by, status, assignee_user_id, customer_name) VALUES (app_current_tenant(), $1, 'sales', 'quoting', 'test', $2, $3, 'Argus') RETURNING id`,
    [`JOB-${randomUUID().slice(0, 8)}`, status, assignee])).rows[0].id as string);
}
async function sentMessage(jobId: string, kind = 'customer_quote') {
  return tx(async (t) => (await t.query(
    `INSERT INTO job_message (tenant_id, job_id, kind, status, to_addrs, subject, body, created_by, sent_at) VALUES (app_current_tenant(), $1, $2, 'sent', ARRAY['buyer@argus.example'], 'Quotation for MRS-1', 'body', 'user:x', $3) RETURNING id`, [jobId, kind, T0])).rows[0].id as string);
}
const chases = (messageId: string) => tx(async (t) => (await t.query(`SELECT id, status, chase_step, subject, body, to_addrs FROM job_message WHERE chase_of = $1 ORDER BY chase_step`, [messageId])).rows);
const markSent = (id: string, when: Date) => tx((t) => t.query(`UPDATE job_message SET status = 'sent', sent_at = $2 WHERE id = $1`, [id, when]));
const alerts = (jobId: string) => tx(async (t) => (await t.query(`SELECT user_id FROM user_alert WHERE kind = 'chase_escalated' AND job_id = $1`, [jobId])).rows.map((r) => r.user_id as string));

beforeAll(async () => {
  await migrate(); await seedReferenceTables(); db = createPool();
  const reg = await registerCompany(db, { companyName: 'Noor Freight', country: 'QA', ownerName: 'Noor', email: `${randomUUID()}@noor.test`, password: 'a-long-password-1' });
  T = reg.tenantId; owner = reg.userId;
  assignee = await tx((t) => createUser(t, { email: `sales.${randomUUID().slice(0, 6)}@noor.test`, displayName: 'Sales person', role: 'staff', department: 'sales', password: 'a-long-password-1' }, 'test'));
});
afterAll(async () => db.end());

describe('chasing a message nobody answered', () => {
  it('nothing before 48 hours; then a reminder is drafted (not sent); one open draft at a time', async () => {
    const j = await job(); const m = await sentMessage(j);
    expect(await tx((t) => chaseTick(t, at(47)))).toEqual([]);
    expect((await tx((t) => chaseTick(t, at(49)))).filter((l) => /drafted reminder 1/.test(l))).toHaveLength(1);
    const [c] = await chases(m);
    expect(c).toMatchObject({ status: 'draft', chase_step: 1, to_addrs: ['buyer@argus.example'], subject: 'Re: Quotation for MRS-1' });
    expect(c.body).toMatch(/we have not had an answer yet/);
    expect(await tx((t) => chaseTick(t, at(60)))).toEqual([]); // the draft is waiting for a person
    expect((await chases(m))).toHaveLength(1);
  });

  it('after a sent reminder the wait starts again; the second reminder is firmer; then the people with the job are told, once', async () => {
    const j = await job(); const m = await sentMessage(j, 'rfq');
    await tx((t) => chaseTick(t, at(49)));
    await markSent((await chases(m))[0]!.id, at(50));
    expect(await tx((t) => chaseTick(t, at(97)))).toEqual([]); // 47 hours after the reminder
    expect((await tx((t) => chaseTick(t, at(99)))).some((l) => /drafted reminder 2/.test(l))).toBe(true);
    expect((await chases(m))[1]!.body).toMatch(/short reply/);
    await markSent((await chases(m))[1]!.id, at(99));
    expect(await tx((t) => chaseTick(t, at(170)))).toEqual([]);
    expect((await tx((t) => chaseTick(t, at(172)))).some((l) => /escalated .*no answer after 2 reminders/.test(l))).toBe(true);
    expect((await alerts(j)).sort()).toEqual([assignee, owner].sort());
    expect(await tx((t) => chaseTick(t, at(300)))).toEqual([]); // told once
    expect(await alerts(j)).toHaveLength(2);
    expect((await chases(m))).toHaveLength(2); // never a third reminder
  });

  it('a reply stops it, and so does the job closing; kinds that are not waiting on an answer are not chased', async () => {
    const replied = await job(); const m1 = await sentMessage(replied);
    await tx((t) => t.query(`UPDATE job_message SET replied_at = $2 WHERE id = $1`, [m1, at(10)]));
    const closed = await job('won'); const m2 = await sentMessage(closed);
    const invoice = await job(); const m3 = await sentMessage(invoice, 'invoice');
    await tx((t) => chaseTick(t, at(60)));
    expect(await chases(m1)).toHaveLength(0);
    expect(await chases(m2)).toHaveLength(0);
    expect(await chases(m3)).toHaveLength(0);
  });

  it('nothing sends itself: a reminder is only ever a draft, and it names the job and the date of the message', () => {
    const m = chaseMessage({ kind: 'document_request', subject: 'Documents please', sent_at: new Date('2026-11-02T08:00:00Z') }, { reference: 'JOB-2026-0001', customer_name: null }, 'Noor Freight', 1);
    expect(m.body).toContain('2026-11-02');
    expect(m.body).toContain('JOB-2026-0001');
    expect(m.body).toContain('Dear Sir/Madam');
    expect(m.subject).toBe('Re: Documents please');
  });
});
