import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Db } from '@marsa/db';
import { guardedFetchText, mailNet, replyDetector, smtpVerify, syncImap, systemDns, testImapConnection, type MailDns } from '@marsa/mail';
import type { Deps } from '@marsa/module-consistency';
import { FakeImap, FakeSmtp, makeCert, type TestCert } from '../../../packages/mail/test/fake-imap.ts';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/**
 * Zoho and other IMAP/SMTP mailboxes, end to end through the API, against in-process fake IMAP and SMTP
 * servers with TLS (certificate trusted through MAIL_EXTRA_CA, never by switching checks off). Nothing
 * here talks to a real mail server, DNS or Zoho.
 */
const run = randomUUID().slice(0, 8);
const domain = `zoho-${run}.example`;
let db: Db, T: string, deps: Deps, api: Awaited<ReturnType<typeof startApi>>;
let cert: TestCert, otherCert: TestCert, imap: FakeImap, smtp: FakeSmtp;
let owner: { id: string; email: string }, doc: { id: string; email: string };
let O: Client, D: Client;
let shipmentId: string, findingId: string, mailboxId: string;
const ref = `ZH-${run.toUpperCase()}`;
const customer = `buyer@cust${run}.example.test`;
const BODY_MARKER = `body-text-${run}-must-never-be-stored`;

// Everything printed while this file runs, to prove the password never appears in logs.
const captured: string[] = [];
const restore: Array<() => void> = [];
function capture() {
  for (const k of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    const orig = console[k];
    console[k] = (...a: unknown[]) => { captured.push(a.map(String).join(' ')); orig(...a); };
    restore.push(() => { console[k] = orig; });
  }
  for (const stream of [process.stdout, process.stderr]) {
    const orig = stream.write.bind(stream);
    stream.write = ((chunk: unknown, ...rest: unknown[]) => { captured.push(String(chunk)); return (orig as (...x: unknown[]) => boolean)(chunk, ...rest); }) as typeof stream.write;
    restore.push(() => { stream.write = orig; });
  }
}

