import 'reflect-metadata';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptInvite } from '@spot/access';
import { withTenant } from '@spot/db';
import { appDb, closeDbs, ownerDb, bootCompany, inviteVia } from '../../../tools/dev/testkit.ts';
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
  await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ('CNSHA','CN','Shanghai','1-------','test'), ('QAHMD','QA','BGN/PCGN1956 - HAMAD','1-------','test'), ('QADOH','QA','Doha','1--45---','test'), ('KWDOH','KW','Doha','1-------','test') ON CONFLICT DO NOTHING`);
  const app = await createApp({ db: appDb(), now: () => new Date(), fetchOriginal: async (_db, _mb, ref) => fakeMail[ref] ?? null });
  await app.listen(0, '127.0.0.1');
  server = app.getHttpServer();
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const c = await bootCompany(appDb(), { name: 'Sourcing API Freight', country: 'QA', ownerEmail: 'owner@sourcing.test' });
  tenant = c.tenantId;
  await acceptInvite(appDb(), c.inviteToken, 'Olivia Owner', PW);
  owner = await signIn('owner@sourcing.test');
  for (const [email, name, key] of [['sara@sourcing.test', 'Sara Coordinator', 'sara'], ['omar@sourcing.test', 'Omar Coordinator', 'omar']] as const) {
    const inv = await inviteVia(appDb(), tenant, email, 'coordinator');
    await acceptInvite(appDb(), inv.token, name, PW);
    if (key === 'sara') sara = await signIn(email); else omar = await signIn(email);
  }
});
afterAll(async () => {
  server?.close();
  // the lanes and the starter aliases point at the shared places: they go first, then the places
  await withTenant(appDb(), tenant, async (tx) => { await tx.query(`DELETE FROM partner_route`); await tx.query(`DELETE FROM rfq_lane`); await tx.query(`DELETE FROM company_port_alias`); }).catch(() => undefined);
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code IN ('CNSHA','QAHMD','QADOH','KWDOH')`).catch(() => undefined);
  await closeDbs();
});

const form = (extra: Record<string, unknown> = {}) => ({
  customer: { name: 'ABC Trading', email: 'ahmed@abc-trading.test', contactName: 'Ahmed' },
  lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 2 } },
  cargo: { goods: 'Tiles', weightKg: '24000', pieces: '3 x 120 x 80 x 100 cm, 150 kg each\n2 x 60 x 60 x 60 cm', transshipmentPref: 'direct' },
  incoterm: 'FOB', source: 'form', ...extra,
});


const CSV = 'partner,email,kind,country,language,origin_country,origin_port,destination_country,destination_port,mode\nSeaway Lines,rates@seaway.test,shipping_line,CN,en,CN,CNSHA,QA,QAHMD,FCL\nBad Row,not-an-email,agent,CN,en,CN,,QA,,FCL\n';
const NAME = 'ABC Trading', MAIL = 'ahmed@abc-trading.test';

describe('freight partners', () => {
  it('coordinators and the Owner manage partners; a preview writes nothing and names the bad rows; the import is idempotent', async () => {
    const prev = await call('POST', '/partners/import/preview', sara, { csv: CSV });
    expect(prev.status).toBe(200);
    expect(prev.json).toMatchObject({ rows: 1, partners: 1 });
    expect(prev.json.problems).toHaveLength(1);
    expect((await call('GET', '/partners', sara)).json.items).toHaveLength(0);
    const imp = await call('POST', '/partners/import', sara, { csv: CSV });
    expect(imp.json).toMatchObject({ partners_added: 1, routes_added: 1 });
    expect((await call('POST', '/partners/import', omar, { csv: CSV })).json).toMatchObject({ partners_added: 0, routes_added: 0 });
    const list = (await call('GET', '/partners', omar)).json.items;
    expect(list).toHaveLength(1);
    expect(list[0].routes[0]).toMatchObject({ origin_country: 'CN', destination_country: 'QA', mode: 'FCL' });
    expect((await fetch(`${base}/partners/template`, { headers: { cookie: sara.cookie } })).status).toBe(200);
  });
  it('a duplicate name, a bad email and a signed-out caller are refused', async () => {
    expect((await call('POST', '/partners', sara, { name: 'seaway  LINES', emails: ['x@seaway.test'] })).status).toBe(409);
    expect((await call('POST', '/partners', sara, { name: 'Other', emails: ['nope'] })).status).toBe(400);
    expect((await call('GET', '/partners')).status).toBe(401);
  });
});

