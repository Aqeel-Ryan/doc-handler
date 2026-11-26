import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { guardedFetchText, mailNet, systemDns, type MailDns } from '@marsa/mail';
import { jobMessageHash } from '@marsa/module-workflow';
import { FakeImap, FakeSmtp, makeCert, type TestCert } from '../../../packages/mail/test/fake-imap.ts';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/** Thread continuity on IMAP/SMTP (Zoho etc.), two people, two mailboxes, against fake IMAP/SMTP servers with TLS. */
const run = randomUUID().slice(0, 8);
const domain = `zoho-${run}.example`;
let db: Db, T: string, api: Awaited<ReturnType<typeof startApi>>, cert: TestCert;
let imapA: FakeImap, imapB: FakeImap, smtpA: FakeSmtp, smtpB: FakeSmtp;
let sara: { id: string; email: string }, omar: { id: string; email: string };
let S: Client, O: Client, jobId: string, omarMailbox: string;
const CUSTOMER = 'sara@argus.example';
const CC = [`ahmed.${run}@docs.example`];
const dns: MailDns = { lookup: async (h) => (h === 'localhost' ? [{ address: '127.0.0.1', family: 4 }] : systemDns.lookup(h)), mx: async () => [], srv: async () => [] };
const envBefore = { ...process.env };
const settings = (email: string, imap: FakeImap, smtp: FakeSmtp) => ({ email, preset: 'zoho_org', imap_host: 'localhost', imap_port: imap.port, imap_security: 'tls', smtp_host: 'localhost', smtp_port: smtp.port, smtp_security: 'tls', username: email, password: imap.password });
const kinds = ['status_update', 'enquiry_clarification', 'payment_reminder', 'delivery_request', 'invoice'] as const;
let n = 0;
const draft = (cc: string[] = []) => withTenant(db, T, async (tx) => {
  const subject = `Update ${++n}`, body = `Body ${n}`;
  const id = (await tx.query(`INSERT INTO job_message (tenant_id, job_id, kind, to_addrs, cc_addrs, subject, body, created_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, 'test') RETURNING id`,
    [jobId, kinds[n % kinds.length], [CUSTOMER], cc, subject, body])).rows[0].id as string;
  return { id, content_hash: jobMessageHash({ to_addrs: [CUSTOMER], cc_addrs: cc, subject, body }) };
});
const send = (c: Client, m: { id: string; content_hash: string }, extra: Record<string, unknown> = {}) => c.post(`/job-messages/${m.id}/send`, { content_hash: m.content_hash, ...extra });
const thread = () => withTenant(db, T, async (tx) => (await tx.query(`SELECT * FROM job_thread WHERE job_id = $1`, [jobId])).rows[0]);
const header = (raw: string, h: string) => raw.match(new RegExp(`^${h}:\\s*(.+)$`, 'im'))?.[1]?.trim();

beforeAll(async () => {
  db = await setupDb();
  T = await newTenant(db, 'ThreadImap');
  cert = await makeCert();
  Object.assign(process.env, { MAIL_TOKEN_KEY: randomBytes(32).toString('base64'), MAIL_EXTRA_CA: cert.cert });
  mailNet.dns = dns;
  mailNet.fetchText = async () => null;
  imapA = await new FakeImap(cert).start(); imapB = await new FakeImap(cert).start();
  smtpA = await new FakeSmtp(cert).start(); smtpB = await new FakeSmtp(cert).start();
  api = await startApi(testDeps(db));
  await newUser(db, T, 'owner', { email: `owner.${run}@example.test` });
  sara = await newUser(db, T, 'staff', { department: 'sales', email: `sara.${run}@${domain}` });
  omar = await newUser(db, T, 'staff', { department: 'sales', email: `omar.${run}@${domain}` });
  imapA.username = smtpA.username = sara.email; imapB.username = smtpB.username = omar.email;
  S = await new Client(api.base).signIn(sara.email);
  O = await new Client(api.base).signIn(omar.email);
  await S.post('/mail/imap/connect', settings(sara.email, imapA, smtpA));
  omarMailbox = (await O.post('/mail/imap/connect', settings(omar.email, imapB, smtpB))).body.id;
  await S.post(`/mailboxes/${(await S.get('/mail/status')).body.mailbox.id}/allow-send`);
  await O.post(`/mailboxes/${omarMailbox}/allow-send`);
  jobId = (await S.post('/jobs', { customer_name: 'Argus', customer_email: CUSTOMER, mode: 'LCL', direction: 'import', origin_country: 'KR', destination_country: 'QA', volume_cbm: 3 })).body.id;
});
afterAll(async () => {
  mailNet.dns = systemDns; mailNet.fetchText = (u) => guardedFetchText(u);
  for (const k of Object.keys(process.env)) if (!(k in envBefore)) delete process.env[k];
  Object.assign(process.env, envBefore);
  await api.close(); await imapA.stop(); await imapB.stop(); await smtpA.stop(); await smtpB.stop(); await db.end();
});

