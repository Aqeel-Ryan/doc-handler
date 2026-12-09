// LEARNING, THE SUGGESTED STAGE, END TO END (round L2; decisions 15 and 46; docs/plans/LEARNING.md): the real routes, the real services, the real database.
// For each wired kind (place, customer_name, customer_pick, image_words, quote_words): reviews by people make an entry; after exactly 3 agreeing reviews from 2 different RFQs the SERVER shows the value already filled in,
// marked recommended; the screen's own button accepts what was shown (logged `accepted_as_shown`); editing it is a correction. Plus: the blind check, Pause, tenancy, the Owner's list and Revoke, the Owner's switch.
import 'reflect-metadata';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptInvite } from '@spot/access';
import { withTenant } from '@spot/db';
import { isBlank, sealedObjectStore } from '@spot/kernel';
import { setPdfRendererForTests } from '@spot/quoting/pdf';
import { MemoryObjectStore } from '@spot/storage';
import { appDb, closeDbs, ownerDb, bootCompany, inviteVia } from '../../../tools/dev/testkit.ts';
import { createApp } from '../src/app.module.ts';

let server: Server, base = '', A = '', B = '';
type Who = { cookie: string; csrf: string; id: string };
let owner: Who, admin: Who, sara: Who, omar: Who, mina: Who, ownerB: Who, saraB: Who;
const PW = 'correct-horse-battery';
const cookieOf = (h: Headers) => (h.get('set-cookie') ?? '').split(';')[0]!;
async function call(method: string, path: string, who?: { cookie: string; csrf: string }, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(who ? { cookie: who.cookie, 'x-csrf-token': who.csrf } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text();
  return { status: r.status, json: t && (t.startsWith('{') || t.startsWith('[')) ? JSON.parse(t) : null, text: t };
}
async function signIn(email: string): Promise<Who> {
  const si = await fetch(base + '/auth/sign-in', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PW }) });
  const cookie = cookieOf(si.headers);
  const me = (await call('GET', '/me', { cookie, csrf: '' })).json;
  return { cookie, csrf: me.csrf as string, id: me.user.id as string };
}
const sqlIn = <T>(t: string, fn: (q: (text: string, p?: unknown[]) => Promise<{ rows: Array<Record<string, any>> }>) => Promise<T>) => withTenant(appDb(), t, (tx) => fn((s, p) => tx.query(s, p) as never));
const sql = <T>(fn: (q: (text: string, p?: unknown[]) => Promise<{ rows: Array<Record<string, any>> }>) => Promise<T>) => sqlIn(A, fn);

const PLACES = [['CNSHA', 'CN', 'Shanghai', '1-------'], ['QAHMD', 'QA', 'BGN/PCGN1956 - HAMAD', '1-------'], ['QADOH', 'QA', 'Doha', '1--45---'], ['AEJEA', 'AE', 'Jebel Ali', '1-------']] as const;
beforeAll(async () => {
  setPdfRendererForTests(async () => new TextEncoder().encode('%PDF-1.4 fake quotation'));
  for (const [code, c, name, fn] of PLACES) await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ($1,$2,$3,$4,'learn-test') ON CONFLICT DO NOTHING`, [code, c, name, fn]);
  const app = await createApp({ db: appDb(), now: () => new Date(), files: { store: sealedObjectStore(new MemoryObjectStore()), scanner: { scan: async () => ({ clean: true }) } as never } });
  await app.listen(0, '127.0.0.1');
  server = app.getHttpServer();
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const c = await bootCompany(appDb(), { name: 'Learning Freight', country: 'QA', ownerEmail: 'owner@learn.test', alsoCoordinator: false });
  A = c.tenantId;
  await acceptInvite(appDb(), c.inviteToken, 'Olivia Owner', PW);
  owner = await signIn('owner@learn.test'); admin = await signIn(c.adminEmail);
  for (const [email, name, role] of [['sara@learn.test', 'Sara Coordinator', 'coordinator'], ['omar@learn.test', 'Omar Coordinator', 'coordinator'], ['mina@learn.test', 'Mina Manager', 'manager']] as const) {
    const inv = await inviteVia(appDb(), A, email, role); await acceptInvite(appDb(), inv.token, name, PW);
    const w = await signIn(email); if (email.startsWith('sara')) sara = w; else if (email.startsWith('omar')) omar = w; else mina = w;
  }
  const b = await bootCompany(appDb(), { name: 'Learning Other Freight', country: 'QA', ownerEmail: 'owner@learn-b.test', alsoCoordinator: false });
  B = b.tenantId;
  await acceptInvite(appDb(), b.inviteToken, 'Bea Owner', PW);
  ownerB = await signIn('owner@learn-b.test');
  const inv = await inviteVia(appDb(), B, 'sara@learn-b.test', 'coordinator'); await acceptInvite(appDb(), inv.token, 'Sara B', PW); saraB = await signIn('sara@learn-b.test');
});
afterAll(async () => {
  server?.close();
  setPdfRendererForTests(null);
  for (const t of [A, B]) await sqlIn(t, async (q) => { await q(`DELETE FROM lane_review`); await q(`DELETE FROM partner_route`); await q(`DELETE FROM rfq_lane`); await q(`DELETE FROM company_port_alias`); }).catch(() => undefined);
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'learn-test'`).catch(() => undefined);
  await closeDbs();
});

