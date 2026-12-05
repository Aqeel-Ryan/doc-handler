// Step 3c part 1: the consent flow for managing mail, the once-only notice, and composing (reply, reply all, forward, new mail, drafts, files, Send) over the API, with the FAKE door
// (E2E_FAKE_SEND=1) for RFQ mail and fake provider ports for the rest: nothing here talks to a real mail server, and no real mail is ever sent.
const hadFake = process.env.E2E_FAKE_SEND;
process.env.E2E_FAKE_SEND = '1';
import 'reflect-metadata';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptInvite } from '@spot/access';
import { withTenant } from '@spot/db';
import { Coded } from '../src/common/errors.ts';
import { appDb, closeDbs, bootCompany, inviteVia } from '../../../tools/dev/testkit.ts';
import { createApp } from '../src/app.module.ts';
import { fakeOutbox } from '../src/modules/send/doors.ts';
import { InboxNotFound, MailUnavailable, type InboxMessage, type MailReadPort } from '@spot/mail/inbox';
import { checkPatch, ComposeGone, FooterUnavailable, firstDraft, replyRecipients, type ComposeDraft, type ComposePort, type StartArgs } from '@spot/mail/compose';
import { FakeGoogle } from '../../../packages/mail/test/fake-google.ts';
import { FakeGraph } from '../../../packages/mail/test/fake-graph.ts';

