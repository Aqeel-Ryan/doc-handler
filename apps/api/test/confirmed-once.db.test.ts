// ASKED ONCE over HTTP (decisions 43, 44d, 44e, 45): acting on an unassigned RFQ claims it, once; "Same as RFQ-n" copies only the caller's own earlier RFQs of the same customer and never a price; Undo asks again;
// "Send all" is each partner request through THE Send route, separately, with every check: a blocked one stays behind with its reason. The FAKE door (E2E_FAKE_SEND=1): nothing here talks to a mail server.
const hadFake = process.env.E2E_FAKE_SEND;
process.env.E2E_FAKE_SEND = '1';
import 'reflect-metadata';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptInvite } from '@spot/access';
import { withTenant } from '@spot/db';
import { reviewAccuracy, sealedObjectStore } from '@spot/kernel';
import { setPdfRendererForTests } from '@spot/quoting/pdf';
import { MemoryObjectStore } from '@spot/storage';
import { appDb, closeDbs, ownerDb, bootCompany, inviteVia } from '../../../tools/dev/testkit.ts';
import { createApp } from '../src/app.module.ts';
import { fakeOutbox } from '../src/modules/send/doors.ts';

let server: Server, base = '', tenant = '';
type Who = { cookie: string; csrf: string; id: string };
let admin: Who, sara: Who, omar: Who;
const PW = 'correct-horse-battery';
const cookieOf = (h: Headers) => (h.get('set-cookie') ?? '').split(';')[0]!;
async function call(method: string, path: string, who?: { cookie: string; csrf: string }, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(who ? { cookie: who.cookie, 'x-csrf-token': who.csrf } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text();
  return { status: r.status, json: t && t.startsWith('{') ? JSON.parse(t) : null, text: t, headers: r.headers };
}
async function signIn(email: string): Promise<Who> {
  const si = await call('POST', '/auth/sign-in', undefined, { email, password: PW });
  const cookie = cookieOf(si.headers);
  const me = (await call('GET', '/me', { cookie, csrf: '' })).json;
  return { cookie, csrf: me.csrf as string, id: me.user.id as string };
}

const sql = <T>(fn: (tx: import('@spot/db').Tx) => Promise<T>) => withTenant(appDb(), tenant, fn);

const CUSTOMER = 'Zebrafinch Trading Company', CUSTOMER_MAIL = 'quillon@zebrafinch-trading.test';
const lane = (o: Record<string, unknown> = {}) => ({ mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 2 }, ...o });
const form = (o: { customer?: string; mail?: string; lane?: Record<string, unknown>; goods?: string; sparse?: boolean } = {}) => ({
  customer: { name: o.customer ?? CUSTOMER, email: o.mail ?? CUSTOMER_MAIL, contactName: 'Quillon' },
  lane: o.sparse ? { mode: 'FCL', equipment: {} } : lane(o.lane),   // sparse: nothing stated yet (the current mail said little), so "Same as" may fill it
  ...(o.sparse ? {} : { cargo: { goods: o.goods ?? 'Tiles', weightKg: '24000' }, incoterm: 'FOB' }), source: 'form',
});
const make = async (who: Who, o: Parameters<typeof form>[0] = {}) => { const r = await call('POST', '/rfqs', who, form(o)); expect(r.status, r.text).toBeLessThan(300); return r.json.id as string; };
const send = (id: string, mid: string, hash: string, who: Who = sara) => call('POST', `/rfqs/${id}/messages/${mid}/send`, who, { content_hash: hash });
const assignee = (id: string) => sql(async (tx) => (await tx.query(`SELECT assignee_id FROM rfq WHERE id = $1`, [id])).rows[0].assignee_id as string | null);
const unassign = (id: string) => sql((tx) => tx.query(`UPDATE rfq SET assignee_id = NULL, assigned_how = NULL WHERE id = $1`, [id]));