let n = 0;
const uniq = () => `${Date.now().toString(36)}${++n}`;
const SAME_CUSTOMER = { name: 'Learn Trading Co', email: 'ahmed@learn-trading.test', contactName: 'Ahmed' };
const form = (o: { phrase?: string; customer?: Record<string, unknown>; extra?: Record<string, unknown> } = {}) => {
  const u = uniq();
  return {
    customer: o.customer ?? { name: `Learn Trading ${u}`, email: `ahmed@learn-${u}.test`, contactName: 'Ahmed' },
    lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: o.phrase ?? 'Hamad', ...(o.phrase ? {} : { destLocode: 'QAHMD' }), equipment: { containerType: '40HC', count: 2 } },
    cargo: { goods: 'Tiles', weightKg: '24000' }, incoterm: 'FOB', source: 'form', ...(o.extra ?? {}),
  };
};
const newRfq = async (who: Who, body: Record<string, unknown>) => { const r = await call('POST', '/rfqs', who, body); expect(r.status, r.text).toBeLessThan(300); return r.json.id as string; };
const entryOf = (kind: string, display?: string) => sql(async (q) => (await q(`SELECT * FROM learned_entry WHERE kind = $1 ${display ? 'AND key_display = $2' : ''} ORDER BY created_at DESC LIMIT 1`, display ? [kind, display] : [kind])).rows[0] as Record<string, any> | undefined);
const logOf = (rfqId: string, kind: string) => sql(async (q) => (await q(`SELECT kind, field, basis, agreed, seen, user_id FROM review_log WHERE rfq_id = $1 AND kind = $2 ORDER BY id`, [rfqId, kind])).rows);
/** READ-ONLY: what the screen is told to draw. */
const suggestions = (id: string, who: Who = sara) => call('GET', `/rfqs/${id}/suggestions`, who);
/** The screen draws what it was told and reports it (what a person SEES): the server then records it as shown to that person. Returns the list. */
const drawn = async (id: string, who: Who = sara) => {
  const r = await suggestions(id, who);
  if (r.status === 200 && r.json.items.length) expect((await call('POST', `/rfqs/${id}/suggestions/shown`, who, { targets: r.json.items.map((i: { target: string }) => i.target) })).status).toBe(200);
  return r;
};
const laneOf = (id: string) => sql(async (q) => (await q(`SELECT origin_locode, origin_text, dest_locode, dest_text FROM rfq_lane WHERE rfq_id = $1 AND seq = 1`, [id])).rows[0]!);
/** An RFQ (made by `who`) with this written destination and no code for it, for which the server would offer the entry when it is ready and its blind check does not withhold it. */
async function rfqWith(phrase: string, who: Who, blank?: boolean, entryId?: string | null): Promise<string> {
  for (let i = 0; i < 100; i++) {
    const id = await newRfq(who, form({ phrase }));
    if (entryId == null || blank === undefined || isBlank(entryId, id) === blank) return id;
  }
  throw new Error('no rfq with that blind check');
}
const confirmPlace = (id: string, who: Who, phrase: string, locode: string) => call('POST', `/rfqs/${id}/places/confirm`, who, { written: phrase, locode });