describe('IMAP/SMTP thread continuity', () => {
  it('first send starts the thread', async () => {
    expect((await send(S, await draft())).body).toMatchObject({ status: 'sent', thread_mode: 'new' });
    expect(header(smtpA.sent[0]!.raw, 'In-Reply-To')).toBeUndefined();
    const t = await thread();
    expect(t.refs).toEqual([header(smtpA.sent[0]!.raw, 'Message-ID')]);
    expect(t.owner_user_id).toBe(sara.id);
  });

  it('the reply carries the CC list, In-Reply-To, References and "Re:" on the same subject', async () => {
    const first = header(smtpA.sent[0]!.raw, 'Message-ID')!;
    expect((await send(S, await draft(CC))).body).toMatchObject({ status: 'sent', thread_mode: 'reply_headers' });
    const raw = smtpA.sent[1]!.raw;
    expect(header(raw, 'Cc')).toBe(CC[0]);
    expect(header(raw, 'In-Reply-To')).toBe(first);
    expect(header(raw, 'References')).toBe(first);
    expect(header(raw, 'Subject')).toBe('Re: Update 1');
    expect(smtpA.sent[1]!.to).toEqual(expect.arrayContaining([CUSTOMER, CC[0]!]));
  });

  it('after a mailbox switch the new owner (who was CC’d, so is on the thread) threads with the stored chain', async () => {
    const t0 = await thread();
    // Omar was copied on the conversation, so his address is among its participants.
    await withTenant(db, T, (tx) => tx.query(`UPDATE job_thread SET participants = participants || $2::text[] WHERE job_id = $1`, [jobId, [omar.email]]));
    expect((await send(O, await draft(CC))).body).toMatchObject({ status: 'sent', thread_mode: 'reply_headers' });
    const raw = smtpB.sent[0]!.raw;
    expect(header(raw, 'In-Reply-To')).toBe(t0.latest_message_id);
    expect(header(raw, 'References')!.split(/\s+/)).toEqual(t0.refs);
    expect(header(raw, 'Subject')).toBe('Re: Update 1');
    const t1 = await thread();
    expect(t1.owner_user_id).toBe(omar.id);
    expect(t1.refs).toEqual([...t0.refs, header(raw, 'Message-ID')]);
  });

  it('a mailbox that was never on the thread is blocked; a new thread starts only on purpose', async () => {
    await withTenant(db, T, (tx) => tx.query(`UPDATE job_thread SET participants = array_remove(participants, $2), owner_mailbox_id = (SELECT id FROM mailbox WHERE user_id = $3 AND status <> 'disconnected' LIMIT 1) WHERE job_id = $1`, [jobId, sara.email, omar.id]));
    const n0 = smtpA.sent.length;
    const m = await draft();
    const b = await send(S, m);
    expect(b.status).toBe(409);
    expect(b.body.message).toMatch(/does not hold the conversation/);
    expect(smtpA.sent).toHaveLength(n0);
    expect((await send(S, m, { start_new_thread: true })).body).toMatchObject({ status: 'sent', thread_mode: 'new' });
    expect(header(smtpA.sent.at(-1)!.raw, 'In-Reply-To')).toBeUndefined();
  });
});
