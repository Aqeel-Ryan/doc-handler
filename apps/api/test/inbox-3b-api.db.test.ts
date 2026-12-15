import 'reflect-metadata';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptInvite } from '@spot/access';
import { withTenant } from '@spot/db';
import { appDb, closeDbs, bootCompany, inviteVia } from '../../../tools/dev/testkit.ts';
import { createApp } from '../src/app.module.ts';
import { InboxNotFound, type MailReadPort } from '@spot/mail/inbox';

import type { MailItem } from '@spot/mail';
const fakeMail: Record<string, MailItem | null> = {};
let server: Server, base = '', tenant = '';
/** What each mailbox's fake port holds: the live mail of the provider (nothing of it is in the database). */
interface Held { id: string; threadId?: string; subject: string; from: string; to?: string[]; cc?: string[]; at?: string }
const held = new Map<string, Held[]>();
const full = (m: Held) => ({ id: m.id, threadId: m.threadId ?? null, folderId: 'INBOX', subject: m.subject, from: { name: null, address: m.from }, preview: '', receivedAt: m.at ?? new Date().toISOString(), hasAttachments: false, read: false, flagged: false,
  to: (m.to ?? []).map((a) => ({ name: null, address: a })), cc: (m.cc ?? []).map((a) => ({ name: null, address: a })), messageIdHeader: `<${m.id}@t>`, html: null, text: 'text', remoteImagesBlocked: 0, imagesShown: false, attachments: [] });
const reads: string[] = [];
const portOf = (mailboxId: string): MailReadPort => ({
  provider: 'google',
  folders: async () => [{ id: 'INBOX', name: 'Inbox', kind: 'inbox' as const, unread: 0, total: 0 }],
  list: async () => ({ items: (held.get(mailboxId) ?? []).map(full), nextCursor: null }),
  message: async (id: string) => { reads.push(`${mailboxId}:${id}`); const m = (held.get(mailboxId) ?? []).find((x) => x.id === id); if (!m) throw new InboxNotFound('gone'); return full(m); },
  conversation: async () => { throw new Error('not used'); }, attachment: async () => { throw new Error('not used'); },
  findByMessageId: async (h: string) => (held.get(mailboxId) ?? []).find((x) => `<${x.id}@t>` === h)?.id ?? null, changes: async () => ({ token: 't', newCount: 0, newest: [], unread: 0 }),
});
let admin = { cookie: '', csrf: '', id: '' }, sara = { cookie: '', csrf: '', id: '' }, omar = { cookie: '', csrf: '', id: '' };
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
  const app = await createApp({ db: appDb(), now: () => new Date(), fetchOriginal: async (_db, _mb, ref) => fakeMail[ref] ?? null, inbox: { withPort: (async (_db: unknown, mailboxId: string, _o: unknown, run: (p: MailReadPort) => Promise<unknown>) => run(portOf(mailboxId))) as never, manage: (async (_d: unknown, _m: string, id: string) => (id === 'old-mv' ? { from: 'INBOX', to: 'archive', id: 'new-mv' } : undefined)) as never } });
  await app.listen(0, '127.0.0.1');
  server = app.getHttpServer();
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const c = await bootCompany(appDb(), { name: 'Inbox 3b Freight', country: 'QA', ownerEmail: 'owner@inbox3b.test' });
  tenant = c.tenantId;
  await acceptInvite(appDb(), c.inviteToken, 'Olivia Owner', PW);
  admin = await signIn(c.adminEmail);
  for (const [email, name, key] of [['sara@inbox3b.test', 'Sara Coordinator', 'sara'], ['omar@inbox3b.test', 'Omar Coordinator', 'omar']] as const) {
    const inv = await inviteVia(appDb(), tenant, email, 'coordinator');
    await acceptInvite(appDb(), inv.token, name, PW);
    if (key === 'sara') sara = await signIn(email); else omar = await signIn(email);
  }
});
afterAll(async () => {
  server?.close();
  await closeDbs();
});

