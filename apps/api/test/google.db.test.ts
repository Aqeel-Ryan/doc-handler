import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { ForbiddenMailboxWrite, Gmail, googleConfig, syncMailbox } from '@marsa/mail';
import type { Deps } from '@marsa/module-consistency';
import { FakeGoogle } from '../../../packages/mail/test/fake-google.ts';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/**
 * Google connector against a local fake server: no mailbox writes except the whitelist; dry run stores
 * nothing; linking; attachment cap; resume after restart; expired history; back-off; expired token state.
 * Nothing here talks to real Google.
 */
const run = randomUUID().slice(0, 8);
let db: Db;
let T: string;
let deps: Deps;
let api: Awaited<ReturnType<typeof startApi>>;
let fake: FakeGoogle;
let user: { id: string; email: string };
let c: Client;
let mailboxId: string;
const ref = `GG-${run.toUpperCase()}`;
let shipmentId: string;

// Sample PDFs are local data, kept out of git (CI has none): tests that need them are skipped without them.
const PDF = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../test-corpus/documents/05_packing_list.pdf');
const havePdf = fs.existsSync(PDF);
const corpus = havePdf ? fs.readFileSync(PDF) : Buffer.alloc(0);
// A valid PDF with a unique trailing comment, so every attachment has different bytes.
const pdf = (_n: number) => Buffer.concat([corpus, Buffer.from(`\n%${randomBytes(8).toString('hex')}\n`)]).toString('base64');
function mail(o: { id: string; subject: string; to?: string; attachments?: number; inReplyTo?: string }) {
  const b = 'B-1';
  const parts = [`--${b}\r\nContent-Type: text/plain\r\n\r\nHello\r\n`];
  for (let i = 0; i < (o.attachments ?? 0); i++) parts.push(`--${b}\r\nContent-Type: application/pdf; name="doc${i}.pdf"\r\nContent-Disposition: attachment; filename="doc${i}.pdf"\r\nContent-Transfer-Encoding: base64\r\n\r\n${pdf(i)}\r\n`);
  return [`Message-ID: <${o.id}-${run}@ext.example.test>`, o.inReplyTo ? `In-Reply-To: ${o.inReplyTo}` : null, 'Date: Tue, 20 Oct 2026 09:15:00 +0300',
    'From: agent@ext.example.test', `To: ${o.to ?? user.email}`, `Subject: ${o.subject}`, 'MIME-Version: 1.0', `Content-Type: multipart/mixed; boundary="${b}"`, '',
    parts.join('') + `--${b}--`].filter((x) => x !== null).join('\r\n');
}
const counts = () => withTenant(db, T, async (tx) => {
  const n = async (t: string) => (await tx.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n as number;
  return { mail: await n('mail_message'), links: await n('mail_link'), unmatched: await n('mail_unmatched'), documents: await n('document'), participants: await n('shipment_participant') };
});
const mbox = () => withTenant(db, T, async (tx) => (await tx.query(`SELECT * FROM mailbox WHERE id = $1`, [mailboxId])).rows[0]);
const sync = (at = new Date()) => syncMailbox(deps, googleConfig()!, T, mailboxId, at);

beforeAll(async () => {
  db = await setupDb();
  T = await newTenant(db, 'Google');
  deps = testDeps(db);
  (deps.queue as unknown as { handler: unknown }).handler = async () => {};
  fake = await new FakeGoogle().start();
  api = await startApi(deps);
  user = await newUser(db, T, 'operations', { email: `doc.${run}@example.test` });
  fake.address = user.email;
  c = await new Client(api.base).signIn(user.email);
  shipmentId = (await c.post('/shipments', { reference: ref })).body.id;
});
afterAll(async () => { await api.close(); await fake.stop(); await db.end(); });

describe('before Google is set up', () => {
  it('says "Not set up yet" and names what is missing', async () => {
    const s = (await c.get('/mail/status')).body;
    expect(s.configured).toBe(false);
    expect(s.missing).toEqual(['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'MAIL_TOKEN_KEY']);
    expect((await c.post('/mail/google/connect', { purpose: 'read' })).status).toBe(400);
    Object.assign(process.env, fake.env(), { MAIL_TOKEN_KEY: randomBytes(32).toString('base64') });
  });
});

describe('connect (read-only consent), on Google\'s own page', () => {
  it('asks only for read access, binds the round trip to the session, stores the token encrypted, verifies the email', async () => {
    const r = await c.post('/mail/google/connect', { purpose: 'read' });
    const url = new URL(r.body.url);
    expect(url.searchParams.get('scope')).toContain('gmail.readonly');
    expect(url.searchParams.get('scope')).not.toContain('gmail.send');
    const state = url.searchParams.get('state')!;
    // someone else's session cannot complete it
    const other = await new Client(api.base).signIn((await newUser(db, T, 'viewer')).email);
    expect((await other.post('/mail/google/callback', { code: 'good-code', state })).status).toBe(400);
    const cb = await c.post('/mail/google/callback', { code: 'good-code', state });
    expect(cb.body).toMatchObject({ ok: true, purpose: 'read', address: user.email });
    const st = (await c.get('/mail/status')).body;
    expect(st.mailbox).toMatchObject({ status: 'connected', sync_state: 'preview', send_allowed: false });
    expect(st.notice).toMatch(/visible to everyone who can see that shipment/);
    mailboxId = st.mailbox.id;
    const row = await mbox();
    expect(row.token_ciphertext).toMatch(/^v2\.default\./);
    expect(row.token_ciphertext).not.toContain('rt-1');
    expect((await c.get('/me')).body.user.email_verified_at).not.toBeNull();
  });
});

describe.skipIf(!havePdf)('dry run', () => {
  it('shows what would link and stores nothing', async () => {
    fake.add(mail({ id: 'old-1', subject: `Docs for ${ref}`, attachments: 1 }), { at: Date.now() - 3 * 86_400_000 });
    fake.add(mail({ id: 'old-2', subject: 'Unrelated' }), { at: Date.now() - 2 * 86_400_000 });
    const before = await counts();
    const p = (await c.get('/mail/preview')).body;
    expect(p).toMatchObject({ examined: 2, matched: 1, days: 14 });
    expect(p.shipments).toEqual([{ id: shipmentId, reference: ref, mails: 1 }]);
    expect(p.examples[0]).toMatchObject({ subject: `Docs for ${ref}`, reference: ref });
    expect(await counts()).toEqual(before);
    expect((await sync()).stoppedBy).toBe('not_active'); // nothing is read before Start
  });
});

describe.skipIf(!havePdf)('reading after Start', () => {
  it('default window: from the moment of Start; older mail is never read', async () => {
    expect((await c.post('/mail/start', { include_days: 0 })).body.started).toBe(true);
    const n = fake.add(mail({ id: 'new-1', subject: `Packing list ${ref}`, attachments: 1 }));
    fake.add(mail({ id: 'draft-1', subject: `Draft ${ref}` }), { labelIds: ['DRAFT'] });
    const r = await sync();
    expect(r).toMatchObject({ processed: 1, linked: 1, attachmentsAdded: 1, stoppedBy: null });
    const links = await withTenant(db, T, async (tx) => (await tx.query(`SELECT m.subject FROM mail_link l JOIN mail_message m ON m.id = l.mail_id WHERE l.shipment_id = $1`, [shipmentId])).rows);
    expect(links.map((x) => x.subject)).toEqual([`Packing list ${ref}`]);
    expect((await mbox()).cursor).toBe(String(fake.history));
    expect(n).toBeTruthy();
  });

  it('resumes from its cursor after a restart: only new mail is read, nothing twice', async () => {
    expect((await sync()).processed).toBe(0);
    fake.add(mail({ id: 'new-2', subject: `Invoice ${ref}`, attachments: 1 }));
    const r = await sync();
    expect(r).toMatchObject({ processed: 1, attachmentsAdded: 1 });
  });

  it('a cursor Google no longer knows: starts again from the window, without duplicates', async () => {
    const before = await counts();
    fake.minHistory = fake.history + 100;
    const r = await sync();
    expect(r.stoppedBy).toBeNull();
    expect(await counts()).toEqual(before);
    fake.minHistory = 0;
  });

  it('daily attachment cap: stops before the mail that would pass it, continues the next day', async () => {
    await c.post(`/mailboxes/${mailboxId}/limits`, { daily_cap: 3 });
    fake.add(mail({ id: 'big-1', subject: `Many docs ${ref}`, attachments: 2 }));
    const today = new Date();
    const r = await sync(today);
    expect(r.stoppedBy).toBe('cap');
    expect((await mbox()).last_error).toMatch(/limit reached/);
    const tomorrow = new Date(today.getTime() + 86_400_000);
    const r2 = await sync(tomorrow);
    expect(r2).toMatchObject({ processed: 1, attachmentsAdded: 2, stoppedBy: null });
    await c.post(`/mailboxes/${mailboxId}/limits`, { daily_cap: 100 });
  });

  it('errors back off', async () => {
    fake.failNext = 1;
    const at = new Date(Date.now() + 2 * 86_400_000);
    expect((await sync(at)).stoppedBy).toBe('error');
    expect(new Date((await mbox()).backoff_until).getTime()).toBeGreaterThan(at.getTime());
    expect((await sync(at)).stoppedBy).toBe('backoff');
    expect((await sync(new Date(at.getTime() + 2 * 60_000))).stoppedBy).toBeNull();
  });

  it('pause switch: nothing is read while paused; the Owner can pause any mailbox, others cannot', async () => {
    const owner = await new Client(api.base).signIn((await newUser(db, T, 'owner')).email);
    const stranger = await new Client(api.base).signIn((await newUser(db, T, 'manager')).email);
    expect((await stranger.post(`/mailboxes/${mailboxId}/pause`, { paused: true })).status).toBe(404);
    expect((await owner.post(`/mailboxes/${mailboxId}/pause`, { paused: true })).status).toBe(200);
    expect((await sync()).stoppedBy).toBe('paused');
    expect((await c.post(`/mailboxes/${mailboxId}/pause`, { paused: false })).status).toBe(200);
  });

  it('the Unmatched list is read live; linking one by hand attaches it', async () => {
    fake.add(mail({ id: 'lonely-1', subject: 'Please see attached', attachments: 1 }));
    await sync();
    const list = (await c.get('/mail/unmatched')).body as Array<{ provider_id: string; subject: string }>;
    const lonely = list.find((m) => m.subject === 'Please see attached')!;
    expect(lonely).toBeTruthy();
    const r = await c.post('/mail/unmatched/link', { provider_id: lonely.provider_id, shipment_id: shipmentId });
    expect(r.body).toMatchObject({ linked: 1 });
    expect(r.body.attachments[0].outcome).toBe('added');
  });
});

// Both blocks below build on the mail read above, so they skip with it.
describe.skipIf(!havePdf)('write whitelist', () => {
  it('no request other than reads (and OAuth) reached the mailbox in all of the above', () => {
    expect(fake.requests.length).toBeGreaterThan(10);
    expect(fake.forbiddenWrites()).toEqual([]);
    expect(fake.requests.some((r) => r.path.endsWith('/messages/send'))).toBe(false);
  });

  it('modify, trash, delete, labels and drafts are refused before any request is made', async () => {
    const g = new Gmail(googleConfig()!, { access_token: fake.accessToken, refresh_token: 'rt-1', expires_at: Date.now() + 3_600_000, scope: '' }, async () => {});
    const before = fake.requests.length;
    for (const [m, p] of [['POST', '/gmail/v1/users/me/messages/abc/modify'], ['POST', '/gmail/v1/users/me/messages/abc/trash'], ['DELETE', '/gmail/v1/users/me/messages/abc'],
      ['POST', '/gmail/v1/users/me/labels'], ['POST', '/gmail/v1/users/me/drafts'], ['PUT', '/gmail/v1/users/me/settings/filters'], ['POST', '/gmail/v1/users/me/messages/batchDelete']] as const) {
      await expect(g.attempt(m as 'POST', p)).rejects.toBeInstanceOf(ForbiddenMailboxWrite);
    }
    expect(fake.requests.length).toBe(before);
  });
});

describe.skipIf(!havePdf)('expired or revoked token', () => {
  it('shows "Reconnect needed" and stops reading, without errors piling up', async () => {
    fake.revoked = true;
    fake.accessToken = 'rotated-by-google';
    await withTenant(db, T, async (tx) => tx.query(`UPDATE mailbox SET backoff_until = NULL WHERE id = $1`, [mailboxId]));
    expect((await sync()).stoppedBy).toBe('reconnect');
    expect((await c.get('/mail/status')).body.mailbox.status).toBe('reconnect_needed');
    expect((await sync()).stoppedBy).toBe('not_active');
    const action = await withTenant(db, T, async (tx) => (await tx.query(`SELECT action FROM audit_entry WHERE entity_id = $1 ORDER BY id DESC LIMIT 1`, [mailboxId])).rows[0].action);
    expect(action).toBe('mailbox.reconnect_needed');
    // reconnecting brings it back
    fake.revoked = false;
    const url = new URL((await c.post('/mail/google/connect', { purpose: 'read' })).body.url);
    fake.accessToken = 'at-1';
    expect((await c.post('/mail/google/callback', { code: 'good-code', state: url.searchParams.get('state') })).status).toBe(200);
    expect((await c.get('/mail/status')).body.mailbox.status).toBe('connected');
  });
});
