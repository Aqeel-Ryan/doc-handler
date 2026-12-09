// The three merged-screen routes of decision 23: POST /rfqs/:id/check-request, POST /rfqs/:id/review-price, POST /rfqs/:id/compare/open.
// Each runs the EXISTING service step of every answer in ONE transaction: all or nothing, a refusal is that check's own code and names the answer (params.answer). Nothing is sent.
import 'reflect-metadata';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptInvite } from '@spot/access';
import { withTenant } from '@spot/db';
import { setPdfRendererForTests } from '@spot/quoting/pdf';
import { MemoryObjectStore } from '@spot/storage';
import { sealedObjectStore } from '@spot/kernel';   // round 5.2: the API is given a sealed store only
import { appDb, closeDbs, ownerDb, bootCompany, inviteVia } from '../../../tools/dev/testkit.ts';
import { createApp } from '../src/app.module.ts';

let server: Server, base = '', tenant = '';
type Who = { cookie: string; csrf: string; id: string };
let admin: Who, manager: Who, sara: Who, omar: Who;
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
const sql = <T>(fn: (q: (text: string, p?: unknown[]) => Promise<{ rows: Array<Record<string, any>> }>) => Promise<T>) => withTenant(appDb(), tenant, (tx) => fn((t, p) => tx.query(t, p) as never));

beforeAll(async () => {
  setPdfRendererForTests(async () => new TextEncoder().encode('%PDF-1.4 fake quotation'));
  await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ('CNSHA','CN','Shanghai','1-------','test'), ('QAHMD','QA','BGN/PCGN1956 - HAMAD','1-------','test') ON CONFLICT DO NOTHING`);
  const app = await createApp({ db: appDb(), now: () => new Date(), files: { store: sealedObjectStore(new MemoryObjectStore()), scanner: { scan: async () => ({ clean: true }) } as never } });
  await app.listen(0, '127.0.0.1');
  server = app.getHttpServer();
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const c = await bootCompany(appDb(), { name: 'Review API Freight', country: 'QA', ownerEmail: 'owner@review.test' });
  tenant = c.tenantId;
  await acceptInvite(appDb(), c.inviteToken, 'Olivia Owner', PW);
  await signIn('owner@review.test');
  admin = await signIn(c.adminEmail);
  for (const [email, name, role] of [['sara@review.test', 'Sara Coordinator', 'coordinator'], ['omar@review.test', 'Omar Coordinator', 'coordinator'], ['mina@review.test', 'Mina Manager', 'manager']] as const) {
    const inv = await inviteVia(appDb(), tenant, email, role);
    await acceptInvite(appDb(), inv.token, name, PW);
    const w = await signIn(email);
    if (email.startsWith('sara')) sara = w; else if (email.startsWith('omar')) omar = w; else manager = w;
  }
});
afterAll(async () => {
  server?.close();
  setPdfRendererForTests(null);
  await withTenant(appDb(), tenant, async (tx) => { await tx.query(`DELETE FROM lane_review`); await tx.query(`DELETE FROM partner_route`); await tx.query(`DELETE FROM rfq_lane`); await tx.query(`DELETE FROM company_port_alias`); }).catch(() => undefined);
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code IN ('CNSHA','QAHMD')`).catch(() => undefined);
  await closeDbs();
});