const q = <T,>(sql: string, p: unknown[] = []) => withTenant(appDb(), tenant, async (tx) => (await tx.query(sql, p)).rows as T[]);
let seq = 0;
let saras = '', omars = '', common = '';
const mailbox = async (userId: string, kind: 'personal' | 'common') => (await q<{ id: string }>(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address) VALUES (app_current_tenant(), $1, $2, 'google', $3) RETURNING id`, [userId, kind, `box-${++seq}-${Date.now()}@inbox3b.test`]))[0]!.id;
const rfqOf = async (assignee: string | null, o: { customerId?: string | null; source?: string; ago?: number } = {}) => {
  const id = (await q<{ id: string }>(`INSERT INTO rfq (tenant_id, reference, assignee_id, created_by_id, customer_id, source, created_at) VALUES (app_current_tenant(), $1, $2, $2, $3, $4, now() - ($5 || ' minutes')::interval) RETURNING id`,
    [`RFQ-2026-8${String(++seq).padStart(3, '0')}`, assignee, o.customerId ?? null, o.source ?? 'own_mailbox', String(o.ago ?? 60)]))[0]!.id;
  await q(`INSERT INTO rfq_lane (tenant_id, rfq_id, seq, mode, origin_text, dest_text) VALUES (app_current_tenant(), $1, 1, 'FCL', 'Shanghai', 'Hamad')`, [id]);
  return id;
};
const ref = (rfq: string, box: string, providerId: string, o: { role?: string; direction?: string; at?: string } = {}) =>
  q(`INSERT INTO rfq_mail_ref (tenant_id, rfq_id, mailbox_id, provider_id, role, direction, received_at) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6)`, [rfq, box, providerId, o.role ?? 'customer', o.direction ?? 'in', o.at ?? new Date().toISOString()]);
const hold = (box: string, m: Held) => held.set(box, [...(held.get(box) ?? []), m]);

beforeAll(async () => { common = await mailbox(admin.id, 'common'); saras = await mailbox(sara.id, 'personal'); omars = await mailbox(omar.id, 'personal'); });

describe('the panel "What Aqeel found"', () => {
  it('a mail on an RFQ: the RFQ, route, fields with their status, what is missing, who waits on whom, ONE next step, who is who; mood is an empty list until a label exists; the mail text is not in it', async () => {
    const cust = (await q<{ id: string }>(`INSERT INTO customer (tenant_id, name, name_norm, name_confirmed) VALUES (app_current_tenant(), 'Gulf Bridge', 'gulf bridge', false) RETURNING id`))[0]!.id;
    await q(`INSERT INTO customer_contact (tenant_id, customer_id, name, email) VALUES (app_current_tenant(), $1, 'Mona', 'mona@gulfbridge.test')`, [cust]);
    await q(`INSERT INTO freight_partner (tenant_id, name, name_norm, emails) VALUES (app_current_tenant(), 'Seaway', 'seaway-3b', $1)`, [['rates@seaway.test']]);
    const r = await rfqOf(sara.id, { customerId: cust, ago: 30 });   // made after the mail it came from
    await q(`UPDATE rfq SET goods = 'tiles', incoterm = 'FOB' WHERE id = $1`, [r]);
    hold(saras, { id: 'm-1', threadId: 't-1', subject: 'Rates please', from: 'mona@gulfbridge.test', to: [`sara@inbox3b.test`], cc: ['rates@seaway.test', 'omar@inbox3b.test', 'stranger@elsewhere.test'], at: new Date(Date.now() - 3_600_000).toISOString() });
    await ref(r, saras, 'm-1', { at: new Date(Date.now() - 3_600_000).toISOString() });
    const p = (await call('GET', `/inbox/panel?mailbox=${saras}&message=m-1`, sara)).json;
    expect(p).toMatchObject({ kind: 'rfq', rfqId: r, state: { status: 'open', stage: 'new' }, mood: [], route: { mode: 'FCL', lanes: 1, origin: { text: 'Shanghai' }, destination: { text: 'Hamad' } } });
    const field = (k: string) => p.fields.find((f: { key: string }) => f.key === k);
    expect(field('customer')).toMatchObject({ value: 'Gulf Bridge', status: 'from_mail' });   // the name is not confirmed yet
    expect(field('incoterm')).toMatchObject({ value: 'FOB', status: 'from_mail' });
    // not needed before the booking: no row, so nothing is called "Missing"; once won, both rows are there
    expect(field('shipper')).toBeUndefined();
    expect(field('consignee')).toBeUndefined();
    await q(`UPDATE rfq SET status = 'won' WHERE id = $1`, [p.rfqId]);
    const won = (await call('GET', `/inbox/panel?rfqId=${p.rfqId}&look=0`, sara)).json.fields as Array<{ key: string }>;
    expect(won.find((f) => f.key === 'shipper')).toMatchObject({ value: null, status: 'missing' });
    await q(`UPDATE rfq SET status = 'open' WHERE id = $1`, [p.rfqId]);
    expect(p.missing.length).toBeGreaterThan(0);                 // the readiness check's own list
    expect(p.next).toMatchObject({ key: 'check_request', rfqId: r, target: { section: 'check', anchor: '', path: '/check' } });
    expect(p.work).toEqual({ step: 'check_request', tag: { whose: 'you', code: 'needs_check', params: {} }, needsMe: true, folder: 'needs_me' });   // the one source (round 3.2)
    expect(p.waiting.customerWaitingOnUs.since).toBeTruthy();    // the customer wrote and nobody answered
    const roles = Object.fromEntries(p.social.whoIsWho.map((w: { address: string; role: string }) => [w.address, w.role]));
    expect(roles).toMatchObject({ 'mona@gulfbridge.test': 'customer', 'rates@seaway.test': 'partner', 'omar@inbox3b.test': 'colleague', 'stranger@elsewhere.test': 'new' });
    expect(JSON.stringify(p)).not.toContain('Rates please');     // no subject, no text of the mail
    // a label is shown with the customer's sentence (saved by the intake's mood hook), to a person who may see the RFQ; another coordinator's request for the panel is a 404 before any label is read
    await q(`INSERT INTO rfq_signal (tenant_id, rfq_id, kind, sentence, mail_ref) VALUES (app_current_tenant(), $1, 'urgent', 'We need this answer today, it is urgent.', 'ref-1')`, [r]);
    const withMood = (await call('GET', `/inbox/panel?rfqId=${r}&look=0`, sara)).json;
    expect(withMood.mood).toEqual([{ kind: 'urgent', label: 'Urgent', sentence: 'We need this answer today, it is urgent.', reminderCount: null }]);
    expect(Object.keys(withMood.mood[0]).sort()).toEqual(['kind', 'label', 'reminderCount', 'sentence']);   // no mail reference, no time, no score
    const other = await call('GET', `/inbox/panel?rfqId=${r}&look=0`, omar);
    expect(other.status).toBe(404);
    expect(JSON.stringify(other.json ?? {})).not.toContain('urgent');
  });

  it('"changed since you last looked": the first look says so; later a deterministic count of what happened (no text); look=0 does not count as looking', async () => {
    const r = await rfqOf(sara.id);
    hold(saras, { id: 'm-2', subject: 'x', from: 'a@customer.test' });
    await ref(r, saras, 'm-2');
    const panel = async (look = '1') => (await call('GET', `/inbox/panel?rfqId=${r}&look=${look}`, sara)).json;
    expect((await panel()).social.changedSince).toMatchObject({ firstLook: true, since: null, events: [] });
    await new Promise((res) => setTimeout(res, 20));
    for (const kind of ['partner.replied', 'partner.replied', 'customer.answered']) await q(`INSERT INTO timeline_event (tenant_id, rfq_id, actor, kind, data) VALUES (app_current_tenant(), $1, 'system:test', $2, '{}')`, [r, kind]);
    await q(`INSERT INTO timeline_event (tenant_id, rfq_id, actor, kind, data) VALUES (app_current_tenant(), $1, $2, 'rfq.edited', '{}')`, [r, `user:${sara.id}`]);   // her own act is not news
    const second = await panel('0');
    expect(second.social.changedSince).toMatchObject({ firstLook: false, events: [{ code: 'partner_reply', count: 2 }, { code: 'customer_answer', count: 1 }] });
    expect((await panel('0')).social.changedSince.events).toHaveLength(2);   // still: look=0 did not move "last looked"
    expect((await panel()).social.changedSince.events).toHaveLength(2);
    expect((await panel()).social.changedSince.events).toEqual([]);          // now she has looked
  });

  it('who waits on whom: us on the customer after we wrote; us on partners that were asked and did not reply', async () => {
    const r = await rfqOf(sara.id, { ago: 600 });
    await q(`INSERT INTO rfq_message (tenant_id, rfq_id, kind, status, recipient_basis, to_addrs, subject, body, sent_at, created_by) VALUES (app_current_tenant(), $1, 'customer_questions', 'sent', 'customer', '{a@b.test}', 's', 'b', now() - interval '3 hours', 'x')`, [r]);
    const partner = (await q<{ id: string }>(`INSERT INTO freight_partner (tenant_id, name, name_norm, emails) VALUES (app_current_tenant(), 'Wait Lines', 'wait-lines', '{w@wait.test}') RETURNING id`))[0]!.id;
    await q(`INSERT INTO rfq_message (tenant_id, rfq_id, kind, status, recipient_basis, to_addrs, subject, body, sent_at, partner_id, created_by) VALUES (app_current_tenant(), $1, 'partner_request', 'sent', 'partner', '{w@wait.test}', 's', 'b', now() - interval '5 hours', $2, 'x')`, [r, partner]);
    const w = (await call('GET', `/inbox/panel?rfqId=${r}&look=0`, sara)).json.waiting;
    expect(w.customerWaitingOnUs).toBeNull();
    expect(w.usWaitingOnCustomer.since).toBeTruthy();
    expect(w.usWaitingOnPartners).toMatchObject({ count: 1 });
  });

  it('the customer\'s habits appear only with at least 3 earlier RFQs that agree: the language they were written to in, and the lanes they usually ask for', async () => {
    const cust = (await q<{ id: string }>(`INSERT INTO customer (tenant_id, name, name_norm) VALUES (app_current_tenant(), 'Habit Co', 'habit co') RETURNING id`))[0]!.id;
    const mk = async (lang: string) => { const r = await rfqOf(sara.id, { customerId: cust }); await q(`INSERT INTO rfq_message (tenant_id, rfq_id, kind, status, recipient_basis, to_addrs, subject, body, language, sent_at, created_by) VALUES (app_current_tenant(), $1, 'quotation', 'sent', 'customer', '{a@b.test}', 's', 'b', $2, now(), 'x')`, [r, lang]); return r; };
    const current = await rfqOf(sara.id, { customerId: cust });
    await mk('ar'); await mk('ar');
    expect((await call('GET', `/inbox/panel?rfqId=${current}&look=0`, sara)).json.social.habits).toMatchObject({ earlierRfqs: 2, language: null, lanes: [], channel: 'email' });
    await mk('ar');
    const h = (await call('GET', `/inbox/panel?rfqId=${current}&look=0`, sara)).json.social.habits;
    expect(h.earlierRfqs).toBe(3);
    expect(h.language).toEqual({ value: 'ar', rfqs: 3 });
    expect(h.lanes).toEqual([{ origin: 'Shanghai', destination: 'Hamad', rfqs: 3 }]);
  });

  it('a Possible RFQ: reason and its two actions; ordinary mail: 204 and nothing; a mail on an RFQ of someone else: 204 (it is not Sara\'s to see)', async () => {
    hold(common, { id: 'm-p', subject: 'Please quote 2 x 40HC Shanghai to Hamad', from: 'new@prospect.test' });   // a live sign: no stored record
    hold(common, { id: 'm-o', subject: 'Lunch?', from: 'friend@elsewhere.test' });
    hold(common, { id: 'm-x', subject: 'Re: theirs', from: 'k@customer.test' });
    const omarRfq = await rfqOf(omar.id); await ref(omarRfq, common, 'm-x');
    const p = await call('GET', `/inbox/panel?mailbox=${common}&message=m-p`, sara);
    // ONLY the reason, the two actions and whether they can work: nothing of the mail, no list flags (F2)
    expect(p.json).toEqual({ kind: 'possible', reason: 'live_sign', probablyNot: false, actions: ['make_rfq', 'not_for_us'], canMakeRfq: true });
    expect(JSON.stringify(p.json)).not.toMatch(/prospect|Shanghai|quote/i);
    expect((await call('GET', `/inbox/panel?mailbox=${common}&message=m-o`, sara)).status).toBe(204);
    expect((await call('GET', `/inbox/panel?mailbox=${common}&message=m-x`, sara)).status).toBe(204);
    expect((await call('GET', `/inbox/panel?mailbox=${common}&message=m-x`, omar)).json).toMatchObject({ kind: 'rfq', rfqId: omarRfq });
    expect((await call('GET', `/inbox/panel?mailbox=${saras}&message=m-1`, omar)).status).toBe(404);   // not Omar's mailbox
    expect((await call('GET', `/inbox/panel?rfqId=${omarRfq}`, sara)).status).toBe(404);
  });
});

describe('the list marks', () => {
  it('a message carries `rfq` {id, reference, state, role} when it is in the RFQ\'s bunch, `possible` for a Possible RFQ, and nothing when it is ordinary', async () => {
    const r = await rfqOf(sara.id);
    const box = await mailbox(sara.id, 'personal');
    hold(box, { id: 'l-1', subject: 'Re: Rates', from: 'k@customer.test' }); hold(box, { id: 'l-2', subject: 'Hello', from: 'friend@elsewhere.test' }); hold(box, { id: 'l-3', subject: 'RFQ container 2 x 40HC from Shanghai to Hamad', from: 'p@prospect.test' });
    await ref(r, box, 'l-1', { role: 'partner' });
    const items = (await call('GET', `/inbox/${box}/messages`, sara)).json.items as Array<Record<string, any>>;
    const by = Object.fromEntries(items.map((i) => [i.id, i]));
    expect(by['l-1'].rfq).toMatchObject({ id: r, state: 'open', role: 'partner', reference: expect.stringMatching(/^RFQ-2026-/) });
    expect(by['l-1'].possible).toBeUndefined();
    expect(by['l-2'].rfq).toBeUndefined(); expect(by['l-2'].possible).toBeUndefined();   // ordinary mail: neither
    expect(by['l-3'].possible).toMatchObject({ reason: 'live_sign', strong: true });
  });
});

describe('the bunch of an RFQ', () => {
  it('all its mail across the mailboxes the person may read, oldest first, live; a mail in someone else\'s mailbox is listed with no sender, no subject and no text; a mail the mailbox no longer has is "gone"', async () => {
    const r = await rfqOf(sara.id);
    const t = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
    hold(saras, { id: 'b-1', subject: 'First', from: 'k@customer.test', at: t(50) });
    hold(common, { id: 'b-2', subject: 'Second', from: 'k@customer.test', at: t(40) });
    hold(omars, { id: 'b-3', subject: 'SECRET-OMAR-SUBJECT', from: 'partner@seaway.test', at: t(30) });
    await ref(r, saras, 'b-1', { at: t(50) }); await ref(r, common, 'b-2', { at: t(40) }); await ref(r, omars, 'b-3', { role: 'partner', at: t(30) }); await ref(r, saras, 'b-gone', { at: t(20), direction: 'out', role: 'sent' });
    const b = (await call('GET', `/inbox/bunch/${r}`, sara)).json;
    expect(b.rfq).toMatchObject({ id: r, state: 'open' });
    expect(b.items.map((i: { kind: string }) => i.kind)).toEqual(['mail', 'mail', 'other_mailbox', 'gone']);
    expect(b.items[0].message.subject).toBe('First'); expect(b.items[1].message.subject).toBe('Second');
    expect(b.items[2]).toMatchObject({ role: 'partner', direction: 'in', mailboxOwner: 'Omar Coordinator' });
    expect(Object.keys(b.items[2]).sort()).toEqual(['direction', 'kind', 'mailboxId', 'mailboxOwner', 'receivedAt', 'ref', 'role']);   // nothing of the mail
    expect(JSON.stringify(b)).not.toContain('SECRET-OMAR-SUBJECT');
    expect(reads.filter((x) => x.startsWith(`${omars}:`))).toEqual([]);   // Omar's mailbox was never even asked
    // Omar sees his own RFQs only: he cannot open Sara's bunch
    expect((await call('GET', `/inbox/bunch/${r}`, omar)).status).toBe(404);
    // Sara's own "last looked" was set by opening it
    expect((await q(`SELECT 1 FROM rfq_user_view WHERE user_id = $1 AND rfq_id = $2`, [sara.id, r])).length).toBe(1);
  });

  it('a mail that was moved (it has a new id at the provider) is found by its Message-ID header and shown, not "gone"', async () => {
    const r = await rfqOf(sara.id);
    hold(saras, { id: 'after-move', subject: 'Moved from Junk', from: 'buyer@moved.test' });
    await ref(r, saras, 'before-move');
    await q(`UPDATE rfq_mail_ref SET message_id_header = '<after-move@t>' WHERE rfq_id = $1`, [r]);
    const b = (await call('GET', `/inbox/bunch/${r}`, sara)).json;
    expect(b.items.map((i: { kind: string; message?: { id: string } }) => [i.kind, i.message?.id])).toEqual([['mail', 'after-move']]);
  });
  it('a mail moved from the app keeps its RFQ: the saved id follows it, so the mail opens, with nobody asked to do anything', async () => {
    const box = (await q<{ id: string }>(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address, mail_tier) VALUES (app_current_tenant(), $1, 'personal', 'google', $2, 'manage') RETURNING id`, [sara.id, `mv-${Date.now()}@inbox3b.test`]))[0]!.id;
    const r = await rfqOf(sara.id);
    hold(box, { id: 'new-mv', subject: 'Moved', from: 'buyer@moved.test' });
    await ref(r, box, 'old-mv');
    const moved = await call('POST', `/inbox/${box}/messages/old-mv/archive`, sara, {});
    expect(moved.status).toBe(200);
    expect((await q<{ provider_id: string }>(`SELECT provider_id FROM rfq_mail_ref WHERE rfq_id = $1`, [r]))[0]!.provider_id).toBe('new-mv');
    expect((await call('GET', `/inbox/bunch/${r}`, sara)).json.items.map((i: { kind: string }) => i.kind)).toEqual(['mail']);
  });
  it('a mail moved in the mailbox itself is found by its header, and the saved id is repaired', async () => {
    const r = await rfqOf(sara.id);
    hold(saras, { id: 'moved-out', subject: 'Moved outside', from: 'buyer@moved.test' });
    await ref(r, saras, 'stale-id');
    await q(`UPDATE rfq_mail_ref SET message_id_header = '<moved-out@t>' WHERE rfq_id = $1`, [r]);
    expect((await call('GET', `/inbox/bunch/${r}`, sara)).json.items.map((i: { kind: string }) => i.kind)).toEqual(['mail']);
    expect((await q<{ provider_id: string }>(`SELECT provider_id FROM rfq_mail_ref WHERE rfq_id = $1`, [r]))[0]!.provider_id).toBe('moved-out');
  });
});

