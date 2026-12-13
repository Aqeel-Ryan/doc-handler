import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPool, withTenant, type Db } from '@spot/db';
import {
  connectImap, decryptJson, decryptTokens, disconnectMailbox, finishOAuth, listMailboxes, MailboxError, MailProblem, pauseMailbox, setAllowSend, startOAuth, startReading,
  INSIDE_MAIL_NOTE, SEND_SCOPE, type MailActor, type OAuthConfigs,
} from '../src/index.ts';
import { FakeImap, FakeSmtp, makeCert, type TestCert } from './fake-imap.ts';
import { FakeGoogle } from './fake-google.ts';
import { FakeGraph } from './fake-graph.ts';

/**
 * The mailbox service against a fresh database, a fake IMAP and SMTP server, and fake Google and Microsoft endpoints. No real mailbox is contacted.
 */
let app: Db, owner: Db, cert: TestCert, imap: FakeImap, smtp: FakeSmtp, google: FakeGoogle, graph: FakeGraph;
let tenant: string, otherTenant: string;
let boss: MailActor, sara: MailActor, omar: MailActor;
const ids = { boss: '', sara: '', omar: '' };
const PASSWORD = 'app-pass-Z9x!7q';
const ADDRESS = 'person@zoho-test.example';

const net = () => ({ ca: cert.cert, env: { ...process.env, MAIL_EXTRA_CA: cert.cert } as NodeJS.ProcessEnv });
const imapInput = (viewer: MailActor, kind: 'personal' | 'common' = 'personal', over: Record<string, unknown> = {}) => ({
  viewer, kind, address: ADDRESS, password: PASSWORD, imapHost: 'localhost', imapPort: imap.port, imapSecurity: 'tls' as const, smtpHost: 'localhost', smtpPort: smtp.port, smtpSecurity: 'tls' as const, ...over,
});
const inTenant = <T>(t: string, f: Parameters<typeof withTenant<T>>[2]) => withTenant(app, t, f);
const configs = (): OAuthConfigs => ({
  google: { clientId: 'c', clientSecret: 's', redirectUri: 'http://localhost/cb', authUrl: `${google.base}/auth`, tokenUrl: `${google.base}/token`, revokeUrl: `${google.base}/revoke`, apiBase: google.base },
  microsoft: { clientId: 'c', clientSecret: 's', redirectUri: 'http://localhost/cb', authUrl: `${graph.base}/authorize`, tokenUrl: `${graph.base}/token`, apiBase: graph.base },
});
// Checks read the database as its owner, still inside one company (row-level security applies to the owner too).
const asOwner = <T>(t: string, f: Parameters<typeof withTenant<T>>[2]) => withTenant(owner, t, f);
const row = async (id: string) => asOwner(tenant, async (tx) => (await tx.query(`SELECT * FROM mailbox WHERE id = $1`, [id])).rows[0]);
const audits = async (action: string, entityId?: string) => asOwner(tenant, async (tx) => (await tx.query(`SELECT * FROM audit_entry WHERE action = $1 AND ($2::text IS NULL OR entity_id = $2) ORDER BY id`, [action, entityId ?? null])).rows);
const count = async (sql: string) => asOwner(tenant, async (tx) => (await tx.query(sql)).rows[0].n as number);

async function makeCompany(name: string) {
  const t = randomUUID();
  await asOwner(t, (tx) => tx.query(`INSERT INTO company (id, name) VALUES ($1, $2)`, [t, name]));
  const user = (role: string, label: string) => asOwner(t, async (tx) =>
    (await tx.query(`INSERT INTO app_user (tenant_id, email, display_name, role) VALUES ($1, $2, $3, $4) RETURNING id`, [t, `${label.toLowerCase()}-${randomUUID().slice(0, 6)}@acme.example`, label, role])).rows[0].id as string);
  return { t, user };
}