let n = 0;
const uniq = () => `${Date.now().toString(36)}${++n}`;
const form = (extra: Record<string, unknown> = {}) => {
  const u = uniq();
  return {
    customer: { name: `Review Trading ${u}`, email: `ahmed@review-${u}.test`, contactName: 'Ahmed' },
    lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 2 } },
    cargo: { goods: 'Tiles', weightKg: '24000' }, incoterm: 'FOB', source: 'form', ...extra,
  };
};
const LINE = '2 x 40HC tiles from Shanghai to Hamad FOB';
const imageRead = { fields: { origin: { evidence: LINE, attachmentId: 'photo.jpg', filename: 'photo.jpg' }, destination: { evidence: LINE, attachmentId: 'photo.jpg', filename: 'photo.jpg' }, goods: { evidence: LINE, filename: 'photo.jpg' }, incoterm: { evidence: LINE } } };
const newPartner = async (label: string) => (await sql((q) => q(`INSERT INTO freight_partner (tenant_id, name, name_norm, kind, country, emails, language, created_by) VALUES (app_current_tenant(), $1, $2, 'shipping_line', 'CN', ARRAY[$3], 'en', 'system:test') RETURNING id`, [`${label} ${uniq()}`, `${label.toLowerCase()} ${uniq()}`, `rates@${label.toLowerCase()}-${uniq()}.test`]))).rows[0]!.id as string;

const rfqState = (id: string): Promise<Record<string, any> & { timeline: Record<string, any>[]; kinds: string[]; drafts: number; quotations: number }> => sql(async (q) => {
  const r = (await q(`SELECT r.stage, r.chosen_option_id, r.image_confirmed_at, r.hold_released_at, c.name_confirmed, r.customer_id FROM rfq r LEFT JOIN customer c ON c.id = r.customer_id WHERE r.id = $1`, [id])).rows[0]!;
  const tl = (await q(`SELECT kind, data FROM timeline_event WHERE rfq_id = $1 ORDER BY id`, [id])).rows;
  const drafts = (await q(`SELECT count(*)::int AS n FROM rfq_message WHERE rfq_id = $1 AND kind = 'partner_request'`, [id])).rows[0]!.n as number;
  const quotations = (await q(`SELECT count(*)::int AS n FROM customer_quote WHERE rfq_id = $1`, [id])).rows[0]!.n as number;
  return { ...(r as Record<string, any>), timeline: tl, kinds: tl.map((t) => t.kind as string), drafts, quotations };
});
const auditActions = (rfqId: string, customerId?: string) => sql(async (q) => (await q(`SELECT action, data FROM audit_entry WHERE entity_id = ANY($1::text[]) ORDER BY id`, [[rfqId, customerId ?? rfqId]])).rows);

/** An RFQ that needs every answer of "Check the request": name unconfirmed, address typed (unconfirmed), fields read from an image, a possible duplicate hold. */
async function rfqNeedingEverything(): Promise<{ id: string; customerId: string; partner: string }> {
  const first = (await call('POST', '/rfqs', sara, form())).json.id as string;
  const id = (await call('POST', '/rfqs', sara, { ...form(), imageRead })).json.id as string;
  expect(id).toBeTruthy();
  const partner = await newPartner('Seaway');
  const customerId = await sql(async (q) => {
    await q(`UPDATE rfq SET possible_duplicate_of = $2, hold_released_at = NULL WHERE id = $1`, [id, first]);
    const c = (await q(`SELECT customer_id FROM rfq WHERE id = $1`, [id])).rows[0]!.customer_id as string;
    await q(`UPDATE customer SET name_confirmed = false WHERE id = $1`, [c]);
    return c;
  });
  return { id, customerId, partner };
}
const checkReq = (id: string, body: unknown, who: Who = sara) => call('POST', `/rfqs/${id}/check-request`, who, body);