describe('place words: suggested company-wide after 3 agreeing reviews from 2 RFQs', () => {
  const phrase = `Zorbtown Quay ${uniq()}`;
  it('reviews make an entry; one RFQ counts once; after 3 agreeing reviews the server shows it, marked recommended, with the count; the list itself is read-only', async () => {
    const one = await rfqWith(phrase, sara);
    for (let i = 0; i < 3; i++) expect((await confirmPlace(one, sara, phrase, 'QAHMD')).status).toBe(200);
    const e1 = (await entryOf('place', phrase))!;
    expect(e1).toMatchObject({ streak: 1, state: 'learning', ctx_type: 'company', mode: 'sea', value: 'QAHMD' });   // three reviews of ONE RFQ: one agreeing review
    const probe = await rfqWith(phrase, omar, false, e1.id);
    expect((await drawn(probe, omar)).json).toMatchObject({ items: [], recommended: 0 });
    expect((await confirmPlace(await rfqWith(phrase, omar), omar, phrase, 'QAHMD')).status).toBe(200);   // a different person, a different RFQ: company-wide
    expect((await drawn(probe, omar)).json.items).toEqual([]);                                      // 2 agreeing reviews: not yet
    expect((await confirmPlace(await rfqWith(phrase, sara), sara, phrase, 'QAHMD')).status).toBe(200);
    expect((await confirmPlace(await rfqWith(phrase, sara), sara, phrase, 'QAHMD')).status).toBe(200);
    const e = (await entryOf('place', phrase))!;
    expect(e).toMatchObject({ streak: 4, state: 'learning' });
    expect(e.streak_rfqs).toHaveLength(4);
    // the server shows it to anyone who works the RFQ, filled in and marked
    const probe2 = await rfqWith(phrase, sara, false, e.id);
    const before = await sql(async (q) => ({ use: (await q(`SELECT count(*)::int AS n FROM entry_use`)).rows[0]!.n, unresolved: (await q(`SELECT sum(unresolved)::int AS n FROM learned_entry`)).rows[0]!.n, secrets: (await q(`SELECT count(*)::int AS n FROM learning_secret`)).rows[0]!.n }));
    const s = await suggestions(probe2, sara);
    expect(s.status, s.text).toBe(200);
    expect(s.json).toMatchObject({ paused: false, recommended: 1 });
    expect(s.json.items[0]).toMatchObject({ kind: 'place', value: 'QAHMD', recommended: true, from: 4, written: phrase, lane: 1, side: 'dest', target: 'lane1.dest' });
    expect(s.json.items[0].display).toMatch(/^QAHMD /);
    // B1: the GET wrote NOTHING
    expect(await sql(async (q) => ({ use: (await q(`SELECT count(*)::int AS n FROM entry_use`)).rows[0]!.n, unresolved: (await q(`SELECT sum(unresolved)::int AS n FROM learned_entry`)).rows[0]!.n, secrets: (await q(`SELECT count(*)::int AS n FROM learning_secret`)).rows[0]!.n }))).toEqual(before);
    // the screen reports what it drew: only then is it recorded, as shown TO THAT PERSON
    expect((await call('POST', `/rfqs/${probe2}/suggestions/shown`, sara, { targets: ['lane1.dest'] })).json).toMatchObject({ recorded: 1 });
    expect((await sql(async (q) => (await q(`SELECT status, shown_to FROM entry_use WHERE rfq_id = $1`, [probe2])).rows[0]!))).toMatchObject({ status: 'shown', shown_to: sara.id });
    // a target the server would not have shown is not recorded, whatever the client names
    expect((await call('POST', `/rfqs/${probe2}/suggestions/shown`, sara, { targets: ['customer_name', 'lane9.dest'] })).json).toMatchObject({ recorded: 0 });
    // the same call again is the same answer (the blind check is deterministic)
    expect((await drawn(probe2, sara)).json.items).toHaveLength(1);
    // a Manager and the Admin are not shown anything of this
    expect((await drawn(probe2, mina)).status).toBe(404);   // not his coordinator's RFQ: not visible
    expect((await drawn(probe2, admin)).status).toBe(404);
    expect((await call('POST', `/rfqs/${probe2}/suggestions/shown`, mina, { targets: [] })).status).toBe(404);
  });

  it('the screen\'s own button accepts what was shown: the lane gets the place, the row is `accepted_as_shown` (not an agreement), the entry counts it as accepted, and the Owner\'s table has its own column', async () => {
    const e0 = (await entryOf('place', phrase))!;
    const id = await rfqWith(phrase, sara, false, e0.id);
    expect((await drawn(id, sara)).json.items).toHaveLength(1);
    expect((await laneOf(id)).dest_locode).toBeNull();
    const r = await call('POST', `/rfqs/${id}/check-request`, sara, { accept: true });
    expect(r.status, r.text).toBe(200);
    expect(r.json.accepted).toBe(1);
    expect((await laneOf(id)).dest_locode).toBe('QAHMD');
    const rows = await logOf(id, 'place');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ basis: 'accepted_as_shown', agreed: null, seen: true, user_id: sara.id });
    const e = (await entryOf('place', phrase))!;
    expect(e).toMatchObject({ accepted: e0.accepted + 1, streak: e0.streak + 1, measured_streak: e0.measured_streak });
    expect((await sql(async (q) => (await q(`SELECT status FROM entry_use WHERE rfq_id = $1`, [id])).rows[0]!.status))).toBe('accepted');
    const tl = await sql(async (q) => (await q(`SELECT kind, data FROM timeline_event WHERE rfq_id = $1 AND kind = 'learning.accepted'`, [id])).rows);
    expect(tl).toHaveLength(1);
    const acc = (await call('GET', '/reports/accuracy', owner)).json.rows.find((x: { kind: string }) => x.kind === 'place');
    expect(acc.acceptedAsShown).toBeGreaterThanOrEqual(1);
  });

  it('a value that was never shown is never applied, whatever the request says; and a field the person took into their own hands (Edit) is skipped', async () => {
    const e0 = (await entryOf('place', phrase))!;
    const never = await rfqWith(phrase, sara, false, e0.id);
    const r = await call('POST', `/rfqs/${never}/check-request`, sara, { accept: true });   // no screen ever asked for the suggestions of this RFQ
    expect(r.status, r.text).toBe(200);
    expect(r.json.accepted).toBe(0);
    expect((await laneOf(never)).dest_locode).toBeNull();
    expect(await logOf(never, 'place')).toHaveLength(0);
    // shown, then Edit pressed: the button does not accept it
    expect((await drawn(never, sara)).json.items).toHaveLength(1);
    const r2 = await call('POST', `/rfqs/${never}/check-request`, sara, { accept: true, edited: ['lane1.dest'] });
    expect(r2.json.accepted).toBe(0);
    expect((await laneOf(never)).dest_locode).toBeNull();
    // and a client that claims an entry for another RFQ's target changes nothing
    expect((await call('POST', `/rfqs/${never}/check-request`, sara, { accept: true, claim: 'x' })).status).toBe(400);
  });

  it('editing a recommended value is a CORRECTION: the entry goes back to learning with its streak at 0, and is not suggested again on that RFQ or on the next', async () => {
    const e0 = (await entryOf('place', phrase))!;
    const id = await rfqWith(phrase, sara, false, e0.id);
    expect((await drawn(id, sara)).json.items).toHaveLength(1);
    expect((await confirmPlace(id, sara, phrase, 'QADOH')).status).toBe(200);   // the person picks another place on the RFQ's edit page
    const e = (await entryOf('place', phrase))!;
    expect(e).toMatchObject({ streak: 0, state: 'learning', corrections: e0.corrections + 1, value: 'QADOH' });
    expect((await sql(async (q) => (await q(`SELECT status FROM entry_use WHERE rfq_id = $1`, [id])).rows[0]!.status))).toBe('corrected');
    expect((await drawn(id, sara)).json.items).toEqual([]);
    const next = await rfqWith(phrase, sara, false, e.id);
    expect((await drawn(next, sara)).json.items).toEqual([]);
    // it takes 3 agreeing reviews from 2 RFQs again, now for the corrected place
    for (const [who, id2] of [[sara, await rfqWith(phrase, sara)], [omar, await rfqWith(phrase, omar)], [sara, await rfqWith(phrase, sara)]] as const) await confirmPlace(id2, who, phrase, 'QADOH');
    expect(await entryOf('place', phrase)).toMatchObject({ streak: 3, value: 'QADOH' });
    expect((await drawn(await rfqWith(phrase, sara, false, e.id), sara)).json.items[0]).toMatchObject({ value: 'QADOH', from: 3 });
  });

  it('editing the place later, on the RFQ itself, after the recommendation was accepted, is a correction too', async () => {
    const ph = `Quayside Nine ${uniq()}`;
    for (const who of [sara, omar, sara, omar]) await confirmPlace(await rfqWith(ph, who), who, ph, 'AEJEA');
    const en = (await entryOf('place', ph))!;
    const id = await rfqWith(ph, sara, false, en.id);
    await drawn(id, sara);
    expect((await call('POST', `/rfqs/${id}/check-request`, sara, { accept: true })).json.accepted).toBe(1);
    expect((await laneOf(id)).dest_locode).toBe('AEJEA');
    const patch = await call('PATCH', `/rfqs/${id}`, sara, { lane: { destText: ph, destLocode: 'QADOH' } });
    expect(patch.status, patch.text).toBe(200);
    expect(await entryOf('place', ph)).toMatchObject({ streak: 0, state: 'learning', value: 'QADOH' });
  });

  it('the blind check: on a withheld use the field is left EMPTY, nothing is shown, and the person\'s answer measures accuracy', async () => {
    const ph = `Blind Basin ${uniq()}`;
    for (const who of [sara, omar, sara, omar]) await confirmPlace(await rfqWith(ph, who), who, ph, 'AEJEA');
    const en = (await entryOf('place', ph))!;
    const blank = await rfqWith(ph, sara, true, en.id);
    const s = await drawn(blank, sara);
    expect(s.json.items).toEqual([]);
    expect(await sql(async (q) => (await q(`SELECT 1 FROM entry_use WHERE rfq_id = $1`, [blank])).rows)).toHaveLength(0);
    expect((await call('POST', `/rfqs/${blank}/check-request`, sara, { accept: true })).json.accepted).toBe(0);
    expect((await laneOf(blank)).dest_locode).toBeNull();
    expect((await confirmPlace(blank, sara, phrase.replace(/./, 'Q') && ph, 'AEJEA')).status).toBe(200);
    const after = (await entryOf('place', ph))!;
    expect(after).toMatchObject({ measured_streak: en.measured_streak + 1, agreements_unseen: en.agreements_unseen + 1 });
    const row = (await logOf(blank, 'place'))[0]!;
    expect(row).toMatchObject({ basis: 'person', seen: false });
  });

  it('shadow measurement: before the stage the entry\'s answer is left out of every response and the person\'s answer is an UNSEEN agreement; a client that claims it saw the value, or accepted it, changes nothing', async () => {
    const ph = `Shadow Shore ${uniq()}`;
    const r1 = await rfqWith(ph, sara), r2 = await rfqWith(ph, omar);
    await confirmPlace(r1, sara, ph, 'AEJEA'); await confirmPlace(r2, omar, ph, 'AEJEA');
    const before = (await entryOf('place', ph))!;
    expect(before).toMatchObject({ streak: 2, state: 'learning' });
    const probe = await rfqWith(ph, sara);
    const shown = await drawn(probe, sara);
    expect(JSON.stringify(shown.json)).not.toContain('AEJEA');                          // the answer is not in the response
    const claim = await call('POST', `/rfqs/${probe}/places/confirm`, sara, { written: ph, locode: 'AEJEA', seen: true, accepted: true, basis: 'accepted_as_shown', shown: true });
    expect(claim.status, claim.text).toBe(200);
    const after = (await entryOf('place', ph))!;
    expect(after).toMatchObject({ streak: 3, agreements_unseen: before.agreements_unseen + 1, measured_streak: before.measured_streak + 1, accepted: 0 });
    expect((await logOf(probe, 'place'))[0]).toMatchObject({ basis: 'person', seen: false });
    // the check-request has no key for it either
    expect((await call('POST', `/rfqs/${probe}/check-request`, sara, { accept: true, shown: true })).status).toBe(400);
  });

  it('Pause all learning: only the Owner; nothing is suggested or applied, no entry changes, the log keeps recording; resuming brings the suggestion back', async () => {
    const ph = `Paused Pier ${uniq()}`;
    for (const who of [sara, omar, sara, omar]) await confirmPlace(await rfqWith(ph, who), who, ph, 'AEJEA');
    const en = (await entryOf('place', ph))!;
    const id = await rfqWith(ph, sara, false, en.id);
    expect((await call('PUT', '/learning/pause', sara, { paused: true })).status).toBe(403);
    expect((await call('PUT', '/learning/pause', admin, { paused: true })).status).toBe(403);
    expect((await call('PUT', '/learning/pause', owner, { paused: true })).status).toBe(200);
    const s = await drawn(id, sara);
    expect(s.json).toMatchObject({ paused: true, items: [], recommended: 0 });
    expect((await call('POST', `/rfqs/${id}/check-request`, sara, { accept: true })).json.accepted).toBe(0);
    await confirmPlace(id, sara, ph, 'AEJEA'); await confirmPlace(await rfqWith(ph, omar), omar, ph, 'QADOH');
    expect(await entryOf('place', ph)).toMatchObject({ streak: en.streak, corrections: en.corrections, agreements: en.agreements, value: 'AEJEA' });
    expect((await logOf(id, 'place')).length).toBe(1);
    expect((await call('GET', '/learning/entries', owner)).json.paused).toBe(true);
    expect((await call('PUT', '/learning/pause', owner, { paused: false })).status).toBe(200);
    expect((await drawn(id, sara)).json.items).toHaveLength(1);
    const audit = await sql(async (q) => (await q(`SELECT action FROM audit_entry WHERE action LIKE 'learning.%' ORDER BY id`)).rows.map((r) => r.action));
    expect(audit).toEqual(expect.arrayContaining(['learning.paused', 'learning.resumed']));
  });
});