beforeAll(async () => {
  app = createPool(process.env.DATABASE_URL);
  owner = createPool(process.env.DATABASE_OWNER_URL);
  cert = await makeCert();
  imap = await new FakeImap(cert).start();
  smtp = await new FakeSmtp(cert).start();
  google = await new FakeGoogle().start();
  graph = await new FakeGraph().start();
  const a = await makeCompany('Acme Freight');
  tenant = a.t;
  ids.boss = await a.user('admin', 'Boss'); ids.sara = await a.user('coordinator', 'Sara'); ids.omar = await a.user('coordinator', 'Omar');
  boss = { userId: ids.boss, role: 'admin' }; sara = { userId: ids.sara, role: 'coordinator' }; omar = { userId: ids.omar, role: 'coordinator' };
  otherTenant = (await makeCompany('Other Co')).t;
});
afterAll(async () => {
  await Promise.all([imap.stop(), smtp.stop(), google.stop(), graph.stop()]);
  await app.end(); await owner.end();
});
beforeEach(async () => {
  await owner.query(`DELETE FROM mailbox_registry`);
  for (const t of [tenant, otherTenant]) await asOwner(t, (tx) => tx.query(`DELETE FROM mailbox`));
  await owner.query(`DELETE FROM oauth_state_use`);
  imap.username = smtp.username = ADDRESS; imap.password = smtp.password = PASSWORD;
  imap.commands = []; smtp.sent = []; smtp.authAttempts = 0;
  google.grantedScope = 'openid email https://www.googleapis.com/auth/gmail.readonly'; google.address = 'sara@acme.example'; google.revoked = false; google.requests = [];
  graph.grantedScope = 'openid email offline_access https://graph.microsoft.com/User.Read https://graph.microsoft.com/Mail.Read'; graph.address = 'sara@acme.example';
});

describe('connectImap', () => {
  it('tests IMAP and SMTP through the guard, seals the password, never stores it clear, and carries the inside-mail note', async () => {
    const r = await inTenant(tenant, (tx) => connectImap(tx, imapInput(sara), net()));
    expect(r).toMatchObject({ kind: 'personal', provider: 'imap', address: ADDRESS, sentFolder: 'Sent', reconnect: false, insideMailNote: INSIDE_MAIL_NOTE });
    expect(r.insideMailNote).toBe('This mailbox does not tell us who really sent a mail, so mail from inside your company will go to a person.');
    // both servers were signed in to, and nothing was sent
    expect(imap.commands.some((c) => /LOGIN/.test(c))).toBe(true);
    expect(smtp.authAttempts).toBeGreaterThan(0);
    expect(smtp.sent).toEqual([]);

    const m = await row(r.id);
    expect(m.kind).toBe('personal'); expect(m.send_allowed).toBe(true); expect(m.status).toBe('connected'); expect(m.user_id).toBe(ids.sara);
    // sealed: a bound record, not the password, and the whole row holds the password nowhere
    expect(m.password_ciphertext).toMatch(/^v3\./);
    expect(JSON.stringify(m)).not.toContain(PASSWORD);
    expect(decryptJson<{ password: string }>(m.password_ciphertext, `mailbox.password:${r.id}`).password).toBe(PASSWORD);
    expect(() => decryptJson(m.password_ciphertext, `mailbox.password:${randomUUID()}`)).toThrow();   // another row cannot open it
    expect((await owner.query(`SELECT 1 FROM mailbox_registry WHERE mailbox_id = $1 AND tenant_id = $2`, [r.id, tenant])).rowCount).toBe(1);
    const a = await audits('mailbox.connected', r.id);
    expect(a).toHaveLength(1);
    expect(a[0].actor).toBe(`user:${ids.sara}`);
    expect(JSON.stringify(a[0].data)).not.toContain(PASSWORD);
  });

  it('a wrong IMAP password or SMTP password saves nothing', async () => {
    await expect(inTenant(tenant, (tx) => connectImap(tx, imapInput(sara, 'personal', { password: 'wrong' }), net()))).rejects.toMatchObject({ kind: 'auth' });
    smtp.password = 'changed-on-smtp-only';
    await expect(inTenant(tenant, (tx) => connectImap(tx, imapInput(sara), net()))).rejects.toBeInstanceOf(MailProblem);
    expect(await count(`SELECT count(*)::int AS n FROM mailbox`)).toBe(0);
  });

  it('a reconnect with no password keeps the stored one', async () => {
    const first = await inTenant(tenant, (tx) => connectImap(tx, imapInput(sara), net()));
    const again = await inTenant(tenant, (tx) => connectImap(tx, imapInput(sara, 'personal', { password: null }), net()));
    expect(again).toMatchObject({ id: first.id, reconnect: true });
  });

  it('refuses a server name on a private network in production (the guard), and a bad address', async () => {
    const prod = { ...net(), env: { ...net().env, NODE_ENV: 'production' } as NodeJS.ProcessEnv };
    await expect(inTenant(tenant, (tx) => connectImap(tx, imapInput(sara, 'personal', { imapHost: '127.0.0.1' }), prod))).rejects.toMatchObject({ kind: 'blocked' });
    await expect(inTenant(tenant, (tx) => connectImap(tx, imapInput(sara, 'personal', { address: 'nope' }), net()))).rejects.toMatchObject({ code: 'invalid_input' });
  });

  it('one personal mailbox per person; the same address cannot be connected twice in a company', async () => {
    await inTenant(tenant, (tx) => connectImap(tx, imapInput(sara), net()));
    await expect(inTenant(tenant, (tx) => connectImap(tx, imapInput(omar), net()))).rejects.toMatchObject({ code: 'address_in_use' });
    imap.username = smtp.username = 'second@zoho-test.example';
    await expect(inTenant(tenant, (tx) => connectImap(tx, imapInput(sara, 'personal', { address: 'second@zoho-test.example' }), net()))).rejects.toMatchObject({ code: 'already_connected' });
  });
});