describe('POST /rfqs/:id/check-request (Check the request in one request)', () => {
  it('all answers in one request succeed, each existing effect is there (name, address, image fields, hold released with the note, drafts made) and `answered` lists them in order', async () => {
    const { id, customerId, partner } = await rfqNeedingEverything();
    const before = await rfqState(id);
    expect(before).toMatchObject({ name_confirmed: false, image_confirmed_at: null, hold_released_at: null, drafts: 0 });
    const r = await checkReq(id, { start: { partnerIds: [partner] }, release: { note: 'Not a duplicate: a different shipment' }, image: { confirm: true, fields: { goods: 'Marble tiles' } }, address: { confirm: true }, name: { confirm: true } });
    expect(r.status, r.text).toBe(200);
    expect(r.json.answered).toEqual(['name', 'address', 'image', 'release', 'start']);
    expect(r.json.started.drafted).toHaveLength(1);
    const after = await rfqState(id);
    expect(after.name_confirmed).toBe(true);
    expect(after.image_confirmed_at).not.toBeNull();
    expect(after.hold_released_at).not.toBeNull();
    expect(after.drafts).toBe(1);
    expect(after.kinds).toEqual(expect.arrayContaining(['customer.name_confirmed', 'rfq.hold_released']));
    expect(after.timeline.find((t) => t.kind === 'rfq.hold_released')!.data).toMatchObject({ note: 'Not a duplicate: a different shipment' });
    const acts = await auditActions(id, customerId);
    expect(acts.find((a) => a.action === 'rfq.hold_released')!.data).toMatchObject({ note: 'Not a duplicate: a different shipment' });
    expect(acts.map((a) => a.action)).toEqual(expect.arrayContaining(['customer.name_confirmed']));
    const one = (await call('GET', `/rfqs/${id}`, sara)).json;
    expect(one.imageRead).toMatchObject({ confirmed: true });
    expect((await sql(async (q) => (await q(`SELECT goods FROM rfq WHERE id = $1`, [id])).rows[0]!.goods))).toBe('Marble tiles');
    // the address was confirmed too: confirming again is refused with the address check's own code
    const again = await checkReq(id, { address: { confirm: true } });
    expect(again.status).toBe(409);
    expect(again.json.error.params.answer).toBe('address');
  });

  it('ALL OR NOTHING: when the last step (start) is refused because the RFQ is not ready, the earlier answers of the same request are NOT kept (name, address, image, hold, timeline)', async () => {
    const { id, customerId } = await rfqNeedingEverything();
    await sql(async (q) => { await q(`UPDATE rfq_lane SET origin_locode = NULL, origin_text = NULL WHERE rfq_id = $1`, [id]); });   // places missing: not ready
    const before = await rfqState(id);
    const auditBefore = (await auditActions(id, customerId)).length;
    const r = await checkReq(id, { name: { confirm: true }, address: { confirm: true }, image: { confirm: true }, release: { note: 'Not a duplicate' }, start: {} });
    expect(r.status, r.text).toBe(409);
    expect(r.json.error.code).toBe('not_ready');
    expect(r.json.error.params.answer).toBe('start');
    expect((r.json.error.params.missing as Array<{ field: string }>).map((m) => m.field)).toEqual(expect.arrayContaining(['origin']));
    const after = await rfqState(id);
    expect(after).toMatchObject({ name_confirmed: false, image_confirmed_at: null, hold_released_at: null, drafts: 0 });
    expect(after.timeline).toEqual(before.timeline);
    expect(await auditActions(id, customerId)).toHaveLength(auditBefore);
    // the address is still unconfirmed: confirming it on its own works (it was not half-kept)
    expect((await call('POST', `/rfqs/${id}/customer-address/confirm`, sara)).status).toBe(200);
  });

  it('each answer\'s refusal is that check\'s own code and names the answer: name without customer 409 no_customer, address already confirmed, image nothing_to_confirm, release without hold 409 no_hold', async () => {
    // name: no customer picked
    const noCustomer = (await call('POST', '/rfqs', sara, { lane: { mode: 'FCL' }, source: 'form' })).json?.id as string | undefined;
    if (noCustomer) {
      await sql(async (q) => { await q(`UPDATE rfq SET customer_id = NULL WHERE id = $1`, [noCustomer]); });
      const r = await checkReq(noCustomer, { name: { confirm: true } });
      expect(r.status, r.text).toBe(409);
      expect(r.json.error).toMatchObject({ code: 'no_customer', params: { answer: 'name' } });
    }
    const id = (await call('POST', '/rfqs', sara, form())).json.id as string;
    expect((await call('POST', `/rfqs/${id}/customer-address/confirm`, sara)).status).toBe(200);
    const single = await call('POST', `/rfqs/${id}/customer-address/confirm`, sara);
    expect(single.status).toBe(409);
    const addr = await checkReq(id, { address: { confirm: true } });
    expect(addr.status).toBe(409);
    expect(addr.json.error.code).toBe(single.json.error.code);
    expect(addr.json.error.params.answer).toBe('address');
    const img = await checkReq(id, { image: { confirm: true } });
    expect(img.status).toBe(409);
    expect(img.json.error).toMatchObject({ code: 'nothing_to_confirm', params: { answer: 'image' } });
    const rel = await checkReq(id, { release: { note: 'Nothing to release' } });
    expect(rel.status).toBe(409);
    expect(rel.json.error).toMatchObject({ code: 'no_hold', params: { answer: 'release' } });
  });

  it('nothing is answered by default: {} changes nothing and answers []; an unknown key, {name:{confirm:false}} or a note that is too short is refused 400/422', async () => {
    const { id } = await rfqNeedingEverything();
    const before = await rfqState(id);
    const r = await checkReq(id, {});
    expect(r.status, r.text).toBe(200);
    expect(r.json.answered).toEqual([]);
    expect(await rfqState(id)).toEqual(before);
    for (const bad of [{ bogus: true }, { name: { confirm: false } }, { name: {} }, { address: { confirm: false } }, { release: { note: 'x' } }, { start: { partnerIds: ['nope'] } }]) {
      const x = await checkReq(id, bad);
      expect([400, 422], JSON.stringify(bad) + x.text).toContain(x.status);
    }
    expect(await rfqState(id)).toEqual(before);
  });

  it('a person who may not edit the RFQ gets 404 (cannot see it) or 403 (can read, not change) exactly as the single routes, and nothing changes; signed out is 401', async () => {
    const { id } = await rfqNeedingEverything();
    const before = await rfqState(id);
    const single = await call('POST', `/rfqs/${id}/customer-name`, omar, {});
    const merged = await checkReq(id, { name: { confirm: true } }, omar);
    expect(single.status).toBe(404);
    expect(merged.status).toBe(single.status);
    expect((await call('POST', `/rfqs/${id}/check-request`, undefined, {})).status).toBe(401);
    await sql(async (q) => { await q(`UPDATE rfq SET passed_from_id = $2 WHERE id = $1`, [id, omar.id]); });   // Omar once held it: read only
    const single403 = await call('POST', `/rfqs/${id}/customer-name`, omar, {});
    const merged403 = await checkReq(id, { name: { confirm: true } }, omar);
    expect(single403.status).toBe(403);
    expect(merged403.status).toBe(403);
    expect((await checkReq(id, {}, omar)).status).toBe(403);
    await sql(async (q) => { await q(`UPDATE rfq SET passed_from_id = NULL WHERE id = $1`, [id]); });
    expect(await rfqState(id)).toEqual(before);
  });

  it('a Manager and an Admin cannot call it (403/404), and nothing changes', async () => {
    const { id } = await rfqNeedingEverything();
    const before = await rfqState(id);
    for (const who of [manager, admin]) {
      const r = await checkReq(id, { name: { confirm: true } }, who);
      expect([403, 404], r.text).toContain(r.status);
      const e = await checkReq(id, {}, who);
      expect([403, 404], e.text).toContain(e.status);
    }
    expect(await rfqState(id)).toEqual(before);
  });
});

