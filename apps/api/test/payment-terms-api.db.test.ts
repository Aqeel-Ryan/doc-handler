// Payment terms through the API: OPTIONAL, off by default. Off: no field, no requirement, nothing on the mail. On: a quotation can still go with none; the days are held to the standard
// list and to what the customer may have; the credit limit only warns. The coordinator writes no customer terms and no settings.
const hadFake = process.env.E2E_FAKE_SEND;
process.env.E2E_FAKE_SEND = '1';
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
let owner: Who, sara: Who;
const PW = 'correct-horse-battery';
const RUN = Math.random().toString(36).slice(2, 8);   // a fresh pair of emails each run: the test database keeps people between runs
const OWNER_EMAIL = `owner-${RUN}@terms.test`, SARA_EMAIL = `sara-${RUN}@terms.test`;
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
const form = () => ({
  customer: { name: 'Pelican Terms Trading', email: 'pia@pelican-terms.test', contactName: 'Pia' },
  lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 2 } },
  cargo: { goods: 'Tiles', weightKg: '24000' }, incoterm: 'FOB', source: 'form',
});
async function rfqWithOption(): Promise<{ id: string; customerId: string }> {
  const id = (await call('POST', '/rfqs', sara, form())).json.id as string;
  const customerId = await sql(async (tx) => {
    const o = (await tx.query(
      `INSERT INTO quote_option (tenant_id, rfq_id, run_id, partner_quote_ids, partner_names, currency, price, complete, eligible, valid_until, transit_days, routing)
       VALUES (app_current_tenant(), $1, gen_random_uuid(), ARRAY[gen_random_uuid()], ARRAY['Some Partner'], 'USD', 1000, true, true, '2099-01-01', 20, 'direct') RETURNING id`, [id])).rows[0].id;
    await tx.query(`UPDATE rfq SET chosen_option_id = $2, stage = 'quote' WHERE id = $1`, [id, o]);
    return (await tx.query(`SELECT customer_id FROM rfq WHERE id = $1`, [id])).rows[0].customer_id as string;
  });
  return { id, customerId };
}
const quote = (id: string, extra: Record<string, unknown> = {}) => call('POST', `/rfqs/${id}/quotation`, sara, { validUntil: '2099-12-31', marginPct: 10, language: 'en', showRouting: false, ...extra });
const settings = (patch: Record<string, unknown>) => call('PATCH', '/settings/policy', owner, patch);
const bodyOf = (mid: string) => sql(async (tx) => String((await tx.query(`SELECT body FROM rfq_message WHERE id = $1`, [mid])).rows[0].body));
const TERMS_KEYS = ['paymentTerms', 'terms', 'warnings', 'creditLimit', 'creditDays', 'allowedDays', 'termsPolicy'];

beforeAll(async () => {
  setPdfRendererForTests(async () => new TextEncoder().encode('%PDF-1.4 fake quotation'));
  await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ('CNSHA','CN','Shanghai','1-------','test'), ('QAHMD','QA','BGN/PCGN1956 - HAMAD','1-------','test') ON CONFLICT DO NOTHING`);
  const app = await createApp({ db: appDb(), now: () => new Date(), files: { store: sealedObjectStore(new MemoryObjectStore()), scanner: { scan: async () => ({ clean: true }) } as never } });
  await app.listen(0, '127.0.0.1');
  server = app.getHttpServer();
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const c = await bootCompany(appDb(), { name: 'Terms API Freight', country: 'QA', ownerEmail: OWNER_EMAIL });
  tenant = c.tenantId;
  await acceptInvite(appDb(), c.inviteToken, 'Olivia Owner', PW);
  owner = await signIn(OWNER_EMAIL);
  const inv = await inviteVia(appDb(), tenant, SARA_EMAIL, 'coordinator');
  await acceptInvite(appDb(), inv.token, 'Sara Coordinator', PW);
  sara = await signIn(SARA_EMAIL);
});
afterAll(async () => {
  if (hadFake === undefined) delete process.env.E2E_FAKE_SEND; else process.env.E2E_FAKE_SEND = hadFake;
  server?.close();
  setPdfRendererForTests(null);
  await sql(async (tx) => { await tx.query(`DELETE FROM partner_route`); await tx.query(`DELETE FROM rfq_lane`); await tx.query(`DELETE FROM company_port_alias`); }).catch(() => undefined);
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code IN ('CNSHA','QAHMD')`).catch(() => undefined);
  await closeDbs();
});