describe('customer name: for the same sender, the name as read is this confirmed name (two people, because it is a higher-impact kind)', () => {
  const sender = 'buyer@quartz-trading.test';
  let quartz = '';
  async function rfqForName(who: Who) {
    const id = await newRfq(who, form());
    if (!quartz) quartz = (await call('POST', '/customers', sara, { name: 'Quartz Trading', contacts: [{ name: 'Quinn', email: sender }] })).json.id;
    await sql(async (q) => {
      await q(`UPDATE customer SET name = 'Quartz Trading', name_norm = 'quartz trading', name_confirmed = false, name_source = 'domain' WHERE id = $1`, [quartz]);   // the name as read, from the sender's domain
      await q(`UPDATE rfq SET customer_id = $2, customer_email = $3 WHERE id = $1`, [id, quartz, sender]);
    });
    return id;
  }
  const name = (id: string) => sql(async (q) => (await q(`SELECT c.name, c.name_confirmed FROM rfq r JOIN customer c ON c.id = r.customer_id WHERE r.id = $1`, [id])).rows[0]!);
  it('one person alone does not make it suggestible; a second person does; the button then confirms the name and logs accepted_as_shown', async () => {
    for (const who of [sara, sara, sara, sara]) { const r = await call('POST', `/rfqs/${await rfqForName(who)}/customer-name`, who, { name: 'Quartz Trading LLC' }); expect(r.status, r.text).toBe(200); }
    const e1 = (await entryOf('customer_name'))!;
    expect(e1).toMatchObject({ streak: 4, ctx_type: 'sender', value: 'Quartz Trading LLC' });
    expect(e1.key_display).toBeNull();   // a customer's name as read is kept only as a code
    expect(e1.ctx_ref).toMatch(/^[0-9a-f]{32}$/);   // a hash of the sender, never the address
    let id = await rfqForName(sara);
    while (isBlank(e1.id, id)) id = await rfqForName(sara);
    expect((await drawn(id, sara)).json.items).toEqual([]);                       // sara alone: the two-person rule
    expect((await call('POST', `/rfqs/${await rfqForName(omar)}/customer-name`, omar, { name: 'Quartz Trading LLC' })).status).toBe(200);
    id = await rfqForName(sara);                                                         // (the one customer is read as unconfirmed again, as for a fresh sender)
    while (isBlank(e1.id, id)) id = await rfqForName(sara);
    const s = await drawn(id, sara);
    expect(s.json.items[0]).toMatchObject({ kind: 'customer_name', value: 'Quartz Trading LLC', recommended: true, written: 'Quartz Trading' });
    expect(s.json.recommended).toBe(1);
    expect((await name(id)).name_confirmed).toBe(false);
    const r = await call('POST', `/rfqs/${id}/check-request`, sara, { accept: true });
    expect(r.status, r.text).toBe(200);
    expect(r.json.answered).toContain('name');
    expect(await name(id)).toMatchObject({ name: 'Quartz Trading LLC', name_confirmed: true });
    expect((await logOf(id, 'customer_name'))[0]).toMatchObject({ basis: 'accepted_as_shown', agreed: null });
    expect(JSON.stringify(await sql(async (q) => (await q(`SELECT key_display, ctx_ref FROM learned_entry WHERE kind = 'customer_name'`)).rows))).not.toContain(sender);
    // B3: editing the recommended name later is a correction
    const before = (await entryOf('customer_name'))!;
    expect((await call('PATCH', `/customers/${quartz}`, sara, { name: 'Quartz Trading Group' })).status).toBe(200);
    expect(await entryOf('customer_name')).toMatchObject({ streak: 0, state: 'learning', corrections: before.corrections + 1, value: 'Quartz Trading Group' });
    expect((await sql(async (q) => (await q(`SELECT status FROM entry_use WHERE rfq_id = $1 AND target = 'customer_name'`, [id])).rows[0]!.status))).toBe('corrected');
  });
});