describe('sourcing on an RFQ', () => {
  it('a lane that is not ready is refused with the missing fields; a ready one gets one draft per partner, never naming the customer; nothing is sent', async () => {
    const blank = (await call('POST', '/rfqs', sara, { customer: { name: 'Blank Co', email: 'b@blank.test' }, lane: { mode: 'FCL' } })).json.id;
    const nr = await call('POST', `/rfqs/${blank}/sourcing/start`, sara, {});
    expect(nr.status).toBe(409);
    expect(nr.json.error.code).toBe('not_ready');
    expect((nr.json.error.params.missing as Array<{ field: string }>).map((m) => m.field)).toEqual(expect.arrayContaining(['origin', 'destination']));
    const id = (await call('POST', '/rfqs', sara, { ...form(), customer: { name: NAME, email: MAIL, contactName: 'Ahmed' } })).json.id as string;
    const view0 = (await call('GET', `/rfqs/${id}/sourcing`, sara)).json;
    expect(view0.suggestions[0].matches.map((m: { name: string }) => m.name)).toEqual(['Seaway Lines']);
    const s1 = await call('POST', `/rfqs/${id}/sourcing/start`, sara, {});
    expect(s1.status).toBe(200);
    expect(s1.json.drafted).toHaveLength(1);
    expect((await call('POST', `/rfqs/${id}/sourcing/start`, sara, {})).json.alreadyDrafted).toHaveLength(1);
    const view = (await call('GET', `/rfqs/${id}/sourcing`, sara)).json;
    expect(view.requests).toHaveLength(1);
    expect(view.requests[0]).toMatchObject({ status: 'draft', partnerName: 'Seaway Lines', to: ['rates@seaway.test'] });
    const text = `${view.requests[0].subject}\n${view.requests[0].body}`.toLowerCase();
    for (const secret of [NAME.toLowerCase(), MAIL, 'ahmed', 'abc trading']) expect(text).not.toContain(secret);
    // an edit that brings the customer in is refused
    const bad = await call('PATCH', `/rfqs/${id}/sourcing/drafts/${view.requests[0].id}`, sara, { body: `Please quote for ${NAME}.` });
    expect(bad.status).toBe(422);
    const ok = await call('PATCH', `/rfqs/${id}/sourcing/drafts/${view.requests[0].id}`, sara, { body: 'Please quote this shipment. Thank you.' });
    expect(ok.status).toBe(200);
    expect(await withTenant(appDb(), tenant, async (tx) => (await tx.query(`SELECT count(*)::int AS n FROM rfq_message WHERE status <> 'draft'`)).rows[0].n)).toBe(0);
  });

  it('another coordinator cannot see or change it (404 / 403); a pasted reply is read into a quote; a quote can be entered and corrected by hand', async () => {
    const id = (await call('POST', '/rfqs', sara, { ...form(), customer: { name: 'Second Co', email: 'x@second.test' } })).json.id as string;
    expect((await call('GET', `/rfqs/${id}/sourcing`, omar)).status).toBe(404);
    expect((await call('POST', `/rfqs/${id}/sourcing/start`, omar, {})).status).toBe(404);
    // the hand-entered price form starts on the company's quotation currency (the sourcing payload carries it)
    expect((await call('GET', `/rfqs/${id}/sourcing`, sara)).json.quoteCurrency).toBe('USD');
    expect((await call('PATCH', '/settings/policy', owner, { quoteCurrency: 'QAR' })).status).toBe(200);
    expect((await call('GET', `/rfqs/${id}/sourcing`, sara)).json.quoteCurrency).toBe('QAR');
    expect((await call('PATCH', '/settings/policy', owner, { quoteCurrency: 'USD' })).status).toBe(200);
    const partner = (await call('GET', '/partners', sara)).json.items[0].id as string;
    // the quote body takes any currency text (up to 30 letters): the service reads an unambiguous name as its code and refuses the rest with a 400
    const typed = (currency: string) => call('POST', `/rfqs/${id}/sourcing/quotes`, sara, { partnerId: partner, currency, unit_amount: 100, unit: 'per_container', covers: { origin: false, freight: true, destination: false } });
    for (const bad of ['dollar', 'XYZ']) expect((await typed(bad)).status, bad).toBe(400);   // a typed '$' is USD since decision 64 (currency-aliases tests)
    expect((await typed('euro')).status).toBe(200);
    expect((await call('GET', `/rfqs/${id}/sourcing`, sara)).json.quotes.map((q: { currency: string }) => q.currency.trim())).toContain('EUR');
    const pasted = await call('POST', `/rfqs/${id}/sourcing/replies`, sara, { partnerId: partner, text: 'Our rate is USD 1,450 per 40HC, direct service, port to port, valid until 31 Dec 2026.' });
    expect(pasted.status).toBe(200);
    expect(pasted.json.outcome).toBe('quote');
    const q1 = (await call('GET', `/rfqs/${id}/sourcing`, sara)).json.quotes;
    expect(q1[0]).toMatchObject({ currency: 'USD', unit: 'per_container', routing: 'direct' });
    const hand = await call('POST', `/rfqs/${id}/sourcing/quotes`, sara, { partnerId: partner, currency: 'USD', unit_amount: 1500, unit: 'per_container', routing: 'via_hub', via_port: 'Jebel Ali' });
    expect(hand.status).toBe(200);
    const fixed = await call('PATCH', `/rfqs/${id}/sourcing/quotes/${hand.json.quoteId}`, sara, { unit_amount: 1480 });
    expect(fixed.json.changed).toContain('unit_amount');
    expect((await call('POST', `/rfqs/${id}/sourcing/replies`, sara, { partnerId: partner, text: '' })).status).toBe(400);
    expect((await call('GET', `/rfqs/${id}/timeline`, sara)).status).toBeLessThan(500);
  });
});

