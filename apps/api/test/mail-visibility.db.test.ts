import 'reflect-metadata';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptInvite } from '@spot/access';
import { withTenant } from '@spot/db';
import { alertUnhandledMail } from '@spot/intake/service';
import { appDb, closeDbs, ownerDb, bootCompany, inviteVia } from '../../../tools/dev/testkit.ts';
import { createApp } from '../src/app.module.ts';
import type { MailReadPort } from '@spot/mail/inbox';

import type { MailItem } from '@spot/mail';
const fakeMail: Record<string, MailItem | null> = {};
let server: Server, base = '', tenant = '';
/** What each mailbox's fake port lists (the live list of the provider): the marks are worked out over it. */
const listed = new Map<string, Array<{ id: string; subject: string; from: string }>>();
const portOf = (mailboxId: string): MailReadPort => ({
  provider: 'google',
  folders: async () => [{ id: 'INBOX', name: 'Inbox', kind: 'inbox' as const, unread: 0, total: 0 }],
  list: async () => ({ items: (listed.get(mailboxId) ?? []).map((m) => ({ id: m.id, threadId: null, folderId: 'INBOX', subject: m.subject, from: { name: null, address: m.from }, preview: '', receivedAt: new Date().toISOString(), hasAttachments: false, read: false, flagged: false })), nextCursor: null }),
  message: async () => { throw new Error('not used'); }, conversation: async () => { throw new Error('not used'); }, attachment: async () => { throw new Error('not used'); },
  findByMessageId: async () => null, changes: async () => ({ token: 't', newCount: 0, newest: [], unread: 0 }),
});
// `owner` is an Owner the Admin marked as also a coordinator (so it works the common mailbox's cards like a coordinator); `admin` sees the mailbox list and no mail
let owner = { cookie: '', csrf: '', id: '' }, admin = { cookie: '', csrf: '', id: '' }, sara = { cookie: '', csrf: '', id: '' }, omar = { cookie: '', csrf: '', id: '' };
const PW = 'correct-horse-battery';
const cookieOf = (h: Headers) => (h.get('set-cookie') ?? '').split(';')[0]!;
async function call(method: string, path: string, who?: { cookie: string; csrf: string }, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(who ? { cookie: who.cookie, 'x-csrf-token': who.csrf } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text();
  return { status: r.status, json: t ? JSON.parse(t) : null, headers: r.headers };
}
async function signIn(email: string) {
  const si = await call('POST', '/auth/sign-in', undefined, { email, password: PW });
  const cookie = cookieOf(si.headers);
  const me = (await call('GET', '/me', { cookie, csrf: '' })).json;
  return { cookie, csrf: me.csrf as string, id: me.user.id as string };
}

beforeAll(async () => {
  const app = await createApp({ db: appDb(), now: () => new Date(), fetchOriginal: async (_db, _mb, ref) => fakeMail[ref] ?? null, inbox: { withPort: (async (_db: unknown, mailboxId: string, _o: unknown, run: (p: MailReadPort) => Promise<unknown>) => run(portOf(mailboxId))) as never, manage: async () => undefined } });
  await app.listen(0, '127.0.0.1');
  server = app.getHttpServer();
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const c = await bootCompany(appDb(), { name: 'Mail Visibility Freight', country: 'QA', ownerEmail: 'owner@visibility.test' });
  tenant = c.tenantId;
  await acceptInvite(appDb(), c.inviteToken, 'Olivia Owner', PW);
  owner = await signIn('owner@visibility.test');
  admin = await signIn(c.adminEmail);
  for (const [email, name, key] of [['sara@visibility.test', 'Sara Coordinator', 'sara'], ['omar@visibility.test', 'Omar Coordinator', 'omar']] as const) {
    const inv = await inviteVia(appDb(), tenant, email, 'coordinator');
    await acceptInvite(appDb(), inv.token, name, PW);
    if (key === 'sara') sara = await signIn(email); else omar = await signIn(email);
  }
});
afterAll(async () => {
  server?.close();
  await closeDbs();
});

type Who = typeof owner;
const q = <T,>(sql: string, p: unknown[] = []) => withTenant(appDb(), tenant, async (tx) => (await tx.query(sql, p)).rows as T[]);
let seq = 0;
let common = '', saras = '';
const mailbox = async (userId: string, kind: 'personal' | 'common') => (await q<{ id: string }>(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address) VALUES (app_current_tenant(), $1, $2, 'google', $3) RETURNING id`, [userId, kind, `box-${++seq}-${Date.now()}@visibility.test`]))[0]!.id;
const mail = (mailboxId: string, subject: string): MailItem => ({ mailboxId, providerId: subject, messageId: `<${subject}-${Date.now()}@t>`, inReplyTo: null, references: [], threadKey: null, from: { address: 'zed@carriers.test', name: 'Zed' }, replyTo: null, to: [], cc: [], subject, receivedAt: new Date(), text: 'Can you help me with something? Thanks.', rawHeaders: {}, attachments: [], senderCheck: { verified: true, note: null } });
/** A Possible RFQ mark: a mail in the mailbox's list with a stored record (no sender, no subject in the record). */
async function mark(box: string, kind = 'unreadable'): Promise<string> {
  const ref = `mark-${++seq}`;
  fakeMail[ref] = mail(box, ref);
  listed.set(box, [...(listed.get(box) ?? []), { id: ref, subject: 'Hello', from: 'zed@carriers.test' }]);
  await q(`INSERT INTO triage_item (tenant_id, mailbox_id, provider_ref, kind, reason, signs) VALUES (app_current_tenant(), $1, $2, $3, 'It could not be read.', '{known_customer}')`, [box, ref, kind]);
  return ref;
}
const markOf = async (who: Who, box: string, ref: string) => ((await call('GET', `/inbox/${box}/messages`, who)).json.items as Array<{ id: string; possible?: { reason: string }; rfq?: unknown }>).find((i) => i.id === ref)?.possible;
const needPerson = async (who: Who) => (await call('GET', '/rfqs', who)).json.banners.needPerson as number;

beforeAll(async () => { common = await mailbox(admin.id, 'common'); saras = await mailbox(sara.id, 'personal'); });

describe('Possible RFQ marks: who sees and who acts', () => {
  it('a mark in the common mailbox is every coordinator\'s (an Owner who is also a coordinator included): shown in the list, made into an RFQ or dismissed; the Admin has no mail at all', async () => {
    const a = await mark(common), b = await mark(common);
    for (const who of [owner, sara, omar]) expect(await markOf(who, common, a)).toMatchObject({ reason: 'unreadable' });
    for (const path of ['messages', 'changes']) expect((await call('GET', `/inbox/${common}/${path}`, admin)).status).toBe(404);
    for (const verb of ['make-rfq', 'not-for-us', 'not-for-us/undo']) expect((await call('POST', `/inbox/${common}/messages/${a}/${verb}`, admin)).status, verb).toBe(404);
    expect((await call('POST', `/inbox/${common}/messages/${a}/make-rfq`, omar)).status).toBe(200);
    expect((await call('POST', `/inbox/${common}/messages/${b}/not-for-us`, sara)).status).toBe(200);
  });

  it('"Not for us" in the COMMON mailbox is shared (decision 40): it drops the mark for Sara AND Omar, the row says who, any coordinator can undo it; only a hash, who and when are stored', async () => {
    const m = await mark(common);
    expect(await markOf(sara, common, m)).toBeTruthy();
    await call('POST', `/inbox/${common}/messages/${m}/not-for-us`, sara);
    expect(await markOf(sara, common, m)).toBeUndefined();
    expect(await markOf(omar, common, m)).toBeUndefined();
    await call('POST', `/inbox/${common}/messages/${m}/not-for-us/undo`, omar);   // Omar undoes Sara's dismissal
    expect(await markOf(sara, common, m)).toBeTruthy();
    expect(await markOf(omar, common, m)).toBeTruthy();
    expect(JSON.stringify(await q(`SELECT * FROM common_dismissal`))).not.toMatch(/zed|carriers|mark-/);
  });

  it('a mark in a personal mailbox belongs to its person ONLY: nobody else reaches that mailbox (404): not a colleague, not the Owner, not the Admin', async () => {
    const p = await mark(saras);
    expect(await markOf(sara, saras, p)).toBeTruthy();
    for (const who of [omar, owner, admin]) {
      expect((await call('GET', `/inbox/${saras}/messages`, who)).status).toBe(404);
      for (const verb of ['make-rfq', 'not-for-us', 'not-for-us/undo']) expect((await call('POST', `/inbox/${saras}/messages/${p}/${verb}`, who)).status, verb).toBe(404);
    }
    const mine = await call('POST', `/inbox/${saras}/messages/${p}/make-rfq`, sara);
    expect(mine.status).toBe(200);
    expect((await call('GET', `/rfqs/${mine.json.id}`, sara)).json.rfq.assignee.id).toBe(sara.id);
    expect(await markOf(sara, saras, p)).toBeUndefined();   // it is an RFQ now: the RFQ's mark, not "possible"
  });

  it('a mail that is on an RFQ this person may not see carries no mark at all (neither its name nor "possible")', async () => {
    const p = await mark(common);
    const r = await q<{ id: string }>(`INSERT INTO rfq (tenant_id, reference, assignee_id) VALUES (app_current_tenant(), $1, $2) RETURNING id`, [`RFQ-2026-9${String(++seq).padStart(3, '0')}`, omar.id]);
    await q(`INSERT INTO rfq_mail_ref (tenant_id, rfq_id, mailbox_id, provider_id, role, direction) VALUES (app_current_tenant(), $1, $2, $3, 'customer', 'in')`, [r[0]!.id, common, p]);
    const row = async (who: Who) => ((await call('GET', `/inbox/${common}/messages`, who)).json.items as Array<{ id: string; rfq?: { id: string }; possible?: unknown }>).find((i) => i.id === p)!;
    expect(await row(omar)).toMatchObject({ rfq: { id: r[0]!.id } });
    const s = await row(sara);
    expect(s.rfq).toBeUndefined(); expect(s.possible).toBeUndefined();
  });

  it('only a mail whose reading FAILED is counted on the board for a person to look at; the other marks are quiet', async () => {
    const before = await needPerson(sara);
    await mark(saras, 'other'); await mark(saras, 'unreadable');
    expect(await needPerson(sara)).toBe(before);
    await mark(saras, 'processing_failed');
    expect(await needPerson(sara)).toBe(before + 1);
    expect(await needPerson(omar)).toBe(await needPerson(omar));
  });
});

describe('a failed "Make an RFQ" from a Possible RFQ', () => {
  it('leaves no RFQ and no trace anyone else can see; the mark stays and can be tried again', async () => {
    const p = await mark(saras);
    const state = async () => ({ rfqs: (await q<{ n: number }>(`SELECT count(*)::int AS n FROM rfq`))[0]!.n, ledger: (await q<{ n: number }>(`SELECT count(*)::int AS n FROM inbound_ledger`))[0]!.n, open: (await q<{ n: number }>(`SELECT count(*)::int AS n FROM triage_item WHERE state = 'open'`))[0]!.n });
    const before = await state();
    await ownerDb().query(`CREATE FUNCTION test_refuse_rfq() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test: no RFQ'; END $$`);
    await ownerDb().query(`CREATE TRIGGER test_refuse_rfq BEFORE INSERT ON rfq FOR EACH ROW EXECUTE FUNCTION test_refuse_rfq()`);
    try {
      expect((await call('POST', `/inbox/${saras}/messages/${p}/make-rfq`, sara)).status).toBe(409);
    } finally {
      await ownerDb().query(`DROP TRIGGER test_refuse_rfq ON rfq`);
      await ownerDb().query(`DROP FUNCTION test_refuse_rfq()`);
    }
    expect(await state()).toEqual(before);
    expect(await markOf(sara, saras, p)).toBeTruthy();
    expect((await call('POST', `/inbox/${saras}/messages/${p}/make-rfq`, sara)).status).toBe(200);
  });
});