/** An RFQ with two typed quotes (Alpha 900, Beta 1100) and one read from an image (Img 1000, unconfirmed). The comparison is built. */
async function rfqForReview(opts: { withImage?: boolean; compare?: boolean } = {}) {
  const id = (await call('POST', '/rfqs', sara, form())).json.id as string;
  await sql(async (q) => { await q(`UPDATE rfq SET incoterm = NULL, stage = 'sourcing' WHERE id = $1`, [id]); });
  const quoteIds: Record<string, string> = {};
  for (const [name, amount] of [['Alpha', 900], ['Beta', 1100]] as const) {
    const p = (await call('POST', '/partners', sara, { name: `${name} Lines ${uniq()}`, emails: [`rates@${name.toLowerCase()}-${uniq()}.test`] })).json;
    const r = await call('POST', `/rfqs/${id}/sourcing/quotes`, sara, { partnerId: p.id, currency: 'USD', unit_amount: amount, unit: 'lump_sum', transit_days: 25, valid_until: '2099-01-01', routing: 'direct' });
    expect(r.status, r.text).toBe(200);
    quoteIds[name] = r.json.quoteId;
  }
  if (opts.withImage) {
    const p = await newPartner('Img');
    quoteIds.Img = (await sql((q) => q(`INSERT INTO partner_quote (tenant_id, rfq_id, partner_id, currency, unit_amount, total_amount, unit, transit_days, valid_until, routing, source, confidence, read_from_image, image_files)
      VALUES (app_current_tenant(), $1, $2, 'USD', 1000, 1000, 'lump_sum', 25, '2099-01-01', 'direct', 'read', 'unsure', true, '[]') RETURNING id`, [id, p]))).rows[0]!.id as string;
  }
  let options: Array<Record<string, any>> = [];
  if (opts.compare !== false) {
    const run = await call('POST', `/rfqs/${id}/compare/run`, sara);
    expect(run.status, run.text).toBe(200);
    options = run.json.options;
  }
  return { id, quoteIds, options };
}
const reviewReq = (id: string, body: unknown, who: Who = sara) => call('POST', `/rfqs/${id}/review-price`, who, body);
const quotation = { validUntil: '2099-12-31', marginPct: 12.5, language: 'en', showRouting: false };
const optionFor = (options: Array<Record<string, any>>, quoteId: string) => options.find((o) => (o.partnerQuoteIds as string[]).length === 1 && o.partnerQuoteIds[0] === quoteId)!;
const reviewState = (id: string) => sql(async (q) => {
  const r = (await q(`SELECT chosen_option_id FROM rfq WHERE id = $1`, [id])).rows[0]!;
  const quotes = (await q(`SELECT id, read_from_image, image_confirmed_by, unit_amount FROM partner_quote WHERE rfq_id = $1 AND read_from_image ORDER BY id`, [id])).rows;
  const cq = (await q(`SELECT count(*)::int AS n FROM customer_quote WHERE rfq_id = $1`, [id])).rows[0]!.n as number;
  const tl = (await q(`SELECT kind FROM timeline_event WHERE rfq_id = $1 ORDER BY id`, [id])).rows.map((t) => t.kind as string);
  const opts = (await q(`SELECT id, status FROM quote_option WHERE rfq_id = $1 ORDER BY id`, [id])).rows;
  return { chosen: r.chosen_option_id as string | null, imageQuotes: quotes, quotations: cq, timeline: tl, options: opts };
});