describe('payment terms: switched off (the default)', () => {
  it('no credit field anywhere: not in the settings of a coordinator, the customer, the quotation view or the mail; nothing is required', async () => {
    const { id, customerId } = await rfqWithOption();
    const s = (await call('GET', '/settings', sara)).json;
    expect(s.paymentTermsEnabled).toBe(false);
    for (const k of ['paymentTermsStandardDays', 'paymentTermsMaxDays']) expect(s).not.toHaveProperty(k);
    const c = (await call('GET', `/customers/${customerId}`, sara)).json;
    expect(c).not.toHaveProperty('paymentTerms');
    expect(JSON.stringify((await call('GET', '/customers', sara)).json)).not.toMatch(/paymentTerms|creditLimit/);
    const before = (await call('GET', `/rfqs/${id}/quotation`, sara)).json;
    expect(before.paymentTerms).toBe(false);
    expect(before.termsPolicy).toBeNull();
    const made = await quote(id);
    expect(made.status, made.text).toBe(200);
    for (const k of ['terms', 'warnings']) expect(made.json.quotation).not.toHaveProperty(k);
    expect(made.json).not.toHaveProperty('creditWarnings');
    expect(await bodyOf(made.json.messageId)).not.toMatch(/payment/i);
    const row = await sql(async (tx) => (await tx.query(`SELECT terms FROM customer_quote WHERE rfq_id = $1`, [id])).rows[0]);
    expect(row.terms).toBeNull();
    expect(Object.keys(made.json.quotation).filter((k) => TERMS_KEYS.includes(k))).toEqual([]);
  });

  it('a terms object is refused (422, in plain words) and nothing is drafted; the customer terms cannot be written either', async () => {
    const { id, customerId } = await rfqWithOption();
    const r = await quote(id, { terms: { kind: 'advance' } });
    expect(r.status).toBe(422);
    expect(r.json.error.message).toBe('Payment terms are switched off.');
    expect((await call('GET', `/rfqs/${id}/quotation`, sara)).json.quotation).toBeNull();
    expect((await quote(id, { terms: null })).status).toBe(200);
    const w = await call('PATCH', `/customers/${customerId}`, owner, { paymentTerms: { kind: 'advance' } });
    expect(w.status).toBe(422);
  });
});

describe('payment terms: who may write', () => {
  it('a coordinator cannot change the settings or a customer’s terms (403); the Owner can', async () => {
    const { customerId } = await rfqWithOption();
    expect((await call('PATCH', '/settings/policy', sara, { paymentTermsEnabled: true })).status).toBe(403);
    expect((await call('PATCH', `/customers/${customerId}`, sara, { paymentTerms: { kind: 'advance' } })).status).toBe(403);
    expect((await settings({ paymentTermsEnabled: false })).status).toBe(200);
  });

  it('the settings hold a sorted, unique, non-empty list of days; the policy fields are read back', async () => {
    expect((await settings({ paymentTermsStandardDays: [] })).status).toBe(400);
    expect((await settings({ paymentTermsStandardDays: [400] })).status).toBe(400);
    expect((await settings({ paymentTermsMaxDays: -1 })).status).toBe(400);
    // the retired settings (decisions 54, 55, 56) are no longer fields: refused, not silently ignored
    for (const k of ['creditCostPctPer30', 'paymentTermsNewCustomer', 'quoteValidDays']) expect((await settings({ [k]: 1 })).status, k).toBe(400);
    const r = await settings({ paymentTermsStandardDays: [60, 0, 30, 30, 7], paymentTermsMaxDays: 15 });
    expect(r.status, r.text).toBe(200);
    expect(r.json).toMatchObject({ paymentTermsEnabled: false, paymentTermsStandardDays: [0, 7, 30, 60], paymentTermsMaxDays: 15 });
    expect(r.json).not.toHaveProperty('creditCostPctPer30');
    expect(r.json).not.toHaveProperty('paymentTermsNewCustomer');
    expect(r.json).not.toHaveProperty('quoteValidDays');
    await settings({ paymentTermsStandardDays: [0, 7, 15, 30, 45, 60], paymentTermsMaxDays: 0 });
  });
});

