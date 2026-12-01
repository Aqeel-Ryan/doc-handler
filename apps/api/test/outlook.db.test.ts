import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { ForbiddenMailboxWrite, microsoftConfig, Outlook, syncOutlook } from '@marsa/mail';
import type { Deps } from '@marsa/module-consistency';
import { FakeGraph } from '../../../packages/mail/test/fake-graph.ts';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/**
 * Outlook / Microsoft 365 connector against a local fake Graph server: sign-in round trip through the API
 * (read scopes only, bound to the session), folders that are never read, paging, the arrival-time cursor
 * (two mails in the same second), a paging link to another host, token refresh, "Reconnect needed" on a
 * revoked grant or withdrawn mail access, and the read-only rule. Nothing here talks to real Microsoft.
 * The shared rules (dry run, window, idempotent, pause, back-off, no secret, disconnect) are in the
 * connector contract (connector-contract.db.test.ts).
 */
const run = randomUUID().slice(0, 8);
let db: Db;
let T: string;
let deps: Deps;
let api: Awaited<ReturnType<typeof startApi>>;
let fake: FakeGraph;
let user: { id: string; email: string };
let c: Client;
let mailboxId: string;
const ref = `MS-${run.toUpperCase()}`;
const envBefore = { ...process.env };

const pdfBytes = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../test-corpus/documents/05_packing_list.pdf'));
const pdf = () => Buffer.concat([pdfBytes, Buffer.from(`\n%${randomBytes(8).toString('hex')}\n`)]).toString('base64');
function mail(id: string, subject: string, attachments = 1) {
  const parts = ['--B\r\nContent-Type: text/plain\r\n\r\nHello\r\n'];
  for (let i = 0; i < attachments; i++) parts.push(`--B\r\nContent-Type: application/pdf; name="d${i}.pdf"\r\nContent-Disposition: attachment; filename="d${i}.pdf"\r\nContent-Transfer-Encoding: base64\r\n\r\n${pdf()}\r\n`);
  return [`Message-ID: <${id}-${run}@ext.example.test>`, 'Date: Tue, 20 Oct 2026 09:15:00 +0300', 'From: agent@ext.example.test', `To: ${user.email}`,
    `Subject: ${subject}`, 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="B"', '', parts.join('') + '--B--'].join('\r\n');
}
const mbox = () => withTenant(db, T, async (tx) => (await tx.query(`SELECT * FROM mailbox WHERE id = $1`, [mailboxId])).rows[0]);
const subjects = () => withTenant(db, T, async (tx) => (await tx.query(`SELECT subject FROM mail_message WHERE mailbox_id = $1 ORDER BY subject`, [mailboxId])).rows.map((r) => r.subject as string));
const sync = (at = new Date()) => syncOutlook(deps, microsoftConfig()!, T, mailboxId, at);
const clearBackoff = () => withTenant(db, T, (tx) => tx.query(`UPDATE mailbox SET backoff_until = NULL, failures = 0 WHERE id = $1`, [mailboxId]));

beforeAll(async () => {
  db = await setupDb();
  T = await newTenant(db, 'Outlook');
  deps = testDeps(db);
  (deps.queue as unknown as { handler: unknown }).handler = async () => {};
  fake = await new FakeGraph().start();
  api = await startApi(deps);
  user = await newUser(db, T, 'operations', { email: `ol.${run}@example.test` });
  fake.address = user.email;
  c = await new Client(api.base).signIn(user.email);
  await c.post('/shipments', { reference: ref });
});
afterAll(async () => {
  await api.close();
  await fake.stop();
  await db.end();
  for (const k of Object.keys(process.env)) if (!(k in envBefore)) delete process.env[k];
  Object.assign(process.env, envBefore);
});

describe('before Microsoft is set up', () => {
  it('says "Not set up yet" and names what is missing', async () => {
    for (const k of ['MICROSOFT_CLIENT_ID', 'MICROSOFT_CLIENT_SECRET', 'MAIL_TOKEN_KEY']) delete process.env[k];
    const s = (await c.get('/mail/status')).body;
    expect(s.microsoft_configured).toBe(false);
    expect(s.microsoft_missing).toEqual(['MICROSOFT_CLIENT_ID', 'MICROSOFT_CLIENT_SECRET', 'MAIL_TOKEN_KEY']);
    expect((await c.post('/mail/microsoft/connect', {})).status).toBe(400);
    Object.assign(process.env, fake.env(), { MAIL_TOKEN_KEY: randomBytes(32).toString('base64') });
    expect((await c.get('/mail/status')).body.microsoft_configured).toBe(true);
  });
});

describe("connect (read-only), on Microsoft's own page", () => {
  it('asks only for read scopes, binds the round trip to the session, stores the token encrypted, verifies the email', async () => {
    const url = new URL((await c.post('/mail/microsoft/connect', {})).body.url);
    expect(url.origin).toBe(fake.base);
    const scope = url.searchParams.get('scope')!;
    expect(scope).toContain('Mail.Read');
    expect(scope).toContain('offline_access');
    expect(scope).not.toMatch(/Mail\.Send|ReadWrite/);
    expect(url.searchParams.get('login_hint')).toBe(user.email);
    const state = url.searchParams.get('state')!;
    // someone else's session cannot complete it
    const other = await new Client(api.base).signIn((await newUser(db, T, 'viewer')).email);
    expect((await other.post('/mail/microsoft/callback', { code: 'good-code', state })).status).toBe(400);
    // a code Microsoft does not accept
    expect((await c.post('/mail/microsoft/callback', { code: 'bad-code', state })).status).toBe(400);
    const cb = await c.post('/mail/microsoft/callback', { code: 'good-code', state });
    expect(cb.body).toMatchObject({ ok: true, purpose: 'read', address: user.email });
    const st = (await c.get('/mail/status')).body;
    expect(st.mailbox).toMatchObject({ provider: 'microsoft', status: 'connected', sync_state: 'preview', send_allowed: false });
    mailboxId = st.mailbox.id;
    const row = await mbox();
    expect(row.token_ciphertext).toMatch(/^v2\.default\./);
    expect(row.token_ciphertext).not.toContain('ms-rt-1');
    expect((await c.get('/me')).body.user.email_verified_at).not.toBeNull();
  });
});

describe('reading', () => {
  it('reads every folder except junk, deleted items and drafts, across pages, oldest first', async () => {
    expect((await c.post('/mail/start', { include_days: 0 })).body.started).toBe(true);
    await new Promise((r) => setTimeout(r, 1100)); // strictly after Start at Graph's one-second precision
    fake.add(mail('in-1', `Invoice ${ref}`));
    fake.add(mail('sent-1', `Re: Invoice ${ref}`), { folder: 'sentitems' });
    fake.add(mail('junk-1', `Junk ${ref}`), { folder: 'junkemail' });
    fake.add(mail('del-1', `Deleted ${ref}`), { folder: 'deleteditems' });
    fake.add(mail('draft-1', `Draft ${ref}`), { folder: 'drafts', isDraft: true });
    fake.add(mail('in-2', `Packing list ${ref}`));
    const r = await sync();
    expect(r).toMatchObject({ processed: 3, linked: 3, stoppedBy: null });
    expect(await subjects()).toEqual([`Invoice ${ref}`, `Packing list ${ref}`, `Re: Invoice ${ref}`]);
    // pageSize 2: the list came in several pages, all on the Graph host
    expect(fake.requests.filter((q) => q.path === '/v1.0/me/messages').length).toBeGreaterThan(1);
  });

  it('a mail in the same second as the last one read is still read, and nothing is read twice', async () => {
    const last = (await mbox()).cursor;
    const at = Date.parse(JSON.parse(last).at);
    fake.add(mail('same-sec', `Same second ${ref}`), { at });
    const r = await sync();
    expect(r.processed).toBe(1);
    expect((await sync()).processed).toBe(0);
    expect(await subjects()).toContain(`Same second ${ref}`);
  });

  it('a paging link to another host is refused (the token never leaves Graph), then reading recovers', async () => {
    fake.add(mail('p-1', `Page A ${ref}`));
    fake.add(mail('p-2', `Page B ${ref}`));
    fake.add(mail('p-3', `Page C ${ref}`));
    fake.hostileNextLink = true;
    // refused by the client itself, not by a failed connection
    const o = new Outlook(microsoftConfig()!, { access_token: fake.accessToken, refresh_token: null, expires_at: Date.now() + 3_600_000, scope: '' }, async () => {});
    await expect(o.listSince(new Date(0))).rejects.toThrow('Graph returned a link to another host');
    expect((await sync()).stoppedBy).toBe('error');
    fake.hostileNextLink = false;
    await clearBackoff();
    expect(await sync()).toMatchObject({ processed: 3, stoppedBy: null });
  });

  it('an expired access token is refreshed and the new (rotated) tokens are saved encrypted', async () => {
    const before = (await mbox()).token_ciphertext;
    await withTenant(db, T, async (tx) => {
      // make the stored access token look expired
      const { decryptTokens, encryptTokens } = await import('@marsa/mail');
      const t = decryptTokens(before);
      await tx.query(`UPDATE mailbox SET token_ciphertext = $2 WHERE id = $1`, [mailboxId, encryptTokens({ ...t, expires_at: Date.now() - 1000 })]);
    });
    fake.add(mail('after-refresh', `After refresh ${ref}`));
    expect((await sync()).processed).toBe(1);
    const after = (await mbox()).token_ciphertext;
    expect(after).not.toBe(before);
    const { decryptTokens } = await import('@marsa/mail');
    expect(decryptTokens(after).refresh_token).toMatch(/^ms-rt-/);
    expect(decryptTokens(after).refresh_token).not.toBe('ms-rt-1');
  });
});

describe('read only', () => {
  it('nothing but GET (and OAuth token calls) reached the mailbox in all of the above', () => {
    expect(fake.forbiddenWrites()).toEqual([]);
  });

  it('any other method is refused before a request is made', async () => {
    const o = new Outlook(microsoftConfig()!, { access_token: fake.accessToken, refresh_token: null, expires_at: Date.now() + 3_600_000, scope: '' }, async () => {});
    const n = fake.requests.length;
    for (const m of ['POST', 'PATCH', 'DELETE', 'PUT']) await expect(o.attempt(m, '/v1.0/me/messages/x/move')).rejects.toBeInstanceOf(ForbiddenMailboxWrite);
    expect(fake.requests.length).toBe(n);
  });

  it('reading alone never allows sending: sending is a separate consent (outlook-send.db.test.ts)', async () => {
    expect((await mbox()).send_allowed).toBe(false);
    expect((await c.get('/mail/status')).body.mailbox.send_allowed).toBe(false);
  });
});

describe('Reconnect needed', () => {
  it('withdrawn mail access (403) stops reading with "Reconnect needed"', async () => {
    fake.mailForbidden = true;
    expect((await sync()).stoppedBy).toBe('reconnect');
    expect((await c.get('/mail/status')).body.mailbox).toMatchObject({ status: 'reconnect_needed', last_error: 'Microsoft asked to sign in again.' });
    fake.mailForbidden = false;
    const url = new URL((await c.post('/mail/microsoft/connect', {})).body.url);
    expect((await c.post('/mail/microsoft/callback', { code: 'good-code', state: url.searchParams.get('state') })).status).toBe(200);
    expect((await c.get('/mail/status')).body.mailbox.status).toBe('connected');
  });

  it('a revoked or expired grant stops reading without errors piling up; reconnecting brings it back', async () => {
    fake.revoked = true;
    fake.accessToken = 'rotated-by-microsoft';
    expect((await sync()).stoppedBy).toBe('reconnect');
    expect((await sync()).stoppedBy).toBe('not_active');
    const action = await withTenant(db, T, async (tx) => (await tx.query(`SELECT action FROM audit_entry WHERE entity_id = $1 ORDER BY id DESC LIMIT 1`, [mailboxId])).rows[0].action);
    expect(action).toBe('mailbox.reconnect_needed');
    fake.revoked = false;
    fake.accessToken = 'ms-at-1';
    const url = new URL((await c.post('/mail/microsoft/connect', {})).body.url);
    expect((await c.post('/mail/microsoft/callback', { code: 'good-code', state: url.searchParams.get('state') })).status).toBe(200);
    expect((await c.get('/mail/status')).body.mailbox.status).toBe('connected');
  });
});

describe('one mailbox per person', () => {
  it('a person with another provider connected is told to disconnect it first', async () => {
    const other = await newUser(db, T, 'operations', { email: `imap.${run}@example.test` });
    await withTenant(db, T, (tx) => tx.query(
      `INSERT INTO mailbox (tenant_id, user_id, provider, address) VALUES (app_current_tenant(), $1, 'imap', $2)`, [other.id, other.email]));
    const oc = await new Client(api.base).signIn(other.email);
    fake.address = other.email;
    const url = new URL((await oc.post('/mail/microsoft/connect', {})).body.url);
    const r = await oc.post('/mail/microsoft/callback', { code: 'good-code', state: url.searchParams.get('state') });
    expect(r.status).toBe(409);
    expect(r.body.message).toMatch(/Disconnect your other mailbox first/);
    fake.address = user.email;
  });
});