describe('a switched-off partner', () => {
  it('a pasted reply, a typed quote, a pick, a correction and an image confirmation are all refused 409 with the plain message; switched on again, they work', async () => {
    const OFF = 'This partner is switched off, so a reply or a quote cannot be added for it. Switch the partner on first.';
    const id = (await call('POST', '/rfqs', sara, { ...form(), customer: { name: 'Off Co', email: 'x@offco.test' } })).json.id as string;
    const partner = (await call('GET', '/partners', sara)).json.items[0].id as string;
    // before switching off: a quote and a reply exist (a person's, an image one)
    const hand = await call('POST', `/rfqs/${id}/sourcing/quotes`, sara, { partnerId: partner, currency: 'USD', unit_amount: 1500, unit: 'per_container' });
    expect(hand.status).toBe(200);
    const imageQuote = await withTenant(appDb(), tenant, async (tx) => (await tx.query(
      `INSERT INTO partner_quote (tenant_id, rfq_id, partner_id, currency, unit_amount, unit, source, confidence, read_from_image, image_files)
       VALUES (app_current_tenant(), $1, $2, 'USD', 900, 'per_container', 'read', 'unsure', true, '[]') RETURNING id`, [id, partner])).rows[0].id as string);
    const reply = await withTenant(appDb(), tenant, async (tx) => (await tx.query(
      `INSERT INTO partner_reply (tenant_id, rfq_id, partner_id, source, body, outcome) VALUES (app_current_tenant(), $1, $2, 'pasted', 'USD 900', 'nothing') RETURNING id`, [id, partner])).rows[0].id as string);
    expect((await call('PATCH', `/partners/${partner}`, owner, { active: false })).status).toBe(200);
    const quotesBefore = async () => withTenant(appDb(), tenant, async (tx) => Number((await tx.query(`SELECT count(*) AS n FROM partner_quote WHERE rfq_id = $1`, [id])).rows[0].n));
    const repliesBefore = async () => withTenant(appDb(), tenant, async (tx) => Number((await tx.query(`SELECT count(*) AS n FROM partner_reply WHERE rfq_id = $1`, [id])).rows[0].n));
    const q0 = await quotesBefore(), r0 = await repliesBefore();
    const attempts: Array<[string, string, unknown]> = [
      ['POST', `/rfqs/${id}/sourcing/replies`, { partnerId: partner, text: 'Our rate is USD 1,450 per 40HC, direct service.' }],
      ['POST', `/rfqs/${id}/sourcing/quotes`, { partnerId: partner, currency: 'USD', unit_amount: 1400, unit: 'per_container' }],
      ['POST', `/rfqs/${id}/sourcing/replies/${reply}/pick`, { index: 0 }],
      ['PATCH', `/rfqs/${id}/sourcing/quotes/${hand.json.quoteId}`, { unit_amount: 1480 }],
      ['POST', `/rfqs/${id}/sourcing/quotes/${imageQuote}/confirm-image`, { figures: { unit_amount: 880 } }],
    ];
    for (const [m, path, body] of attempts) {
      const r = await call(m, path, sara, body);
      expect(r.status, `${m} ${path}: ${r.json?.error?.message}`).toBe(409);
      expect(r.json.error.message).toBe(OFF);
    }
    expect(await quotesBefore()).toBe(q0);
    expect(await repliesBefore()).toBe(r0);
    expect(await withTenant(appDb(), tenant, async (tx) => (await tx.query(`SELECT unit_amount::int AS a, image_confirmed_by FROM partner_quote WHERE id = $1`, [imageQuote])).rows[0])).toMatchObject({ a: 900, image_confirmed_by: null });
    // switched on again: the same paste works
    expect((await call('PATCH', `/partners/${partner}`, owner, { active: true })).status).toBe(200);
    expect((await call('POST', `/rfqs/${id}/sourcing/replies`, sara, { partnerId: partner, text: 'Our rate is USD 1,450 per 40HC, direct service.' })).status).toBe(200);
    expect((await call('POST', `/rfqs/${id}/sourcing/quotes`, sara, { partnerId: partner, currency: 'USD', unit_amount: 1400, unit: 'per_container' })).status).toBe(200);
  });
});

