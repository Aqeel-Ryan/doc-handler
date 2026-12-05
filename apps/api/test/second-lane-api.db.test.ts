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
  await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ('CNSHA','CN','Shanghai','1-------','test'), ('AEJEA','AE','Jebel Ali','1-------','test'), ('QAHMD','QA','BGN/PCGN1956 - HAMAD','1-------','test'), ('QADOH','QA','Doha','1--45---','test'), ('KWDOH','KW','Doha','1-------','test') ON CONFLICT DO NOTHING`);
  const app = await createApp({ db: appDb(), now: () => new Date(), fetchOriginal: async (_db, _mb, ref) => fakeMail[ref] ?? null });
  await app.listen(0, '127.0.0.1');
  server = app.getHttpServer();
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const c = await bootCompany(appDb(), { name: 'Second Lane API Freight', country: 'QA', ownerEmail: 'owner@lane2.test' });
  tenant = c.tenantId;
  await acceptInvite(appDb(), c.inviteToken, 'Olivia Owner', PW);
  owner = await signIn('owner@lane2.test');
  for (const [email, name, key] of [['sara@lane2.test', 'Sara Coordinator', 'sara'], ['omar@lane2.test', 'Omar Coordinator', 'omar']] as const) {
    const inv = await inviteVia(appDb(), tenant, email, 'coordinator');
    await acceptInvite(appDb(), inv.token, name, PW);
    if (key === 'sara') sara = await signIn(email); else omar = await signIn(email);
  }
});
afterAll(async () => {
  server?.close();
  // the lanes and the starter aliases point at the shared places: they go first, then the places
  await withTenant(appDb(), tenant, async (tx) => { await tx.query(`DELETE FROM lane_review`); await tx.query(`DELETE FROM partner_route`); await tx.query(`DELETE FROM rfq_lane`); await tx.query(`DELETE FROM company_port_alias`); }).catch(() => undefined);
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code IN ('CNSHA','AEJEA','QAHMD','QADOH','KWDOH')`).catch(() => undefined);
  await closeDbs();
});



const form = (extra: Record<string, unknown> = {}) => ({
  customer: { name: 'Lane Trading', email: 'ahmed@lane-trading.test', contactName: 'Ahmed' },
  lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 2 } },
  cargo: { goods: 'Tiles', weightKg: '24000' }, incoterm: 'FOB', source: 'form', ...extra,
});
const sql = <T>(fn: (q: (text: string, p?: unknown[]) => Promise<{ rows: Array<Record<string, any>> }>) => Promise<T>) => withTenant(appDb(), tenant, (tx) => fn((t, p) => tx.query(t, p) as never));
const truck = { mode: 'FTL', originText: 'Hamad', originLocode: 'QAHMD', destText: 'Doha', destLocode: 'QADOH', equipment: { trucks: 1, truckType: 'Box' } };
const detail = async (id: string, who = sara) => (await call('GET', `/rfqs/${id}`, who)).json;

async function rfqWithShortQuote(): Promise<{ id: string; review: Record<string, any> }> {
  const id = (await call('POST', '/rfqs', sara, form())).json.id as string;
  await sql(async (q) => { await q(`UPDATE rfq SET incoterm = NULL, stage = 'sourcing' WHERE id = $1`, [id]); });
  const p = (await call('POST', '/partners', sara, { name: `Short Lines ${id.slice(0, 4)}`, emails: [`rates@short-${id.slice(0, 4)}.test`] })).json;
  const r = await call('POST', `/rfqs/${id}/sourcing/quotes`, sara, { partnerId: p.id, currency: 'USD', unit_amount: 800, unit: 'lump_sum', transit_days: 25, valid_until: '2099-01-01', routing: 'direct', coverage: { from: 'port', to: 'port', covers_to: 'Jebel Ali', text: 'rate to Jebel Ali only' } });
  expect(r.status).toBe(200);
  expect((await call('POST', `/rfqs/${id}/compare/run`, sara)).status).toBe(200);
  const review = (await call('GET', `/rfqs/${id}/lanes-review`, sara)).json.reviews[0];
  return { id, review };
}