let server: Server, base = '', tenant = '';
type Who = { cookie: string; csrf: string; id: string };
let admin: Who, sara: Who, omar: Who, mina: Who, lone: Who, plainOwner: Who;
const PW = 'correct-horse-battery';
const cookieOf = (h: Headers) => (h.get('set-cookie') ?? '').split(';')[0]!;
async function call(method: string, path: string, who?: { cookie: string; csrf: string }, body?: unknown, o: { manual?: boolean } = {}) {
  const r = await fetch(base + path, { method, redirect: o.manual ? 'manual' : 'follow', headers: { 'content-type': 'application/json', ...(who ? { cookie: who.cookie, 'x-csrf-token': who.csrf } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text();
  return { status: r.status, json: t && t.startsWith('{') ? JSON.parse(t) : null, headers: r.headers, text: t };
}
async function signIn(email: string): Promise<Who> {
  const si = await call('POST', '/auth/sign-in', undefined, { email, password: PW });
  const cookie = cookieOf(si.headers);
  const me = (await call('GET', '/me', { cookie, csrf: '' })).json;
  return { cookie, csrf: me.csrf as string, id: me.user.id as string };
}
const q = <T = any,>(sql: string, p: unknown[] = []) => withTenant(appDb(), tenant, async (tx) => (await tx.query(sql, p)).rows as T[]);

// ── the providers, as fakes: what each mailbox holds (the live mail), and the drafts and sent mail of the compose port ──
interface Held { id: string; threadId?: string; subject: string; from: string; to?: string[]; cc?: string[]; mid?: string; refs?: string[]; inReplyTo?: string; attachments?: Array<{ id: string; name: string }> }
const held = new Map<string, Held[]>();
const fullMsg = (m: Held): InboxMessage => ({
  id: m.id, threadId: m.threadId ?? null, folderId: 'INBOX', subject: m.subject, from: { name: 'Sender', address: m.from }, preview: '', receivedAt: '2026-12-01T09:00:00.000Z', hasAttachments: !!m.attachments?.length, read: false, flagged: false,
  to: (m.to ?? []).map((a) => ({ name: null, address: a })), cc: (m.cc ?? []).map((a) => ({ name: null, address: a })), messageIdHeader: m.mid ?? `<${m.id}@t>`, inReplyTo: m.inReplyTo ?? null, references: m.refs ?? [],
  html: null, text: 'CUSTOMER-ORIGINAL-TEXT-1234', remoteImagesBlocked: 0, imagesShown: false, attachments: (m.attachments ?? []).map((a) => ({ id: a.id, name: a.name, type: 'application/pdf', size: 10, inline: false })),
});
const readPort = (mailboxId: string): MailReadPort => ({
  provider: 'google',
  folders: async () => [{ id: 'INBOX', name: 'Inbox', kind: 'inbox' as const, unread: 0, total: 0 }],
  list: async () => ({ items: [], nextCursor: null }),
  message: async (id: string) => { const m = (held.get(mailboxId) ?? []).find((x) => x.id === id); if (!m) throw new InboxNotFound('gone'); return fullMsg(m); },
  conversation: async () => { throw new Error('not used'); },
  attachment: async () => ({ name: 'a.pdf', type: 'application/pdf', bytes: new TextEncoder().encode('%PDF-1.4 original') }),
  findByMessageId: async () => null, changes: async () => ({ token: 't', newCount: 0, newest: [], unread: 0 }),
});
const drafts = new Map<string, ComposeDraft>();
const sent: Array<{ mailboxId: string; draft: ComposeDraft }> = [];
const flags = { failSend: false, footerDown: false };
let nextId = 1;
const composePort = (mailboxId: string, address: string): ComposePort => ({
  provider: 'google', mailboxId, address,
  async start(a: StartArgs) {
    if (flags.footerDown) throw new FooterUnavailable('the logo could not be read');
    const id = `d${nextId++}`;
    const base: ComposeDraft = { id, mailboxId, from: address, to: [], cc: [], bcc: [], subject: '', html: '', text: '', attachments: [], attachmentBytes: 0, inReplyTo: null, references: [], threadId: null, messageIdHeader: `<${id}@draft>` };
    if (a.kind === 'new' && a.initial) Object.assign(base, { html: a.initial.html, text: a.initial.text });   // send-new: the person's words are the body the footer goes after
    if (a.kind !== 'new') {
      const f = firstDraft(a, address);
      Object.assign(base, { to: f.to, cc: f.cc, subject: f.subject, html: f.html, text: f.text, inReplyTo: f.inReplyTo, references: f.references, threadId: a.source.sameMailbox ? a.source.message.threadId : null });
      if (a.kind === 'forward') for (const att of a.source.message.attachments) { await a.source.fetchAttachment(att.id); base.attachments.push({ id: att.id, name: att.name, type: att.type, size: 10, inline: false }); }
    }
    drafts.set(id, base);
    return base;
  },
  async get(id) { const d = drafts.get(id); if (!d) throw new ComposeGone('gone'); return d; },
  async save(id, patch) { const d = await this.get(id); const p = checkPatch(patch); const n = { ...d, ...(p.to ? { to: p.to } : {}), ...(p.cc ? { cc: p.cc } : {}), ...(p.bcc ? { bcc: p.bcc } : {}), ...(p.subject !== undefined ? { subject: p.subject } : {}), ...(p.body ?? {}) }; drafts.set(id, n); return n; },
  async addAttachment(id, f) { const d = await this.get(id); const n = { ...d, attachments: [...d.attachments, { id: `a${d.attachments.length}`, name: f.name, type: f.type, size: f.bytes.length, inline: false }], attachmentBytes: d.attachmentBytes + f.bytes.length }; drafts.set(id, n); return n; },
  async removeAttachment(id, aid) { const d = await this.get(id); const n = { ...d, attachments: d.attachments.filter((a) => a.id !== aid) }; drafts.set(id, n); return n; },
  async remove(id) { await this.get(id); drafts.delete(id); },
  async sendDraft(id) {
    const d = await this.get(id);
    if (flags.failSend) throw new MailUnavailable('down');
    drafts.delete(id);
    sent.push({ mailboxId, draft: d });
  },
});

let graph: FakeGraph, google: FakeGoogle;
const saved: Record<string, string | undefined> = {};
const ENV = ['MICROSOFT_CLIENT_ID', 'MICROSOFT_CLIENT_SECRET', 'MICROSOFT_AUTH_URL', 'MICROSOFT_TOKEN_URL', 'MICROSOFT_API_BASE', 'MICROSOFT_REDIRECT_URI', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_AUTH_URL', 'GOOGLE_TOKEN_URL', 'GOOGLE_REVOKE_URL', 'GOOGLE_API_BASE', 'GOOGLE_REDIRECT_URI', 'MAIL_TOKEN_KEY', 'WEB_ORIGIN'];
let scanVerdict: 'clean' | 'dirty' | 'down' = 'clean';

beforeAll(async () => {
  for (const k of ENV) saved[k] = process.env[k];
  graph = await new FakeGraph().start(); google = await new FakeGoogle().start();
  Object.assign(process.env, graph.env(), google.env(), { MAIL_TOKEN_KEY: Buffer.alloc(32, 7).toString('base64'), WEB_ORIGIN: 'http://web.test' });
  const app = await createApp({
    db: appDb(), now: () => new Date(),
    scanner: { scan: async () => { if (scanVerdict === 'down') throw new Error('scanner down'); return { clean: scanVerdict === 'clean' }; } },
    inbox: { withPort: (async (_db: unknown, mailboxId: string, _o: unknown, run: (p: MailReadPort) => Promise<unknown>) => run(readPort(mailboxId))) as never, manage: async () => undefined },
    compose: { withPort: (async (_db: unknown, mailboxId: string, _user: string, _o: unknown, run: (p: ComposePort, mb: unknown, r: MailReadPort) => Promise<unknown>) => {
      const row = (await q<{ address: string }>(`SELECT address FROM mailbox WHERE id = $1`, [mailboxId]))[0]!;
      return run(composePort(mailboxId, row.address), { id: mailboxId, address: row.address }, readPort(mailboxId));
    }) as never },
  });
  await app.listen(0, '127.0.0.1');
  server = app.getHttpServer();
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const c = await bootCompany(appDb(), { name: 'Compose Freight', country: 'QA', ownerEmail: 'owner@compose.test' });
  tenant = c.tenantId;
  await acceptInvite(appDb(), c.inviteToken, 'Olivia Owner', PW);
  admin = await signIn(c.adminEmail);
  for (const [email, name, key, role] of [['sara@compose.test', 'Sara Coordinator', 'sara', 'coordinator'], ['omar@compose.test', 'Omar Coordinator', 'omar', 'coordinator'], ['lone@compose.test', 'Lone Coordinator', 'lone', 'coordinator'], ['mina@compose.test', 'Mina Manager', 'mina', 'manager']] as const) {
    const inv = await inviteVia(appDb(), tenant, email, role);
    await acceptInvite(appDb(), inv.token, name, PW);
    const w = await signIn(email);
    if (key === 'sara') sara = w; else if (key === 'omar') omar = w; else if (key === 'lone') lone = w; else mina = w;
  }
  const po = await inviteVia(appDb(), tenant, 'plain-owner@compose.test', 'owner');
  await acceptInvite(appDb(), po.token, 'Pia Plain', PW);
  plainOwner = await signIn('plain-owner@compose.test');
  common = await mailbox(admin.id, 'common', 'read', false, 'rfq@compose.test');
  saras = await mailbox(sara.id, 'personal', 'manage', true, 'sara@compose.test');
  await mailbox(omar.id, 'personal', 'manage', true, 'omar@compose.test');
  lones = await mailbox(lone.id, 'personal', 'read', false, 'lone@compose.test');
});
afterAll(async () => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  if (hadFake === undefined) delete process.env.E2E_FAKE_SEND; else process.env.E2E_FAKE_SEND = hadFake;
  server?.close(); await graph.stop(); await google.stop();
  await closeDbs();
});

let saras = '', lones = '', common = '';
const mailbox = async (userId: string, kind: 'personal' | 'common', tier: 'read' | 'manage', sendAllowed: boolean, address: string, provider = 'google') =>
  (await q<{ id: string }>(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address, mail_tier, send_allowed) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6) RETURNING id`, [userId, kind, provider, address, tier, sendAllowed]).then(async (r) => {
    await q(`INSERT INTO mailbox_registry (mailbox_id, tenant_id) VALUES ($1, app_current_tenant())`, [r[0]!.id]);
    return r;
  }))[0]!.id;
const hold = (box: string, m: Held) => held.set(box, [...(held.get(box) ?? []), m]);
let seq = 0;
const rfqOf = async (assignee: string | null, o: { customerEmail?: string; confirmed?: boolean } = {}) => {
  const id = (await q<{ id: string }>(`INSERT INTO rfq (tenant_id, reference, assignee_id, created_by_id, source, customer_email, customer_email_confirmed_at) VALUES (app_current_tenant(), $1, $2, $2, 'own_mailbox', $3, $4) RETURNING id`,
    [`RFQ-2026-7${String(++seq).padStart(3, '0')}`, assignee, o.customerEmail ?? null, o.confirmed ? new Date() : null]))[0]!.id;
  await q(`INSERT INTO rfq_lane (tenant_id, rfq_id, seq, mode, origin_text, dest_text) VALUES (app_current_tenant(), $1, 1, 'FCL', 'Shanghai', 'Hamad')`, [id]);
  return id;
};
const link = (rfq: string, box: string, providerId: string, role = 'customer') =>
  q(`INSERT INTO rfq_mail_ref (tenant_id, rfq_id, mailbox_id, provider_id, role, direction, received_at) VALUES (app_current_tenant(), $1, $2, $3, $4, 'in', now())`, [rfq, box, providerId, role]);

// ═══════════════════════════ the consent flow ═══════════════════════════
describe('"Allow managing mail": the consent flow records the tier from what was granted', () => {
  const who = async () => { const inv = await inviteVia(appDb(), tenant, `p${Date.now()}${Math.floor(Math.random() * 1e6)}@compose.test`, 'coordinator'); await acceptInvite(appDb(), inv.token, 'Pat Person', PW); return signIn(inv.id ? (await q<{ email: string }>(`SELECT email FROM app_user WHERE id = (SELECT id FROM app_user ORDER BY created_at DESC LIMIT 1)`))[0]!.email : ''); };

  it('Microsoft 365: the start asks for Mail.ReadWrite and Mail.Send on top of Mail.Read; the callback records manage + send from the granted scopes, audited without any address of mail', async () => {
    const p = await who();
    graph.address = `pat-${p.id.slice(0, 4)}@compose.test`;
    const id = await mailbox(p.id, 'personal', 'read', false, graph.address, 'microsoft');
    const start = await call('POST', `/mailboxes/${id}/allow-manage`, p, {});
    expect(start.status, start.text).toBe(200);
    expect(start.json.mode).toBe('oauth');
    const u = new URL(start.json.url);
    const scopes = (u.searchParams.get('scope') ?? '').split(' ');
    expect(scopes).toEqual(expect.arrayContaining(['https://graph.microsoft.com/Mail.Read', 'https://graph.microsoft.com/Mail.ReadWrite', 'https://graph.microsoft.com/Mail.Send']));
    graph.grantedScope = scopes.join(' ');
    const cb = await call('GET', `/mailboxes/microsoft/callback?state=${encodeURIComponent(u.searchParams.get('state')!)}&code=good-code`, p, undefined, { manual: true });
    expect(cb.status).toBe(302);
    expect(cb.headers.get('location')).toBe('http://web.test/mailboxes?connect=ok&manage=1');
    expect((await q(`SELECT mail_tier, send_allowed, scopes FROM mailbox WHERE id = $1`, [id]))[0]).toMatchObject({ mail_tier: 'manage', send_allowed: true });
    const a = (await q<{ data: Record<string, unknown> }>(`SELECT data FROM audit_entry WHERE action = 'mailbox.manage_granted' AND entity_id = $1`, [id]))[0]!;
    expect(a.data).toMatchObject({ tier: 'manage', can_send: true, provider: 'microsoft' });
    // the same consent state cannot be used twice, nor by another session
    expect((await call('GET', `/mailboxes/microsoft/callback?state=${encodeURIComponent(u.searchParams.get('state')!)}&code=good-code`, p, undefined, { manual: true })).headers.get('location')).toMatch(/connect=failed/);
  });

  it('Microsoft 365: when the person (or the tenant admin) grants only reading, the tier stays read and nothing is sent-enabled', async () => {
    const p = await who();
    graph.address = `rd-${p.id.slice(0, 4)}@compose.test`;
    const id = await mailbox(p.id, 'personal', 'read', false, graph.address, 'microsoft');
    const u = new URL((await call('POST', `/mailboxes/${id}/allow-manage`, p, {})).json.url);
    graph.grantedScope = 'openid email offline_access https://graph.microsoft.com/User.Read https://graph.microsoft.com/Mail.Read';   // consent was refused for the write scopes
    const cb = await call('GET', `/mailboxes/microsoft/callback?state=${encodeURIComponent(u.searchParams.get('state')!)}&code=good-code`, p, undefined, { manual: true });
    expect(cb.headers.get('location')).toBe('http://web.test/mailboxes?connect=ok');
    expect((await q(`SELECT mail_tier, send_allowed FROM mailbox WHERE id = $1`, [id]))[0]).toMatchObject({ mail_tier: 'read', send_allowed: false });
    expect((await call('GET', '/inbox/mailboxes', p)).json.items.find((m: { id: string }) => m.id === id)).toMatchObject({ needsConsent: true, canManage: false });
  });

  it('Google: gmail.modify is the scope asked for (it covers read state, labels, archive, drafts and send: gmail.send is NOT also asked); recorded as manage + send', async () => {
    const p = await who();
    google.address = `gp-${p.id.slice(0, 4)}@compose.test`;
    const id = await mailbox(p.id, 'personal', 'read', false, google.address, 'google');
    const start = await call('POST', `/mailboxes/${id}/allow-manage`, p, {});
    const u = new URL(start.json.url);
    const scope = u.searchParams.get('scope') ?? '';
    expect(scope).toContain('https://www.googleapis.com/auth/gmail.modify');
    expect(scope).not.toContain('gmail.send');
    google.grantedScope = `openid email https://www.googleapis.com/auth/gmail.readonly ${scope}`;
    const cb = await call('GET', `/mailboxes/google/callback?state=${encodeURIComponent(u.searchParams.get('state')!)}&code=good-code`, p, undefined, { manual: true });
    expect(cb.headers.get('location')).toBe('http://web.test/mailboxes?connect=ok&manage=1');
    expect((await q(`SELECT mail_tier, send_allowed FROM mailbox WHERE id = $1`, [id]))[0]).toMatchObject({ mail_tier: 'manage', send_allowed: true });
  });

  it('IMAP: an explicit opt-in by the mailbox\'s own person (a confirm click); without the confirm nothing changes', async () => {
    const p = await who();
    const id = await mailbox(p.id, 'personal', 'read', false, `imap-${p.id.slice(0, 4)}@compose.test`, 'imap');
    await q(`UPDATE mailbox SET status = 'connected' WHERE id = $1`, [id]);
    const no = await call('POST', `/mailboxes/${id}/allow-manage`, p, {});
    expect(no.status).toBe(409);
    expect(no.json.error.code).toBe('consent_needed');
    expect((await q(`SELECT mail_tier FROM mailbox WHERE id = $1`, [id]))[0]!.mail_tier).toBe('read');
    const yes = await call('POST', `/mailboxes/${id}/allow-manage`, p, { confirm: true });
    expect(yes.status, yes.text).toBe(200);
    expect(yes.json).toMatchObject({ mode: 'done', tier: 'manage' });
    expect((await q(`SELECT mail_tier FROM mailbox WHERE id = $1`, [id]))[0]!.mail_tier).toBe('manage');
    expect((await q(`SELECT count(*)::int AS n FROM audit_entry WHERE action = 'mailbox.manage_granted' AND entity_id = $1`, [id]))[0]!.n).toBe(1);
    // taking it back
    expect((await call('POST', `/mailboxes/${id}/revoke-manage`, p)).json).toEqual({ tier: 'read' });
    expect((await q(`SELECT mail_tier, send_allowed FROM mailbox WHERE id = $1`, [id]))[0]).toMatchObject({ mail_tier: 'read', send_allowed: false });
  });

  it('a person cannot grant for another person\'s mailbox (404, the Admin included); the common mailbox cannot be upgraded (409)', async () => {
    for (const w of [omar, admin, plainOwner, mina]) expect((await call('POST', `/mailboxes/${saras}/allow-manage`, w, { confirm: true })).status, 'other').toBe(404);
    for (const w of [omar, admin]) expect((await call('POST', `/mailboxes/${saras}/revoke-manage`, w)).status).toBe(404);
    for (const w of [admin, sara]) {
      const r = await call('POST', `/mailboxes/${common}/allow-manage`, w, { confirm: true });
      expect(r.status).toBe(409);
      expect(r.json.error.code).toBe('common_never_manages');
    }
    expect((await q(`SELECT mail_tier FROM mailbox WHERE id = $1`, [common]))[0]!.mail_tier).toBe('read');
    expect((await call('POST', `/mailboxes/00000000-0000-4000-8000-000000000000/allow-manage`, sara, {})).status).toBe(404);
  });

  it('the Admin sees the mailbox list and its status, and no prompt to allow managing (needsConsent is only for the mailbox\'s own person)', async () => {
    const list = (await call('GET', '/mailboxes', admin)).json.items as Array<{ id: string; needsConsent: boolean; tier: string }>;
    expect(list.length).toBeGreaterThan(0);
    expect(list.every((m) => m.needsConsent === false)).toBe(true);
    const own = (await call('GET', '/mailboxes', lone)).json.items as Array<{ id: string; needsConsent: boolean }>;
    expect(own.find((m) => m.id === lones)).toMatchObject({ needsConsent: true });
  });

  it('a token that stops working shows "reconnect needed" as before (the tier is then recorded again from what the new sign-in grants)', async () => {
    const r = await call('GET', '/inbox/mailboxes', lone);
    expect(r.json.items.find((m: { id: string }) => m.id === lones)).toMatchObject({ needsConsent: true, canManage: false, tier: 'read' });
    await q(`UPDATE mailbox SET status = 'reconnect_needed', status_reason = 'auth' WHERE id = $1`, [lones]);
    const after = await call('GET', '/inbox/mailboxes', lone);
    expect(after.json.items.find((m: { id: string }) => m.id === lones)).toMatchObject({ status: 'reconnect_needed', needsConsent: false });   // reconnect first; the consent is asked after
    await q(`UPDATE mailbox SET status = 'connected', status_reason = NULL WHERE id = $1`, [lones]);
  });
});

