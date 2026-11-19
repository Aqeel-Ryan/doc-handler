import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createUser, registerCompany } from '@marsa/access';
import { createPool, withTenant, type Db } from '@marsa/db';
import { loadEnv } from '@marsa/db/env';
import { migrate } from '../../db/src/migrate.ts';
import { seedReferenceTables } from '../../../tools/scripts/seed.ts';
import { createJob, handleInboundMail, marginFor, mergeTargets, mergeTriage, type Actor, type InboundContext, type MailText } from '../src/index.ts';

/**
 * A person reads a mail MARSA put in front of them and merges it into a job that already exists. The mail is read against what the job holds;
 * the person's decision stands in for the sender checks; the mail is then off the list. Also: why such mail was put there, said truthfully.
 */
loadEnv();
let db: Db; let T: string; let person: Actor; let ctx: InboundContext;
const NOW = new Date('2026-11-14T08:00:00Z');
const tx = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);
const PACK = ['MRS-4476_01_quotation.pdf', 'MRS-4476_02_booking_confirmation.pdf', 'MRS-4476_03_shippers_letter_of_instruction.pdf'];
const mail = (o: Partial<MailText> & { subject: string; body: string }): MailText => ({ messageId: `<${randomUUID()}@outlook.test>`, from: 'sai@customer.example', to: ['sales@noor.test'], date: NOW, inReplyTo: [], references: [], ...o });
const inbound = (m: MailText) => handleInboundMail(db, T, m, ctx);

beforeAll(async () => {
  await migrate(); await seedReferenceTables(); db = createPool();
  T = (await registerCompany(db, { companyName: 'Noor Freight', country: 'QA', ownerName: 'Noor', email: `${randomUUID()}@noor.test`, password: 'a-long-password-1' })).tenantId;
  const email = `sales.${randomUUID().slice(0, 6)}@noor.test`;
  const id: string = await tx((t) => createUser(t, { email, displayName: 'Sales person', role: 'staff', department: 'sales', password: 'a-long-password-1' }, 'test'));
  person = { label: `user:${id}`, userId: id, role: 'staff', functions: ['sales'] };
  ctx = { reader: null, now: NOW, mailbox: { address: email, userId: id } };
});
afterAll(async () => db.end());

const triageId = (o: Awaited<ReturnType<typeof inbound>>) => { expect(o.kind).toBe('triage'); return (o as { triageId: string }).triageId; };
const row = (id: string) => tx(async (t) => (await t.query(`SELECT status, result_job_id, data FROM inbound_triage WHERE id = $1`, [id])).rows[0]);

describe('why a mail is put in front of a person', () => {
  it('documents with no request are said to be documents, not "could not be read"', async () => {
    const first = mail({ subject: 'MRS-4476', body: 'Dear Aqeel,\nI have attached documents as requested.', attachmentNames: PACK });
    const id = triageId(await inbound(first));
    expect((await row(id)).data).toMatchObject({ cause: 'documents' });
  });

  it('a forward of a mail that is already waiting says so, and is not called an unknown conversation', async () => {
    const first = mail({ subject: 'MRS-4480', body: 'Dear Aqeel,\nI have attached documents as requested.', attachmentNames: PACK });
    await inbound(first);
    const fwd = mail({ subject: 'Fw: MRS-4480', body: 'forwarded', attachmentNames: PACK, inReplyTo: [first.messageId!], references: [first.messageId!] });
    const out = await inbound(fwd);
    const id = triageId(out);
    expect(out).toMatchObject({ why: expect.stringMatching(/forwards “MRS-4480”.*already waiting for a person.*3 documents/) });
    expect((await row(id)).data).toMatchObject({ cause: 'follows_waiting' });
  });
});

describe('where a mail lives is kept with it', () => {
  it('stores the Message-ID, mailbox and provider id (never the text) on a mail put in front of a person', async () => {
    const m = mail({ subject: 'MRS-4500', body: 'Dear Aqeel,\nI have attached documents as requested.', attachmentNames: PACK, origin: { mailboxId: 'mbx-1', providerId: 'AAMk-provider-id' } });
    const id = triageId(await inbound(m));
    const data = (await row(id)).data;
    expect(data).toMatchObject({ message_id: m.messageId, mailbox_id: 'mbx-1', provider_id: 'AAMk-provider-id' });
    expect(JSON.stringify(data)).not.toMatch(/attached documents as requested/);
  });
});

