import 'reflect-metadata';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptInvite, createCompany } from '@spot/access';
import { withTenant } from '@spot/db';
import { alertUnhandledMail } from '@spot/intake/service';
import { appDb, closeDbs, ownerDb } from '../../../tools/dev/testkit.ts';
import { createApp } from '../src/app.module.ts';

import type { MailItem } from '@spot/mail';
const fakeMail: Record<string, MailItem | null> = {};
let server: Server, base = '', tenant = '';
let owner = { cookie: '', csrf: '', id: '' }, sara = { cookie: '', csrf: '', id: '' }, omar = { cookie: '', csrf: '', id: '' };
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
  const app = await createApp({ db: appDb(), now: () => new Date(), fetchOriginal: async (_db, _mb, ref) => fakeMail[ref] ?? null });
  await app.listen(0, '127.0.0.1');
  server = app.getHttpServer();
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const c = await createCompany(appDb(), { name: 'Mail Visibility Freight', country: 'QA', ownerEmail: 'owner@visibility.test' }, 'system:test');
  tenant = c.tenantId;
  await acceptInvite(appDb(), c.inviteToken, 'Olivia Owner', PW);
  owner = await signIn('owner@visibility.test');
  for (const [email, name, key] of [['sara@visibility.test', 'Sara Coordinator', 'sara'], ['omar@visibility.test', 'Omar Coordinator', 'omar']] as const) {
    const inv = (await call('POST', '/team/invites', owner, { email, role: 'coordinator' })).json;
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
const mailbox = async (userId: string, kind: 'personal' | 'common') => (await q<{ id: string }>(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address) VALUES (app_current_tenant(), $1, $2, 'imap', $3) RETURNING id`, [userId, kind, `box-${++seq}-${Date.now()}@visibility.test`]))[0]!.id;
const mail = (mailboxId: string, subject: string): MailItem => ({ mailboxId, providerId: subject, messageId: `<${subject}-${Date.now()}@t>`, inReplyTo: null, references: [], threadKey: null, from: { address: 'zed@carriers.test', name: 'Zed' }, replyTo: null, to: [], cc: [], subject, receivedAt: new Date(), text: 'Can you help me with something?', rawHeaders: {}, senderCheck: { verified: true, note: null }, attachments: [] } as unknown as MailItem);
async function card(box: string | null): Promise<string> {
  const ref = `card-${++seq}`;
  if (box) fakeMail[ref] = mail(box, ref);
  return (await q<{ id: string }>(`INSERT INTO triage_item (tenant_id, mailbox_id, provider_ref, kind, from_addr, subject, reason) VALUES (app_current_tenant(), $1, $2, 'unreadable', 'zed@carriers.test', $3, 'It could not be read.') RETURNING id`, [box, ref, ref]))[0]!.id;
}
async function noise(box: string): Promise<string> {
  const ref = `noise-${++seq}`;
  fakeMail[ref] = mail(box, ref);
  return (await q<{ id: string }>(`INSERT INTO inbound_ledger (tenant_id, mailbox_id, message_key, from_addr, subject, received_at, provider_ref, outcome, reason, finished_at) VALUES (app_current_tenant(), $1, $2, 'zed@carriers.test', $3, now(), $3, 'noise', 'no shipping words', now()) RETURNING id`, [box, ref.padEnd(64, '0'), ref]))[0]!.id;
}
const ids = async (who: Who) => ((await call('GET', '/triage', who)).json.items as Array<{ id: string }>).map((i) => i.id);
const needPerson = async (who: Who) => (await call('GET', '/rfqs', who)).json.banners.needPerson as number;

beforeAll(async () => { common = await mailbox(owner.id, 'common'); saras = await mailbox(sara.id, 'personal'); });

describe('cards: who sees and who acts', () => {
  it('a common card and a card with no mailbox are everyone\'s: listed, counted, shown and decided', async () => {
    const c = await card(common), none = await card(null);
    for (const who of [owner, sara, omar]) {
      expect(await ids(who)).toEqual(expect.arrayContaining([c, none]));
      expect((await call('GET', `/triage/${c}/mail`, who)).status).toBe(200);
    }
    expect((await call('POST', `/triage/${c}/not-for-us`, omar)).status).toBe(200);
    expect((await call('POST', `/triage/${c}/reopen`, omar)).status).toBe(200);
    expect((await call('POST', `/triage/${c}/make-rfq`, omar)).status).toBe(200);
    expect((await call('POST', `/triage/${none}/not-for-us`, sara)).status).toBe(200);
  });

  it('a personal card: its mailbox owner and the Owner role see and act; only the mailbox owner shows the mail; anyone else gets 404 and no count', async () => {
    const before = { owner: await needPerson(owner), sara: await needPerson(sara), omar: await needPerson(omar) };
    const p = await card(saras), p2 = await card(saras);
    expect(await ids(sara)).toEqual(expect.arrayContaining([p, p2]));
    expect(await ids(owner)).toEqual(expect.arrayContaining([p, p2]));
    expect(await ids(omar)).not.toContain(p);
    expect((await call('GET', '/triage', omar)).json.count).toBe((await ids(omar)).length);
    expect({ owner: await needPerson(owner), sara: await needPerson(sara), omar: await needPerson(omar) }).toEqual({ owner: before.owner + 2, sara: before.sara + 2, omar: before.omar });

    expect((await call('GET', `/triage/${p}/mail`, omar)).status).toBe(404);
    for (const path of ['make-rfq', 'not-for-us', 'reopen']) expect((await call('POST', `/triage/${p}/${path}`, omar)).status, path).toBe(404);
    expect((await call('GET', `/triage/${p}/mail`, owner)).status).toBe(403);
    expect((await call('GET', `/triage/${p}/mail`, sara)).status).toBe(200);

    expect((await call('POST', `/triage/${p}/not-for-us`, owner)).status).toBe(200);
    expect((await call('POST', `/triage/${p}/reopen`, owner)).status).toBe(200);
    expect((await call('POST', `/triage/${p}/make-rfq`, owner)).status).toBe(200);
    const mine = await call('POST', `/triage/${p2}/make-rfq`, sara);
    expect(mine.status).toBe(200);
    expect((await call('GET', `/rfqs/${mine.json.id}`, sara)).json.rfq.assignee.id).toBe(sara.id);
  });
});

describe('"Not read as RFQs": a personal mailbox\'s rows are that person\'s only', () => {
  it('common rows for everyone; personal rows for their person; the Owner gets a count per person and no sender or subject', async () => {
    const c = await noise(common), p = await noise(saras);
    await noise(saras);
    const list = async (who: Who) => (await call('GET', '/triage/ignored', who)).json as { items: Array<{ id: string }>; othersCounts?: unknown };
    const s = await list(sara), o = await list(owner), m = await list(omar);
    expect(s.items.map((i) => i.id)).toEqual(expect.arrayContaining([c, p]));
    expect(o.items.map((i) => i.id)).toEqual([c]);
    expect(m.items.map((i) => i.id)).toEqual([c]);
    expect(s.othersCounts).toBeUndefined(); expect(m.othersCounts).toBeUndefined();
    expect(o.othersCounts).toEqual([{ userName: 'Sara Coordinator', count: 2 }]);
    const searched = (await call('GET', '/triage/ignored?q=zzz-nothing', owner)).json;
    expect(searched.othersCounts).toEqual([{ userName: 'Sara Coordinator', count: 2 }]);

    for (const who of [owner, omar]) expect((await call('POST', `/triage/ignored/${p}/make-rfq`, who)).status).toBe(404);
    expect((await call('POST', `/triage/ignored/${p}/make-rfq`, sara)).status).toBe(200);
    expect((await call('POST', `/triage/ignored/${c}/make-rfq`, omar)).status).toBe(200);
  });
});

describe('a failed "Make an RFQ" on a personal "Not read as RFQs" row', () => {
  it('leaves no card and no trace anyone else can see; the row stays and can be tried again', async () => {
    const p = await noise(saras);
    const seen = async () => ({ owner: await ids(owner), omar: await ids(omar), sara: await ids(sara), banner: await needPerson(owner) });
    const before = await seen();
    const row = async () => (await q<{ outcome: string; rfq_id: string | null }>(`SELECT outcome, rfq_id FROM inbound_ledger WHERE id = $1`, [p]))[0];
    // the RFQ cannot be written: the failure comes after the card of the old two-step path would have been saved
    await ownerDb().query(`CREATE FUNCTION test_refuse_rfq() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test: no RFQ'; END $$`);
    await ownerDb().query(`CREATE TRIGGER test_refuse_rfq BEFORE INSERT ON rfq FOR EACH ROW EXECUTE FUNCTION test_refuse_rfq()`);
    try {
      expect((await call('POST', `/triage/ignored/${p}/make-rfq`, sara)).status).toBe(409);
    } finally {
      await ownerDb().query(`DROP TRIGGER test_refuse_rfq ON rfq`);
      await ownerDb().query(`DROP FUNCTION test_refuse_rfq()`);
    }
    expect(await seen()).toEqual(before);
    expect(await q(`SELECT 1 FROM triage_item WHERE ledger_id = $1`, [p])).toHaveLength(0);
    expect(await row()).toEqual({ outcome: 'noise', rfq_id: null });
    expect((await call('POST', `/triage/ignored/${p}/make-rfq`, sara)).status).toBe(200);
  });
});