describe('the once-only notice "manage_consent_needed"', () => {
  it('is unseen, then seen once for that person only; the key list is fixed; roles without mail get nothing', async () => {
    expect((await call('GET', '/inbox/notices', omar)).json.notices.manage_consent_needed).toEqual({ seen: false });
    expect((await call('POST', '/inbox/notices/manage_consent_needed/seen', omar)).status).toBe(200);
    expect((await call('POST', '/inbox/notices/manage_consent_needed/seen', omar)).status).toBe(200);   // again: nothing changes
    expect((await call('GET', '/inbox/notices', omar)).json.notices.manage_consent_needed).toEqual({ seen: true });
    expect((await call('GET', '/inbox/notices', sara)).json.notices.manage_consent_needed).toEqual({ seen: false });   // per person
    expect((await q(`SELECT count(*)::int AS n FROM user_notice_seen WHERE user_id = $1`, [omar.id]))[0]!.n).toBe(1);
    expect((await call('POST', '/inbox/notices/some_other_key/seen', omar)).status).toBe(404);
    for (const [n, w] of [['admin', admin], ['plain owner', plainOwner], ['manager', mina]] as const) expect((await call('GET', '/inbox/notices', w)).status, n).toBe(403);
  });
});

// ═══════════════════════════ composing ═══════════════════════════
const ORIG = 'CUSTOMER-ORIGINAL-TEXT-1234';
describe('reply, reply all, forward: ordinary mail is a provider draft, RFQ mail is an RFQ draft', () => {
  it('ordinary mail in her own mailbox -> mode plain with a provider draft: recipients, Re: subject, the thread headers; nothing in the database', async () => {
    hold(saras, { id: 'o-1', threadId: 't-o1', subject: 'RE: Hello there', from: 'buyer@plain.test', to: ['sara@compose.test', 'peer@plain.test'], cc: ['cc@plain.test'], mid: '<o-1@plain.test>', refs: ['<root@plain.test>'] });
    const r = await call('POST', `/inbox/${saras}/messages/o-1/reply-all`, sara, {});
    expect(r.status, r.text).toBe(200);
    expect(r.json).toMatchObject({ mode: 'plain', mailboxId: saras, draft: { to: ['buyer@plain.test', 'peer@plain.test'], cc: ['cc@plain.test'], subject: 'Re: Hello there', inReplyTo: '<o-1@plain.test>', references: ['<root@plain.test>', '<o-1@plain.test>'] } });
    const f = await call('POST', `/inbox/${saras}/messages/o-1/forward`, sara, {});
    expect(f.json).toMatchObject({ mode: 'plain', draft: { to: [], subject: 'Fwd: Hello there', inReplyTo: null } });
  });

  it('mail of the COMMON mailbox is answered from her OWN mailbox with the common address in Cc; a person with no own mailbox is told so; a read-tier own mailbox must allow managing first', async () => {
    hold(common, { id: 'c-1', threadId: 't-c1', subject: 'Enquiry', from: 'buyer@plain.test', to: ['rfq@compose.test'], mid: '<c-1@plain.test>' });
    const r = await call('POST', `/inbox/${common}/messages/c-1/reply`, sara, {});
    expect(r.status, r.text).toBe(200);
    expect(r.json).toMatchObject({ mode: 'plain', mailboxId: saras, draft: { from: 'sara@compose.test', to: ['buyer@plain.test'], cc: ['rfq@compose.test'], threadId: null } });
    const all = await call('POST', `/inbox/${common}/messages/c-1/reply-all`, sara, {});
    expect(all.json.draft.to).toEqual(['buyer@plain.test']);   // the common mailbox is not a To of the reply
    expect(all.json.draft.cc).toEqual(['rfq@compose.test']);
    const none = await call('POST', `/inbox/${common}/messages/c-1/reply`, mina, {});
    expect(none.status).toBe(404);   // a manager has no compose at all
    const nobody = await who2();
    const noBox = await call('POST', `/inbox/${common}/messages/c-1/reply`, nobody, {});
    expect(noBox.status).toBe(409);
    expect(noBox.json.error).toMatchObject({ code: 'need_own_mailbox', message: 'You need your own connected mailbox to reply to mail from the common mailbox.' });
    const ro = await call('POST', `/inbox/${common}/messages/c-1/reply`, lone, {});
    expect(ro.status).toBe(409);
    expect(ro.json.error).toMatchObject({ code: 'manage_needed', message: 'Allow managing mail first: your mailbox can only be read for now.' });
  });

  it('a read-tier own mailbox: every draft route says "allow managing mail first" (409) and the common mailbox is never composed in', async () => {
    hold(lones, { id: 'l-1', subject: 'Hi', from: 'x@plain.test', to: ['lone@compose.test'] });
    for (const [m, p] of [['POST', `/inbox/${lones}/drafts`], ['POST', `/inbox/${lones}/messages/l-1/reply`], ['POST', `/inbox/${lones}/messages/l-1/forward`], ['POST', `/inbox/${lones}/send-new`], ['PUT', `/inbox/${lones}/drafts/d1`], ['POST', `/inbox/${lones}/drafts/d1/send`]] as const) {
      const r = await call(m, p, lone, m === 'POST' && p.endsWith('drafts') ? { kind: 'new' } : {});
      expect(r.status, `${m} ${p}`).toBe(409);
      expect(r.json.error.code).toBe('manage_needed');
    }
    const c = await call('POST', `/inbox/${common}/drafts`, sara, { kind: 'new' });
    expect(c.status).toBe(409);
    expect(c.json.error.code).toBe('read_only');
  });

  it('a person cannot compose or send from another person\'s mailbox (404), and Admin, Owner and Manager have no compose', async () => {
    const d = (await call('POST', `/inbox/${saras}/drafts`, sara, { kind: 'new' })).json.draft as ComposeDraft;
    for (const w of [omar, admin, plainOwner, mina]) {
      for (const [m, p, b] of [['POST', `/inbox/${saras}/drafts`, { kind: 'new' }], ['GET', `/inbox/${saras}/drafts/${d.id}`, undefined], ['PUT', `/inbox/${saras}/drafts/${d.id}`, { subject: 'x' }], ['DELETE', `/inbox/${saras}/drafts/${d.id}`, undefined],
        ['POST', `/inbox/${saras}/drafts/${d.id}/send`, undefined], ['POST', `/inbox/${saras}/send-new`, { to: ['a@b.test'] }], ['POST', `/inbox/${saras}/messages/o-1/reply`, {}]] as const) {
        expect((await call(m, p, w, b)).status, `${m} ${p}`).toBe(404);
      }
    }
    expect(drafts.has(d.id)).toBe(true);
    expect(sent.filter((s) => s.mailboxId === saras)).toHaveLength(0);
  });
});