describe('payment terms: switched on', () => {
  it('a coordinator reads the customer terms; a quotation can still go with none; within the days is accepted; over the cap, or off the list, is refused', async () => {
    expect((await settings({ paymentTermsEnabled: true })).status).toBe(200);
    const { id, customerId } = await rfqWithOption();
    const cs = (await call('GET', `/customers/${customerId}`, sara)).json;
    expect(cs.paymentTerms).toEqual({ kind: null, days: null, creditLimit: null, creditCurrency: null, note: null, reviewOn: null });
    const view = (await call('GET', `/rfqs/${id}/quotation`, sara)).json;
    expect(view.paymentTerms).toBe(true);
    expect(view.termsPolicy).toMatchObject({ allowedDays: [], customerHasTerms: false, standing: null });   // no days of their own: the company's most is 0

    // nothing is pre-selected (decision 55): with the switch on, nothing chosen is refused; "No payment terms" is the explicit null
    const unchosen = await quote(id);
    expect(unchosen.status).toBe(400);
    expect(unchosen.json.error.message).toMatch(/Choose the payment terms/);
    const none = await quote(id, { terms: null });
    expect(none.status).toBe(200);
    expect(none.json.quotation.terms).toBeNull();
    expect(await bodyOf(none.json.messageId)).not.toMatch(/payment/i);

    // advance is always allowed; credit with the company's most at 0 is refused with the Owner's sentence
    const adv = await quote(id, { terms: { kind: 'advance' } });
    expect(adv.json.quotation.terms).toEqual({ kind: 'advance' });
    expect(await bodyOf(adv.json.messageId)).toContain('Payment terms: Payment in advance');
    const over = await quote(id, { terms: { kind: 'credit', days: 30 } });
    expect(over.status).toBe(422);
    expect(over.json.error.message).toMatch(/The Owner sets the days this customer may have on the customer record/);

    // the Owner gives this customer 30 days: 30 is accepted, 45 refused, 20 (off the list) refused
    expect((await call('PATCH', `/customers/${customerId}`, owner, { paymentTerms: { kind: 'credit', days: 30, creditLimit: 5000, creditCurrency: 'USD', note: 'Pays slowly', reviewOn: '2027-06-01' } })).status).toBe(200);
    expect((await call('GET', `/customers/${customerId}`, sara)).json.paymentTerms).toMatchObject({ kind: 'credit', days: 30, creditLimit: 5000, creditCurrency: 'USD', note: 'Pays slowly', reviewOn: '2027-06-01' });
    expect((await call('GET', `/rfqs/${id}/quotation`, sara)).json.termsPolicy).toMatchObject({ allowedDays: [7, 15, 30], customerHasTerms: true, standing: { kind: 'credit', days: 30 }, hasLimit: true });   // the customer's standing terms are SHOWN, never pre-selected
    const ok = await quote(id, { terms: { kind: 'credit', days: 30 } });
    expect(ok.status, ok.text).toBe(200);
    expect(ok.json.quotation.terms).toEqual({ kind: 'credit', days: 30 });
    expect(await bodyOf(ok.json.messageId)).toContain('Payment terms: Payment within 30 days');
    expect((await quote(id, { terms: { kind: 'credit', days: 45 } })).status).toBe(422);
    const off = await quote(id, { terms: { kind: 'credit', days: 20 } });
    expect(off.status).toBe(422);
    expect(off.json.error.message).toMatch(/standard payment terms/);
    expect((await quote(id, { terms: { kind: 'advance', days: 5 } })).status).toBe(400);
    // credit with no days is refused (the server never picks a day for the coordinator: decision 55)
    const noDays = await quote(id, { terms: { kind: 'credit' } });
    expect(noDays.status).toBe(400);
    expect(noDays.json.error.message).toMatch(/number of days of credit/);
    // the limit and the note are never in the mail
    expect(await bodyOf(ok.json.messageId)).not.toMatch(/5,000|Pays slowly|limit/i);
    expect(ok.json.quotation.warnings).toEqual([]);   // 1,100 is under 5,000
  });

  it('the limit warns, never blocks (decision 20)', async () => {
    const { id, customerId } = await rfqWithOption();
    await call('PATCH', `/customers/${customerId}`, owner, { paymentTerms: { kind: 'credit', days: 60, creditLimit: 1000, creditCurrency: 'USD' } });
    const made = await quote(id, { terms: { kind: 'credit', days: 45 } });
    expect(made.status).toBe(200);
    expect(made.json.quotation.warnings).toHaveLength(1);
    expect(made.json.quotation.warnings[0].code).toBe('credit_limit_exceeded');
    expect(made.json.quotation.warnings[0].text).toContain('This product does not know what has been paid; the figure counts open and won quotations only.');
    const again = (await call('GET', `/rfqs/${id}/quotation`, sara)).json;
    expect(again.quotation.warnings[0].code).toBe('credit_limit_exceeded');
    expect(again.margin).not.toHaveProperty('creditCostPctPer30');   // the markup never moves because of credit (decision 54)
    expect(await bodyOf(made.json.messageId)).not.toMatch(/limit|warn|paid/i);
    await settings({ paymentTermsEnabled: false });
  });
});