describe('customer pick: for this requester, the customer written this way is this customer', () => {
  const colleague = 'colleague@learn.test';
  let customerId = '';
  async function heldRfq(who: Who) {
    const id = await newRfq(who, form({ customer: { name: `Pick Seed ${uniq()}`, email: `x@pick-${uniq()}.test`, contactName: 'X' } }));
    await sql(async (q) => { await q(`UPDATE rfq SET customer_id = NULL, contact_id = NULL, customer_pick_needed = 'customer', customer_name_read = 'Qatar Tile Co', requested_by_email = $2, held_reason = 'Pick the customer.' WHERE id = $1`, [id, colleague]); });
    return id;
  }
  it('3 picks by two people make it recommended; the button picks the customer; a customer that no longer resolves is not applied', async () => {
    customerId = (await call('POST', '/customers', sara, { name: `Qatar Tile Company ${uniq()}`, contacts: [{ name: 'Tala', email: `tala@qtc-${uniq()}.test` }] })).json.id;
    for (const who of [sara, omar, sara, omar]) expect((await call('POST', `/rfqs/${await heldRfq(who)}/customer`, who, { customerId })).status).toBe(200);
    const e = (await entryOf('customer_pick'))!;
    expect(e).toMatchObject({ streak: 4, ctx_type: 'sender' });
    expect(e.key_display).toBeNull();
    expect(e.value).toMatchObject({ customerId });
    let id = await heldRfq(sara); while (isBlank(e.id, id)) id = await heldRfq(sara);
    const s = await drawn(id, sara);
    expect(s.json.items[0]).toMatchObject({ kind: 'customer_pick', recommended: true, written: 'Qatar Tile Co' });
    expect(s.json.items[0].display).toContain('Qatar Tile Company');
    const r = await call('POST', `/rfqs/${id}/check-request`, sara, { accept: true });
    expect(r.status, r.text).toBe(200);
    expect(r.json.answered).toContain('customer');
    expect((await sql(async (q) => (await q(`SELECT customer_id, customer_pick_needed FROM rfq WHERE id = $1`, [id])).rows[0]!))).toMatchObject({ customer_id: customerId });
    expect((await logOf(id, 'customer_pick'))[0]).toMatchObject({ basis: 'accepted_as_shown' });
    // the learned contact must belong to the learned customer today: break that and nothing is shown
    await sql(async (q) => { await q(`UPDATE learned_entry SET value = $2::jsonb WHERE id = $1`, [e.id, JSON.stringify({ customerId, contactId: '00000000-0000-4000-8000-000000000000' })]); });
    let id2 = await heldRfq(sara); while (isBlank(e.id, id2)) id2 = await heldRfq(sara);
    expect((await drawn(id2, sara)).json.items).toEqual([]);
    expect((await call('POST', `/rfqs/${id2}/suggestions/shown`, sara, { targets: ['customer_pick'] })).json).toMatchObject({ recorded: 0 });   // the screen reporting it counts the skip; a plain read does not
    expect((await entryOf('customer_pick'))!.unresolved).toBeGreaterThanOrEqual(1);
    // B3: picking another customer on the RFQ after the recommendation put one there is a correction
    const other = (await call('POST', '/customers', sara, { name: `Other Tile Company ${uniq()}`, contacts: [{ name: 'Olu' }] })).json.id;
    const pe = (await entryOf('customer_pick'))!;
    expect((await call('POST', `/rfqs/${id}/customer`, sara, { customerId: other })).status).toBe(200);
    expect(await entryOf('customer_pick')).toMatchObject({ state: 'learning', corrections: pe.corrections + 1, value: { customerId: other } });   // (the RFQ is still held for its contact, so this pick is also the first review of the corrected value)
  });
});

