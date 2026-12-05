import 'reflect-metadata';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptInvite } from '@spot/access';
import { withTenant } from '@spot/db';
import { volumetricDivisor } from '@spot/kernel';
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
  const c = await bootCompany(appDb(), { name: 'Fx API Freight', country: 'QA', ownerEmail: 'owner@fxapi.test' });
  tenant = c.tenantId;
  await acceptInvite(appDb(), c.inviteToken, 'Olivia Owner', PW);
  owner = await signIn('owner@fxapi.test');
  for (const [email, name, key] of [['sara@fxapi.test', 'Sara Coordinator', 'sara'], ['omar@fxapi.test', 'Omar Coordinator', 'omar']] as const) {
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
  customer: { name: 'Fx Trading', email: 'ahmed@fx-trading.test', contactName: 'Ahmed' },
  lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 2 } },
  cargo: { goods: 'Tiles', weightKg: '24000' }, incoterm: 'FOB', source: 'form', ...extra,
});
const sql = <T>(fn: (q: (text: string, p?: unknown[]) => Promise<{ rows: Array<Record<string, any>> }>) => Promise<T>) => withTenant(appDb(), tenant, (tx) => fn((t, p) => tx.query(t, p) as never));

async function rfqWithQuotes(currency = 'USD', amount0 = 900): Promise<{ id: string; options: Array<Record<string, any>> }> {
  const id = (await call('POST', '/rfqs', sara, form())).json.id as string;
  await sql(async (q) => { await q(`UPDATE rfq SET incoterm = NULL, stage = 'sourcing' WHERE id = $1`, [id]); });
  for (const [name, amount] of [['Alpha Lines', amount0]] as const) {
    const p = (await call('POST', '/partners', sara, { name: `${name} ${id.slice(0, 4)}`, emails: [`rates@${name.split(' ')[0]!.toLowerCase()}-${id.slice(0, 4)}.test`] })).json;
    const r = await call('POST', `/rfqs/${id}/sourcing/quotes`, sara, { partnerId: p.id, currency, unit_amount: amount, unit: 'lump_sum', transit_days: 25, valid_until: '2099-01-01', routing: 'direct' });
    expect(r.status).toBe(200);
  }
  const run = await call('POST', `/rfqs/${id}/compare/run`, sara);
  expect(run.status).toBe(200);
  return { id, options: run.json.options };
}


let today = '';   // the company's own day (its time zone), as the API says it
const daysAgo = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
const RATE = { base: 'QAR', quote: 'USD', rate: 0.275, note: 'QCB' };