describe('the one Send route for RFQ mail: a reply, reply all or forward of an RFQ mail is an rfq_message draft; the plain route refuses it', () => {
  it('a customer mail on an RFQ -> mode rfq: a customer_reply draft (To the customer, Cc the common mailbox, In-Reply-To, no quoted text, the sending mailbox set); asking for plain is refused', async () => {
    const rfq = await rfqOf(sara.id, { customerEmail: 'buyer@gulf.test', confirmed: true });
    hold(common, { id: 'r-1', threadId: 't-r1', subject: 'Quote request', from: 'buyer@gulf.test', to: ['rfq@compose.test'], mid: '<r-1@gulf.test>', refs: ['<r-0@gulf.test>'] });
    await link(rfq, common, 'r-1');
    const plain = await call('POST', `/inbox/${common}/messages/r-1/reply`, sara, { mode: 'plain' });
    expect(plain.status).toBe(409);
    expect(plain.json.error).toMatchObject({ code: 'rfq_mail', message: 'This mail belongs to RFQ {reference}: send it from the RFQ.' });
    expect(plain.json.error.params.reference).toMatch(/^RFQ-2026-7/);
    const r = await call('POST', `/inbox/${common}/messages/r-1/reply`, sara, {});
    expect(r.status, r.text).toBe(200);
    expect(r.json).toMatchObject({ mode: 'rfq', rfqId: rfq, kind: 'customer_reply' });
    const m = (await q<Record<string, any>>(`SELECT * FROM rfq_message WHERE id = $1`, [r.json.messageId]))[0]!;
    expect(m).toMatchObject({ kind: 'customer_reply', status: 'draft', recipient_basis: 'customer', to_addrs: ['buyer@gulf.test'], cc_addrs: ['rfq@compose.test'], subject: 'Re: Quote request', in_reply_to: '<r-1@gulf.test>', references_ids: ['<r-0@gulf.test>', '<r-1@gulf.test>'], mailbox_id: saras, body: '' });
    expect(JSON.stringify(m)).not.toContain(ORIG);   // no quoted customer text is stored
    expect(sent).toHaveLength(0);   // nothing was sent
    // it goes through THE Send route, with its checks: the person writes it, reads it, sends it
    const mid = r.json.messageId as string;
    expect((await call('PATCH', `/rfqs/${rfq}/messages/${mid}`, sara, { body: 'Dear Buyer, our rate is attached. Regards' })).status).toBe(200);
    const view = (await call('GET', `/rfqs/${rfq}/messages/${mid}`, sara)).json;
    expect(view.hash).toMatch(/^[0-9a-f]{64}$/);
    const before = fakeOutbox.mails.length;
    const s = await call('POST', `/rfqs/${rfq}/messages/${mid}/send`, sara, { content_hash: view.hash });
    expect(s.status, s.text).toBe(200);
    expect(fakeOutbox.mails).toHaveLength(before + 1);
    const out = fakeOutbox.mails[before]!;
    expect(out).toMatchObject({ from: 'sara@compose.test', to: ['buyer@gulf.test'], cc: ['rfq@compose.test'], subject: 'Re: Quote request', inReplyTo: ['<r-1@gulf.test>'] });
    expect(out.text).toContain('our rate is attached');
    expect(out.html).toContain('our rate is attached');   // text AND HTML (multipart/alternative) on the RFQ path too
    expect((await call('POST', `/rfqs/${rfq}/messages/${mid}/send`, sara, { content_hash: view.hash })).status).toBe(409);   // at most once
    expect(fakeOutbox.mails).toHaveLength(before + 1);
  });

  it('a partner\'s mail -> a partner_followup (To the partner, no Cc of the common mailbox, partner_id set); a forward -> rfq_forward (no recipient yet), refused at Send to a partner address', async () => {
    const rfq = await rfqOf(sara.id, { customerEmail: 'buyer@gulf.test', confirmed: true });
    const partner = (await q<{ id: string }>(`INSERT INTO freight_partner (tenant_id, name, name_norm, emails) VALUES (app_current_tenant(), 'Seaway', 'seaway-c', $1) RETURNING id`, [['rates@seaway.test']]))[0]!.id;
    hold(saras, { id: 'p-1', threadId: 't-p1', subject: 'RE: Rate request', from: 'rates@seaway.test', to: ['sara@compose.test'], mid: '<p-1@seaway.test>' });
    await link(rfq, saras, 'p-1', 'partner');
    const r = await call('POST', `/inbox/${saras}/messages/p-1/reply`, sara, {});
    expect(r.json).toMatchObject({ mode: 'rfq', kind: 'partner_followup' });
    expect((await q<Record<string, any>>(`SELECT * FROM rfq_message WHERE id = $1`, [r.json.messageId]))[0]).toMatchObject({ kind: 'partner_followup', recipient_basis: 'partner', to_addrs: ['rates@seaway.test'], cc_addrs: [], partner_id: partner, subject: 'Re: Rate request', mailbox_id: saras });
    const f = await call('POST', `/inbox/${saras}/messages/p-1/forward`, sara, {});
    expect(f.json).toMatchObject({ mode: 'rfq', kind: 'rfq_forward' });
    const mid = f.json.messageId as string;
    expect((await q<Record<string, any>>(`SELECT * FROM rfq_message WHERE id = $1`, [mid]))[0]).toMatchObject({ kind: 'rfq_forward', recipient_basis: 'manual', to_addrs: [], subject: 'Fwd: Rate request', in_reply_to: null });
    expect((await call('PATCH', `/rfqs/${rfq}/messages/${mid}`, sara, { to: ['rates@seaway.test'], body: 'See below.' })).status).toBe(200);
    const view = (await call('GET', `/rfqs/${rfq}/messages/${mid}`, sara)).json;
    const before = fakeOutbox.mails.length;
    const s = await call('POST', `/rfqs/${rfq}/messages/${mid}/send`, sara, { content_hash: view.hash });
    expect(s.status).toBe(422);
    expect(s.json.error.code).toBe('forward_to_partner');
    expect(fakeOutbox.mails).toHaveLength(before);
    // to a colleague it goes
    expect((await call('PATCH', `/rfqs/${rfq}/messages/${mid}`, sara, { to: ['colleague@compose.test'] })).status).toBe(200);
    const v2 = (await call('GET', `/rfqs/${rfq}/messages/${mid}`, sara)).json;
    expect((await call('POST', `/rfqs/${rfq}/messages/${mid}/send`, sara, { content_hash: v2.hash })).status).toBe(200);
    expect(fakeOutbox.mails).toHaveLength(before + 1);
  });

  it('an RFQ that is not hers: the mail on it is RFQ mail for her too (never the plain route), and she is told so without the RFQ\'s details', async () => {
    const rfq = await rfqOf(omar.id, { customerEmail: 'x@y.test' });
    hold(saras, { id: 'x-1', subject: 'Not mine', from: 'x@y.test', to: ['sara@compose.test'], mid: '<x-1@y.test>' });
    await link(rfq, saras, 'x-1');
    const r = await call('POST', `/inbox/${saras}/messages/x-1/reply`, sara, {});
    expect(r.status).toBe(409);
    expect(r.json.error.code).toBe('rfq_not_yours');
    expect(JSON.stringify(r.json)).not.toMatch(/RFQ-2026/);
  });

  it('a mail a person turns into an RFQ later moves to the RFQ path', async () => {
    hold(saras, { id: 'late-1', threadId: 't-late', subject: 'Later', from: 'z@z.test', to: ['sara@compose.test'], mid: '<late-1@z.test>' });
    expect((await call('POST', `/inbox/${saras}/messages/late-1/reply`, sara, {})).json.mode).toBe('plain');
    const rfq = await rfqOf(sara.id, { customerEmail: 'z@z.test', confirmed: true });
    await link(rfq, saras, 'late-1');
    expect((await call('POST', `/inbox/${saras}/messages/late-1/reply`, sara, {})).json.mode).toBe('rfq');
  });
});