describe('sourcing on a two-lane RFQ', () => {
  it('one request per partner (both lanes for a partner that covers both); a price read from it waits for a person to say which lane; the lane routes are 404 for another coordinator and 400 for bad lane ids', async () => {
    const csv = 'partner,email,kind,country,language,origin_country,origin_port,destination_country,destination_port,mode\nSeaway Lines,rates@seaway.test,shipping_line,CN,en,CN,CNSHA,QA,QAHMD,FCL\nBoth Lanes Co,both@lanes.test,agent,QA,en,CN,,QA,,FCL\nBoth Lanes Co,both@lanes.test,agent,QA,en,QA,,QA,,FTL\n';
    expect((await call('POST', '/partners/import', sara, { csv })).status).toBe(200);
    const id = (await call('POST', '/rfqs', sara, { ...form(), customer: { name: 'Twolane Co', email: 'x@twolane.test' } })).json.id as string;
    const lane1 = await withTenant(appDb(), tenant, async (tx) => (await tx.query(`SELECT id FROM rfq_lane WHERE rfq_id = $1`, [id])).rows[0].id as string);
    const lane2 = await withTenant(appDb(), tenant, async (tx) => (await tx.query(
      `INSERT INTO rfq_lane (tenant_id, rfq_id, seq, mode, origin_locode, origin_text, dest_locode, dest_text, equipment) VALUES (app_current_tenant(), $1, 2, 'FTL', 'QAHMD', 'Hamad', 'QADOH', 'Doha', '{"trucks":1}') RETURNING id`, [id])).rows[0].id as string);
    const view0 = (await call('GET', `/rfqs/${id}/sourcing`, sara)).json;
    expect(view0.lanes.map((l: { seq: number }) => l.seq)).toEqual([1, 2]);
    expect(view0.suggestions).toHaveLength(2);
    const s1 = await call('POST', `/rfqs/${id}/sourcing/start`, sara, {});
    expect(s1.status).toBe(200);
    const both = s1.json.drafted.find((d: { partnerName: string }) => d.partnerName === 'Both Lanes Co');
    expect(both.laneIds).toEqual([lane1, lane2]);
    const view = (await call('GET', `/rfqs/${id}/sourcing`, sara)).json;
    const req = view.requests.find((r: { partnerName: string }) => r.partnerName === 'Both Lanes Co');
    expect(req.laneIds).toEqual([lane1, lane2]);
    expect(req.body).toContain('Lane 1:');
    expect(req.body).toContain('Lane 2:');
    const partnerId = req.partnerId as string;
    const pasted = await call('POST', `/rfqs/${id}/sourcing/replies`, sara, { partnerId, text: 'Our rate is USD 1,450 per 40HC, direct service, port to port, valid until 31 Dec 2026.' });
    expect(pasted.json.outcome).toBe('quote');
    expect(pasted.json.needsLane).toBe(true);
    const q = (await call('GET', `/rfqs/${id}/sourcing`, sara)).json.quotes[0];
    expect(q).toMatchObject({ needs_lane: true, lane_ids: null });
    expect((await call('POST', `/rfqs/${id}/sourcing/quotes/${q.id}/lanes`, omar, { laneIds: [lane1] })).status).toBe(404);
    expect((await call('POST', `/rfqs/${id}/sourcing/revise`, omar, {})).status).toBe(404);
    expect((await call('POST', `/rfqs/${id}/sourcing/quotes/${q.id}/lanes`, sara, { laneIds: [] })).status).toBe(400);
    expect((await call('POST', `/rfqs/${id}/sourcing/quotes/${q.id}/lanes`, sara, { laneIds: ['00000000-0000-4000-8000-000000000000'] })).status).toBe(400);
    const ok = await call('POST', `/rfqs/${id}/sourcing/quotes/${q.id}/lanes`, sara, { laneIds: [lane1, lane2] });
    expect(ok.status).toBe(200);
    expect((await call('GET', `/rfqs/${id}/sourcing`, sara)).json.quotes[0]).toMatchObject({ needs_lane: false, lane_ids: [lane1, lane2] });
    // a hand entry on a two-lane RFQ needs the lanes
    expect((await call('POST', `/rfqs/${id}/sourcing/quotes`, sara, { partnerId, currency: 'USD', unit_amount: 900, unit: 'per_truck' })).status).toBe(400);
    expect((await call('POST', `/rfqs/${id}/sourcing/quotes`, sara, { partnerId, currency: 'USD', unit_amount: 900, unit: 'per_truck', laneIds: [lane2] })).status).toBe(200);
  });
});