const pdfBytes = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../test-corpus/documents/05_packing_list.pdf'));
const pdf = () => Buffer.concat([pdfBytes, Buffer.from(`\n%${randomBytes(8).toString('hex')}\n`)]).toString('base64');
function mail(o: { id: string; subject: string; attachments?: number; inReplyTo?: string; from?: string }) {
  const parts = [`--B\r\nContent-Type: text/plain\r\n\r\nHello ${BODY_MARKER}\r\n`];
  for (let i = 0; i < (o.attachments ?? 0); i++) parts.push(`--B\r\nContent-Type: application/pdf; name="doc${i}.pdf"\r\nContent-Disposition: attachment; filename="doc${i}.pdf"\r\nContent-Transfer-Encoding: base64\r\n\r\n${pdf()}\r\n`);
  return [`Message-ID: <${o.id}-${run}@ext.example.test>`, ...(o.inReplyTo ? [`In-Reply-To: ${o.inReplyTo}`, `References: ${o.inReplyTo}`] : []), 'Date: Tue, 20 Oct 2026 09:15:00 +0300',
    `From: ${o.from ?? 'agent@ext.example.test'}`, `To: ${doc.email}`, `Subject: ${o.subject}`, 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="B"', '', parts.join('') + '--B--'].join('\r\n');
}
const settings = (o: Partial<Record<string, unknown>> = {}) => ({
  email: doc.email, preset: 'zoho_org', imap_host: 'localhost', imap_port: imap.port, imap_security: 'tls', smtp_host: 'localhost', smtp_port: smtp.port, smtp_security: 'tls',
  username: doc.email, password: imap.password, ...o,
});
const counts = () => withTenant(db, T, async (tx) => {
  const n = async (t: string) => (await tx.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n as number;
  return { mail: await n('mail_message'), links: await n('mail_link'), unmatched: await n('mail_unmatched'), documents: await n('document'), participants: await n('shipment_participant'), mailboxes: await n('mailbox') };
});
const mbox = () => withTenant(db, T, async (tx) => (await tx.query(`SELECT * FROM mailbox WHERE id = $1`, [mailboxId])).rows[0]);
const sync = (at = new Date(), hooks = {}) => syncImap(deps, T, mailboxId, at, hooks);
const audits = (action: string) => withTenant(db, T, async (tx) => (await tx.query(`SELECT * FROM audit_entry WHERE action = $1 ORDER BY id`, [action])).rows);
const prepare = (o: Partial<{ to: string[]; subject: string; body: string }> = {}) => D.post('/messages/prepare', {
  finding_id: findingId, to: o.to ?? [customer], cc: [], subject: o.subject ?? 'Carton count', body: o.body ?? 'Could you confirm the carton count?', idempotency_key: randomUUID(),
});

const dns: MailDns = {
  lookup: async (h) => (h === 'localhost' ? [{ address: '127.0.0.1', family: 4 }] : h === 'imap.inside.example' ? [{ address: '10.0.0.7', family: 4 }] : systemDns.lookup(h)),
  mx: async (d) => (d === domain ? [{ exchange: 'mx.zoho.com', priority: 10 }] : d === `m365-${run}.example` ? [{ exchange: `m365-${run}-example.mail.protection.outlook.com`, priority: 0 }] : []),
  srv: async () => [],
};

// Test files can share a process: leave the environment exactly as it was found.
const envBefore = { ...process.env };

beforeAll(async () => {
  capture();
  db = await setupDb();
  T = await newTenant(db, 'Zoho');
  deps = testDeps(db);
  (deps.queue as unknown as { handler: unknown }).handler = async () => {};
  cert = await makeCert();
  otherCert = await makeCert();
  Object.assign(process.env, { MAIL_TOKEN_KEY: randomBytes(32).toString('base64'), MAIL_EXTRA_CA: cert.cert, MAIL_DEBUG: '1' });
  mailNet.dns = dns;
  mailNet.fetchText = async () => null;
  imap = await new FakeImap(cert).start();
  smtp = await new FakeSmtp(cert).start();
  api = await startApi(deps);
  owner = await newUser(db, T, 'owner', { email: `owner.${run}@example.test` });
  doc = await newUser(db, T, 'operations', { email: `doc.${run}@${domain}`, verified: false });
  imap.username = smtp.username = doc.email;
  O = await new Client(api.base).signIn(owner.email);
  D = await new Client(api.base).signIn(doc.email);
  shipmentId = (await D.post('/shipments', { reference: ref })).body.id;
  findingId = await withTenant(db, T, async (tx) => {
    await tx.query(`UPDATE shipment SET direction = 'import' WHERE id = $1`, [shipmentId]);
    return (await tx.query(`INSERT INTO finding (tenant_id, shipment_id, rule_id, rule_version, fingerprint, severity, mode, field_path, subject_key, title, detail, owner_party_role, evidence)
      VALUES (app_current_tenant(), $1, 'R2.package_count', '1', encode(sha256($2::bytea), 'hex'), 'blocking', 'live', 'cargo.package_count', 'packing_list', 'Packages differ', 'detail', 'consignee', '[]') RETURNING id`,
      [shipmentId, `f-${run}`])).rows[0].id;
  });
});
afterAll(async () => {
  for (const r of restore) r();
  mailNet.dns = systemDns;
  mailNet.fetchText = (u) => guardedFetchText(u);
  for (const k of Object.keys(process.env)) if (!(k in envBefore)) delete process.env[k];
  Object.assign(process.env, envBefore);
  await api.close(); await imap.stop(); await smtp.stop(); await db.end();
});

describe('connect screen', () => {
  it('offers IMAP with the Zoho presets; nothing connected yet', async () => {
    const s = (await D.get('/mail/status')).body;
    expect(s).toMatchObject({ imap_available: true, mailbox: null });
    expect(s.imap_presets.map((p: { id: string }) => p.id)).toEqual(['zoho_personal', 'zoho_org', 'zoho_other', 'other']);
    expect(s.imap_presets[1].settings).toMatchObject({ imap_host: 'imappro.zoho.com', imap_port: 993, smtp_host: 'smtppro.zoho.com', smtp_port: 465 });
  });

  it('detects Zoho from the MX, and refuses the password route for Microsoft 365', async () => {
    expect((await D.post('/mail/imap/detect', { email: doc.email })).body).toMatchObject({ kind: 'zoho', preset: 'zoho_org', mx: 'mx.zoho.com' });
    const ms = (await D.post('/mail/imap/detect', { email: `a@m365-${run}.example` })).body;
    expect(ms).toMatchObject({ kind: 'microsoft', message: expect.stringMatching(/^This mailbox is on Microsoft 365/) });
    const r = await D.post('/mail/imap/connect', settings({ email: `a@m365-${run}.example`, username: `a@m365-${run}.example` }));
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/Microsoft 365/);
  });
});

describe('problems are plain states, and nothing is saved', () => {
  it('wrong password', async () => {
    const before = await counts();
    const r = await D.post('/mail/imap/connect', settings({ password: 'not-the-app-password' }));
    expect(r.status).toBe(400);
    expect(r.body).toMatchObject({ reason: 'auth', message: expect.stringMatching(/Check your app password.*ask your administrator to allow IMAP/) });
    expect(await counts()).toEqual(before);
  });

  it('IMAP turned off for the account', async () => {
    imap.imapDisabled = true;
    const r = await D.post('/mail/imap/connect', settings());
    imap.imapDisabled = false;
    expect(r.body).toMatchObject({ reason: 'imap_disabled', message: expect.stringMatching(/Turn on IMAP Access.*administrator/) });
  });

  it('a certificate MARSA cannot verify is refused (never "accept anyway")', async () => {
    process.env.MAIL_EXTRA_CA = otherCert.cert;
    const n = imap.commands.length;
    const r = await D.post('/mail/imap/connect', settings());
    process.env.MAIL_EXTRA_CA = cert.cert;
    expect(r.body).toMatchObject({ reason: 'certificate' });
    expect(imap.commands.length).toBe(n);
  });

  it('SSRF guard: in production a private, loopback or metadata server is refused before connecting', async () => {
    // Production mode is passed to the guard directly (switching the whole API to production changes its cookies).
    const prod = { ...process.env, NODE_ENV: 'production' } as NodeJS.ProcessEnv;
    const before = imap.connections;
    const s = { imap_host: 'localhost', imap_port: imap.port, imap_security: 'tls' as const, smtp_host: 'localhost', smtp_port: smtp.port, smtp_security: 'tls' as const, username: doc.email };
    await expect(testImapConnection(s, imap.password, { env: prod })).rejects.toMatchObject({ kind: 'blocked', message: expect.stringMatching(/private or internal network/) });
    await expect(testImapConnection({ ...s, imap_host: 'imap.inside.example' }, imap.password, { env: prod })).rejects.toMatchObject({ kind: 'blocked' });
    await expect(testImapConnection({ ...s, imap_host: '169.254.169.254' }, imap.password, { env: prod })).rejects.toMatchObject({ kind: 'blocked' });
    await expect(smtpVerify({ host: 'localhost', port: smtp.port, security: 'tls' }, { username: doc.email, password: imap.password }, { env: prod })).rejects.toMatchObject({ kind: 'blocked' });
    expect(await guardedFetchText('https://localhost:1/mail/config-v1.1.xml', prod)).toBeNull();
    expect(await guardedFetchText('https://169.254.169.254/latest/meta-data/', prod)).toBeNull();
    expect(imap.connections).toBe(before);
    expect(smtp.authAttempts).toBe(0);
    // ...and outside production the same local server is allowed (development and tests).
    await expect(testImapConnection(s, imap.password)).resolves.toMatchObject({ sentFolder: 'Sent' });
  });
});

describe('connected, read-only', () => {
  it('Test connection signs in, then saves: password encrypted, never returned; the email becomes verified', async () => {
    const r = await D.post('/mail/imap/connect', settings());
    expect(r.body).toMatchObject({ ok: true, address: doc.email, sent_folder: 'Sent' });
    mailboxId = r.body.id;
    const row = await mbox();
    expect(row).toMatchObject({ provider: 'imap', status: 'connected', sync_state: 'preview', send_allowed: false, save_sent_copy: true, imap_host: 'localhost' });
    expect(row.password_ciphertext).toMatch(/^v2\.default\./);
    expect(row.password_ciphertext).not.toContain(imap.password);
    const status = (await D.get('/mail/status')).body;
    expect(status.mailbox).toMatchObject({ id: mailboxId, provider: 'imap', status: 'connected' });
    const shown = JSON.stringify([status, (await D.get('/mailboxes')).body, (await O.get('/mailboxes')).body]);
    expect(shown).not.toContain(imap.password);
    expect(shown).not.toContain('password_ciphertext');
    expect(shown).not.toContain(row.password_ciphertext);
    expect((await D.get('/me')).body.user.email_verified_at).not.toBeNull();
  });

  it('dry run: shows what would link and stores nothing; no flag changes', async () => {
    imap.add(mail({ id: 'old-1', subject: `Docs for ${ref}`, attachments: 1 }), { at: new Date(Date.now() - 3 * 86_400_000) });
    imap.add(mail({ id: 'old-2', subject: 'Unrelated' }), { at: new Date(Date.now() - 2 * 86_400_000) });
    const flags = imap.flagsSnapshot();
    const before = await counts();
    const p = (await D.get('/mail/preview')).body;
    expect(p).toMatchObject({ examined: 2, matched: 1, days: 14 });
    expect(p.shipments).toEqual([{ id: shipmentId, reference: ref, mails: 1 }]);
    expect(await counts()).toEqual(before);
    expect(imap.flagsSnapshot()).toBe(flags);
    expect((await sync()).stoppedBy).toBe('not_active'); // nothing is read before Start
  });

  it('after Start (from now): new mail is linked, its PDF goes through the upload path as source=email, the owner joins the shipment, no body is kept', async () => {
    expect((await D.post('/mail/start', { include_days: 0 })).body.started).toBe(true);
    imap.add(mail({ id: 'new-1', subject: `Packing list ${ref}`, attachments: 1 }));
    const flags = imap.flagsSnapshot();
    const r = await sync();
    expect(r).toMatchObject({ processed: 1, linked: 1, attachmentsAdded: 1, stoppedBy: null });
    expect(imap.flagsSnapshot()).toBe(flags); // still unread on the server
    await withTenant(db, T, async (tx) => {
      const m = (await tx.query(`SELECT * FROM mail_message WHERE subject = $1`, [`Packing list ${ref}`])).rows;
      expect(m).toHaveLength(1);
      expect(m[0]).toMatchObject({ source: 'imap', from_addr: 'agent@ext.example.test', to_addrs: [doc.email], provider_id: `1000:3` });
      expect(m[0].message_id).toBe(`<new-1-${run}@ext.example.test>`);
      expect(m[0].attachments).toEqual([expect.objectContaining({ filename: 'doc0.pdf', mime_type: 'application/pdf', outcome: 'added' })]);
      const link = (await tx.query(`SELECT rule, matched_ref FROM mail_link WHERE mail_id = $1`, [m[0].id])).rows[0];
      expect(link).toEqual({ rule: 'reference', matched_ref: ref });
      const src = (await tx.query(`SELECT e.source FROM document d JOIN document_version v ON v.document_id = d.id JOIN ingest_envelope e ON e.id = v.envelope_id WHERE d.shipment_id = $1`, [shipmentId])).rows;
      expect(src.map((x) => x.source)).toEqual(['email']);
      const people = (await tx.query(`SELECT user_id, source FROM shipment_participant WHERE shipment_id = $1 AND removed_at IS NULL`, [shipmentId])).rows;
      expect(people).toContainEqual({ user_id: doc.id, source: 'creator' } as never);
      // the body is never stored anywhere
      const everything = JSON.stringify([(await tx.query(`SELECT * FROM mail_message`)).rows, (await tx.query(`SELECT * FROM audit_entry`)).rows, (await tx.query(`SELECT * FROM mailbox`)).rows]);
      expect(everything).not.toContain(BODY_MARKER);
    });
    expect((await audits('mail.linked')).length).toBe(1);
  });

  it('only whitelisted IMAP commands were ever used, and no flag was ever changed', () => {
    const used = new Set(imap.verbs());
    const allowed = new Set(['CAPABILITY', 'NOOP', 'LOGIN', 'LIST', 'EXAMINE', 'STATUS', 'UID SEARCH', 'UID FETCH', 'LOGOUT', 'STARTTLS']);
    expect([...used].filter((v) => !allowed.has(v))).toEqual([]);
    expect(imap.commands.filter((c) => / UID FETCH /.test(c) && /BODY\[\]/.test(c.replace('BODY.PEEK[]', '')))).toEqual([]);
    expect(imap.folder('INBOX').mails.every((m) => m.flags.size === 0)).toBe(true);
  });

  it('resumes from the last UID; reading again adds nothing', async () => {
    expect((await sync()).processed).toBe(0);
    expect((await mbox()).cursor).toBe('3');
  });

  it('UIDVALIDITY changes: reads again from the window start without duplicates, then carries on', async () => {
    const before = await counts();
    imap.renumber();
    const r = await sync();
    expect(r.stoppedBy).toBeNull();
    expect(await counts()).toEqual(before);
    expect((await mbox()).cursor_validity).toBe('1001');
    expect((await audits('mailbox.uidvalidity_changed'))[0].data).toEqual({ from: '1000', to: '1001' });
    imap.add(mail({ id: 'new-2', subject: `Invoice ${ref}`, attachments: 1 }));
    expect(await sync()).toMatchObject({ processed: 1, attachmentsAdded: 1 });
  });

  it('daily attachment cap: stops before the mail that would pass it, continues the next day', async () => {
    await D.post(`/mailboxes/${mailboxId}/limits`, { daily_cap: 3 });
    imap.add(mail({ id: 'big-1', subject: `Many docs ${ref}`, attachments: 2 }));
    const today = new Date();
    expect((await sync(today)).stoppedBy).toBe('cap');
    expect((await mbox()).last_error).toMatch(/limit reached/);
    expect(await sync(new Date(today.getTime() + 86_400_000))).toMatchObject({ processed: 1, attachmentsAdded: 2, stoppedBy: null });
    await D.post(`/mailboxes/${mailboxId}/limits`, { daily_cap: 100 });
  });

  it('pause switch: nothing is read while paused; the Owner can pause it, a colleague cannot', async () => {
    const other = await new Client(api.base).signIn((await newUser(db, T, 'manager')).email);
    expect((await other.post(`/mailboxes/${mailboxId}/pause`, { paused: true })).status).toBe(404);
    expect((await O.post(`/mailboxes/${mailboxId}/pause`, { paused: true })).status).toBe(200);
    const n = imap.connections;
    expect((await sync(new Date(Date.now() + 2 * 86_400_000))).stoppedBy).toBe('paused');
    expect(imap.connections).toBe(n);
    expect((await D.post(`/mailboxes/${mailboxId}/pause`, { paused: false })).status).toBe(200);
  });

  it('Unmatched mail is listed live; linking one by hand files its attachment', async () => {
    imap.add(mail({ id: 'lonely-1', subject: 'Please see attached', attachments: 1 }));
    await sync(new Date(Date.now() + 2 * 86_400_000));
    const list = (await D.get('/mail/unmatched')).body as Array<{ provider_id: string; subject: string }>;
    const lonely = list.find((m) => m.subject === 'Please see attached')!;
    expect(lonely.provider_id).toMatch(/^1001:\d+$/);
    const r = await D.post('/mail/unmatched/link', { provider_id: lonely.provider_id, shipment_id: shipmentId });
    expect(r.body).toMatchObject({ linked: 1, attachments: [{ outcome: 'added' }] });
  });
});

describe('when the server or the password stops working', () => {
  const later = (days: number, min = 0) => new Date(Date.now() + days * 86_400_000 + min * 60_000);

  it('a changed password: "Reconnect needed" with "Check your app password", reading stops; Try again brings it back', async () => {
    const real = imap.password;
    imap.password = 'changed-in-zoho';
    expect((await sync(later(3))).stoppedBy).toBe('reconnect');
    const s = (await D.get('/mail/status')).body.mailbox;
    expect(s).toMatchObject({ status: 'reconnect_needed', status_reason: 'auth', last_error: expect.stringMatching(/Check your app password/) });
    expect((await sync(later(3))).stoppedBy).toBe('not_active');
    imap.password = real;
    expect((await D.post(`/mailboxes/${mailboxId}/retest`)).body).toEqual({ ok: true });
    expect((await mbox()).status).toBe('connected');
  });

  it('a server that is down backs off, and after repeated failures shows "Reconnect needed"', async () => {
    await imap.stop();
    let at = later(4);
    expect((await sync(at)).stoppedBy).toBe('error');
    expect((await mbox()).last_error).toMatch(/attempt 1\); trying again in 1 min/);
    expect((await sync(at)).stoppedBy).toBe('backoff');
    for (let i = 2; i <= 4; i++) { at = new Date(at.getTime() + 61 * 60_000); expect((await sync(at)).stoppedBy).toBe('error'); }
    at = new Date(at.getTime() + 61 * 60_000);
    expect((await sync(at)).stoppedBy).toBe('reconnect');
    expect(await mbox()).toMatchObject({ status: 'reconnect_needed', status_reason: 'unreachable', last_error: expect.stringMatching(/could not reach the mail server 5 times/) });
    await imap.start(imap.port);
    expect((await D.post(`/mailboxes/${mailboxId}/retest`)).body).toEqual({ ok: true });
    expect(await mbox()).toMatchObject({ status: 'connected', failures: 0, backoff_until: null });
  });
});