describe('Send for ordinary mail: a person\'s click, once; the draft is the unit', () => {
  const ready = async (to = ['buyer@plain.test']) => {
    const d = (await call('POST', `/inbox/${saras}/drafts`, sara, { kind: 'new' })).json.draft as ComposeDraft;
    return (await call('PUT', `/inbox/${saras}/drafts/${d.id}`, sara, { to, subject: 'ZEBRA-SUBJECT-789', html: '<p>ZEBRA-BODY-456</p>' })).json as ComposeDraft;
  };
  it('sends the draft once; the second click is "already sent"; with the provider down the draft stays and the message is plain; then it can go', async () => {
    const d = await ready();
    flags.failSend = true;
    const down = await call('POST', `/inbox/${saras}/drafts/${d.id}/send`, sara);
    expect(down.status).toBe(503);
    expect(down.json.error.code).toBe('send_failed');
    expect(down.json.error.message).toMatch(/not sent.*draft is still in Drafts/);
    expect(drafts.has(d.id)).toBe(true);
    flags.failSend = false;
    const before = sent.length;
    expect((await call('POST', `/inbox/${saras}/drafts/${d.id}/send`, sara)).json).toEqual({ ok: true, sent: true });
    expect(sent).toHaveLength(before + 1);
    const again = await call('POST', `/inbox/${saras}/drafts/${d.id}/send`, sara);
    expect(again.status).toBe(409);
    expect(again.json.error).toMatchObject({ code: 'already_sent', message: 'This draft is not in your Drafts any more: it was most likely already sent.' });
    expect(sent).toHaveLength(before + 1);
  });

  it('refuses a draft with no recipient, and a mailbox not allowed (or paused) to send; nothing goes', async () => {
    const d = await ready([]);
    const before = sent.length;
    expect((await call('POST', `/inbox/${saras}/drafts/${d.id}/send`, sara)).json.error.code).toBe('no_recipient');
    await q(`UPDATE mailbox SET send_paused = true WHERE id = $1`, [saras]);
    expect((await call('POST', `/inbox/${saras}/drafts/${d.id}/send`, sara)).json.error.code).toBe('send_paused');
    await q(`UPDATE mailbox SET send_paused = false, send_allowed = false WHERE id = $1`, [saras]);
    expect((await call('POST', `/inbox/${saras}/drafts/${d.id}/send`, sara)).json.error.code).toBe('send_not_allowed');
    await q(`UPDATE mailbox SET send_allowed = true WHERE id = $1`, [saras]);
    expect(sent).toHaveLength(before);
  });

  it('the server\'s own rule: a draft whose In-Reply-To or thread links to an RFQ is REFUSED by the plain route, whatever the client says (nothing is sent)', async () => {
    const rfq = await rfqOf(sara.id, { customerEmail: 'q@rfq.test', confirmed: true });
    // 1. by a Message-ID header the RFQ holds
    await q(`INSERT INTO rfq_mail_ref (tenant_id, rfq_id, mailbox_id, message_id_header, role, direction, received_at) VALUES (app_current_tenant(), $1, $2, '<held-1@rfq.test>', 'sent', 'out', now())`, [rfq, saras]);
    const d = await ready(['q@rfq.test']);
    drafts.set(d.id, { ...drafts.get(d.id)!, inReplyTo: '<held-1@rfq.test>' });
    const before = sent.length;
    const r = await call('POST', `/inbox/${saras}/drafts/${d.id}/send`, sara);
    expect(r.status).toBe(409);
    expect(r.json.error).toMatchObject({ code: 'rfq_mail', message: 'This mail belongs to RFQ {reference}: send it from the RFQ.' });
    // 2. by a References entry
    drafts.set(d.id, { ...drafts.get(d.id)!, inReplyTo: null, references: ['<other@x.test>', '<held-1@rfq.test>'] });
    expect((await call('POST', `/inbox/${saras}/drafts/${d.id}/send`, sara)).json.error.code).toBe('rfq_mail');
    // 3. by the thread (the RFQ's thread key in rfq_mail_ref)
    drafts.set(d.id, { ...drafts.get(d.id)!, references: [], threadId: 'thread-of-the-rfq' });
    await q(`INSERT INTO rfq_mail_ref (tenant_id, rfq_id, mailbox_id, provider_id, thread_id, role, direction, received_at) VALUES (app_current_tenant(), $1, $2, 'pid-t', 'thread-of-the-rfq', 'customer', 'in', now())`, [rfq, saras]);
    expect((await call('POST', `/inbox/${saras}/drafts/${d.id}/send`, sara)).json.error.code).toBe('rfq_mail');
    // 4. send-new has no thread: it can only be ordinary mail
    expect(sent).toHaveLength(before);
    expect(drafts.has(d.id)).toBe(true);   // the draft stays
  });

  it('send-new: the draft is made first, then sent; a double click with the same key sends once; a failure leaves the draft (its id is in the answer)', async () => {
    const before = sent.length;
    const body = { to: ['new@plain.test'], subject: 'Hello', text: 'Hi there', clientKey: 'key-0001-abcdef' };
    const a = await call('POST', `/inbox/${saras}/send-new`, sara, body);
    expect(a.status, a.text).toBe(200);
    const b = await call('POST', `/inbox/${saras}/send-new`, sara, body);
    expect(b.status).toBe(409);
    expect(b.json.error.code).toBe('already_sent');
    expect(sent).toHaveLength(before + 1);
    flags.failSend = true;
    const f = await call('POST', `/inbox/${saras}/send-new`, sara, { ...body, clientKey: 'key-0002-abcdef' });
    flags.failSend = false;
    expect(f.status).toBe(503);
    expect(drafts.has(f.json.error.params.draftId)).toBe(true);
    const retry = await call('POST', `/inbox/${saras}/send-new`, sara, { ...body, clientKey: 'key-0002-abcdef' });   // the key was released: nothing had gone
    expect(retry.status).toBe(200);
  });

  it('every send is audited with the mailbox and the COUNT of recipients and files; never an address, a subject or text', async () => {
    const d = await ready(['count-a@plain.test', 'count-b@plain.test']);
    await call('PUT', `/inbox/${saras}/drafts/${d.id}`, sara, { cc: ['count-c@plain.test'] });
    expect((await call('POST', `/inbox/${saras}/drafts/${d.id}/send`, sara)).status).toBe(200);
    const rows = await q<{ data: Record<string, unknown> }>(`SELECT data FROM audit_entry WHERE action = 'mail.sent_plain' ORDER BY id DESC LIMIT 1`);
    expect(rows[0]!.data).toEqual({ recipients: 3, attachments: 0 });
  });
});

