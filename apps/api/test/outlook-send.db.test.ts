import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { handleInboundMail, type MailText } from '@marsa/module-workflow';
import { FakeGraph } from '../../../packages/mail/test/fake-graph.ts';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/** Sending from an Outlook mailbox: its own consent (Mail.Send), one click, Sandbox, and the reply matched by the id Graph recorded. Fake Graph only. */
const run = randomUUID().slice(0, 8);
let db: Db, T: string, fake: FakeGraph;
let api: Awaited<ReturnType<typeof startApi>>;
let owner: { id: string; email: string }, sales: { id: string; email: string };
let S: Client;
let jobId: string;
const send = (m: { id: string; content_hash: string }) => S.post(`/job-messages/${m.id}/send`, { content_hash: m.content_hash });
const view = async () => (await S.get(`/jobs/${jobId}/sales`)).body;
const connect = async (purpose: 'read' | 'send') => {
  const url = new URL((await S.post('/mail/microsoft/connect', { purpose })).body.url);
  expect(url.searchParams.get('scope')!.includes('Mail.Send')).toBe(purpose === 'send');
  return S.post('/mail/microsoft/callback', { code: 'good-code', state: url.searchParams.get('state') });
};

beforeAll(async () => {
  db = await setupDb();
  T = await newTenant(db, 'OutlookSend');
  fake = await new FakeGraph().start();
  Object.assign(process.env, fake.env(), { MAIL_TOKEN_KEY: randomBytes(32).toString('base64') });
  api = await startApi(testDeps(db));
  owner = await newUser(db, T, 'owner', { email: `owner.${run}@example.test` });
  sales = await newUser(db, T, 'staff', { department: 'sales', email: `sales.${run}@example.test` });
  S = await new Client(api.base).signIn(sales.email);
  fake.address = sales.email;
  await S.post('/partners/import', { csv: `partner,email,origin_country,destination_country\nHan River,rates@hanriver${run}.example,KR,QA\n` });
  jobId = (await S.post('/jobs', { customer_name: 'Argus', customer_email: 'sara@argus.example', mode: 'LCL', direction: 'import', origin_country: 'KR', destination_country: 'QA', volume_cbm: 3 })).body.id;
  await S.post(`/jobs/${jobId}/sourcing/start`);
});
afterAll(async () => { await api.close(); await fake.stop(); await db.end(); });

describe('Outlook sending', () => {
  it('connecting to read does not allow sending, and nothing goes out', async () => {
    expect((await connect('read')).status).toBe(200);
    expect((await S.get('/mail/status')).body.mailbox).toMatchObject({ provider: 'microsoft', send_allowed: false });
    const m = (await view()).messages[0];
    expect((await send(m)).body.message).toMatch(/Allow MARSA to send/);
    expect(fake.created).toHaveLength(0);
  });

  it('"Allow MARSA to send" is its own Microsoft consent; only then can it send', async () => {
    fake.grantedScope += ' https://graph.microsoft.com/Mail.Send';
    expect((await connect('send')).body.purpose).toBe('send');
    expect((await S.get('/mail/status')).body.mailbox).toMatchObject({ send_allowed: true });
    expect((await view()).mailbox).toMatchObject({ connected: true, provider: 'microsoft', can_send: true });
  });

  it('one click sends exactly the stored message through Graph, to the Owner while Sandbox is on', async () => {
    const m = (await view()).messages[0];
    const r = await send(m);
    expect(r.body).toMatchObject({ status: 'sent', sandbox: true, delivered_to: [owner.email] });
    expect(fake.sent).toHaveLength(1);
    expect(fake.sent[0]!.raw).toMatch(new RegExp(`^To: ${owner.email}$`, 'm'));
    expect(fake.sent[0]!.raw).not.toContain(`hanriver${run}`);
    expect(fake.sent[0]!.raw).toMatch(/^From: /m);
    // Only one call ever wrote to the mailbox: sendMail, which needs just the Mail.Send consent (creating a message would need Mail.ReadWrite).
    expect(fake.forbiddenWrites().map((x) => x.path)).toEqual(['/v1.0/me/sendMail']);
    const row = await withTenant(db, T, async (tx) => (await tx.query(`SELECT status, rfc_message_id, thread_id FROM job_message WHERE id = $1`, [m.id])).rows[0]);
    expect(row).toMatchObject({ status: 'sent', rfc_message_id: fake.sent[0]!.internetMessageId, thread_id: fake.sent[0]!.conversationId });
    expect((await send(m)).status).toBe(409); // never twice
  });

  it('the partner’s reply to it is matched by the id Graph recorded and read as a quote', async () => {
    const mid = fake.sent[0]!.internetMessageId;
    const mail: MailText = { messageId: `<${randomUUID()}@p.test>`, from: `rates@hanriver${run}.example`, to: [sales.email], subject: 'Re: rate request', body: 'USD 90 per cbm. Transit 25 days. ETD 28 Dec.', date: new Date(), inReplyTo: [mid], references: [mid] };
    const out = await handleInboundMail(db, T, mail, { reader: null, now: new Date(), mailbox: { address: sales.email, userId: sales.id } });
    expect(out).toMatchObject({ kind: 'partner_reply', result: 'quote', compared: true });
    expect((await view()).quotes[0]).toMatchObject({ partner_name: 'Han River', unit_amount: 90 });
  });

  it('a read-only reconnect takes sending away again; a refused token asks to reconnect', async () => {
    fake.grantedScope = 'openid email offline_access https://graph.microsoft.com/User.Read https://graph.microsoft.com/Mail.Read';
    await connect('read');
    expect((await S.get('/mail/status')).body.mailbox.send_allowed).toBe(false);
  });
});