describe('image WORDS read from the customer\'s request image: suggested; image FIGURES: never', () => {
  const LINE = '2 x 40HC tiles from Shanghai to Hamad FOB';
  const read = { fields: { goods: { evidence: LINE, filename: 'photo.jpg' }, weight_kg: { evidence: '24000 kg', filename: 'photo.jpg' } } };
  const imageRfq = (who: Who) => newRfq(who, form({ customer: SAME_CUSTOMER, extra: { imageRead: read } }));
  it('three confirmations that change "Tiles" to "Ceramic tiles" (and the weight) make the goods recommended; the weight never is; the button applies the goods with the tick', async () => {
    for (const who of [sara, sara, sara, sara]) {
      const id = await imageRfq(who);
      const r = await call('POST', `/rfqs/${id}/confirm-image`, who, { fields: { goods: 'Ceramic tiles', weight_kg: 25000 } });
      expect(r.status, r.text).toBe(200);
    }
    expect(await sql(async (q) => (await q(`SELECT kind, field FROM learned_entry WHERE kind LIKE 'image%' ORDER BY kind, field`)).rows)).toEqual([{ kind: 'image_words', field: 'goods' }]);   // a figure makes no entry
    const e = (await entryOf('image_words'))!;
    expect(e).toMatchObject({ streak: 4, ctx_type: 'customer', value: 'Ceramic tiles' });
    expect(e.key_display).toBeNull();
    let id = await imageRfq(sara); while (isBlank(e.id, id)) id = await imageRfq(sara);
    const s = await drawn(id, sara);
    expect(s.json.items.map((i: { field: string }) => i.field)).toEqual(['goods']);
    expect(s.json.items[0]).toMatchObject({ kind: 'image_words', value: 'Ceramic tiles', recommended: true });
    // without the tick that the fields were checked, nothing is applied
    expect((await call('POST', `/rfqs/${id}/check-request`, sara, { accept: true })).json.answered).toEqual([]);
    expect((await sql(async (q) => (await q(`SELECT goods FROM rfq WHERE id = $1`, [id])).rows[0]!.goods))).toBe('Tiles');
    const r = await call('POST', `/rfqs/${id}/check-request`, sara, { accept: true, image: { confirm: true } });
    expect(r.status, r.text).toBe(200);
    expect((await sql(async (q) => (await q(`SELECT goods, weight_kg FROM rfq WHERE id = $1`, [id])).rows[0]!))).toMatchObject({ goods: 'Ceramic tiles' });
    const rows = await sql(async (q) => (await q(`SELECT kind, field, basis FROM review_log WHERE rfq_id = $1 AND kind LIKE 'image%' ORDER BY field`, [id])).rows);
    expect(rows.find((x) => x.field === 'goods')).toMatchObject({ kind: 'image_words', basis: 'accepted_as_shown' });
    expect(rows.find((x) => x.field === 'weight_kg')).toMatchObject({ kind: 'image_figures', basis: 'person' });
    // B3: editing the recommended goods later on the RFQ is a correction
    const ge = (await entryOf('image_words'))!;
    expect((await call('PATCH', `/rfqs/${id}`, sara, { goods: 'Marble slabs' })).status).toBe(200);
    expect(await entryOf('image_words')).toMatchObject({ streak: 0, state: 'learning', corrections: ge.corrections + 1, value: 'Marble slabs' });
  });
  it('the container type works the same way: recommended after 3 agreeing confirmations, accepted with the tick, and a later edit of the lane\'s container type is a correction', async () => {
    const cread = { fields: { container_type: { evidence: '1 x 40HC tiles', filename: 'photo.jpg' } } };
    const mk = (who: Who) => newRfq(who, form({ customer: { name: 'Container Trading Co', email: 'ahmed@container-trading.test', contactName: 'Ahmed' }, extra: { imageRead: cread } }));
    for (let i = 0; i < 4; i++) expect((await call('POST', `/rfqs/${await mk(sara)}/confirm-image`, sara, { fields: { container_type: '20GP' } })).status).toBe(200);
    const e = (await sql(async (q) => (await q(`SELECT * FROM learned_entry WHERE kind = 'image_words' AND field = 'container_type'`)).rows[0]))!;
    expect(e).toMatchObject({ streak: 4 });
    let id = await mk(sara); while (isBlank(e.id, id)) id = await mk(sara);
    expect((await drawn(id, sara)).json.items[0]).toMatchObject({ kind: 'image_words', field: 'container_type', display: '20GP' });
    expect((await call('POST', `/rfqs/${id}/check-request`, sara, { accept: true, image: { confirm: true } })).status).toBe(200);
    expect((await sql(async (q) => (await q(`SELECT equipment FROM rfq_lane WHERE rfq_id = $1`, [id])).rows[0]!.equipment))).toMatchObject({ containerType: '20GP' });
    expect((await call('PATCH', `/rfqs/${id}`, sara, { lane: { equipment: { containerType: '40HC', count: 2 } } })).status).toBe(200);
    expect(await sql(async (q) => (await q(`SELECT streak, state, corrections FROM learned_entry WHERE id = $1`, [e.id])).rows[0])).toMatchObject({ streak: 0, state: 'learning', corrections: 1 });
  });
});