describe('POST /rfqs/:id/review-price (Review the price in one request)', () => {
  it('full happy path: image figures confirmed, the option chosen with coverage and the tick on what is not priced, the quotation draft made at the markup; the timeline holds the same events as the single routes', async () => {
    // the one-request way
    const a = await rfqForReview({ withImage: true });
    await sql(async (q) => { await q(`UPDATE rfq SET incoterm = 'FOB', customer_role = 'buyer' WHERE id = $1`, [a.id]); });
    await call('POST', `/rfqs/${a.id}/compare/run`, sara);   // FOB: a quote that does not price the destination is incomplete, so an acknowledgement is needed
    const r = await reviewReq(a.id, { images: [{ quoteId: a.quoteIds.Img! }], option: { quoteIds: [a.quoteIds.Img!] }, acknowledgedReasons: ['destination', 'destination:not_included'], coverage: { answer: 'yes' }, quotation });   // round 5.0: the image quote says nothing of the destination charges: the person answers (DESTINATION-CHARGES.md row Q2)
    expect(r.status, r.text).toBe(200);
    expect(r.json.answered).toEqual(['images', 'option', 'quotation']);
    expect(r.json.chosen).toMatchObject({ acknowledged: ['destination'] });
    expect(r.json.draft).toMatchObject({ kind: 'quotation', status: 'draft' });
    expect(r.json.quotation).toMatchObject({ version: 1, cost: 1000, marginPct: 12.5, sell: 1125 });
    const st = await reviewState(a.id);
    expect(st.chosen).toBe((await call('GET', `/rfqs/${a.id}/compare`, sara)).json.chosenOptionId);
    expect(st.chosen).not.toBeNull();
    expect(st.quotations).toBe(1);
    expect(st.imageQuotes[0]!.image_confirmed_by).not.toBeNull();
    // the single-route way gives the same timeline events
    const b = await rfqForReview({ withImage: true });
    await sql(async (q) => { await q(`UPDATE rfq SET incoterm = 'FOB', customer_role = 'buyer' WHERE id = $1`, [b.id]); });
    expect((await call('POST', `/rfqs/${b.id}/sourcing/quotes/${b.quoteIds.Img}/confirm-image`, sara, {})).status).toBe(200);
    const run = await call('POST', `/rfqs/${b.id}/compare/run`, sara);
    const opt = optionFor(run.json.options, b.quoteIds.Img!);
    expect((await call('POST', `/rfqs/${b.id}/compare/choose`, sara, { optionId: opt.id, acknowledgedReasons: ['destination', 'destination:not_included'], coverage: { answer: 'yes' } })).status).toBe(200);
    expect((await call('POST', `/rfqs/${b.id}/quotation`, sara, quotation)).status).toBe(200);
    const kindsOf = (s: string[]) => s.filter((k) => !/^(sourcing|comparison)\.(?!.*)/.test(k)).sort();
    const one = (await reviewState(a.id)).timeline, two = (await reviewState(b.id)).timeline;
    const uniqKinds = (xs: string[]) => [...new Set(xs)].sort();
    expect(uniqKinds(kindsOf(one))).toEqual(uniqKinds(kindsOf(two)));
  });

  it('ALL OR NOTHING: coverage missing is 422 coverage_question (answer option) and nothing is kept; an unacknowledged incomplete option is its own 422 and nothing is kept; a refused quotation (name not confirmed, 409 not_ready answer quotation) rolls the choice back', async () => {
    const a = await rfqForReview({ withImage: true });
    const before = await reviewState(a.id);
    const noCov = await reviewReq(a.id, { images: [{ quoteId: a.quoteIds.Img!, figures: { unit_amount: 800 } }], option: { quoteIds: [a.quoteIds.Img!] }, quotation });
    expect(noCov.status, noCov.text).toBe(422);
    expect(noCov.json.error).toMatchObject({ code: 'coverage_question', params: { answer: 'option' } });
    const after = await reviewState(a.id);
    expect(after.chosen).toBeNull();
    expect(after.quotations).toBe(0);
    expect(after.imageQuotes).toEqual(before.imageQuotes);   // still unconfirmed, price still as read
    expect(after.imageQuotes[0]!.image_confirmed_by).toBeNull();
    expect(after.timeline).toEqual(before.timeline);
    expect(after.options).toEqual(before.options);

    // an incomplete option (FOB: destination not priced) without the tick
    const b = await rfqForReview();
    await sql(async (q) => { await q(`UPDATE rfq SET incoterm = 'FOB', customer_role = 'buyer' WHERE id = $1`, [b.id]); });
    const again = (await call('POST', `/rfqs/${b.id}/compare/run`, sara)).json.options as Array<Record<string, any>>;
    const inc = again.find((o) => !o.complete)!;
    const bBefore = await reviewState(b.id);
    const un = await reviewReq(b.id, { option: { id: inc.id }, coverage: { answer: 'yes' }, quotation });
    expect(un.status, un.text).toBe(422);
    expect(un.json.error.params).toMatchObject({ answer: 'option', missing: ['destination'] });
    expect(await reviewState(b.id)).toEqual(bBefore);

    // the quotation refused: the name is not confirmed
    const c = await rfqForReview();
    const opt = c.options[0]!;
    await sql(async (q) => { await q(`UPDATE customer SET name_confirmed = false WHERE id = (SELECT customer_id FROM rfq WHERE id = $1)`, [c.id]); });
    const cBefore = await reviewState(c.id);
    const nr = await reviewReq(c.id, { option: { id: opt.id }, coverage: { answer: 'yes' }, quotation });
    expect(nr.status, nr.text).toBe(409);
    expect(nr.json.error).toMatchObject({ code: 'not_ready', params: { answer: 'quotation' } });
    expect(JSON.stringify(nr.json.error.params.missing)).toMatch(/customer_name/);
    const cAfter = await reviewState(c.id);
    expect(cAfter.chosen).toBeNull();   // the choice was rolled back
    expect(cAfter).toEqual(cBefore);
  });

  it('image figures corrected in the request change the comparison and the option is found again by option.quoteIds; a foreign option id or quote id is refused', async () => {
    const a = await rfqForReview({ withImage: true });
    const oldOpt = optionFor(a.options, a.quoteIds.Img!);
    expect(oldOpt.price).toBe(1000);
    const r = await reviewReq(a.id, { images: [{ quoteId: a.quoteIds.Img!, figures: { unit_amount: 700 } }], option: { quoteIds: [a.quoteIds.Img!] }, coverage: { answer: 'yes' }, quotation });
    expect(r.status, r.text).toBe(200);
    expect(r.json.quotation).toMatchObject({ cost: 700, sell: 787.5 });
    const cmp = (await call('GET', `/rfqs/${a.id}/compare`, sara)).json;
    const nu = optionFor(cmp.options, a.quoteIds.Img!);
    expect(nu.price).toBe(700);
    expect(nu.id).not.toBe(oldOpt.id);           // the comparison was rebuilt
    expect(cmp.chosenOptionId).toBe(nu.id);       // and the option found again by its quotes
    // an option id of another RFQ, and a quote id of another RFQ
    const other = await rfqForReview({ withImage: true });
    const ownBefore = await reviewState(a.id);
    const foreignOpt = await reviewReq(a.id, { option: { id: other.options[0]!.id }, coverage: { answer: 'yes' }, quotation });
    expect([403, 404, 409, 422], foreignOpt.text).toContain(foreignOpt.status);
    const foreignQuote = await reviewReq(other.id, { images: [{ quoteId: a.quoteIds.Img! }], option: { id: other.options[0]!.id }, coverage: { answer: 'yes' }, quotation });
    expect([403, 404, 409, 422], foreignQuote.text).toContain(foreignQuote.status);
    expect((await reviewState(other.id)).imageQuotes.every((q) => q.image_confirmed_by === null)).toBe(true);
    expect((await reviewState(a.id)).imageQuotes).toEqual(ownBefore.imageQuotes);
  });

  it('the two existing single routes still work unchanged: compare/choose then quotation make', async () => {
    const a = await rfqForReview();
    const ch = await call('POST', `/rfqs/${a.id}/compare/choose`, sara, { optionId: a.options[0]!.id, coverage: { answer: 'yes' } });
    expect(ch.status, ch.text).toBe(200);
    expect(ch.json.chosen).toMatchObject({ price: 900 });
    const q = await call('POST', `/rfqs/${a.id}/quotation`, sara, quotation);
    expect(q.status, q.text).toBe(200);
    expect(q.json.quotation).toMatchObject({ version: 1, cost: 900, marginPct: 12.5 });
    expect(q.json.draft).toMatchObject({ kind: 'quotation', status: 'draft' });
  });
});