describe('the second lane API', () => {
  it('adds a joined second lane (201), lists it with its id, refuses one that does not join (422), and a third (422)', async () => {
    const id = (await call('POST', '/rfqs', sara, form())).json.id as string;
    const bad = await call('POST', `/rfqs/${id}/lanes`, sara, { ...truck, originText: 'Jebel Ali', originLocode: 'AEJEA' });
    expect(bad.status).toBe(422);
    expect(bad.json.error.code).toBe('not_joined');
    const ok = await call('POST', `/rfqs/${id}/lanes`, sara, truck);
    expect(ok.status).toBe(201);
    const d = await detail(id);
    expect(d.lanes.map((l: Record<string, any>) => [l.seq, l.mode])).toEqual([[1, 'FCL'], [2, 'FTL']]);
    expect(d.lanes[1].id).toBe(ok.json.laneId);
    expect(d.quotationSent).toBe(false);
    const third = await call('POST', `/rfqs/${id}/lanes`, sara, truck);
    expect(third.status).toBe(422);
    expect(third.json.error.code).toBe('limit');
  });

  it('changing lane 1\'s destination with a second lane: 422 join_next, then alsoUpdateNext moves both (PATCH /rfqs/:id and PATCH /lanes/:laneId)', async () => {
    const id = (await call('POST', '/rfqs', sara, form())).json.id as string;
    await call('POST', `/rfqs/${id}/lanes`, sara, truck);
    const l = (await detail(id)).lanes as Array<Record<string, any>>;
    const refused = await call('PATCH', `/rfqs/${id}/lanes/${l[0]!.id}`, sara, { destText: 'Jebel Ali', destLocode: 'AEJEA' });
    expect(refused.status).toBe(422);
    expect(refused.json.error.code).toBe('join_next');
    expect((await call('PATCH', `/rfqs/${id}`, sara, { lane: { destText: 'Jebel Ali', destLocode: 'AEJEA' } })).status).toBe(422);
    expect((await call('PATCH', `/rfqs/${id}/lanes/${l[0]!.id}`, sara, { destText: 'Jebel Ali', destLocode: 'AEJEA', alsoUpdateNext: true })).status).toBe(200);
    expect(((await detail(id)).lanes as Array<Record<string, any>>).map((x) => x.origin.locode ?? x.dest.locode)).toEqual(['CNSHA', 'AEJEA']);
  });

  it('removes the second lane (the first cannot be removed); unknown lane is 404', async () => {
    const id = (await call('POST', '/rfqs', sara, form())).json.id as string;
    const added = await call('POST', `/rfqs/${id}/lanes`, sara, truck);
    const first = (await detail(id)).lanes[0].id;
    expect((await call('DELETE', `/rfqs/${id}/lanes/${first}`, sara)).status).toBe(422);
    expect((await call('DELETE', `/rfqs/${id}/lanes/00000000-0000-4000-8000-000000000000`, sara)).status).toBe(404);
    expect((await call('DELETE', `/rfqs/${id}/lanes/${added.json.laneId}`, sara)).status).toBe(200);
    expect((await detail(id)).lanes).toHaveLength(1);
    expect((await call('DELETE', `/rfqs/${id}/lanes/${added.json.laneId}`, sara)).status).toBe(404);
  });

  it('404 for an RFQ the person may not see, 403 for one they may see but not change, 401 signed out', async () => {
    const id = (await call('POST', '/rfqs', sara, form())).json.id as string;
    expect((await call('POST', `/rfqs/${id}/lanes`, omar, truck)).status).toBe(404);
    expect((await call('GET', `/rfqs/${id}/lanes-review`, omar)).status).toBe(404);
    expect((await call('POST', `/rfqs/${id}/lanes`, undefined, truck)).status).toBe(401);
    await sql(async (q) => { await q(`UPDATE rfq SET passed_from_id = $2 WHERE id = $1`, [id, omar.id]); });
    expect((await call('GET', `/rfqs/${id}/lanes-review`, omar)).status).toBe(200);
    expect((await call('POST', `/rfqs/${id}/lanes`, omar, truck)).status).toBe(403);
    expect((await call('POST', `/rfqs/${id}/lanes`, owner, truck)).status).toBe(404);   // an Owner, even one who is also a coordinator, holds only RFQs of their own
    expect((await call('POST', `/rfqs/${id}/lanes`, sara, truck)).status).toBe(201);
    await sql(async (q) => { await q(`UPDATE rfq SET passed_from_id = NULL WHERE id = $1`, [id]); });
  });

  it('after a quotation was sent adding, removing, editing a lane and answering or reopening a review are all 409', async () => {
    const { id, review } = await rfqWithShortQuote();
    const added = await call('POST', `/rfqs/${id}/lanes`, sara, { ...truck, originText: 'Jebel Ali', originLocode: 'AEJEA', alsoUpdateFirst: true });
    expect(added.status).toBe(201);
    const ans = await call('POST', `/rfqs/${id}/reviews/${review.id}/answer`, sara, { answer: 'add_lane' });
    expect(ans.status).toBe(200);
    // a quotation that was sent (written straight into the table: sending is another route's business)
    await sql(async (q) => {
      await q(`INSERT INTO customer_quote (tenant_id, rfq_id, version, option_id, currency, cost_amount, margin_pct, sell_amount, margin_confirmed_by, valid_until, created_by, status, sent_at)
               SELECT app_current_tenant(), $1, 1, (SELECT id FROM quote_option WHERE rfq_id = $1 LIMIT 1), 'USD', 1, 10, 2, u.id, '2099-01-01', u.id, 'sent', now() FROM app_user u LIMIT 1`, [id]);
    });
    expect((await detail(id)).quotationSent).toBe(true);
    expect((await call('POST', `/rfqs/${id}/lanes`, sara, truck)).status).toBe(409);
    expect((await call('DELETE', `/rfqs/${id}/lanes/${added.json.laneId}`, sara)).status).toBe(409);
    expect((await call('PATCH', `/rfqs/${id}/lanes/${added.json.laneId}`, sara, { equipment: { trucks: 2 } })).status).toBe(409);
    expect((await call('PATCH', `/rfqs/${id}`, sara, { lane: { equipment: { containerType: '20GP', count: 1 } } })).status).toBe(409);
    expect((await call('POST', `/rfqs/${id}/reviews/${review.id}/reopen`, sara, {})).status).toBe(409);
  });
});