describe('the Owner\'s list, Revoke and the per-kind switch; tenancy', () => {
  it('the Owner and a coordinator read the list (partner text and short names shown, a hash for anything else); the Admin and a Manager do not; Revoke is audited and is refused to the Admin', async () => {
    const list = await call('GET', '/learning/entries', owner);
    expect(list.status).toBe(200);
    const kinds = new Set((list.json.entries as Array<{ kind: string }>).map((e) => e.kind));
    expect([...kinds].every((k) => ['place', 'customer_name', 'customer_pick', 'image_words'].includes(k))).toBe(true);
    // decisions 12 and 33: the list shows the words of a place (a place word is not personal) and, for everything else, a value label and the hash: never the words a customer or a partner wrote
    for (const e of list.json.entries as Array<{ kind: string; shown: string | null; hash: string }>) { if (e.kind !== 'place') expect(e.shown, e.kind).toBeNull(); expect(e.hash).toMatch(/^[0-9a-f]{6}$/); }
    expect(list.json.entries.find((e: { kind: string }) => e.kind === 'customer_pick').valueLabel).toContain('Tile Company');   // the customer's name, not an id
    expect((await call('GET', '/learning/entries', sara)).status).toBe(200);
    expect((await call('GET', '/learning/entries', admin)).status).toBe(403);
    expect((await call('GET', '/learning/entries', mina)).status).toBe(403);
    expect((await call('GET', '/learning/settings', sara)).status).toBe(403);
    const target = list.json.entries.find((e: { kind: string }) => e.kind === 'place');
    expect((await call('POST', `/learning/entries/${target.id}/revoke`, admin)).status).toBe(403);
    expect((await call('POST', `/learning/entries/${target.id}/revoke`, sara)).status).toBe(200);
    const after = (await call('GET', '/learning/entries', owner)).json.entries.find((e: { id: string }) => e.id === target.id);
    expect(after.state).toBe('revoked');
    const audited = await sql(async (q) => (await q(`SELECT actor FROM audit_entry WHERE action = 'learning.entry_revoked' AND entity_id = $1`, [target.id])).rows);
    expect(audited).toEqual([{ actor: `user:${sara.id}` }]);
    expect((await call('POST', `/learning/entries/${'0'.repeat(8)}-0000-4000-8000-${'0'.repeat(12)}/revoke`, owner)).status).toBe(404);
  });
  it('the strict-threshold switch is the Owner\'s, off for every kind until switched on, and only for the kinds that have a threshold', async () => {
    const st = await call('GET', '/learning/settings', owner);
    expect(st.status).toBe(200);
    expect(st.json.kinds.map((k: { kind: string }) => k.kind).sort()).toEqual(['customer_name', 'customer_pick', 'image_words', 'place']);
    expect(st.json.kinds.every((k: { trusted: boolean }) => k.trusted === false)).toBe(true);
    expect(st.json.kinds.find((k: { kind: string }) => k.kind === 'place')).toMatchObject({ threshold: 20, switchable: true });
    expect((await call('PUT', '/learning/kinds', sara, { kind: 'place', trusted: true })).status).toBe(403);
    expect((await call('PUT', '/learning/kinds', admin, { kind: 'place', trusted: true })).status).toBe(403);
    for (const bad of ['coverage', 'markup', 'send', 'sanctions_decision', 'image_figures', 'quote_words']) expect((await call('PUT', '/learning/kinds', owner, { kind: bad, trusted: true })).status, bad).toBe(422);
    expect((await call('PUT', '/learning/kinds', owner, { kind: 'place', trusted: true })).status).toBe(200);
    expect((await call('GET', '/learning/settings', owner)).json.kinds.find((k: { kind: string }) => k.kind === 'place').trusted).toBe(true);
    expect((await call('PUT', '/learning/kinds', owner, { kind: 'place', trusted: false })).status).toBe(200);
  });
  it('company B never sees company A\'s entries or log through the API, and learns on its own', async () => {
    expect((await call('GET', '/learning/entries', ownerB)).json.entries).toEqual([]);
    expect((await call('GET', '/learning/entries', saraB)).json.entries).toEqual([]);
    const aEntry = (await call('GET', '/learning/entries', owner)).json.entries[0];
    expect((await call('POST', `/learning/entries/${aEntry.id}/revoke`, ownerB)).status).toBe(404);
    expect((await entryOf('place'))!.state).not.toBe(undefined);
    const bRows = await sqlIn(B, async (q) => (await q(`SELECT count(*)::int AS n FROM learned_entry`)).rows[0]!.n);
    expect(bRows).toBe(0);
  });
});