describe('files for a draft: the scan fails closed, the caps hold, nothing is written down', () => {
  const b64 = (s: string | Buffer) => Buffer.from(s).toString('base64');
  it('a clean file is added (typed by its bytes, not its name); a dirty one is refused; no scanner answer is a 503 and nothing is attached', async () => {
    const d = (await call('POST', `/inbox/${saras}/drafts`, sara, { kind: 'new' })).json.draft as ComposeDraft;
    scanVerdict = 'clean';
    const ok = await call('POST', `/inbox/${saras}/drafts/${d.id}/attachments`, sara, { name: 'rates.txt', type: 'application/x-evil', data: b64('%PDF-1.4 sheet') });
    expect(ok.status, ok.text).toBe(200);
    expect(ok.json.attachments).toEqual([expect.objectContaining({ name: 'rates.txt', type: 'application/pdf' })]);
    scanVerdict = 'dirty';
    expect((await call('POST', `/inbox/${saras}/drafts/${d.id}/attachments`, sara, { name: 'x.pdf', data: b64('%PDF-1.4 x') })).status).toBe(422);
    scanVerdict = 'down';
    const down = await call('POST', `/inbox/${saras}/drafts/${d.id}/attachments`, sara, { name: 'x.pdf', data: b64('%PDF-1.4 x') });
    expect(down.status).toBe(503);
    expect(down.json.error.code).toBe('scan_unavailable');
    scanVerdict = 'clean';
    expect(drafts.get(d.id)!.attachments).toHaveLength(1);
    expect((await call('POST', `/inbox/${saras}/drafts/${d.id}/attachments`, sara, { name: 'setup.exe', data: b64('MZ') })).status).toBe(422);
    const big = await call('POST', `/inbox/${saras}/drafts/${d.id}/attachments`, sara, { name: 'big.bin', data: Buffer.alloc(20 * 1024 * 1024 + 1, 1).toString('base64') });
    expect(big.status).toBe(413);
    expect(big.json.error.code).toBe('too_big');
    const rm = await call('DELETE', `/inbox/${saras}/drafts/${d.id}/attachments/${ok.json.attachments[0].id}`, sara);
    expect(rm.json.attachments).toEqual([]);
  });

  it('a forward carries the original files through the scan too (no scanner answer: refused, nothing copied)', async () => {
    hold(saras, { id: 'fa-1', subject: 'With file', from: 'f@plain.test', to: ['sara@compose.test'], attachments: [{ id: 'a0', name: 'pl.pdf' }] });
    scanVerdict = 'clean';
    expect((await call('POST', `/inbox/${saras}/messages/fa-1/forward`, sara, {})).json.draft.attachments.map((a: { name: string }) => a.name)).toEqual(['pl.pdf']);
    scanVerdict = 'down';
    const r = await call('POST', `/inbox/${saras}/messages/fa-1/forward`, sara, {});
    scanVerdict = 'clean';
    expect(r.status).toBe(503);
  });
});