describe('the review API', () => {
  it('lists the review with the partner\'s words; "one lane is enough" records who and when and rebuilds the comparison with the quote incomplete; changing the answer reopens it', async () => {
    const { id, review } = await rfqWithShortQuote();
    expect(review).toMatchObject({ kind: 'price_stops_short', state: 'open', evidence: 'rate to Jebel Ali only', stopsAt: { locode: 'AEJEA' } });
    expect((await call('POST', `/rfqs/${id}/reviews/${review.id}/answer`, sara, { answer: 'maybe' })).status).toBe(400);
    const a = await call('POST', `/rfqs/${id}/reviews/${review.id}/answer`, sara, { answer: 'one_lane_enough', note: 'one truck' });
    expect(a.status).toBe(200);
    expect(a.json.review).toMatchObject({ state: 'answered', answer: 'one_lane_enough', answeredByName: 'Sara Coordinator' });
    expect((await call('POST', `/rfqs/${id}/reviews/${review.id}/answer`, sara, { answer: 'add_lane' })).status).toBe(409);
    const cmp = (await call('GET', `/rfqs/${id}/compare`, sara)).json;
    expect(cmp.options[0].complete).toBe(false);
    expect(cmp.options[0].suggested).toBe(false);
    const back = await call('POST', `/rfqs/${id}/reviews/${review.id}/reopen`, sara, { note: 'door needed' });
    expect(back.status).toBe(200);
    expect(back.json.review.state).toBe('open');
    expect((await detail(id)).reviews[0].state).toBe('open');
  });

  it('"add a lane" answers with the pre-fill and creates nothing', async () => {
    const { id, review } = await rfqWithShortQuote();
    const a = await call('POST', `/rfqs/${id}/reviews/${review.id}/answer`, sara, { answer: 'add_lane' });
    expect(a.json.prefill).toEqual({ from: { locode: 'AEJEA', name: 'Jebel Ali' }, suggestedFromLocode: 'AEJEA' });
    expect((await detail(id)).lanes).toHaveLength(1);
  });

  it('the board: an RFQ with an open review is in To do, marked reviewOpen and counted; answered, it is not', async () => {
    const { id, review } = await rfqWithShortQuote();
    const find = async () => { const b = (await call('GET', '/rfqs?tab=todo', sara)).json; return { row: b.items.find((x: Record<string, any>) => x.id === id), b }; };
    let { row, b } = await find();
    expect(row).toMatchObject({ reviewOpen: true });
    expect(b.banners.reviewsOpen).toBeGreaterThanOrEqual(1);
    const before = b.banners.reviewsOpen as number, todo = b.counts.todo as number;
    await call('POST', `/rfqs/${id}/reviews/${review.id}/answer`, sara, { answer: 'one_lane_enough' });
    ({ row, b } = await find());
    expect(row).toMatchObject({ reviewOpen: false });
    expect(b.banners.reviewsOpen).toBe(before - 1);
    expect(b.counts.todo).toBe(todo);
  });

  it('the paste reader\'s second leg raises one review on creation, never a lane', async () => {
    const id = (await call('POST', '/rfqs', sara, form({ possibleSecondLeg: { evidence: 'by sea to Jebel Ali, then truck to Doha' } }))).json.id as string;
    const d = await detail(id);
    expect(d.lanes).toHaveLength(1);
    expect(d.reviews).toHaveLength(1);
    expect(d.reviews[0]).toMatchObject({ kind: 'customer_named_second_leg', state: 'open', evidence: 'by sea to Jebel Ali, then truck to Doha' });
  });
});