describe('the one source on the wire (round 3.2): tags for the rows, the smart folders and "Needs me"; the To do list is gone', () => {
  it('GET /inbox/work: the work of the RFQs named that the person may see (others are absent); GET /inbox/rfqs: one folder a page at a time with every folder\'s count; Possible RFQs only counted', async () => {
    const mine = await rfqOf(sara.id, { ago: 300 });
    await ref(mine, saras, 'wk-1', { role: 'partner', at: new Date(Date.now() - 60_000).toISOString() });
    const others = await rfqOf(omar.id), nobody = await rfqOf(null, { source: 'common_mailbox' });
    await q(`INSERT INTO triage_item (tenant_id, mailbox_id, provider_ref, kind, reason, signs) VALUES (app_current_tenant(), $1, 'wk-p1', 'other', 'x', '{route,price_ask}'), (app_current_tenant(), $1, 'wk-p2', 'other', 'x', '{known_customer}')`, [saras]);
    const w = (await call('GET', `/inbox/work?ids=${mine},${others},${nobody},${mine}`, sara));
    expect(w.status).toBe(200);
    expect(w.headers.get('cache-control')).toBe('no-store');
    expect(w.json.items.map((i: { rfqId: string }) => i.rfqId)).toEqual([mine, nobody]);   // Omar's is not hers to see; each once
    expect(w.json.items[0].work).toMatchObject({ step: 'check_request', needsMe: true, tag: { whose: 'you', code: 'needs_check' } });
    expect(w.json.items[1].work).toMatchObject({ needsMe: true, tag: { code: 'unassigned' } });
    for (const qs of ['', '?ids=', '?ids=nope', `?ids=${mine}&x=1`, `?ids=${Array.from({ length: 101 }, () => mine).join(',')}`]) expect((await call('GET', `/inbox/work${qs}`, sara)).status, qs).toBe(400);
    const n = (await call('GET', '/inbox/rfqs?folder=needs_me', sara)).json;
    expect(n.folder).toBe('needs_me');
    expect(n.items.map((i: { rfqId: string }) => i.rfqId)).toEqual(expect.arrayContaining([mine, nobody]));
    expect(n.items.map((i: { rfqId: string }) => i.rfqId)).not.toContain(others);
    expect(n.items.every((i: { work: { needsMe: boolean } }) => i.work.needsMe)).toBe(true);
    expect(n.counts.needs_me).toBe(n.items.length);
    expect(Object.keys(n.counts).sort()).toEqual(['needs_me', 'passed_on', 'waiting_customer', 'waiting_partners', 'won']);
    expect(n.possible).toEqual({ strong: 1, other: 1 });
    const row = n.items.find((i: { rfqId: string }) => i.rfqId === mine);
    expect(row).toMatchObject({ reference: expect.stringMatching(/^RFQ-2026-/), mails: 1, latestMail: { mailboxId: saras, messageId: 'wk-1', role: 'partner', direction: 'in' } });
    expect(JSON.stringify(n)).not.toContain('wk-p');   // a Possible RFQ is never listed
    for (const folder of ['waiting_partners', 'waiting_customer', 'won', 'passed_on']) expect((await call('GET', `/inbox/rfqs?folder=${folder}`, sara)).json.items.map((i: { rfqId: string }) => i.rfqId), folder).not.toContain(mine);
    // paging: a page size and a cursor; the counts stay the true totals
    const page = (await call('GET', '/inbox/rfqs?folder=needs_me&limit=1', sara)).json;
    expect(page.items).toHaveLength(1); expect(page.counts).toEqual(n.counts);
    if (n.items.length > 1) expect((await call('GET', `/inbox/rfqs?folder=needs_me&limit=1&cursor=${encodeURIComponent(page.nextCursor)}`, sara)).json.items[0].rfqId).toBe(n.items[1].rfqId);
    for (const qs of ['', '?folder=all', '?folder=todo', '?folder=needs_me&limit=0', '?folder=needs_me&limit=201', '?folder=needs_me&possible=1']) expect((await call('GET', `/inbox/rfqs${qs}`, sara)).status, qs).toBe(400);
    expect((await call('GET', '/inbox/rfqs?folder=needs_me', omar)).json.items.map((i: { rfqId: string }) => i.rfqId)).not.toContain(mine);
    // the To do list is gone
    expect((await call('GET', '/inbox/todo', sara)).status).toBe(404);
  });

  it('decision 61: opening the mail and its pane (look=1), the bunch, and marking the mail read and unread change no tag', async () => {
    const r = await rfqOf(sara.id, { ago: 30 });
    const box = await mailbox(sara.id, 'personal');
    await q(`UPDATE mailbox SET mail_tier = 'manage' WHERE id = $1`, [box]);
    hold(box, { id: 'd61-1', subject: 'Re: price', from: 'rates@seaway.test' });
    await ref(r, box, 'd61-1', { role: 'partner' });
    const work = async () => (await call('GET', `/inbox/work?ids=${r}`, sara)).json.items[0].work;
    const folders = async () => (await call('GET', '/inbox/rfqs?folder=needs_me', sara)).json.counts;
    const before = await work(), beforeCounts = await folders();
    expect((await call('GET', `/inbox/${box}/messages/d61-1`, sara)).status).toBe(200);
    const pane = (await call('GET', `/inbox/panel?mailbox=${box}&message=d61-1`, sara)).json;
    expect(pane.work).toEqual(before);
    expect((await call('GET', `/inbox/bunch/${r}`, sara)).status).toBe(200);
    expect((await call('POST', `/inbox/${box}/messages/d61-1/read`, sara)).status).toBe(200);
    expect(await work()).toEqual(before);
    expect((await call('POST', `/inbox/${box}/messages/d61-1/unread`, sara)).status).toBe(200);
    expect((await call('GET', `/inbox/panel?rfqId=${r}`, sara)).json.work).toEqual(before);
    expect(await work()).toEqual(before);
    expect(await folders()).toEqual(beforeCounts);
    expect((await q(`SELECT 1 FROM rfq_user_view WHERE user_id = $1 AND rfq_id = $2`, [sara.id, r])).length).toBe(1);   // "last looked" WAS written: and changed nothing
  });
});