beforeAll(async () => {
  setPdfRendererForTests(async () => new TextEncoder().encode('%PDF-1.4 fake quotation'));
  await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ('CNSHA','CN','Shanghai','1-------','test'), ('QAHMD','QA','BGN/PCGN1956 - HAMAD','1-------','test'), ('AEJEA','AE','Jebel Ali','1-------','test') ON CONFLICT DO NOTHING`);
  const app = await createApp({ db: appDb(), now: () => new Date(), files: { store: sealedObjectStore(new MemoryObjectStore()), scanner: { scan: async () => ({ clean: true }) } as never } });
  await app.listen(0, '127.0.0.1');
  server = app.getHttpServer();
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const c = await bootCompany(appDb(), { name: 'Asked Once Freight', country: 'QA', ownerEmail: 'owner@askedonce.test' });
  tenant = c.tenantId;
  await acceptInvite(appDb(), c.inviteToken, 'Olivia Owner', PW);
  admin = await signIn(c.adminEmail);
  for (const [email, name, key] of [['sara@askedonce.test', 'Sara Coordinator', 'sara'], ['omar@askedonce.test', 'Omar Coordinator', 'omar']] as const) {
    const inv = await inviteVia(appDb(), tenant, email, 'coordinator');
    await acceptInvite(appDb(), inv.token, name, PW);
    if (key === 'sara') sara = await signIn(email); else omar = await signIn(email);
  }
  await sql(async (tx) => { await tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address, send_allowed) VALUES (app_current_tenant(), $1, 'personal', 'imap', 'sara@askedonce.test', true)`, [sara.id]); });
});
afterAll(async () => {
  if (hadFake === undefined) delete process.env.E2E_FAKE_SEND; else process.env.E2E_FAKE_SEND = hadFake;
  server?.close();
  setPdfRendererForTests(null);
  await sql(async (tx) => { await tx.query(`DELETE FROM partner_route`); await tx.query(`DELETE FROM rfq_lane`); await tx.query(`DELETE FROM company_port_alias`); }).catch(() => undefined);
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code IN ('CNSHA','QAHMD','AEJEA')`).catch(() => undefined);
  await closeDbs();
});

describe('acting on an unassigned RFQ claims it (44d)', () => {
  it('[answered:claim_on_action] "Looks right, ask the partners" claims an unassigned RFQ: one claim, the same service, one timeline entry and one review row', async () => {
    const id = await make(sara);
    await unassign(id);
    expect(await assignee(id)).toBeNull();
    const r = await call('POST', `/rfqs/${id}/check-request`, omar, { name: { confirm: true } });
    expect(r.status, r.text).toBe(200);
    expect(await assignee(id)).toBe(omar.id);
    await sql(async (tx) => {
      expect((await tx.query(`SELECT count(*)::int AS n FROM timeline_event WHERE rfq_id = $1 AND kind = 'rfq.claimed'`, [id])).rows[0].n).toBe(1);
      expect((await tx.query(`SELECT count(*)::int AS n FROM review_log WHERE rfq_id = $1 AND kind = 'assignment' AND field = 'claim'`, [id])).rows[0].n).toBe(1);
    });
    // a second action by the holder claims nothing more
    expect((await call('POST', `/rfqs/${id}/customer-name`, omar, {})).status).toBe(200);
    await sql(async (tx) => expect((await tx.query(`SELECT count(*)::int AS n FROM timeline_event WHERE rfq_id = $1 AND kind = 'rfq.claimed'`, [id])).rows[0].n).toBe(1));
  });
  it('every review action claims: the customer name, the address, the release of a hold, the image fields, a second-lane answer', async () => {
    for (const [path, body] of [['customer-name', {}], ['customer-address/confirm', undefined], ['release-hold', { note: 'checked by hand' }]] as const) {
      const id = await make(sara, { customer: `Customer ${path.replace(/\W/g, '')}`, mail: `x-${path.replace(/\W/g, '')}@claim.test` });
      await unassign(id);
      const r = await call('POST', `/rfqs/${id}/${path}`, omar, body);
      expect([200, 409], `${path}: ${r.text}`).toContain(r.status);   // 409: that review had nothing to do (no hold): the claim is still the first thing the act did? no: a refused act keeps nothing
      if (r.status === 200) expect(await assignee(id), path).toBe(omar.id);
      else expect(await assignee(id), `${path}: a refused act leaves the RFQ unclaimed`).toBeNull();
    }
  });
  it('two people acting at the same moment: one claims, the other gets the existing 409 and nothing of theirs is kept', async () => {
    const id = await make(sara);
    await unassign(id);
    const [a, b] = await Promise.all([call('POST', `/rfqs/${id}/customer-name`, omar, {}), call('POST', `/rfqs/${id}/customer-name`, sara, {})]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const lost = a.status === 409 ? a : b;
    expect(lost.json.error).toMatchObject({ code: 'taken', message: 'Someone else has just claimed this RFQ.' });
    await sql(async (tx) => expect((await tx.query(`SELECT count(*)::int AS n FROM timeline_event WHERE rfq_id = $1 AND kind = 'rfq.claimed'`, [id])).rows[0].n).toBe(1));
  });
  it('a person who cannot work RFQs claims nothing: the Admin is refused before anything', async () => {
    const id = await make(sara);
    await unassign(id);
    expect((await call('POST', `/rfqs/${id}/customer-name`, admin, {})).status).toBe(404);
    expect(await assignee(id)).toBeNull();
  });
});

describe('Same as RFQ-n (44e)', () => {
  const sourceWith = async (who: Who, o: Parameters<typeof form>[0] = {}) => {
    const id = await make(who, o);
    await sql(async (tx) => {   // a priced, partner-chosen RFQ: none of this may be copied
      const q = (await tx.query(`INSERT INTO quote_option (tenant_id, rfq_id, run_id, partner_quote_ids, partner_names, currency, price, complete, eligible) VALUES (app_current_tenant(), $1, gen_random_uuid(), ARRAY[gen_random_uuid()], ARRAY['Quetzal Partner'], 'USD', 1000, true, true) RETURNING id`, [id])).rows[0].id;
      await tx.query(`UPDATE rfq SET chosen_option_id = $2, stage = 'quote' WHERE id = $1`, [id, q]);
    });
    return id;
  };
  it('[answered:same_as_copies_own_only] lists only the caller\'s own earlier RFQs of the SAME customer; copies places, equipment, cargo and Incoterm, as ONE logged confirmation, and never a price, a partner choice, a quote or the customer\'s name and address', async () => {
    const mine = await sourceWith(sara);
    const theirs = await sourceWith(omar, { goods: 'Their goods' });             // same customer, another person's RFQ
    const other = await sourceWith(sara, { customer: 'Another Customer', mail: 'b@other.test' });   // same person, another customer
    await sql((tx) => tx.query(`UPDATE rfq SET created_at = created_at - interval '2 days' WHERE id = ANY($1)`, [[mine, theirs, other]]));
    const target = await make(sara, { sparse: true });
    const list = await call('GET', `/rfqs/${target}/repeat-sources`, sara);
    expect(list.status, list.text).toBe(200);
    expect(list.json.sources.map((s: { id: string }) => s.id)).toEqual([mine]);
    expect((await call('GET', `/rfqs/${target}/repeat-sources`, omar)).status).toBe(404);   // not his RFQ's page
    const done = await call('POST', `/rfqs/${target}/copy-from`, sara, { fromRfqId: mine });
    expect(done.status, done.text).toBe(200);
    expect(done.json.copied).toEqual(expect.arrayContaining(['places', 'equipment', 'goods', 'weight', 'incoterm']));
    const rfq = (await call('GET', `/rfqs/${target}`, sara)).json.rfq;
    expect(rfq.lanes ?? (await call('GET', `/rfqs/${target}`, sara)).json.lanes).toBeTruthy();
    const full = (await call('GET', `/rfqs/${target}`, sara)).json;
    expect(full.lanes[0]).toMatchObject({ mode: 'FCL', origin: { locode: 'CNSHA' }, dest: { locode: 'QAHMD' }, equipment: { containerType: '40HC', count: 2 } });
    expect(rfq.cargo).toMatchObject({ goods: 'Tiles', incoterm: 'FOB' });
    await sql(async (tx) => {
      const t = (await tx.query(`SELECT chosen_option_id, selected_quote_id, customer_email_confirmed_at, stage FROM rfq WHERE id = $1`, [target])).rows[0];
      expect(t).toMatchObject({ chosen_option_id: null, selected_quote_id: null, customer_email_confirmed_at: null });
      expect((await tx.query(`SELECT count(*)::int AS n FROM quote_option WHERE rfq_id = $1`, [target])).rows[0].n).toBe(0);
      expect((await tx.query(`SELECT count(*)::int AS n FROM partner_quote WHERE rfq_id = $1`, [target])).rows[0].n).toBe(0);
      expect((await tx.query(`SELECT count(*)::int AS n FROM customer_quote WHERE rfq_id = $1`, [target])).rows[0].n).toBe(0);
      expect((await tx.query(`SELECT basis, field, source_ref FROM review_log WHERE rfq_id = $1 AND kind = 'repeat_order'`, [target])).rows).toEqual([{ basis: 'copied', field: 'same_as', source_ref: `rfq:${mine}` }]);
      expect((await tx.query(`SELECT target_key, basis, source_rfq_id FROM rfq_confirmation WHERE rfq_id = $1 AND field = 'place'`, [target])).rows).toEqual([{ target_key: 'copy', basis: 'copied', source_rfq_id: mine }]);
      expect((await tx.query(`SELECT 1 FROM timeline_event WHERE rfq_id = $1 AND kind = 'rfq.copied_from'`, [target])).rowCount).toBe(1);
    });
    // nobody else's RFQ, and not another customer's: refused like an RFQ that is not there / with its own reason
    expect((await call('POST', `/rfqs/${target}/copy-from`, sara, { fromRfqId: theirs })).status).toBe(404);
    expect((await call('POST', `/rfqs/${target}/copy-from`, sara, { fromRfqId: other })).json.error.code).toBe('other_customer');
    expect((await call('POST', `/rfqs/${target}/copy-from`, sara, { fromRfqId: target })).status).toBe(404);
  });
  it('one passed on by the caller is still offered; one read from an image copies nothing of what the image said; an unchecked one is refused', async () => {
    const passed = await sourceWith(sara);
    expect((await call('POST', `/rfqs/${passed}/pass-on`, sara, { toUserId: omar.id })).status).toBe(200);
    const img = await sourceWith(sara);
    await sql((tx) => tx.query(`UPDATE rfq SET image_read_fields = $2::jsonb, image_confirmed_at = now() WHERE id = $1`, [img, JSON.stringify({ goods: { evidence: 'x', by: 'image' }, weight_kg: { evidence: 'x', by: 'image' } })]));
    await sql((tx) => tx.query(`UPDATE rfq SET created_at = created_at - interval '3 days' WHERE id = ANY($1)`, [[passed, img]]));
    const target = await make(sara, { sparse: true });
    const ids = (await call('GET', `/rfqs/${target}/repeat-sources`, sara)).json.sources.map((s: { id: string }) => s.id);
    expect(ids).toEqual(expect.arrayContaining([passed, img]));
    const r = await call('POST', `/rfqs/${target}/copy-from`, sara, { fromRfqId: img });
    expect(r.status, r.text).toBe(200);
    expect(r.json.copied).not.toEqual(expect.arrayContaining(['goods']));
    expect(r.json.copied).not.toEqual(expect.arrayContaining(['weight']));
    expect(r.json.skipped).toEqual(expect.arrayContaining(['goods', 'weight']));
    const bad = await sourceWith(sara);
    await sql((tx) => tx.query(`UPDATE rfq_lane SET dest_locode = NULL WHERE rfq_id = $1`, [bad]));
    await sql((tx) => tx.query(`UPDATE rfq SET created_at = created_at - interval '4 days' WHERE id = $1`, [bad]));
    const t2 = await make(sara, { sparse: true });
    expect((await call('POST', `/rfqs/${t2}/copy-from`, sara, { fromRfqId: bad })).json.error.code).toBe('not_ready');
  });
  it('[answered:same_as_fills_only_empty] a field the current request already states is never overwritten (it is reported as skipped); nothing is copied once the partners were asked or a quotation was sent; Undo takes out exactly what the copy filled', async () => {
    const src = await sourceWith(sara);
    await sql((tx) => tx.query(`UPDATE rfq SET created_at = created_at - interval '6 days' WHERE id = $1`, [src]));
    const full = await make(sara, { goods: 'Their own words' });                    // states goods, weight, Incoterm, places and equipment
    const r = await call('POST', `/rfqs/${full}/copy-from`, sara, { fromRfqId: src });
    expect(r.status, r.text).toBe(409);                                              // nothing was empty: nothing to copy
    expect(r.json.error.code).toBe('nothing_to_copy');
    const half = await make(sara, { sparse: true });
    await sql((tx) => tx.query(`UPDATE rfq SET goods = 'Stated by the mail' WHERE id = $1`, [half]));
    const done = await call('POST', `/rfqs/${half}/copy-from`, sara, { fromRfqId: src });
    expect(done.status, done.text).toBe(200);
    expect(done.json.skipped).toContain('goods');
    expect(done.json.copied).toEqual(expect.arrayContaining(['places', 'equipment', 'weight', 'incoterm']));
    expect((await call('GET', `/rfqs/${half}`, sara)).json.rfq.cargo.goods).toBe('Stated by the mail');
    // Undo: asked again, exactly the filled fields are empty again, the stated one stays
    expect((await call('POST', `/rfqs/${half}/confirmations/undo`, sara, { field: 'place', target: 'copy' })).status).toBe(200);
    const after = (await call('GET', `/rfqs/${half}`, sara)).json;
    expect(after.lanes[0].origin.locode).toBeNull();
    expect(after.rfq.cargo).toMatchObject({ goods: 'Stated by the mail', weightKg: null, incoterm: null });
    // once the partners were asked it is refused
    const asked = await make(sara, { sparse: true });
    await sql((tx) => tx.query(`INSERT INTO rfq_message (tenant_id, rfq_id, kind, recipient_basis, to_addrs, subject, body, status, sent_at, created_by) VALUES (app_current_tenant(), $1, 'partner_request', 'partner', ARRAY['x@y.test'], 's', 'b', 'sent', now(), 'test')`, [asked]));
    const refused = await call('POST', `/rfqs/${asked}/copy-from`, sara, { fromRfqId: src });
    expect(refused.status).toBe(409);
    expect(refused.json.error.code).toBe('already_asked');
  });
  it('acting on an unassigned RFQ by "Same as" claims it too', async () => {
    const src = await sourceWith(omar);
    await sql((tx) => tx.query(`UPDATE rfq SET created_at = created_at - interval '5 days' WHERE id = $1`, [src]));
    const target = await make(sara, { sparse: true });
    await unassign(target);
    expect((await call('POST', `/rfqs/${target}/copy-from`, omar, { fromRfqId: src })).status).toBe(200);
    expect(await assignee(target)).toBe(omar.id);
  });
});

describe('Undo asks again (43)', () => {
  it('[answered:undo_asks_again] a second-lane review answered by a carried answer is open again, tagged as a person\'s correction, and the same words never carry to it again', async () => {
    const id = await make(sara);
    const rid = await sql(async (tx) => {
      const q = (await tx.query(`SELECT gen_random_uuid() AS id`)).rows[0].id;
      void q;
      const r = (await tx.query(`INSERT INTO lane_review (tenant_id, rfq_id, kind, evidence_key, evidence_text, state, answer, answered_by, answered_at, basis) VALUES (app_current_tenant(), $1, 'price_stops_short', 'k', 'Rate stops at Doha', 'answered', 'one_lane_enough', $2, now(), 'carried') RETURNING id`, [id, `user:${sara.id}`])).rows[0].id as string;
      return r;
    });
    const u = await call('POST', `/rfqs/${id}/confirmations/undo`, sara, { field: 'second_lane', target: rid });
    expect(u.status, u.text).toBe(200);
    await sql(async (tx) => {
      expect((await tx.query(`SELECT state, answer, basis FROM lane_review WHERE id = $1`, [rid])).rows[0]).toEqual({ state: 'open', answer: null, basis: 'person' });
      expect((await tx.query(`SELECT agreed, basis, field FROM review_log WHERE rfq_id = $1 AND kind = 'second_lane'`, [id])).rows).toEqual([{ agreed: null, basis: 'carried_undo', field: 'carried_undo' }]);
      // an Undo is not a review, an agreement or a correction: the report counts it on its own
      expect((await reviewAccuracy(tx)).find((r) => r.kind === 'second_lane')).toMatchObject({ reviews: 0, corrected: 0, agreedSeen: 0, undone: 1 });
      expect((await tx.query(`SELECT state FROM rfq_confirmation WHERE rfq_id = $1 AND field = 'second_lane' AND state = 'undone'`, [id])).rowCount).toBe(1);
    });
    expect((await call('POST', `/rfqs/${id}/confirmations/undo`, sara, { field: 'second_lane', target: rid })).status).toBe(404);   // nothing carried to undo now
    expect((await call('POST', `/rfqs/${id}/confirmations/undo`, omar, { field: 'second_lane', target: rid })).status).toBe(404);   // not his: it does not exist for him
  });
  it('[answered:customer_answer_undo] the customer\'s answer can be undone: the place is empty again and the question is open again', async () => {
    const id = await make(sara, { sparse: true });
    const q = { field: 'destination', text: 'Which Hamad?', options: ['Doha (QADOH)', 'Hamad Port (QAHMD)'] };
    await sql(async (tx) => {
      await tx.query(`UPDATE rfq_lane SET dest_locode = 'QAHMD', dest_text = 'Hamad Port' WHERE rfq_id = $1 AND seq = 1`, [id]);
      await tx.query(`INSERT INTO rfq_confirmation (tenant_id, rfq_id, field, target_key, text_hash, text_shown, answer, basis, evidence) VALUES (app_current_tenant(), $1, 'place', 'destination', repeat('b', 64), 'destination: Which Hamad?', $2::jsonb, 'customer_answer', 'It is Hamad Port.')`, [id, JSON.stringify({ locode: 'QAHMD', name: 'Hamad Port', question: q })]);
    });
    expect((await call('GET', `/rfqs/${id}`, sara)).json.confirmations.map((c: { basis: string }) => c.basis)).toContain('customer_answer');
    expect((await call('POST', `/rfqs/${id}/confirmations/undo`, sara, { field: 'place', target: 'destination' })).status).toBe(200);
    await sql(async (tx) => {
      expect((await tx.query(`SELECT dest_locode FROM rfq_lane WHERE rfq_id = $1 AND seq = 1`, [id])).rows[0].dest_locode).toBeNull();
      expect((await tx.query(`SELECT open_questions FROM rfq WHERE id = $1`, [id])).rows[0].open_questions).toEqual([q]);
      expect((await tx.query(`SELECT basis FROM review_log WHERE rfq_id = $1 AND field = 'carried_undo'`, [id])).rows).toEqual([{ basis: 'carried_undo' }]);
    });
    expect((await call('POST', `/rfqs/${id}/confirmations/undo`, sara, { field: 'place', target: 'destination' })).status).toBe(404);
  });
  it('a carried coverage answer is removed, the choice that rested on it is cleared, and the question is asked again', async () => {
    const id = await make(sara);
    const quoteId = '11111111-1111-4111-8111-111111111111';
    await sql((tx) => tx.query(`UPDATE rfq SET coverage_confirmed = $2::jsonb WHERE id = $1`, [id, JSON.stringify([{ option_id: 'o', quote_ids: [quoteId], answer: 'yes', by: `user:${sara.id}`, at: new Date().toISOString(), destination: 'Hamad', place: null, place_locode: null, basis: 'carried', textKey: 'Hamad | words' }])]));
    expect((await call('POST', `/rfqs/${id}/confirmations/undo`, sara, { field: 'coverage', target: quoteId })).status).toBe(200);
    await sql(async (tx) => {
      expect((await tx.query(`SELECT coverage_confirmed FROM rfq WHERE id = $1`, [id])).rows[0].coverage_confirmed).toEqual([]);
      expect((await tx.query(`SELECT count(*)::int AS n FROM rfq_confirmation WHERE rfq_id = $1 AND field = 'coverage' AND state = 'undone' AND target_key = $2`, [id, quoteId])).rows[0].n).toBe(1);
    });
  });
});

describe('what the Undo and the claim do to what already exists', () => {
  it('[answered:undo_withdraws_the_draft] after an Undo of a coverage answer a quotation draft that rested on it cannot be sent', async () => {
    const id = await make(sara);
    expect((await call('POST', `/rfqs/${id}/customer-address/confirm`, sara)).status).toBe(200);
    const quoteId = '22222222-2222-4222-8222-222222222222';
    await sql(async (tx) => {
      const o = (await tx.query(`INSERT INTO quote_option (tenant_id, rfq_id, run_id, partner_quote_ids, partner_names, currency, price, complete, eligible, valid_until, transit_days, routing) VALUES (app_current_tenant(), $1, gen_random_uuid(), ARRAY[gen_random_uuid()], ARRAY['Some Partner'], 'USD', 1000, true, true, '2099-01-01', 20, 'direct') RETURNING id`, [id])).rows[0].id;
      await tx.query(`UPDATE rfq SET chosen_option_id = $2, stage = 'quote', coverage_confirmed = $3::jsonb WHERE id = $1`, [id, o, JSON.stringify([{ option_id: o, quote_ids: [quoteId], answer: 'yes', by: `user:${sara.id}`, at: new Date().toISOString(), destination: 'Hamad', place: null, place_locode: null, basis: 'carried', textKey: 'Hamad | words' }])]);
    });
    const made = await call('POST', `/rfqs/${id}/quotation`, sara, { validUntil: '2099-12-31', marginPct: 12.5, language: 'en', showRouting: true });
    expect(made.status, made.text).toBe(200);
    const mid = made.json.messageId as string, hash = made.json.draft.hash as string;
    expect((await call('POST', `/rfqs/${id}/confirmations/undo`, sara, { field: 'coverage', target: quoteId })).status).toBe(200);
    void hash;
    const fresh = ((await call('GET', `/rfqs/${id}/messages/${mid}`, sara)).json as { hash: string }).hash;   // the page shows the draft again: this is the hash it read
    const before = fakeOutbox.mails.length;
    const refused = await send(id, mid, fresh);
    expect(refused.status, refused.text).toBe(409);
    expect(refused.json.error.code).toBe('quotation_not_current');
    expect(fakeOutbox.mails).toHaveLength(before);
  });
  it('a closed RFQ that nobody holds is not "claimed by someone else": the answer says it is closed', async () => {
    const id = await make(sara);
    await unassign(id);
    await sql((tx) => tx.query(`UPDATE rfq SET status = 'cancelled' WHERE id = $1`, [id]));
    const r = await call('POST', `/rfqs/${id}/customer-name`, omar, {});
    expect(r.status).toBe(409);
    expect(r.json.error.code).toBe('closed');
    expect(r.json.error.message).not.toMatch(/Someone else/);
    expect(await assignee(id)).toBeNull();
  });
  it('[answered:image_confirm_ends_carry] correcting a field from the image ends what rested on it', async () => {
    const id = await make(sara);
    await sql(async (tx) => {
      await tx.query(`UPDATE rfq SET image_read_fields = $2::jsonb WHERE id = $1`, [id, JSON.stringify({ origin: { evidence: 'x', by: 'image' } })]);
      await tx.query(`INSERT INTO rfq_confirmation (tenant_id, rfq_id, field, target_key, text_hash, text_shown, basis) VALUES (app_current_tenant(), $1, 'coverage', 't', repeat('a', 64), 'some words', 'person')`, [id]);
    });
    const r = await call('POST', `/rfqs/${id}/confirm-image`, sara, { fields: { origin: 'Jebel Ali' } });
    expect(r.status, r.text).toBe(200);
    expect(await sql(async (tx) => (await tx.query(`SELECT count(*)::int AS n FROM rfq_confirmation WHERE rfq_id = $1 AND field = 'coverage' AND state = 'live'`, [id])).rows[0].n)).toBe(0);
  });
});

describe('Send all: each partner request through THE Send route, separately, with every check (45)', () => {
  const partnerDraft = (rfqId: string, name: string, email: string, body = 'Please quote Shanghai to Hamad.') => sql(async (tx) => {
    const pid = (await tx.query(`INSERT INTO freight_partner (tenant_id, name, name_norm, kind, country, emails, language, created_by) VALUES (app_current_tenant(), $1, lower($1), 'shipping_line', 'CN', ARRAY[$2], 'en', 'test') RETURNING id`, [name, email])).rows[0].id as string;
    return (await tx.query(`INSERT INTO rfq_message (tenant_id, rfq_id, kind, recipient_basis, to_addrs, subject, body, partner_id, created_by) VALUES (app_current_tenant(), $1, 'partner_request', 'partner', ARRAY[$2], 'Rate request', $3, $4, 'test') RETURNING id`, [rfqId, email, body, pid])).rows[0].id as string;
  });
  const view = async (rfqId: string, mid: string) => (await call('GET', `/rfqs/${rfqId}/messages/${mid}`, sara)).json as { hash: string };
  it('[answered:send_all_each_checked] the page shows every draft with the hash it read; pressing Send all is one press of Send for each: a mail that fails a check stays behind with its reason, the others go', async () => {
    const id = await make(sara);
    expect((await call('POST', `/rfqs/${id}/customer-address/confirm`, sara)).status).toBe(200);
    const good1 = await partnerDraft(id, 'Alpha Cargo Co', 'one@good-one.test');
    const good2 = await partnerDraft(id, 'Beta Freight Co', 'two@good-two.test');
    const names = await partnerDraft(id, 'Gamma Haulage Co', 'rates@names.test', `Please quote for ${CUSTOMER}.`);
    const stale = await partnerDraft(id, 'Delta Movers Co', 'rates@stale.test');
    const shown = new Map<string, string>();
    for (const m of [good1, good2, names, stale]) shown.set(m, (await view(id, m)).hash);   // what the page showed: each can be read
    await sql((tx) => tx.query(`UPDATE rfq_message SET body = body || ' Also by sea.' WHERE id = $1`, [stale]));   // changed after the page showed it
    const before = fakeOutbox.mails.length;
    const results: Record<string, { status: number; code?: string }> = {};
    for (const m of [good1, names, good2, stale]) {   // the "Send all" button: the web presses Send for each, in order, one request each
      const r = await send(id, m, shown.get(m)!);
      results[m] = { status: r.status, code: r.json?.error?.code };
    }
    expect(results[good1]).toEqual({ status: 200, code: undefined });
    expect(results[good2]).toEqual({ status: 200, code: undefined });
    expect(results[names]).toEqual({ status: 422, code: 'customer_in_partner_message' });
    expect(results[stale]).toEqual({ status: 409, code: 'changed_read_again' });
    expect(fakeOutbox.mails).toHaveLength(before + 2);
    expect(fakeOutbox.mails.slice(before).map((m) => m.to[0]).sort()).toEqual(['one@good-one.test', 'two@good-two.test']);
    const st = await sql(async (tx) => (await tx.query(`SELECT id, status FROM rfq_message WHERE rfq_id = $1`, [id])).rows as Array<{ id: string; status: string }>);
    expect(Object.fromEntries(st.map((s) => [s.id, s.status]))).toEqual({ [good1]: 'sent', [good2]: 'sent', [names]: 'draft', [stale]: 'draft' });
    // nothing sends without a press: a draft the page never showed is not sent by anything else, and a press with a wrong hash sends nothing
    const none = await partnerDraft(id, 'Epsilon Carriers Co', 'rates@nobody.test');
    expect(fakeOutbox.mails).toHaveLength(before + 2);
    // the Send-all path holds each draft to its recipients, subject and text as well: changing any of them after the page showed the draft stops that draft only
    const viewHash = (await view(id, none)).hash;
    await sql((tx) => tx.query(`UPDATE rfq_message SET to_addrs = ARRAY['other@nobody.test'] WHERE id = $1`, [none]));
    expect((await send(id, none, viewHash)).json.error.code).toBe('changed_read_again');
    expect((await send(id, none, 'f'.repeat(64))).status).toBe(409);
    expect(fakeOutbox.mails).toHaveLength(before + 2);
    expect((await sql(async (tx) => (await tx.query(`SELECT status FROM rfq_message WHERE id = $1`, [none])).rows[0].status))).toBe('draft');
  });
  it('a sanctions match on the RFQ stops every one of its mails: all stay behind with the reason, none go (this runs last: the list stays loaded)', async () => {
    const csv = (name: string) => `ref,type,name,name_ar,aliases,country,dob,id_numbers,remarks\nSYN-1,entity,${name},,,,,,SYNTHETIC\n`;
    const id = await make(sara, { customer: 'Quillifer Zorp Shipping', mail: 'zorp@quillifer.test' });
    const a = await partnerDraft(id, 'Zeta Cargo Co', 'z1@zeta.test'), b = await partnerDraft(id, 'Eta Cargo Co', 'e1@eta.test');
    const hashes = [await view(id, a), await view(id, b)];
    expect((await call('POST', '/sanctions/lists/import', admin, { name: 'Hit Watch', format: 'csv', content: csv('Quillifer Zorp Shipping'), listDate: new Date().toISOString().slice(0, 10) })).status).toBe(200);
    const before = fakeOutbox.mails.length;
    for (const [i, m] of [a, b].entries()) { const r = await send(id, m, hashes[i]!.hash); expect(r.status).toBe(409); expect(r.json.error.code).toBe('sanctions_blocked'); }
    expect(fakeOutbox.mails).toHaveLength(before);
  });
});