describe('exchange rates over the API', () => {
  beforeAll(async () => { today = (await call('GET', '/fx', sara)).json.today; });
  it('needs a session; no DELETE or PATCH exists; coordinators and the Owner enter, history is listed with who and when', async () => {
    expect((await call('GET', '/fx')).status).toBe(401);
    expect((await call('POST', '/fx', undefined, { ...RATE, asOf: daysAgo(1) })).status).toBe(401);
    const a = await call('POST', '/fx', sara, { ...RATE, asOf: daysAgo(3) });
    expect(a.status).toBe(201);
    expect(a.json).toMatchObject({ base: 'QAR', quote: 'USD', rate: 0.275, asOf: daysAgo(3), enteredBy: 'Sara Coordinator', note: 'QCB', stale: false });
    expect((await call('POST', '/fx', owner, { ...RATE, rate: 0.2751, asOf: daysAgo(3) })).status).toBe(201);   // a correction: a later entry for the same day
    const list = (await call('GET', '/fx', omar)).json;
    expect(list).toMatchObject({ maxAgeDays: 7, canEdit: true });
    expect(list.latest).toHaveLength(1);
    expect(list.latest[0]).toMatchObject({ rate: 0.2751, enteredBy: 'Olivia Owner' });
    expect(list.history).toHaveLength(2);
    expect(list.history.find((h: { rate: number }) => h.rate === 0.275).replaced).toBe(true);
    expect(list.currencies.map((c: { code: string }) => c.code)).toEqual(expect.arrayContaining(['USD', 'QAR']));
    expect([404, 405]).toContain((await call('DELETE', `/fx/${a.json.id}`, owner)).status);
    expect((await call('PATCH', `/fx/${a.json.id}`, owner, { rate: 1 })).status).toBe(404);
    expect((await call('DELETE', '/fx', owner)).status).toBe(404);
  });
  it('bad input is 400 with a message, and nothing is stored', async () => {
    const before = (await call('GET', '/fx', sara)).json.history.length;
    for (const bad of [{ rate: 0 }, { rate: -2 }, { rate: '3' }, { rate: 2e6 }, { base: 'QAR', quote: 'QAR' }, { quote: 'XXX' }, { quote: 'US' }, { asOf: daysAgo(-1) }, { asOf: '12 Dec' }, { note: 'x'.repeat(201) }, { extra: 1 }]) {
      const r = await call('POST', '/fx', sara, { ...RATE, asOf: daysAgo(1), ...bad });
      expect(r.status, JSON.stringify(bad)).toBe(400);
      expect(r.json.error.message).toBeTruthy();
    }
    expect((await call('GET', '/fx', sara)).json.history).toHaveLength(before);
  });
  it('the limit is a company setting: only the Owner changes it, 1 to 365 days', async () => {
    expect((await call('GET', '/settings', sara)).json.fxMaxAgeDays).toBe(7);
    expect((await call('PATCH', '/settings/policy', sara, { fxMaxAgeDays: 3 })).status).toBe(403);
    expect((await call('PATCH', '/settings/policy', owner, { fxMaxAgeDays: 0 })).status).toBe(400);
    expect((await call('PATCH', '/settings/policy', owner, { fxMaxAgeDays: 400 })).status).toBe(400);
    expect((await call('PATCH', '/settings/policy', owner, { fxMaxAgeDays: 10 })).json.fxMaxAgeDays).toBe(10);
    expect((await call('GET', '/fx', sara)).json.maxAgeDays).toBe(10);
    expect((await call('PATCH', '/settings/policy', owner, { fxMaxAgeDays: 7 })).json.fxMaxAgeDays).toBe(7);
  });
  it('the volumetric divisor: 6000 to start with, 1000..20000, the Owner only, and the loader reads it', async () => {
    expect((await call('GET', '/settings', sara)).json.volumetricDivisor).toBe(6000);
    expect((await call('PATCH', '/settings/policy', sara, { volumetricDivisor: 5000 })).status).toBe(403);
    expect((await call('PATCH', '/settings/policy', owner, { volumetricDivisor: 999 })).status).toBe(400);
    expect((await call('PATCH', '/settings/policy', owner, { volumetricDivisor: 20001 })).status).toBe(400);
    expect((await call('PATCH', '/settings/policy', owner, { volumetricDivisor: 5000 })).json.volumetricDivisor).toBe(5000);
    expect((await call('GET', '/settings', sara)).json.volumetricDivisor).toBe(5000);
    expect(await withTenant(appDb(), tenant, (tx) => volumetricDivisor(tx))).toBe(5000);
    expect((await call('PATCH', '/settings/policy', owner, { volumetricDivisor: 6000 })).json.volumetricDivisor).toBe(6000);
  });
  it('a stale rate: the comparison and the quotation draft carry a non-blocking warning', async () => {
    await call('POST', '/fx', owner, { base: 'EUR', quote: 'USD', rate: 1.1, asOf: daysAgo(12) });
    const { id, options } = await rfqWithQuotes('EUR', 1000);
    expect(options[0]!).toMatchObject({ price: 1100, complete: true, suggested: true });
    const got = (await call('GET', `/rfqs/${id}/compare`, sara)).json;
    const w = got.options[0]!.warnings.find((x: { code: string }) => x.code === 'fx_stale');
    expect(w).toMatchObject({ from: 'compare', params: { pairs: 'EUR>USD', oldest_as_of: daysAgo(12), max_age_days: '7' } });
    expect(w.text).toMatch(/EUR to USD is 12 days old \(limit 7\)/);
    expect(got.options[0]!.components.fx[0]).toMatchObject({ base: 'EUR', quote: 'USD', rate: 1.1, entered_by: 'Olivia Owner', stale: true });
    expect((await call('POST', `/rfqs/${id}/compare/choose`, sara, { coverage: { answer: 'yes' }, optionId: options[0]!.id })).status).toBe(200);
    const q = (await call('GET', `/rfqs/${id}/quotation`, sara)).json;
    expect(q.fxWarnings).toHaveLength(1);
    expect(q.fxWarnings[0]).toMatchObject({ code: 'fx_stale', params: { pairs: 'EUR>USD' } });
  });
  it('a fresh rate gives no warning; no rate is not ranked', async () => {
    await call('POST', '/fx', sara, { base: 'GBP', quote: 'USD', rate: 1.3, asOf: daysAgo(7) });   // exactly the limit: fine
    const fresh = await rfqWithQuotes('GBP', 1000);
    expect(fresh.options[0]!).toMatchObject({ price: 1300, rank: 1 });
    expect(fresh.options[0]!.warnings.some((x: { code: string }) => x.code === 'fx_stale')).toBe(false);
    expect((await call('POST', `/rfqs/${fresh.id}/compare/choose`, sara, { coverage: { answer: 'yes' }, optionId: fresh.options[0]!.id })).status).toBe(200);
    expect((await call('GET', `/rfqs/${fresh.id}/quotation`, sara)).json.fxWarnings).toEqual([]);
    const none = await rfqWithQuotes('JPY', 1000);
    expect(none.options[0]!).toMatchObject({ price: null, rank: null, complete: false });
    expect(none.options[0]!.incompleteReasons[0]).toMatchObject({ code: 'no_rate' });
  });
});