describe('a card nobody decides alerts the Owner once', () => {
  it('after the company\'s unclaimed time, one alert per card, to the Owner only, with no sender or subject', async () => {
    await q(`UPDATE triage_item SET state = 'not_for_us' WHERE state = 'open'`);
    const c = await card(common), p = await card(saras);
    const pass = (now: Date) => withTenant(appDb(), tenant, (tx) => alertUnhandledMail(tx, now));
    expect(await pass(new Date())).toBe(0);
    const later = new Date(Date.now() + 60 * 864e5);
    expect((await Promise.all([pass(later), pass(later)])).reduce((a, b) => a + b, 0)).toBe(2);
    expect(await pass(later)).toBe(0);
    const alerts = await q<{ user_id: string; text: string }>(`SELECT user_id, text FROM alert WHERE kind = 'mail_unhandled' ORDER BY text`);
    expect(alerts.map((a) => a.user_id)).toEqual([owner.id, owner.id]);
    expect(alerts[0]!.text).toMatch(/^A mail in the mailbox of Sara Coordinator has waited \d+ working hours? with no decision\.$/);
    expect(alerts[1]!.text).toMatch(/^A mail that needs a person has waited \d+ working hours? with no decision\.$/);
    expect(alerts.map((a) => a.text).join(' ')).not.toMatch(/zed|card-/);
    // an undone "Not for us" does not alert again
    await call('POST', `/triage/${c}/not-for-us`, sara); await call('POST', `/triage/${c}/reopen`, sara);
    expect(await pass(later)).toBe(0);
    expect(await ids(owner)).toContain(p);
  });
});