describe('NOTHING about an ordinary mail is stored by MARSA (a database spy over the whole plain path)', () => {
  it('after reply, edit, files and send, no row of any table holds the subject, the text, an address of the mail, or a file name', async () => {
    const MARK = { subject: 'ZEBRA-SUBJECT-NINE-9', body: 'ZEBRA-BODY-NINE-9', rcpt: 'zebra-rcpt-9@spy.test', file: 'zebra-file-9.pdf', orig: 'ZEBRA-ORIGINAL-9' };
    hold(saras, { id: 'spy-1', threadId: 't-spy', subject: MARK.orig, from: 'zebra-from-9@spy.test', to: ['sara@compose.test'], mid: '<spy-1@spy.test>' });
    const r = await call('POST', `/inbox/${saras}/messages/spy-1/reply`, sara, {});
    const id = r.json.draft.id as string;
    scanVerdict = 'clean';
    await call('PUT', `/inbox/${saras}/drafts/${id}`, sara, { to: [MARK.rcpt], cc: ['zebra-cc-9@spy.test'], subject: MARK.subject, html: `<p>${MARK.body}</p>` });
    await call('POST', `/inbox/${saras}/drafts/${id}/attachments`, sara, { name: MARK.file, data: Buffer.from('%PDF-1.4 spy').toString('base64') });
    expect((await call('POST', `/inbox/${saras}/drafts/${id}/send`, sara)).status).toBe(200);
    await call('POST', `/inbox/${saras}/send-new`, sara, { to: ['zebra-new-9@spy.test'], subject: MARK.subject, text: MARK.body });
    const tables = (await q<{ tablename: string }>(`SELECT tablename FROM pg_tables WHERE schemaname = 'public'`)).map((t) => t.tablename);
    const hits: string[] = [];
    for (const t of tables) {
      const rows = (await q<{ j: string }>(`SELECT row_to_json(x)::text AS j FROM "${t}" x`).catch(() => [])) as Array<{ j: string }>;
      for (const row of rows) if (/ZEBRA|zebra-/.test(row.j)) hits.push(t);
    }
    expect([...new Set(hits)]).toEqual([]);
  });
});