describe('an expired RFQ is a visible state (the alerts for expiry are removed: docs/records/ALERTS-QUIET.md)', () => {
  it('its mail in the inbox list carries the RFQ chip with state "expired", and the board lists it as "Expired" (not claimable); one closed long ago is no longer on the board', async () => {
    const r = await rfqOf(sara.id, { ago: 90 });
    await q(`UPDATE rfq SET status = 'expired', closed_at = now() WHERE id = $1`, [r]);
    const old = await rfqOf(sara.id, { ago: 90 });
    await q(`UPDATE rfq SET status = 'expired', closed_at = now() - interval '20 days' WHERE id = $1`, [old]);
    hold(saras, { id: 'm-exp', threadId: 't-exp', subject: 'Quote please', from: 'who@x.test', at: new Date().toISOString() });
    await ref(r, saras, 'm-exp');
    await ref(r, saras, 'm-exp-2'); await ref(r, omars, 'm-exp-3');   // two in Sara's mailbox (one is not on this page), one in a colleague's
    const row = (await call('GET', `/inbox/${saras}/messages`, sara)).json.items.find((i: { id: string }) => i.id === 'm-exp');
    expect(row.rfq).toMatchObject({ id: r, state: 'expired', mails: { here: 2, other: 1 } });   // the true numbers from rfq_mail_ref, not the page
    const board = (await call('GET', '/rfqs?scope=mine&tab=all', sara)).json.items as Array<{ id: string; status: string; canClaim: boolean }>;
    expect(board.find((b) => b.id === r)).toMatchObject({ status: 'Expired', canClaim: false });
    expect(board.find((b) => b.id === old)).toBeUndefined();
  });
});