describe('POST /rfqs/:id/compare/open', () => {
  it('with quotes and no comparison it builds one (stage becomes compare, no partner draft cancelled); a second call returns the stored one (same run id); compare/run rebuilds (new run id); with no quotes it is refused', async () => {
    const a = await rfqForReview({ compare: false });
    const partner = await newPartner('Drafted');
    await sql(async (q) => { await q(`UPDATE rfq SET stage = 'sourcing' WHERE id = $1`, [a.id]); });
    const started = await call('POST', `/rfqs/${a.id}/sourcing/start`, sara, { partnerIds: [partner] });
    expect(started.status, started.text).toBe(200);
    const draftsBefore = await sql(async (q) => (await q(`SELECT status, count(*)::int AS n FROM rfq_message WHERE rfq_id = $1 AND kind = 'partner_request' GROUP BY status`, [a.id])).rows);
    expect(await sql(async (q) => (await q(`SELECT count(*)::int AS n FROM quote_option WHERE rfq_id = $1`, [a.id])).rows[0]!.n)).toBe(0);
    const first = await call('POST', `/rfqs/${a.id}/compare/open`, sara);
    expect(first.status, first.text).toBe(200);
    expect(first.json.options).toHaveLength(2);
    expect(first.json.chosenOptionId).toBeNull();
    expect((await rfqState(a.id)).stage).toBe('compare');
    expect(await sql(async (q) => (await q(`SELECT status, count(*)::int AS n FROM rfq_message WHERE rfq_id = $1 AND kind = 'partner_request' GROUP BY status`, [a.id])).rows)).toEqual(draftsBefore);
    const runOf = () => sql(async (q) => (await q(`SELECT DISTINCT run_id FROM quote_option WHERE rfq_id = $1 AND status = 'current'`, [a.id])).rows.map((r) => r.run_id as string));
    const run1 = await runOf();
    expect(run1).toHaveLength(1);
    const second = await call('POST', `/rfqs/${a.id}/compare/open`, sara);
    expect(second.status).toBe(200);
    expect(second.json.options.map((o: { id: string }) => o.id).sort()).toEqual(first.json.options.map((o: { id: string }) => o.id).sort());
    expect(await runOf()).toEqual(run1);
    expect((await call('POST', `/rfqs/${a.id}/compare/run`, sara)).status).toBe(200);
    const run2 = await runOf();
    expect(run2).toHaveLength(1);
    expect(run2[0]).not.toBe(run1[0]);
    // no quotes at all: the existing conflict, same as compare/run
    const none = (await call('POST', '/rfqs', sara, form())).json.id as string;
    const viaRun = await call('POST', `/rfqs/${none}/compare/run`, sara);
    const viaOpen = await call('POST', `/rfqs/${none}/compare/open`, sara);
    expect(viaRun.status).toBeGreaterThanOrEqual(400);
    expect(viaOpen.status).toBe(viaRun.status);
    expect(viaOpen.json.error.code).toBe(viaRun.json.error.code);
  });

  it('a read-only role is refused: a Manager and an Admin (403/404), and a coordinator who may only read the RFQ (403)', async () => {
    const a = await rfqForReview({ compare: false });
    for (const who of [manager, admin]) { const r = await call('POST', `/rfqs/${a.id}/compare/open`, who); expect([403, 404], r.text).toContain(r.status); }
    await sql(async (q) => { await q(`UPDATE rfq SET passed_from_id = $2 WHERE id = $1`, [a.id, omar.id]); });
    expect((await call('POST', `/rfqs/${a.id}/compare/open`, omar)).status).toBe(403);
    await sql(async (q) => { await q(`UPDATE rfq SET passed_from_id = NULL WHERE id = $1`, [a.id]); });
    expect(await sql(async (q) => (await q(`SELECT count(*)::int AS n FROM quote_option WHERE rfq_id = $1`, [a.id])).rows[0]!.n)).toBe(0);
  });
});
