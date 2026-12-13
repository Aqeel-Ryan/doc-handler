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
  const c = await bootCompany(appDb(), { name: 'Compare API Freight', country: 'QA', ownerEmail: 'owner@compare.test' });
  tenant = c.tenantId;
  await acceptInvite(appDb(), c.inviteToken, 'Olivia Owner', PW);
  owner = await signIn('owner@compare.test');
  for (const [email, name, key] of [['sara@compare.test', 'Sara Coordinator', 'sara'], ['omar@compare.test', 'Omar Coordinator', 'omar']] as const) {
    const inv = await inviteVia(appDb(), tenant, email, 'coordinator');
    await acceptInvite(appDb(), inv.token, name, PW);
    if (key === 'sara') sara = await signIn(email); else omar = await signIn(email);
  }
});
afterAll(async () => {
  server?.close();
  // the lanes and the starter aliases point at the shared places: they go first, then the places
  await withTenant(appDb(), tenant, async (tx) => { await tx.query(`DELETE FROM lane_review`); await tx.query(`DELETE FROM partner_route`); await tx.query(`DELETE FROM rfq_lane`); await tx.query(`DELETE FROM company_port_alias`); }).catch(() => undefined);
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code IN ('CNSHA','QAHMD','QADOH','KWDOH')`).catch(() => undefined);
  await closeDbs();
});


const form = (extra: Record<string, unknown> = {}) => ({
  customer: { name: 'Compare Trading', email: 'ahmed@compare-trading.test', contactName: 'Ahmed' },
  lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 2 } },
  cargo: { goods: 'Tiles', weightKg: '24000' }, incoterm: 'FOB', source: 'form', ...extra,
});
const sql = <T>(fn: (q: (text: string, p?: unknown[]) => Promise<{ rows: Array<Record<string, any>> }>) => Promise<T>) => withTenant(appDb(), tenant, (tx) => fn((t, p) => tx.query(t, p) as never));

async function rfqWithQuotes(): Promise<{ id: string; options: Array<Record<string, any>> }> {
  const id = (await call('POST', '/rfqs', sara, form())).json.id as string;
  await sql(async (q) => { await q(`UPDATE rfq SET incoterm = NULL, stage = 'sourcing' WHERE id = $1`, [id]); });
  for (const [name, amount] of [['Alpha Lines', 900], ['Beta Lines', 1100]] as const) {
    const p = (await call('POST', '/partners', sara, { name: `${name} ${id.slice(0, 4)}`, emails: [`rates@${name.split(' ')[0]!.toLowerCase()}-${id.slice(0, 4)}.test`] })).json;
    const r = await call('POST', `/rfqs/${id}/sourcing/quotes`, sara, { partnerId: p.id, currency: 'USD', unit_amount: amount, unit: 'lump_sum', transit_days: 25, valid_until: '2099-01-01', routing: 'direct' });
    expect(r.status).toBe(200);
  }
  const run = await call('POST', `/rfqs/${id}/compare/run`, sara);
  expect(run.status).toBe(200);
  return { id, options: run.json.options };
}

/**
 * THE CHECKS INVENTORY, strict (docs/records/CHECKS-INVENTORY.md): each check has its OWN test, found by the exact id in its title ("[check:<id>]"). Each test tries the action WITHOUT satisfying the check and expects
 * that check's own refusal. apps/api/test/checks-inventory.unit.test.ts walks the list and fails when a check has no such test.
 */
describe('the checks before partners are asked and before a price is chosen', () => {
  const blankRfq = async () => (await call('POST', '/rfqs', sara, { customer: { name: `Check Co ${Math.random().toString(36).slice(2, 6)}`, email: `c${Math.random().toString(36).slice(2, 6)}@check.test` }, lane: { mode: 'FCL' } })).json.id as string;
  const refusedStart = async (id: string) => { const r = await call('POST', `/rfqs/${id}/sourcing/start`, sara, {}); expect(r.status, JSON.stringify(r.json)).toBe(409); expect(r.json.error.code).toBe('not_ready'); return (r.json.error.params.missing as Array<{ field: string }>).map((m) => m.field); };
  it('[check:lane_places_equipment] partners are not asked until both places are confirmed and the equipment is known: 409 not_ready names origin and destination', async () => {
    expect(await refusedStart(await blankRfq())).toEqual(expect.arrayContaining(['origin', 'destination']));
  });
  it('[check:duplicate_hold] partners are not asked while a possible duplicate holds the RFQ: 409 not_ready names the duplicate', async () => {
    const first = (await call('POST', '/rfqs', sara, form({ customer: { name: 'Dup Co A', email: 'a@dup.test', contactName: 'A' } }))).json.id as string;
    const id = (await call('POST', '/rfqs', sara, form({ customer: { name: 'Dup Co B', email: 'b@dup.test', contactName: 'B' } }))).json.id as string;
    await sql(async (q) => { await q(`UPDATE rfq SET possible_duplicate_of = $2, hold_released_at = NULL WHERE id = $1`, [id, first]); });
    expect(await refusedStart(id)).toContain('duplicate');
  });
  it('[check:image_read_confirmed] partners are not asked while fields read from an image are unconfirmed: 409 not_ready names image_unconfirmed', async () => {
    const id = (await call('POST', '/rfqs', sara, form({ customer: { name: 'Img Co', email: 'i@img.test', contactName: 'I' } }))).json.id as string;
    await sql(async (q) => { await q(`UPDATE rfq SET image_read_fields = '{"goods":{"attachmentId":"scan.png","filename":"scan.png","evidence":"Tiles"}}'::jsonb, image_confirmed_at = NULL WHERE id = $1`, [id]); });
    expect(await refusedStart(id)).toContain('image_unconfirmed');
  });
  it('[check:partner_image_figures_confirmed] a price read from a partner\'s image cannot be chosen until a person confirms the figures: the option is not eligible and choosing it is refused', async () => {
    const id = (await call('POST', '/rfqs', sara, form({ customer: { name: 'Fig Co', email: 'f@fig.test', contactName: 'F' } }))).json.id as string;
    await sql(async (q) => { await q(`UPDATE rfq SET incoterm = NULL, stage = 'sourcing' WHERE id = $1`, [id]); });
    const p = (await call('POST', '/partners', sara, { name: `Img Lines ${id.slice(0, 4)}`, emails: [`rates@img-${id.slice(0, 4)}.test`] })).json;
    await sql(async (q) => { await q(`INSERT INTO partner_quote (tenant_id, rfq_id, partner_id, currency, unit_amount, unit, transit_days, valid_until, routing, source, confidence, read_from_image, image_files) VALUES (app_current_tenant(), $1, $2, 'USD', 900, 'lump_sum', 25, '2099-01-01', 'direct', 'read', 'unsure', true, '[]')`, [id, p.id]); });
    const run = await call('POST', `/rfqs/${id}/compare/run`, sara);
    expect(run.status, JSON.stringify(run.json)).toBe(200);
    const opt = run.json.options[0] as { id: string; eligible: boolean };
    expect(opt.eligible).toBe(false);
    const ch = await call('POST', `/rfqs/${id}/compare/choose`, sara, { coverage: { answer: 'yes' }, optionId: opt.id });
    expect(ch.status, JSON.stringify(ch.json)).toBeGreaterThanOrEqual(409);
    expect(JSON.stringify(ch.json.error)).toMatch(/image/i);
  });
});

describe('comparing prices over the API', () => {
  it('run builds the options; get returns them with their stored reasons; choose sets the option and the margin shows as a suggestion only', async () => {
    const { id, options } = await rfqWithQuotes();
    expect(options).toHaveLength(2);
    expect(options.filter((o) => o.suggested)).toHaveLength(1);
    expect(options[0]!).toMatchObject({ complete: true, eligible: true, suggested: true, price: 900, currency: 'USD', routing: 'direct' });
    expect(options[1]!).toMatchObject({ suggested: false, notSuggestedReason: 'Dearer by USD 200.00.' });
    const got = (await call('GET', `/rfqs/${id}/compare`, sara)).json;
    expect(got.options).toHaveLength(2);
    expect(got.chosenOptionId).toBeNull();
    // MARSA supplies no markup figure (decision 19): a new company has none, so nothing is suggested (null, never 12) until the Owner SETS a default
    expect((await call('GET', `/rfqs/${id}/margin`, sara)).json).toMatchObject({ cost: null, suggestion: { pct: null, source: 'none', defaultPct: null }, price: null, result: null });
    expect((await call('GET', '/margin-rules', sara)).json).toMatchObject({ defaultPct: null, defaultExample: null });
    expect((await call('PATCH', '/settings/policy', owner, { defaultMarginPct: 12 })).json.defaultMarginPct).toBe(12);
    expect((await call('GET', `/rfqs/${id}/margin`, sara)).json).toMatchObject({ cost: null, suggestion: { pct: 12, source: 'company_default' } });
    const ch = await call('POST', `/rfqs/${id}/compare/choose`, sara, { coverage: { answer: 'yes' }, optionId: options[1]!.id });
    expect(ch.status).toBe(200);
    expect(ch.json.chosen).toMatchObject({ price: 1100, changed: true });
    expect(ch.json.comparison.chosenOptionId).toBe(options[1]!.id);
    const m = (await call('GET', `/rfqs/${id}/margin`, sara)).json;
    expect(m).toMatchObject({ cost: { amount: 1100, currency: 'USD' }, price: 1232, suggestion: { pct: 12 }, below: false });
    expect(JSON.stringify(m)).not.toMatch(/confirm/i);
  });
  it('an incomplete option is refused with its stored reason (422); a sent quotation closes the choice (409); bad ids are 404/400', async () => {
    const { id } = await rfqWithQuotes();
    await sql(async (q) => { await q(`UPDATE rfq SET incoterm = 'FOB', customer_role = 'buyer' WHERE id = $1`, [id]); });
    const again = (await call('POST', `/rfqs/${id}/compare/run`, sara)).json;
    const incomplete = again.options.find((o: { complete: boolean }) => !o.complete) as { id: string; incompleteReasons: unknown[] };
    const refused = await call('POST', `/rfqs/${id}/compare/choose`, sara, { coverage: { answer: 'yes' }, optionId: incomplete.id });
    expect(refused.status).toBe(422);
    expect(refused.json.error.message).toMatch(/incomplete.*acknowledge.*destination charges are not priced/is);
    expect(refused.json.error.params.unpriced).toEqual([{ component: 'destination', codes: ['part_missing'], text: 'Destination charges are not priced' }]);
    expect(incomplete.incompleteReasons[0]).toMatchObject({ code: 'part_missing', component: 'destination' });
    // the sentence is written at display time in the request's language, from the code and params
    const en = (await call('GET', `/rfqs/${id}/compare`, sara)).json.options.find((o: { id: string }) => o.id === incomplete.id).incompleteReasons[0];
    expect(en).toMatchObject({ code: 'part_missing', component: 'destination' });
    expect(en.text).toMatch(/^Nobody priced the destination charges, and under FOB it is ours to pay\./);
    const ar = (await call('GET', `/rfqs/${id}/compare`, { ...sara, cookie: `${sara.cookie}; lang=ar` })).json.options.find((o: { id: string }) => o.id === incomplete.id).incompleteReasons[0];
    expect(ar).toMatchObject({ code: 'part_missing', component: 'destination', params: en.params });
    expect(ar.text).toMatch(/^لم يسعّر أحد رسوم الوجهة/);
    expect((await call('POST', `/rfqs/${id}/compare/choose`, sara, { coverage: { answer: 'yes' }, optionId: 'nope' })).status).toBe(400);
    expect((await call('GET', `/rfqs/not-an-id/compare`, sara)).status).toBe(404);
    await sql(async (q) => { await q(`UPDATE rfq SET incoterm = NULL WHERE id = $1`, [id]); });
    const good = (await call('POST', `/rfqs/${id}/compare/run`, sara)).json.options[0] as { id: string };
    expect((await call('POST', `/rfqs/${id}/compare/choose`, sara, { coverage: { answer: 'yes' }, optionId: good.id })).status).toBe(200);
    await sql(async (q) => { await q(`INSERT INTO customer_quote (tenant_id, rfq_id, version, option_id, currency, cost_amount, margin_pct, sell_amount, margin_confirmed_by, valid_until, status, created_by, sent_at)
      VALUES (app_current_tenant(), $1, 1, $2, 'USD', 900, 12, 1008, $3, '2099-01-01', 'sent', $3, now())`, [id, good.id, sara.id]); });
    expect((await call('POST', `/rfqs/${id}/compare/choose`, sara, { coverage: { answer: 'yes' }, optionId: good.id })).status).toBe(409);
    expect((await call('POST', `/rfqs/${id}/compare/run`, sara)).status).toBe(409);
  });
  it('[check:incomplete_acknowledged] an incomplete option: choosing needs the acknowledgement (422 with the list), then works; an ineligible one never does; the quotation preview carries the markup numbers', async () => {
    const { id } = await rfqWithQuotes();
    await sql(async (q) => { await q(`UPDATE rfq SET incoterm = 'FOB', customer_role = 'buyer' WHERE id = $1`, [id]); });
    const run = (await call('POST', `/rfqs/${id}/compare/run`, sara)).json;
    const inc = run.options.find((o: { complete: boolean }) => !o.complete) as { id: string; choosable: boolean; unpriced: Array<{ component: string }>; suggested: boolean };
    expect(inc).toMatchObject({ choosable: true, suggested: false, unpriced: [{ component: 'destination' }] });
    const no = await call('POST', `/rfqs/${id}/compare/choose`, sara, { coverage: { answer: 'yes' }, optionId: inc.id });
    expect(no.status).toBe(422);
    expect(no.json.error.params).toMatchObject({ missing: ['destination'] });
    expect((await call('POST', `/rfqs/${id}/compare/choose`, sara, { coverage: { answer: 'yes' }, optionId: inc.id, acknowledgedReasons: ['origin'] })).status).toBe(422);
    const yes = await call('POST', `/rfqs/${id}/compare/choose`, sara, { coverage: { answer: 'yes' }, optionId: inc.id, acknowledgedReasons: ['destination'] });
    expect(yes.status).toBe(200);
    expect(yes.json.chosen).toMatchObject({ acknowledged: ['destination'] });
    expect(yes.json.comparison.acknowledgement).toMatchObject({ by: `user:${sara.id}`, components: ['destination'] });
    const q = (await call('GET', `/rfqs/${id}/quotation`, sara)).json;
    expect(q.chosen).toMatchObject({ usable: true, unpriced: [{ component: 'destination' }] });
    expect(q.margin.result).toMatchObject({ cost: expect.any(Number), markupPct: 12 });
    // an ineligible option is refused whatever is sent
    await sql(async (qq) => { await qq(`UPDATE quote_option SET eligible = false, ineligible_reason = 'It arrives late.' WHERE id = $1`, [inc.id]); });
    const bad = await call('POST', `/rfqs/${id}/compare/choose`, sara, { coverage: { answer: 'yes' }, optionId: inc.id, acknowledgedReasons: ['destination', 'part_missing'] });
    expect(bad.status).toBe(422);
    expect(bad.json.error.message).toMatch(/not eligible/);
  });
  it('the markup preview is the one definition: 12% on 1,000 is sell 1,120.00, profit 120.00, margin 10.71%; bad input is 400', async () => {
    const r = await call('GET', '/margin-rules/preview?cost=1000&pct=12', sara);
    expect(r.json).toEqual({ cost: 1000, markupPct: 12, sell: 1120, profit: 120, marginOfSellPct: 10.71 });
    for (const q of ['cost=0&pct=12', 'cost=1000&pct=100', 'cost=abc&pct=1', 'cost=1000', 'pct=5']) expect((await call('GET', `/margin-rules/preview?${q}`, sara)).status).toBe(400);
    const rules = (await call('GET', '/margin-rules', sara)).json;
    expect(rules).toMatchObject({ defaultPct: 12, exampleCost: 1000, defaultExample: { sell: 1120, profit: 120, marginOfSellPct: 10.71 } });
    // the Owner can clear the default (null) and set it again; a coordinator cannot; 100 and text are refused
    expect((await call('PATCH', '/settings/policy', sara, { defaultMarginPct: null })).status).toBe(403);
    expect((await call('PATCH', '/settings/policy', owner, { defaultMarginPct: 100 })).status).toBe(400);
    expect((await call('PATCH', '/settings/policy', owner, { defaultMarginPct: 'x' })).status).toBe(400);
    const cleared = await call('PATCH', '/settings/policy', owner, { defaultMarginPct: null });
    expect(cleared.status).toBe(200); expect(cleared.json.defaultMarginPct).toBeNull();
    expect((await call('GET', '/margin-rules', sara)).json).toMatchObject({ defaultPct: null, defaultExample: null });
    expect((await call('PATCH', '/settings/policy', owner, { defaultMarginPct: 12 })).json.defaultMarginPct).toBe(12);
  });
  it('a hand-entered quote with covers and charge lines: complete when they cover the Incoterm; the sourcing view says what it covers and whether Close is offered', async () => {
    const id = (await call('POST', '/rfqs', sara, form())).json.id as string;
    await sql(async (q) => { await q(`UPDATE rfq SET incoterm = 'FOB', customer_role = 'buyer', stage = 'sourcing' WHERE id = $1`, [id]); });
    expect((await call('GET', `/rfqs/${id}/sourcing`, sara)).json.canClose).toBe(false);      // no price yet, deadline not passed
    const p = (await call('POST', '/partners', sara, { name: `Phone ${id.slice(0, 4)}`, emails: [`rates@phone-${id.slice(0, 4)}.test`] })).json;
    const body = { partnerId: p.id, currency: 'USD', unit_amount: 1000, unit: 'lump_sum', valid_until: '2099-01-01', routing: 'direct' };
    expect((await call('POST', `/rfqs/${id}/sourcing/quotes`, sara, { ...body, covers: { origin: false, freight: false, destination: false } })).status).toBe(400);
    const made = await call('POST', `/rfqs/${id}/sourcing/quotes`, sara, body);
    expect(made.status).toBe(200);
    expect((await call('GET', `/rfqs/${id}/sourcing`, sara)).json.canClose).toBe(true);
    const view = (await call('GET', `/rfqs/${id}/sourcing`, sara)).json.quotes[0];
    expect(view.covers).toEqual({ origin: false, freight: true, destination: false });
    expect((await call('POST', `/rfqs/${id}/compare/run`, sara)).json.options[0]).toMatchObject({ complete: false });
    const fixed = await call('PATCH', `/rfqs/${id}/sourcing/quotes/${made.json.quoteId}`, sara, { covers: { origin: false, freight: true, destination: false }, hand_charges: [{ section: 'destination', label: 'THC', amount: 200, currency: 'USD', basis: 'flat' }] });
    expect(fixed.status).toBe(200);
    expect(fixed.json.changed).toEqual(expect.arrayContaining(['charges']));
    expect((await call('GET', `/rfqs/${id}/sourcing`, sara)).json.quotes[0].charges).toEqual([expect.objectContaining({ section: 'destination', label: 'THC', amount: 200, hand: true })]);
    const again = (await call('POST', `/rfqs/${id}/compare/run`, sara)).json.options[0];
    expect(again).toMatchObject({ complete: true, price: 1200 });
    expect((await call('PATCH', `/rfqs/${id}/sourcing/quotes/${made.json.quoteId}`, sara, { hand_charges: [{ section: 'moon', label: 'x', amount: 1, currency: 'USD' }] })).status).toBe(400);
    // after the deadline has passed with no quote in, Close is offered too
    const id2 = (await call('POST', '/rfqs', sara, form())).json.id as string;
    await sql(async (q) => { await q(`UPDATE rfq SET stage = 'sourcing', rfq_deadline = now() - interval '1 hour' WHERE id = $1`, [id2]); });
    expect((await call('GET', `/rfqs/${id2}/sourcing`, sara)).json.canClose).toBe(true);
    await sql(async (q) => { await q(`UPDATE rfq SET rfq_deadline = now() + interval '3 hours' WHERE id = $1`, [id2]); });
    expect((await call('GET', `/rfqs/${id2}/sourcing`, sara)).json.canClose).toBe(false);
  });
  it('an RFQ another coordinator may not see is a 404; one they may see but not change is a 403; the Owner may; signed out is 401', async () => {
    const { id } = await rfqWithQuotes();
    expect((await call('GET', `/rfqs/${id}/compare`, omar)).status).toBe(404);
    expect((await call('POST', `/rfqs/${id}/compare/run`, omar)).status).toBe(404);
    expect((await call('GET', `/rfqs/${id}/margin`, omar)).status).toBe(404);
    expect((await call('GET', `/rfqs/${id}/compare`)).status).toBe(401);
    await sql(async (q) => { await q(`UPDATE rfq SET passed_from_id = $2 WHERE id = $1`, [id, omar.id]); });   // Omar once held it: read only
    expect((await call('GET', `/rfqs/${id}/compare`, omar)).status).toBe(200);
    expect((await call('POST', `/rfqs/${id}/compare/run`, omar)).status).toBe(403);
    expect((await call('POST', `/rfqs/${id}/compare/choose`, omar, { coverage: { answer: 'yes' }, optionId: '00000000-0000-4000-8000-000000000000' })).status).toBe(403);
    expect((await call('POST', `/rfqs/${id}/compare/run`, owner)).status).toBe(404);   // the Owner (here also a coordinator) has no hold on Sara's RFQ either
    expect((await call('POST', `/rfqs/${id}/compare/run`, sara)).status).toBe(200);
    await sql(async (q) => { await q(`UPDATE rfq SET passed_from_id = NULL WHERE id = $1`, [id]); });
  });
});

describe('the coverage question over the API', () => {
  const choose = (id: string, who: { cookie: string; csrf: string } | undefined, body: unknown) => call('POST', `/rfqs/${id}/compare/choose`, who, body);

  it('[check:coverage_confirmed] GET compare says per option whether the question is needed; choosing without an answer is 422 coverage_question with the destination and quote ids', async () => {
    const { id, options } = await rfqWithQuotes();   // the typed quotes do not say where their rate stops
    const got = (await call('GET', `/rfqs/${id}/compare`, sara)).json;
    expect(got.openReviews).toEqual([]);
    for (const o of got.options) expect(o.coverageQuestion).toMatchObject({ needed: true, destination: expect.stringMatching(/hamad/i) });
    const r = await choose(id, sara, { optionId: options[0]!.id });
    expect(r.status).toBe(422);
    expect(r.json.error).toMatchObject({ code: 'coverage_question', params: { destination: expect.stringMatching(/hamad/i), quoteIds: options[0]!.partnerQuoteIds } });
    expect((await call('GET', `/rfqs/${id}/compare`, sara)).json.chosenOptionId).toBeNull();
  });

  it('Yes chooses and is recorded once (not asked again); a malformed answer is 400', async () => {
    const { id, options } = await rfqWithQuotes();
    expect((await choose(id, sara, { optionId: options[0]!.id, coverage: { answer: 'maybe' } })).status).toBe(400);
    expect((await choose(id, sara, { optionId: options[0]!.id, coverage: { answer: 'no' } })).status).toBe(400);
    const yes = await choose(id, sara, { optionId: options[0]!.id, coverage: { answer: 'yes' } });
    expect(yes.status).toBe(200);
    expect(yes.json.chosen.coverage).toMatchObject({ answer: 'yes', by: `user:${sara.id}` });
    const q = (await call('GET', `/rfqs/${id}/compare`, sara)).json.options.find((o: { id: string }) => o.id === options[0]!.id);
    expect(q.coverageQuestion.needed).toBe(false);
    expect((await choose(id, sara, { optionId: options[0]!.id })).status).toBe(200);
    expect((await call('GET', `/rfqs/${id}/compare`, sara)).json.options.find((o: { id: string }) => o.id === options[1]!.id).coverageQuestion.needed).toBe(true);   // asked per option
  });

  it('No resolves the typed place, chooses, and shows one open review; a place that is not one place is 422 place_unresolved with suggestions', async () => {
    const { id, options } = await rfqWithQuotes();
    const bad = await choose(id, sara, { optionId: options[0]!.id, coverage: { answer: 'no', place: 'Zzyzx nowhere' } });
    expect(bad.status).toBe(422);
    expect(bad.json.error).toMatchObject({ code: 'place_unresolved', message: 'Pick the place from the list.' });
    expect(Array.isArray(bad.json.error.params.suggestions)).toBe(true);
    expect((await call('GET', `/rfqs/${id}/compare`, sara)).json.openReviews).toEqual([]);
    const no = await choose(id, sara, { optionId: options[0]!.id, coverage: { answer: 'no', place: 'Shanghai' } });
    expect(no.status).toBe(200);
    expect(no.json.chosen.coverage).toMatchObject({ answer: 'no', place_locode: 'CNSHA' });
    // round 4.0: the No makes the option incomplete at once and the comparison is marked again: the choice is the same quotes' option of the new comparison
    const again = (no.json.comparison.options as Array<{ id: string; partnerQuoteIds: string[]; complete: boolean; suggested: boolean }>).find((o) => o.id === no.json.comparison.chosenOptionId)!;
    expect(again).toMatchObject({ partnerQuoteIds: options[0]!.partnerQuoteIds, complete: false, suggested: false });
    expect(no.json.comparison.openReviews).toMatchObject([{ kind: 'price_stops_short', place: 'CNSHA', state: 'open', evidence: expect.stringMatching(/does not cover delivery to/) }]);
    expect((await call('GET', `/rfqs/${id}/compare`, sara)).json.openReviews).toHaveLength(1);
  });

  it('a STATED coverage is confirmed too: the question carries the reading, the partner\'s sentence and the pre-answer (a stop-short pre-answers No with its place); the recorded answer is the person\'s, an override is flagged', async () => {
    const { id } = await rfqWithQuotes();
    await sql(async (q) => {
      await q(`UPDATE partner_quote SET coverage = '{"from":"port","to":"port","covers_to":null,"text":"port to port"}'::jsonb, evidence = '{"coverage":"Rates are port to port."}'::jsonb WHERE rfq_id = $1 AND unit_amount = 900`, [id]);
      await q(`UPDATE partner_quote SET coverage = '{"from":"port","to":"port","covers_to":"Jebel Ali","text":"up to Jebel Ali only","limited":true}'::jsonb, evidence = '{"coverage":"Valid up to Jebel Ali only."}'::jsonb WHERE rfq_id = $1 AND unit_amount = 1100`, [id]);
    });
    expect((await call('POST', `/rfqs/${id}/compare/run`, sara)).status).toBe(200);
    const got = (await call('GET', `/rfqs/${id}/compare`, sara)).json.options as Array<Record<string, any>>;
    const reaching = got.find((o) => o.price === 900)!, short = got.find((o) => o.price === 1100)!;
    expect(reaching.coverageQuestion).toMatchObject({ needed: true, questions: [{ sentence: 'Rates are port to port.', preAnswer: null, prePlace: '', read: { to: 'port' }, destination: expect.stringMatching(/hamad/i) }] });
    expect(short.coverageQuestion).toMatchObject({ needed: true, questions: [{ sentence: 'Valid up to Jebel Ali only.', preAnswer: 'no', prePlace: 'Jebel Ali' }] });
    const r = await choose(id, sara, { optionId: reaching.id });
    expect(r.status).toBe(422);
    expect(r.json.error.params.questions).toMatchObject([{ quoteId: reaching.partnerQuoteIds[0], preAnswer: null, sentence: 'Rates are port to port.' }]);
    const ok = await choose(id, sara, { optionId: reaching.id, coverage: { answer: 'no', place: 'Shanghai' } });
    expect(ok.status).toBe(200);
    expect(ok.json.chosen.coverage.flags ?? []).toEqual([]);   // nothing was suggested, so nothing was overridden
    expect(ok.json.chosen.coverage).toMatchObject({ answer: 'no', preAnswer: null, read: { to: 'port' } });
  });

  it('an RFQ the person may not see is 404; one they may see but not change is 403', async () => {
    const { id, options } = await rfqWithQuotes();
    expect((await choose(id, omar, { optionId: options[0]!.id, coverage: { answer: 'yes' } })).status).toBe(404);
    await sql(async (q) => { await q(`UPDATE rfq SET passed_from_id = $2 WHERE id = $1`, [id, omar.id]); });
    expect((await choose(id, omar, { optionId: options[0]!.id, coverage: { answer: 'yes' } })).status).toBe(403);
    await sql(async (q) => { await q(`UPDATE rfq SET passed_from_id = NULL WHERE id = $1`, [id]); });
  });
});

describe('two lanes over the API', () => {
  it('options carry their legs; the notes and warnings are written in the reader’s language; one answer for each quote that does not say where its rate stops', async () => {
    const id = (await call('POST', '/rfqs', sara, form())).json.id as string;
    const lanes = await sql(async (q) => {
      await q(`UPDATE rfq SET incoterm = NULL, stage = 'sourcing' WHERE id = $1`, [id]);
      await q(`INSERT INTO rfq_lane (tenant_id, rfq_id, seq, mode, origin_locode, origin_text, dest_locode, dest_text, equipment) VALUES (app_current_tenant(), $1, 2, 'FTL', 'QAHMD', 'Hamad', 'QADOH', 'Doha', '{"trucks":1}')`, [id]);
      return (await q(`SELECT id FROM rfq_lane WHERE rfq_id = $1 ORDER BY seq`, [id])).rows.map((r) => r.id as string);
    });
    const mk = async (name: string, laneIds: string[] | null, total: number, needsLane = false) => {
      const p = (await call('POST', '/partners', sara, { name: `${name} ${id.slice(0, 4)}`, emails: [`rates@${name.split(' ')[0]!.toLowerCase()}-${id.slice(0, 4)}.test`] })).json;
      await sql((q) => q(`INSERT INTO partner_quote (tenant_id, rfq_id, lane_id, lane_ids, needs_lane, partner_id, currency, unit_amount, unit, total_amount, transit_days, valid_until, routing, status, source, confidence)
        VALUES (app_current_tenant(), $1, $2, $3, $4, $5, 'USD', $6, 'lump_sum', $6, 10, '2099-01-01', 'direct', 'received', 'read', 'likely')`, [id, laneIds?.[0] ?? null, laneIds, needsLane, p.id, total]));
    };
    await mk('Han River', [lanes[0]!], 1200); await mk('Gulf Haulage', [lanes[1]!], 400); await mk('Global Through', lanes, 1900); await mk('Unsorted Agent', null, 700, true);
    const run = await call('POST', `/rfqs/${id}/compare/run`, sara);
    expect(run.status).toBe(200);
    expect(run.json.options).toHaveLength(2);
    expect(run.json.notes).toEqual([expect.objectContaining({ code: 'waiting_lane', params: { n: '1' } })]);
    const en = (await call('GET', `/rfqs/${id}/compare`, sara)).json;
    expect(en.lanes).toHaveLength(2);
    const pair = en.options.find((o: Record<string, any>) => !o.through)!, thru = en.options.find((o: Record<string, any>) => o.through)!;
    expect(pair).toMatchObject({ price: 1600, suggested: true, transitDays: 20 });
    expect(pair.legs.map((l: Record<string, any>) => [l.lanes, l.price])).toEqual([[[1], 1200], [[2], 400]]);
    expect(thru).toMatchObject({ price: 1900, suggested: false });
    expect(en.notes[0].text).toBe('1 quote waits for a lane assignment.');
    expect(pair.warnings.find((w: Record<string, any>) => w.code === 'transfer_not_included').text).toBe('Transfer time between lanes is not included.');
    const ar = (await call('GET', `/rfqs/${id}/compare`, { cookie: `${sara.cookie}; lang=ar`, csrf: sara.csrf })).json;
    expect(ar.notes[0].text).toContain('بانتظار تحديد المسار');
    expect(ar.options.find((o: Record<string, any>) => !o.through).warnings.find((w: Record<string, any>) => w.code === 'transfer_not_included').text).toBe('مدة الانتقال بين المسارين غير مشمولة.');
    // the quotes do not say where their rate stops: one question for each quote of the pair, each about the destination of its own lane
    expect(pair.coverageQuestion.questions.map((x: Record<string, any>) => x.destination)).toEqual([expect.stringMatching(/hamad/i), 'Doha']);
    const first = await call('POST', `/rfqs/${id}/compare/choose`, sara, { optionId: pair.id });
    expect(first.status).toBe(422);
    expect(first.json.error).toMatchObject({ code: 'coverage_question', params: { questions: [expect.objectContaining({ destination: expect.stringMatching(/hamad/i) }), expect.objectContaining({ destination: 'Doha' })] } });
    expect((await call('POST', `/rfqs/${id}/compare/choose`, sara, { optionId: pair.id, coverage: { answer: 'yes' } })).status).toBe(422);   // one answer is not enough for two questions
    expect((await call('POST', `/rfqs/${id}/compare/choose`, sara, { optionId: pair.id, coverage: [{ answer: 'yes' }, { answer: 'yes' }] })).status).toBe(200);
    expect((await call('GET', `/rfqs/${id}/compare`, sara)).json.chosenOptionId).toBe(pair.id);
  });
});

describe('margin rules over the API', () => {
  it('coordinators read, only the Owner writes', async () => {
    expect((await call('POST', '/margin-rules', sara, { marginPct: 9 })).status).toBe(403);
    expect((await call('PATCH', '/margin-rules/00000000-0000-4000-8000-000000000000', omar, { marginPct: 9 })).status).toBe(403);
    expect((await call('DELETE', '/margin-rules/00000000-0000-4000-8000-000000000000', sara)).status).toBe(403);
    expect((await call('PUT', '/margin-rules/order', sara, { ids: [] })).status).toBe(403);
    const a = await call('POST', '/margin-rules', owner, { mode: 'FCL', originCountry: 'CN', marginPct: 8.5, note: 'China' });
    expect(a.status).toBe(201);
    const b = await call('POST', '/margin-rules', owner, { marginPct: 15 });
    const list = await call('GET', '/margin-rules', sara);
    expect(list.status).toBe(200);
    expect(list.json).toMatchObject({ defaultPct: 12, canEdit: false });
    expect(list.json.items.map((r: { marginPct: number }) => r.marginPct)).toEqual([8.5, 15]);
    expect((await call('GET', '/margin-rules', owner)).json.canEdit).toBe(true);
    expect((await call('PATCH', `/margin-rules/${a.json.id}`, owner, { enabled: false })).json.enabled).toBe(false);
    expect((await call('PUT', '/margin-rules/order', owner, { ids: [b.json.id, a.json.id] })).json.items[0].id).toBe(b.json.id);
    expect((await call('POST', '/margin-rules', owner, { marginPct: 100 })).status).toBe(400);
    expect((await call('DELETE', `/margin-rules/${a.json.id}`, owner)).status).toBe(200);
    expect((await call('DELETE', `/margin-rules/${a.json.id}`, owner)).status).toBe(404);
    expect((await call('GET', '/margin-rules')).status).toBe(401);
  });
  it('the stored minimum margin is retired (decision 77): it is still saved by the old route, but the preview shows no minimum and never warns', async () => {
    expect((await call('PATCH', '/settings/policy', sara, { minMarginPct: { FCL: 10 } })).status).toBe(403);
    const s = await call('PATCH', '/settings/policy', owner, { minMarginPct: { FCL: 10, AIR: null } });
    expect(s.status).toBe(200);
    expect(s.json.minMarginPct).toEqual({ FCL: 10, AIR: null });
    expect((await call('PATCH', '/settings/policy', owner, { minMarginPct: { SEA: 3 } })).status).toBe(400);
    const { id } = await rfqWithQuotes();
    expect((await call('GET', `/rfqs/${id}/margin`, sara)).json).toMatchObject({ minimum: null, below: false });
  });
});