describe('the panel capability and the make-rfq route use the same check', () => {
  it('for each provider and folder case: the route never answers 409 "not here" where the capability says yes, and always does where it says no (so the screen never offers an action that errors)', async () => {
    const { makeRfqCapability } = await import('@spot/intake/inbox');
    const imapBox = (await q<{ id: string }>(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address) VALUES (app_current_tenant(), $1, 'personal', 'imap', $2) RETURNING id`, [sara.id, `imap-${Date.now()}@inbox3b.test`]))[0]!.id;
    const inbox = Buffer.from('INBOX').toString('base64url'), archive = Buffer.from('Archive').toString('base64url');
    const cases: Array<[string, 'google' | 'microsoft' | 'imap', string, string]> = [
      ['google', 'google', saras, 'g-123'], ['imap INBOX', 'imap', imapBox, `${inbox}.77.5`], ['imap Archive folder', 'imap', imapBox, `${archive}.77.5`], ['imap odd id', 'imap', imapBox, 'x.y'],
    ];
    for (const [name, provider, box, id] of cases) {
      const cap = makeRfqCapability(provider, id);
      for (const route of ['make-rfq', 'not-for-us']) {
        const r = await call('POST', `/inbox/${box}/messages/${id}/${route}`, sara);
        expect(r.status === 409 && r.json?.error?.code === 'not_here', `${name} ${route}: status ${r.status}`).toBe(!cap.ok);
      }
    }
  });
});

describe('what changed', () => {
  it('GET /inbox/:mailboxId/changes answers token, newCount, newest, unread; another person\'s mailbox is a 404; a bad folder name is a 400', async () => {
    const r = (await call('GET', `/inbox/${saras}/changes?folder=INBOX`, sara)).json;
    expect(r).toEqual({ token: 't', newCount: 0, newest: [], unread: 0 });
    expect((await call('GET', `/inbox/${saras}/changes`, omar)).status).toBe(404);
    expect((await call('GET', `/inbox/${saras}/changes?folder=${encodeURIComponent('a b/../c')}`, sara)).status).toBe(400);
  });
});