describe('asked once per RFQ (decision 43): the same written place on the SAME RFQ is not asked again, though no company alias is made', () => {
  it('a place confirmed on an RFQ is known on that RFQ (resolve, a second lane, where a quote stops short) and nowhere else; no company alias is written', async () => {
    const ph = `Zerg Marina ${uniq()}`;
    const id = await rfqWith(ph, sara), other = await rfqWith(ph, sara);
    const aliases = () => sql(async (q) => (await q(`SELECT count(*)::int AS n FROM company_port_alias`)).rows[0]!.n as number);
    const aliasesBefore = await aliases();
    const resolve = (rfq: string) => call('POST', `/rfqs/${rfq}/places/resolve`, sara, { text: ph, mode: 'sea' });
    expect((await resolve(id)).json.status).not.toBe('known');
    expect((await confirmPlace(id, sara, ph, 'QAHMD')).status).toBe(200);
    expect(await aliases()).toBe(aliasesBefore);                                         // no company-wide alias
    expect((await resolve(id)).json).toMatchObject({ status: 'known', code: 'QAHMD' });  // asked once on this RFQ
    expect((await resolve(other)).json.status).not.toBe('known');                        // another RFQ asks again (until it is learned)
    expect((await call('POST', '/places/resolve', sara, { text: ph, mode: 'sea' })).json.status).not.toBe('known');
    // a second lane that starts with the same written words is settled by what was confirmed on this RFQ
    const lane = await call('POST', `/rfqs/${id}/lanes`, sara, { mode: 'FCL', originText: 'Hamad', originLocode: 'QAHMD', destText: ph, equipment: { containerType: '40HC', count: 1 } });
    expect(lane.status, lane.text).toBeLessThan(300);
    expect((await sql(async (q) => (await q(`SELECT dest_locode FROM rfq_lane WHERE rfq_id = $1 AND seq = 2`, [id])).rows[0]!.dest_locode))).toBe('QAHMD');
    // editing the lane's facts does not make the person confirm the same words again
    expect((await call('PATCH', `/rfqs/${id}`, sara, { goods: 'Tiles and sinks' })).status).toBe(200);
    expect((await resolve(id)).json).toMatchObject({ status: 'known', code: 'QAHMD' });
  });
});

describe('the one button says what it did not apply; the price of a partner quote is never suggested', () => {
  it('a recommended value that cannot be applied any more is counted and said (notApplied), and the rest still applies', async () => {
    const ph = `Skip Slip ${uniq()}`;
    for (const who of [sara, omar, sara, omar]) await confirmPlace(await rfqWith(ph, who), who, ph, 'AEJEA');
    const en = (await entryOf('place', ph))!;
    const id = await rfqWith(ph, sara, false, en.id);
    expect((await drawn(id, sara)).json.items).toHaveLength(1);
    await sql(async (q) => { await q(`UPDATE learned_entry SET value = '"QADOH"'::jsonb WHERE id = $1`, [en.id]); });   // the entry changed after it was shown
    const r = await call('POST', `/rfqs/${id}/check-request`, sara, { accept: true });
    expect(r.status, r.text).toBe(200);
    expect(r.json).toMatchObject({ accepted: 0, notApplied: 1 });
    expect((await laneOf(id)).dest_locode).toBeNull();
  });
  it('quote_words (currency and unit of a partner quote) is not learnable, not suggested, and the price button takes no `accept`', async () => {
    const st = await call('GET', '/learning/settings', owner);
    expect(st.json.kinds.map((k: { kind: string }) => k.kind)).not.toContain('quote_words');
    const id = await newRfq(sara, form());
    expect((await call('POST', `/rfqs/${id}/review-price`, sara, { option: { quoteIds: [id] }, accept: true, quotation: { validUntil: '2099-12-31', marginPct: 10, language: 'en', showRouting: false } })).status).toBe(400);
    expect(await sql(async (q) => (await q(`SELECT count(*)::int AS n FROM learned_entry WHERE kind = 'quote_words'`)).rows[0]!.n)).toBe(0);
    expect((await call('GET', `/rfqs/${id}/suggestions?screen=price`, sara)).json.items.filter((i: { kind: string }) => i.kind === 'quote_words')).toEqual([]);
  });
  it('the Owner\'s switch is refused (422) while learning is paused', async () => {
    expect((await call('PUT', '/learning/pause', owner, { paused: true })).status).toBe(200);
    expect((await call('PUT', '/learning/kinds', owner, { kind: 'place', trusted: true })).status).toBe(422);
    expect((await call('PUT', '/learning/pause', owner, { paused: false })).status).toBe(200);
  });
});