describe('sending (Sandbox)', () => {
  it('needs its own step: "Allow MARSA to send from this mailbox" tests the SMTP sign-in and sends nothing', async () => {
    expect((await prepare()).body.message).toMatch(/Allow MARSA to send/);
    const r = await D.post(`/mailboxes/${mailboxId}/allow-send`);
    expect(r.body).toEqual({ send_allowed: true, sent_folder: 'Sent' });
    expect(smtp.authAttempts).toBeGreaterThan(0);
    expect(smtp.sent).toHaveLength(0);
    expect((await O.post(`/mailboxes/${mailboxId}/allow-send`)).status).toBe(403); // the owner of the mailbox only
  });

  it('Send now: goes to the Owner with [SANDBOX], From is the mailbox, our own Message-ID; one copy saved in Sent; recorded', async () => {
    const sentBefore = imap.folder('Sent').mails.length;
    const p = await prepare();
    expect(p.body).toMatchObject({ sandbox: true, delivered_to: [owner.email], delivered_subject: '[SANDBOX] Carton count', from: doc.email });
    const s = await D.post(`/messages/${p.body.id}/send`, { content_hash: p.body.content_hash, acknowledge_new_recipients: true });
    expect(s.body).toMatchObject({ status: 'sent', sandbox: true, delivered_to: [owner.email], sent_copy: 'saved' });
    expect(smtp.sent).toHaveLength(1);
    const m = smtp.sent[0]!;
    expect(m).toMatchObject({ from: doc.email, to: [owner.email] });
    expect(m.raw).toMatch(new RegExp(`^From: ${doc.email}$`, 'm'));
    expect(m.raw).toMatch(/^Subject: \[SANDBOX\] Carton count$/m);
    expect(m.raw).not.toContain(customer);
    const messageId = m.raw.match(/^Message-ID: (<.+>)$/m)![1]!;
    expect(messageId).toMatch(new RegExp(`@${domain.replace(/\./g, '\\.')}>$`));
    const sent = imap.folder('Sent').mails;
    expect(sent.length - sentBefore).toBe(1);
    expect([...sent.at(-1)!.flags]).toEqual(['\\Seen']);
    expect(sent.at(-1)!.raw.toString()).toContain(messageId);
    const row = await withTenant(db, T, async (tx) => (await tx.query(`SELECT * FROM outbound_message WHERE id = $1`, [p.body.id])).rows[0]);
    expect(row).toMatchObject({ status: 'sent', rfc_message_id: messageId, sent_copy: 'saved', in_reply_to: null });
    expect((await audits('message.sent')).at(-1).data).toMatchObject({ provider: 'imap', sandbox: true, message_id: messageId, sent_copy: 'saved' });
    expect((await D.get(`/shipments/${shipmentId}/messages`)).body[0]).toMatchObject({ subject: 'Carton count', sandbox: true });
  });

  it('a double click or a retry sends once', async () => {
    const before = smtp.sent.length;
    const p = await prepare();
    const b = { content_hash: p.body.content_hash, acknowledge_new_recipients: true };
    const [x, y] = await Promise.all([D.post(`/messages/${p.body.id}/send`, b), D.post(`/messages/${p.body.id}/send`, b)]);
    expect([x.status, y.status]).toEqual([200, 200]);
    expect((await D.post(`/messages/${p.body.id}/send`, b)).body.status).toBe('sent');
    expect(smtp.sent.length - before).toBe(1);
  });

  it('a different content hash is refused and audited; nothing sent', async () => {
    const before = smtp.sent.length;
    const p = await prepare();
    const r = await D.post(`/messages/${p.body.id}/send`, { content_hash: '0'.repeat(64), acknowledge_new_recipients: true });
    expect(r.status).toBe(409);
    expect(smtp.sent.length).toBe(before);
    expect((await audits('permission.denied')).some((a) => a.data.reason === 'content_hash_mismatch')).toBe(true);
  });

  it('hourly cap and "Pause sending"', async () => {
    await withTenant(db, T, (tx) => tx.query(`UPDATE mailbox SET hourly_send_cap = 2 WHERE id = $1`, [mailboxId]));
    const p = await prepare();
    expect((await D.post(`/messages/${p.body.id}/send`, { content_hash: p.body.content_hash, acknowledge_new_recipients: true })).status).toBe(429);
    await withTenant(db, T, (tx) => tx.query(`UPDATE mailbox SET hourly_send_cap = 20 WHERE id = $1`, [mailboxId]));
    expect((await O.post(`/mailboxes/${mailboxId}/send-pause`, { paused: true })).status).toBe(200);
    expect((await prepare()).body.message).toMatch(/paused/);
    expect((await D.post(`/mailboxes/${mailboxId}/send-pause`, { paused: false })).status).toBe(200);
  });

  it('a reply to it marks the chase replied and files its attachment; the follow-up answers the conversation', async () => {
    const first = await withTenant(db, T, async (tx) => (await tx.query(`SELECT * FROM outbound_message WHERE status = 'sent' ORDER BY sent_at LIMIT 1`)).rows[0]);
    imap.add(mail({ id: 'answer-1', subject: 'Re: [SANDBOX] Carton count', attachments: 1, inReplyTo: first.rfc_message_id, from: customer }));
    const r = await sync(new Date(Date.now() + 6 * 86_400_000), replyDetector(deps));
    expect(r).toMatchObject({ processed: 1, attachmentsAdded: 1 });
    const after = await withTenant(db, T, async (tx) => (await tx.query(`SELECT replied_at FROM outbound_message WHERE id = $1`, [first.id])).rows[0]);
    expect(after.replied_at).not.toBeNull();
    expect((await audits('message.reply_received'))[0].data).toMatchObject({ from: customer });
    const p = await prepare({ subject: 'Carton count (follow-up)' });
    await D.post(`/messages/${p.body.id}/send`, { content_hash: p.body.content_hash, acknowledge_new_recipients: true });
    const raw = smtp.sent.at(-1)!.raw;
    expect(raw).toMatch(new RegExp(`^In-Reply-To: <answer-1-${run}@ext\\.example\\.test>$`, 'm'));
    expect(raw).toMatch(new RegExp(`^References: .*${first.rfc_message_id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'm'));
  });

  it('"Save a copy in Sent" off: nothing is appended', async () => {
    expect((await D.post(`/mailboxes/${mailboxId}/sent-copy`, { save_sent_copy: false })).body).toEqual({ save_sent_copy: false });
    const n = imap.folder('Sent').mails.length;
    const p = await prepare({ subject: 'No copy' });
    expect((await D.post(`/messages/${p.body.id}/send`, { content_hash: p.body.content_hash, acknowledge_new_recipients: true })).body.sent_copy).toBe('off');
    expect(imap.folder('Sent').mails.length).toBe(n);
    await D.post(`/mailboxes/${mailboxId}/sent-copy`, { save_sent_copy: true });
  });

  it('Sandbox to your own inbox: the copy that arrives is not a reply; your answer to it from the same address is', async () => {
    const p = await prepare({ subject: 'Self reply check' });
    await D.post(`/messages/${p.body.id}/send`, { content_hash: p.body.content_hash, acknowledge_new_recipients: true });
    const sent = await withTenant(db, T, async (tx) => (await tx.query(`SELECT rfc_message_id FROM outbound_message WHERE id = $1`, [p.body.id])).rows[0].rfc_message_id as string);
    const copy = smtp.sent.at(-1)!.raw;
    imap.add(copy);
    await sync(new Date(Date.now() + 7 * 86_400_000), replyDetector(deps));
    const replied = () => withTenant(db, T, async (tx) => (await tx.query(`SELECT replied_at FROM outbound_message WHERE id = $1`, [p.body.id])).rows[0].replied_at);
    expect(await replied()).toBeNull();
    imap.add(mail({ id: 'self-answer', subject: `Re: [SANDBOX] Self reply check ${ref}`, inReplyTo: sent, from: doc.email }));
    await sync(new Date(Date.now() + 7 * 86_400_000), replyDetector(deps));
    expect(await replied()).not.toBeNull();
  });

  it('APPEND went only to Sent, and only after a send; INBOX flags never changed', () => {
    const appends = imap.commands.filter((c) => / APPEND /.test(c));
    expect(appends.length).toBeGreaterThan(0);
    expect(appends.every((c) => /APPEND "Sent" \(\\Seen\)/.test(c))).toBe(true);
    expect(imap.folder('INBOX').mails.every((m) => m.flags.size === 0)).toBe(true);
  });
});

describe('disconnect, and the password in logs', () => {
  it('disconnect deletes the stored password', async () => {
    expect((await D.post(`/mailboxes/${mailboxId}/disconnect`)).body).toEqual({ disconnected: true });
    expect(await mbox()).toMatchObject({ status: 'disconnected', password_ciphertext: null, send_allowed: false });
  });

  it('the password never appeared in any log line, audit entry or stored column (MAIL_DEBUG was on)', async () => {
    expect(captured.length).toBeGreaterThan(0);
    expect(captured.filter((l) => l.includes(imap.password))).toEqual([]);
    expect(captured.filter((l) => l.includes('changed-in-zoho'))).toEqual([]);
    const all = await withTenant(db, T, async (tx) => JSON.stringify([(await tx.query(`SELECT * FROM audit_entry`)).rows, (await tx.query(`SELECT * FROM mailbox`)).rows, (await tx.query(`SELECT * FROM outbound_message`)).rows]));
    expect(all).not.toContain(imap.password);
  });
});