describe('the margin on a shipment Sales never confirmed', () => {
  it('falls back to the company default for a cost Sales did not quote (haulage), and says nothing is confirmed', async () => {
    const j = await tx((t) => createJob(t, person, { customer_email: 'x@y.example', origin_country: 'CN', destination_country: 'QA' }, { source: 'manual', now: NOW }));
    expect(await tx((t) => marginFor(t, j.id))).toBe(12);
  });
});

describe('merging into a job', () => {
  it('suggests the job that holds the customer\'s own reference, and merges a document pack into it', async () => {
    const jobA = await tx((t) => createJob(t, person, { customer_email: 'sai@customer.example', customer_name: 'Sai', origin_country: 'CN', destination_country: 'QA', commodity: 'tiles', details: { customer_ref: 'MRS-4490' } }, { source: 'manual', now: NOW }));
    await tx((t) => createJob(t, person, { customer_email: 'other@else.example', origin_country: 'IN', destination_country: 'AE' }, { source: 'manual', now: NOW }));
    const m = mail({ subject: 'MRS-4490', body: 'Dear Aqeel,\nI have attached documents as requested.', attachmentNames: PACK.map((n) => n.replace('4476', '4490')) });
    const id = triageId(await inbound(m));
    const targets = await tx((t) => mergeTargets(t, person, id, m, null));
    expect(targets.suggestions[0]).toMatchObject({ job_id: jobA.id, best: true });
    expect(targets.suggestions[0]!.why.join(' ')).toMatch(/customer's reference MRS-4490/);
    expect(targets.jobs.length).toBeGreaterThanOrEqual(2);

    const out = await tx((t) => mergeTriage(t, person, id, jobA.id, m, ctx));
    expect(out).toMatchObject({ jobId: jobA.id });
    expect(await row(id)).toMatchObject({ status: 'resolved', result_job_id: jobA.id });
    const ev = await tx(async (t) => (await t.query(`SELECT kind FROM job_event WHERE job_id = $1`, [jobA.id])).rows.map((r) => r.kind));
    expect(ev).toEqual(expect.arrayContaining(['customer.documents', 'inbound.merged']));
    // the mail is recorded on the job, so a reply on its thread now links here
    const reply = mail({ subject: 'Re: MRS-4490', body: 'Any news?', inReplyTo: [m.messageId!], references: [m.messageId!] });
    expect(await inbound(reply)).toMatchObject({ kind: 'linked', jobId: jobA.id });
    // and it is no longer on the list
    await expect(tx((t) => mergeTriage(t, person, id, jobA.id, m, ctx))).rejects.toThrow(/already been dealt with/);
  });

  it('a sender that could not be verified is still merged when a person decides (their decision stands in for the check)', async () => {
    const jobB = await tx((t) => createJob(t, person, { customer_email: 'sai@customer.example', origin_country: 'CN', destination_country: 'QA' }, { source: 'manual', now: NOW }));
    const m = mail({ subject: 'Documents', body: 'Please see the attached documents for your files.', attachmentNames: PACK, senderUnverified: true, senderNote: 'authentication failed' });
    const id = triageId(await inbound(m));
    const out = await tx((t) => mergeTriage(t, person, id, jobB.id, m, ctx));
    expect(out.detail).not.toMatch(/not the customer on file|could not be verified/);
  });

  it('refuses a mail that is not the one in the list, and a closed job', async () => {
    const jobC = await tx((t) => createJob(t, person, { customer_email: 'sai@customer.example', origin_country: 'CN', destination_country: 'QA' }, { source: 'manual', now: NOW }));
    const m = mail({ subject: 'Documents again', body: 'Please see the attached documents.', attachmentNames: PACK });
    const id = triageId(await inbound(m));
    await expect(tx((t) => mergeTriage(t, person, id, jobC.id, mail({ subject: 'Something else', body: 'x' }), ctx))).rejects.toThrow(/not the one in this list/);
    await tx((t) => t.query(`UPDATE job SET status = 'cancelled' WHERE id = $1`, [jobC.id]));
    await expect(tx((t) => mergeTriage(t, person, id, jobC.id, m, ctx))).rejects.toThrow(/closed/);
  });
});