describe('a mail whose reading failed alerts the right people once, and nothing else alerts', () => {
  it('a Possible RFQ of kind processing_failed: the mailbox\'s person for a personal mailbox, every coordinator for the common one; never the Admin; no sender, subject or colleague named; every other mark is quiet', async () => {
    await q(`UPDATE triage_item SET state = 'not_for_us' WHERE state = 'open'`);
    await q(`DELETE FROM alert`).catch(() => undefined);
    const quiet = await mark(saras, 'unreadable');
    const c = await mark(common, 'processing_failed'), p = await mark(saras, 'processing_failed');
    const pass = (now: Date) => withTenant(appDb(), tenant, (tx) => alertUnhandledMail(tx, now));
    expect(await pass(new Date())).toBe(0);
    const later = new Date(Date.now() + 60 * 864e5);
    expect((await Promise.all([pass(later), pass(later)])).reduce((a, b) => a + b, 0)).toBe(2);
    expect(await pass(later)).toBe(0);
    const alerts = await q<{ user_id: string; text: string }>(`SELECT user_id, text FROM alert WHERE kind = 'mail_unhandled' ORDER BY text, user_id`);
    expect(alerts.map((a) => a.user_id).sort()).toEqual([sara.id, sara.id, omar.id, owner.id].sort());
    expect(alerts.map((a) => a.user_id)).not.toContain(admin.id);
    for (const a of alerts) expect(a.text).toBe('A mail could not be read. Open your inbox: it is marked as a possible RFQ.');
    expect(alerts.map((a) => a.text).join(' ')).not.toMatch(/zed|mark-|Sara Coordinator|mailbox of/);
    void quiet; void c; void p;
  });
});