describe('the compose routes: every one is a person\'s click (CSRF) and a stranger gets nothing', () => {
  it('without the CSRF token every changing route is refused; signed out is 401', async () => {
    const noCsrf = { cookie: sara.cookie, csrf: 'wrong' };
    for (const [m, p] of [['POST', `/inbox/${saras}/drafts`], ['POST', `/inbox/${saras}/messages/o-1/reply`], ['PUT', `/inbox/${saras}/drafts/d1`], ['DELETE', `/inbox/${saras}/drafts/d1`], ['POST', `/inbox/${saras}/drafts/d1/send`], ['POST', `/inbox/${saras}/send-new`], ['POST', `/mailboxes/${saras}/allow-manage`], ['POST', '/inbox/notices/manage_consent_needed/seen']] as const) {
      expect((await call(m, p, noCsrf, {})).status, `${m} ${p}`).toBe(403);
      expect((await call(m, p, undefined, {})).status, `${m} ${p}`).toBe(401);
    }
  });
});

// one more person for the "no own mailbox" case
async function who2(): Promise<Who> {
  const email = `nobox${Date.now()}@compose.test`;
  const inv = await inviteVia(appDb(), tenant, email, 'coordinator');
  await acceptInvite(appDb(), inv.token, 'No Box', PW);
  return signIn(email);
}
void Coded; void replyRecipients;


describe('the footer (step 3c part 2) at the compose routes', () => {
  it('the footer\'s logo cannot be read: a plain 503, no draft is made, and nothing is sent', async () => {
    const before = drafts.size, sentBefore = sent.length;
    flags.footerDown = true;
    const r = await call('POST', `/inbox/${saras}/drafts`, sara, { kind: 'new' });
    flags.footerDown = false;
    expect(r.status).toBe(503);
    expect(r.json.error).toMatchObject({ code: 'footer_unavailable' });
    expect(r.json.error.message).toMatch(/logo could not be read from file storage/);
    expect(drafts.size).toBe(before);
    expect(sent.length).toBe(sentBefore);
  });
  it('send-new hands the person\'s words to the port as the body the footer goes after, and the words are not saved over it again', async () => {
    const r = await call('POST', `/inbox/${saras}/send-new`, sara, { to: ['buyer@customer.example'], subject: 'Hello', text: 'Plain words' });
    expect(r.status, r.text).toBe(200);
    const mail = sent.at(-1)!.draft;
    expect(mail.to).toEqual(['buyer@customer.example']);
    expect(mail.subject).toBe('Hello');
    expect(mail.text).toBe('Plain words');   // they came in through start (initial), not through a second save that would overwrite what the footer was added to
  });
});