describe('the common mailbox', () => {
  it('only the Admin connects it, and it never sends', async () => {
    await expect(inTenant(tenant, (tx) => connectImap(tx, imapInput(sara, 'common'), net()))).rejects.toMatchObject({ code: 'admin_only' });
    const r = await inTenant(tenant, (tx) => connectImap(tx, imapInput(boss, 'common', { smtpHost: undefined }), net()));
    expect(r.kind).toBe('common');
    expect(smtp.authAttempts).toBe(0);   // a mailbox that never sends is not signed in to SMTP
    const m = await row(r.id);
    expect(m).toMatchObject({ kind: 'common', send_allowed: false, smtp_host: null });
  });

  it('refuses to be allowed to send: the function refuses AND the database constraint refuses a direct UPDATE', async () => {
    const r = await inTenant(tenant, (tx) => connectImap(tx, imapInput(boss, 'common'), net()));
    await expect(inTenant(tenant, (tx) => setAllowSend(tx, boss, r.id, true, net()))).rejects.toMatchObject({ code: 'common_never_sends' });
    await expect(inTenant(tenant, (tx) => tx.query(`UPDATE mailbox SET send_allowed = true WHERE id = $1`, [r.id]))).rejects.toMatchObject({ code: '23514', constraint: 'mailbox_common_never_sends' });
    expect((await row(r.id)).send_allowed).toBe(false);
    expect(await audits('mailbox.send_allowed', r.id)).toHaveLength(0);
  });

  it('there is at most one per company (function and index), but another company may have its own', async () => {
    await inTenant(tenant, (tx) => connectImap(tx, imapInput(boss, 'common'), net()));
    imap.username = smtp.username = 'rfq2@zoho-test.example';
    await expect(inTenant(tenant, (tx) => connectImap(tx, imapInput(boss, 'common', { address: 'rfq2@zoho-test.example' }), net()))).rejects.toMatchObject({ code: 'common_exists' });
    // the index alone refuses too
    await expect(inTenant(tenant, (tx) => tx.query(
      `INSERT INTO mailbox (tenant_id, user_id, kind, provider, address) VALUES (app_current_tenant(), $1, 'common', 'imap', 'rfq3@acme.example')`, [ids.boss]))).rejects.toMatchObject({ code: '23505', constraint: 'mailbox_one_common_uq' });
    const b = await asOwner(otherTenant, async (tx) => (await tx.query(`INSERT INTO app_user (tenant_id, email, display_name, role) VALUES ($1, $2, 'B2', 'admin') RETURNING id`, [otherTenant, `b2-${randomUUID().slice(0, 6)}@other.example`])).rows[0].id as string);
    await withTenant(app, otherTenant, (tx) => tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address) VALUES (app_current_tenant(), $1, 'common', 'imap', 'rfq@other.example')`, [b]));
  });

  it('after it is disconnected a new one may be connected', async () => {
    const r = await inTenant(tenant, (tx) => connectImap(tx, imapInput(boss, 'common'), net()));
    expect(await inTenant(tenant, (tx) => disconnectMailbox(tx, boss, r.id))).toBe(true);
    imap.username = smtp.username = 'rfq2@zoho-test.example';
    await inTenant(tenant, (tx) => connectImap(tx, imapInput(boss, 'common', { address: 'rfq2@zoho-test.example' }), net()));
  });
});

describe('sending is its own consent', () => {
  it('connecting a personal one allows it; setAllowSend takes it back and gives it again (SMTP sign-in tested again, Sent folder found), and can be taken back', async () => {
    const r = await inTenant(tenant, (tx) => connectImap(tx, imapInput(sara), net()));
    expect((await row(r.id)).send_allowed).toBe(true);
    const before = smtp.authAttempts;
    expect(await inTenant(tenant, (tx) => setAllowSend(tx, sara, r.id, true, net()))).toEqual({ sendAllowed: true, sentFolder: 'Sent' });
    expect(smtp.authAttempts).toBeGreaterThan(before);
    expect(smtp.sent).toEqual([]);
    expect((await row(r.id)).send_allowed).toBe(true);
    // only the person whose mailbox it is gives the consent; the Admin may switch it off; another coordinator cannot even see it
    await expect(inTenant(tenant, (tx) => setAllowSend(tx, boss, r.id, true, net()))).rejects.toMatchObject({ code: 'forbidden' });
    await expect(inTenant(tenant, (tx) => setAllowSend(tx, omar, r.id, false, net()))).rejects.toMatchObject({ code: 'not_found' });
    await inTenant(tenant, (tx) => setAllowSend(tx, boss, r.id, false, net()));
    expect((await row(r.id)).send_allowed).toBe(false);
    expect((await audits('mailbox.send_allowed', r.id)).length).toBe(1);
    expect((await audits('mailbox.send_disallowed', r.id)).length).toBe(1);
  });

  it('a wrong SMTP sign-in does not allow it', async () => {
    const r = await inTenant(tenant, (tx) => connectImap(tx, imapInput(sara), net()));
    smtp.password = 'rotated';
    await inTenant(tenant, (tx) => tx.query(`UPDATE mailbox SET send_allowed = false WHERE id = $1`, [r.id]));
    await expect(inTenant(tenant, (tx) => setAllowSend(tx, sara, r.id, true, net()))).rejects.toMatchObject({ kind: 'auth' });
    expect((await row(r.id)).send_allowed).toBe(false);
  });
});

describe('who may connect a personal mailbox', () => {
  it('a coordinator, or an Owner marked also a coordinator; never the Admin, a manager or an Owner as such; a coordinator never connects the common one', async () => {
    for (const role of ['admin', 'manager', 'owner'] as const) {
      await expect(inTenant(tenant, (tx) => connectImap(tx, imapInput({ userId: ids.boss, role }, 'personal'), net())), role).rejects.toMatchObject({ code: 'forbidden' });
    }
    await expect(inTenant(tenant, (tx) => connectImap(tx, imapInput(sara, 'common'), net()))).rejects.toMatchObject({ code: 'admin_only' });
    expect(() => startOAuth('google', { viewer: { userId: ids.boss, role: 'admin' }, sessionId: 's', kind: 'personal' }, { configs: configs() })).toThrowError(expect.objectContaining({ code: 'forbidden' }));
  });
});

describe('listMailboxes', () => {
  it('the Admin sees all (the list: address and status); a coordinator sees only their own personal mailbox, and whether a common one exists', async () => {
    imap.username = smtp.username = 'sara@zoho-test.example';
    await inTenant(tenant, (tx) => connectImap(tx, imapInput(sara, 'personal', { address: 'sara@zoho-test.example' }), net()));
    imap.username = smtp.username = 'omar@zoho-test.example';
    await inTenant(tenant, (tx) => connectImap(tx, imapInput(omar, 'personal', { address: 'omar@zoho-test.example' }), net()));
    imap.username = smtp.username = 'rfq@zoho-test.example';
    await inTenant(tenant, (tx) => connectImap(tx, imapInput(boss, 'common', { address: 'rfq@zoho-test.example' }), net()));

    const all = await inTenant(tenant, (tx) => listMailboxes(tx, boss));
    expect(all.items.map((m) => m.address).sort()).toEqual(['omar@zoho-test.example', 'rfq@zoho-test.example', 'sara@zoho-test.example']);
    expect(all.commonExists).toBe(true);
    expect(all.items.find((m) => m.kind === 'common')).toMatchObject({ ownerName: 'Boss', sendAllowed: false, status: 'connected', provider: 'imap' });

    const mine = await inTenant(tenant, (tx) => listMailboxes(tx, sara));
    expect(mine.items.map((m) => m.address)).toEqual(['sara@zoho-test.example']);
    expect(mine.commonExists).toBe(true);
    expect(JSON.stringify(mine)).not.toContain('rfq@zoho-test.example');
    expect(JSON.stringify(mine)).not.toMatch(/ciphertext|password/i);

    await inTenant(tenant, (tx) => disconnectMailbox(tx, boss, all.items.find((m) => m.kind === 'common')!.id));
    expect((await inTenant(tenant, (tx) => listMailboxes(tx, sara))).commonExists).toBe(false);
    // another company sees nothing of it
    expect((await inTenant(otherTenant, (tx) => listMailboxes(tx, { userId: ids.boss, role: 'admin' }))).items).toEqual([]);
  });
});

describe('pause and disconnect', () => {
  it('pause and resume are audited; disconnect erases the secrets, turns sending off and is audited', async () => {
    const r = await inTenant(tenant, (tx) => connectImap(tx, imapInput(sara), net()));
    await inTenant(tenant, (tx) => setAllowSend(tx, sara, r.id, true, net()));
    await inTenant(tenant, (tx) => pauseMailbox(tx, sara, r.id, true));
    expect((await row(r.id)).paused).toBe(true);
    // resuming starts reading again: the mailbox's own person only; the Admin may pause it, never start it
    await expect(inTenant(tenant, (tx) => pauseMailbox(tx, boss, r.id, false))).rejects.toMatchObject({ code: 'forbidden' });
    expect((await row(r.id)).paused).toBe(true);
    await inTenant(tenant, (tx) => pauseMailbox(tx, sara, r.id, false));
    expect((await row(r.id)).paused).toBe(false);
    await inTenant(tenant, (tx) => pauseMailbox(tx, boss, r.id, true));
    expect((await row(r.id)).paused).toBe(true);
    await inTenant(tenant, (tx) => pauseMailbox(tx, sara, r.id, false));
    expect((await audits('mailbox.paused', r.id)).length).toBe(2);
    expect((await audits('mailbox.resumed', r.id)).length).toBe(2);
    await expect(inTenant(tenant, (tx) => pauseMailbox(tx, omar, r.id, true))).rejects.toMatchObject({ code: 'not_found' });

    expect(await inTenant(tenant, (tx) => disconnectMailbox(tx, omar, r.id))).toBe(false);
    expect(await inTenant(tenant, (tx) => disconnectMailbox(tx, sara, r.id))).toBe(true);
    const m = await row(r.id);
    expect(m).toMatchObject({ status: 'disconnected', password_ciphertext: null, send_allowed: false });
    expect((await audits('mailbox.disconnected', r.id)).length).toBe(1);
    expect(await inTenant(tenant, (tx) => disconnectMailbox(tx, sara, r.id))).toBe(false);
  });

  it('starting to read and its look-back: a personal mailbox by its own person only (the Admin is refused, a colleague gets not found); the common one by the Admin', async () => {
    const r = await inTenant(tenant, (tx) => connectImap(tx, imapInput(sara), net()));
    await expect(inTenant(tenant, (tx) => startReading(tx, boss, r.id, new Date(Date.now() - 3 * 86_400_000)))).rejects.toMatchObject({ code: 'forbidden' });
    await expect(inTenant(tenant, (tx) => startReading(tx, omar, r.id))).rejects.toMatchObject({ code: 'not_found' });
    expect((await row(r.id)).sync_state).toBe('active');
    await inTenant(tenant, (tx) => startReading(tx, sara, r.id));
    expect((await row(r.id)).sync_state).toBe('active');
    expect((await audits('mailbox.reading_started', r.id)).length).toBe(1);
    await inTenant(tenant, (tx) => disconnectMailbox(tx, boss, r.id));   // the Admin may stop it
    const c = await inTenant(tenant, (tx) => connectImap(tx, imapInput(boss, 'common', { address: 'rfq-common@spot-mail.test', username: ADDRESS }), net()));
    await expect(inTenant(tenant, (tx) => startReading(tx, sara, c.id))).rejects.toMatchObject({ code: 'not_found' });
    await inTenant(tenant, (tx) => startReading(tx, boss, c.id));
    expect((await row(c.id)).sync_state).toBe('active');
  });
});

describe('OAuth (Google and Microsoft, local fakes)', () => {
  const start = (provider: 'google' | 'microsoft', viewer: MailActor, kind: 'personal' | 'common' = 'personal', purpose: 'read' | 'send' = 'read', sessionId = 'sess-1') =>
    startOAuth(provider, { viewer, sessionId, kind, purpose }, { configs: configs() });

  it('the state is single use: the second callback with the same state fails, and so does one for another session or person', async () => {
    const { state } = start('google', sara);
    const done = await finishOAuth(app, tenant, 'google', { viewer: sara, sessionId: 'sess-1', state, code: 'good-code' }, { configs: configs() });
    expect(done).toMatchObject({ address: 'sara@acme.example', kind: 'personal', provider: 'google', sendAllowed: false });
    expect((await owner.query(`SELECT count(*)::int AS n FROM oauth_state_use`)).rows[0].n).toBe(1);
    await expect(finishOAuth(app, tenant, 'google', { viewer: sara, sessionId: 'sess-1', state, code: 'good-code' }, { configs: configs() })).rejects.toMatchObject({ code: 'bad_state' });

    const s2 = start('google', sara).state;
    await expect(finishOAuth(app, tenant, 'google', { viewer: sara, sessionId: 'another-session', state: s2, code: 'good-code' }, { configs: configs() })).rejects.toMatchObject({ code: 'bad_state' });
    await expect(finishOAuth(app, tenant, 'google', { viewer: omar, sessionId: 'sess-1', state: s2, code: 'good-code' }, { configs: configs() })).rejects.toMatchObject({ code: 'bad_state' });
    await expect(finishOAuth(app, tenant, 'microsoft', { viewer: sara, sessionId: 'sess-1', state: s2, code: 'good-code' }, { configs: configs() })).rejects.toMatchObject({ code: 'bad_state' });
    // none of those spent the state
    expect((await finishOAuth(app, tenant, 'google', { viewer: sara, sessionId: 'sess-1', state: s2, code: 'good-code' }, { configs: configs() })).id).toBe(done.id);
  });

  it('an expired or forged state fails', async () => {
    const old = startOAuth('google', { viewer: sara, sessionId: 'sess-1', kind: 'personal' }, { configs: configs(), now: Date.now() - 11 * 60_000 }).state;
    await expect(finishOAuth(app, tenant, 'google', { viewer: sara, sessionId: 'sess-1', state: old, code: 'good-code' }, { configs: configs() })).rejects.toMatchObject({ code: 'bad_state' });
    await expect(finishOAuth(app, tenant, 'google', { viewer: sara, sessionId: 'sess-1', state: 'read.AAAA.zzzz.forged', code: 'good-code' }, { configs: configs() })).rejects.toMatchObject({ code: 'bad_state' });
  });

  it('a refused code is reported, and the state stays spent', async () => {
    const { state } = start('google', sara);
    await expect(finishOAuth(app, tenant, 'google', { viewer: sara, sessionId: 'sess-1', state, code: 'bad' }, { configs: configs() })).rejects.toMatchObject({ code: 'oauth_failed' });
    await expect(finishOAuth(app, tenant, 'google', { viewer: sara, sessionId: 'sess-1', state, code: 'good-code' }, { configs: configs() })).rejects.toMatchObject({ code: 'bad_state' });
  });

  it('connects for READING only, seals the tokens bound to the row, and sending is a separate consent', async () => {
    const read = await finishOAuth(app, tenant, 'google', { viewer: sara, sessionId: 'sess-1', state: start('google', sara).state, code: 'good-code' }, { configs: configs() });
    const m = await row(read.id);
    expect(m).toMatchObject({ kind: 'personal', provider: 'google', send_allowed: false });
    expect(m.scopes).not.toContain(SEND_SCOPE);
    expect(m.token_ciphertext).toMatch(/^v3\./);
    expect(m.token_ciphertext).not.toContain('rt-1');
    expect(decryptTokens(m.token_ciphertext, read.id).refresh_token).toBe('rt-1');
    expect(() => decryptTokens(m.token_ciphertext, randomUUID())).toThrow();
    // asking to send before the consent exists
    await expect(inTenant(tenant, (tx) => setAllowSend(tx, sara, read.id, true, net()))).rejects.toMatchObject({ code: 'consent_needed' });
    // the second consent, on the same mailbox
    google.grantedScope += ` ${SEND_SCOPE}`;
    const sent = await finishOAuth(app, tenant, 'google', { viewer: sara, sessionId: 'sess-1', state: start('google', sara, 'personal', 'send').state, code: 'good-code' }, { configs: configs() });
    expect(sent).toMatchObject({ id: read.id, sendAllowed: true });
    expect((await row(read.id)).send_allowed).toBe(true);
    expect((await audits('mailbox.send_allowed', read.id)).length).toBe(1);
    await inTenant(tenant, (tx) => setAllowSend(tx, sara, read.id, false, net()));
    expect((await row(read.id)).send_allowed).toBe(false);
  });

  it('Microsoft: same rules, Admin-only common mailbox, never sends', async () => {
    await expect(finishOAuth(app, tenant, 'microsoft', { viewer: sara, sessionId: 'sess-1', state: start('microsoft', boss, 'common').state, code: 'good-code' }, { configs: configs() })).rejects.toMatchObject({ code: 'bad_state' });
    graph.address = 'rfq@acme.example';
    const r = await finishOAuth(app, tenant, 'microsoft', { viewer: boss, sessionId: 'sess-1', state: start('microsoft', boss, 'common').state, code: 'good-code' }, { configs: configs() });
    expect(r).toMatchObject({ kind: 'common', provider: 'microsoft', sendAllowed: false, address: 'rfq@acme.example' });
    await expect(inTenant(tenant, (tx) => setAllowSend(tx, boss, r.id, true, net()))).rejects.toMatchObject({ code: 'common_never_sends' });
    // a second common mailbox, even by OAuth
    graph.address = 'rfq-two@acme.example';
    await expect(finishOAuth(app, tenant, 'microsoft', { viewer: boss, sessionId: 'sess-1', state: start('microsoft', boss, 'common').state, code: 'good-code' }, { configs: configs() })).rejects.toMatchObject({ code: 'common_exists' });
  });

  it('disconnecting a Google mailbox revokes the grant at Google and erases the token', async () => {
    const r = await finishOAuth(app, tenant, 'google', { viewer: sara, sessionId: 'sess-1', state: start('google', sara).state, code: 'good-code' }, { configs: configs() });
    expect(await inTenant(tenant, (tx) => disconnectMailbox(tx, sara, r.id, { google: configs().google }))).toBe(true);
    expect(google.requests.some((q) => q.path === '/revoke')).toBe(true);
    expect(await row(r.id)).toMatchObject({ status: 'disconnected', token_ciphertext: null, send_allowed: false });
  });
});

describe('errors are typed', () => {
  it('MailboxError carries a code', () => { expect(new MailboxError('not_found', 'x').code).toBe('not_found'); });
});
