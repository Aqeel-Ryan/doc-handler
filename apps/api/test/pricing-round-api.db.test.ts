// ROUND 2.1 through the API: a quotation's validity is the coordinator's date (decision 56: required, nothing supplied by MARSA, a past date refused, a date later than the partner's only a notice),
// and the company's own blocked-country list is kept by the Owner (decision 21: the product ships none; the coordinator cannot change it).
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
const OWNER_EMAIL = `owner-${RUN}@pricing21.test`, SARA_EMAIL = `sara-${RUN}@pricing21.test`;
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
  customer: { name: 'Pelican P21 Trading', email: 'pia@pelican-p21.test', contactName: 'Pia' },
  lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 2 } },
  cargo: { goods: 'Tiles', weightKg: '24000' }, incoterm: 'FOB', source: 'form',
});
async function rfqWithOption(valid: string | null = '2099-01-01'): Promise<{ id: string; customerId: string }> {
  const id = (await call('POST', '/rfqs', sara, form())).json.id as string;
  const customerId = await sql(async (tx) => {
    const o = (await tx.query(
      `INSERT INTO quote_option (tenant_id, rfq_id, run_id, partner_quote_ids, partner_names, currency, price, complete, eligible, valid_until, transit_days, routing)
       VALUES (app_current_tenant(), $1, gen_random_uuid(), ARRAY[gen_random_uuid()], ARRAY['Some Partner'], 'USD', 1000, true, true, $2, 20, 'direct') RETURNING id`, [id, valid])).rows[0].id;
    await tx.query(`UPDATE rfq SET chosen_option_id = $2, stage = 'quote' WHERE id = $1`, [id, o]);
    return (await tx.query(`SELECT customer_id FROM rfq WHERE id = $1`, [id])).rows[0].customer_id as string;
  });
  return { id, customerId };
}

beforeAll(async () => {
  setPdfRendererForTests(async () => new TextEncoder().encode('%PDF-1.4 fake quotation'));
  await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ('CNSHA','CN','Shanghai','1-------','test'), ('QAHMD','QA','BGN/PCGN1956 - HAMAD','1-------','test') ON CONFLICT DO NOTHING`);
  const app = await createApp({ db: appDb(), now: () => new Date(), files: { store: sealedObjectStore(new MemoryObjectStore()), scanner: { scan: async () => ({ clean: true }) } as never } });
  await app.listen(0, '127.0.0.1');
  server = app.getHttpServer();
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const c = await bootCompany(appDb(), { name: 'Pricing Round API Freight', country: 'QA', ownerEmail: OWNER_EMAIL });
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


const body = (o: Record<string, unknown> = {}) => ({ marginPct: 10, language: 'en', showRouting: false, ...o });
const quote = (id: string, b: Record<string, unknown>) => call('POST', `/rfqs/${id}/quotation`, sara, b);

describe('validity of a quotation (decision 56)', () => {
  it('marginPct AND validUntil are required in the draft body: a plain 400, nothing made', async () => {
    const { id } = await rfqWithOption();
    const noDate = await quote(id, body());
    expect(noDate.status).toBe(400);
    expect(noDate.json.error.message).toMatch(/give the date the quotation is valid until/);
    const noMargin = await quote(id, { validUntil: '2098-06-01', language: 'en', showRouting: false });
    expect(noMargin.status).toBe(400);
    expect(noMargin.json.error.message).toMatch(/Confirm the margin on cost/);
    expect((await quote(id, body({ validUntil: 'next week' }))).status).toBe(400);
    expect((await call('GET', `/rfqs/${id}/quotation`, sara)).json.quotation).toBeNull();
  });
  it('a past date is refused in plain words; a date later than the partner’s is allowed with a one-line notice; the date stored is the person’s own', async () => {
    const { id } = await rfqWithOption('2098-06-01');
    const past = await quote(id, body({ validUntil: '2020-01-01' }));
    expect(past.status).toBe(400);
    expect(past.json.error.message).toBe('The valid-until date is in the past. Give today or a later date.');
    const later = await quote(id, body({ validUntil: '2098-07-15' }));
    expect(later.status, later.text).toBe(200);
    expect(later.json.quotation.validUntil).toBe('2098-07-15');
    expect(later.json.validityNotice).toBe('This is later than the partner’s validity (1 Jun 2098)');
    const same = await quote(id, body({ validUntil: '2098-06-01' }));
    expect(same.json.quotation.validUntil).toBe('2098-06-01');
    expect(same.json.validityNotice).toBeNull();
    // the mail and the screen carry the person's date, with a days count that is computed from it (never a setting)
    const mail = await sql(async (tx) => String((await tx.query(`SELECT body FROM rfq_message WHERE id = $1`, [same.json.messageId])).rows[0].body));
    expect(mail).toContain('Valid until: 1 Jun 2098');
    expect(mail).not.toMatch(/Valid until: 1 Jun 2098 \(/);   // round 5.4 (P3): a validity over a year shows its date only, no "(26000 days)"
    expect((await call('GET', `/rfqs/${id}/quotation`, sara)).json.chosen.validUntil).toBe('2098-06-01');   // where the screen starts: the partner's earliest
  });
  it('with no validity from any partner the screen starts empty (chosen.validUntil null) and the date must be given: there is no 7-day default', async () => {
    const { id } = await rfqWithOption(null);
    expect((await call('GET', `/rfqs/${id}/quotation`, sara)).json.chosen.validUntil).toBeNull();
    expect((await quote(id, body())).status).toBe(400);
    // with no partner date the person's own date is bounded: at most 400 days from today
    const far = await quote(id, body({ validUntil: '2098-09-09' }));
    expect(far.status).toBe(400);
    expect(far.json.error.message).toBe('The valid-until date is too far away. Give a date within 400 days from today.');
    const soon = new Date(Date.now() + 100 * 86_400_000).toISOString().slice(0, 10);
    const made = await quote(id, body({ validUntil: soon }));
    expect(made.status, made.text).toBe(200);
    expect(made.json.quotation.validUntil).toBe(soon);
    expect(made.json.validityNotice).toBeNull();   // no partner date to be later than
  });
  it('the quote_valid_days setting is gone: the policy refuses it and the settings do not show it', async () => {
    expect((await call('PATCH', '/settings/policy', owner, { quoteValidDays: 7 })).status).toBe(400);
    expect((await call('GET', '/settings', owner)).json).not.toHaveProperty('quoteValidDays');
  });
});

describe('the company’s blocked-country list (decision 21)', () => {
  it('the product ships none; only the Owner changes it; a code must be a real country; every change is audited with its before and after', async () => {
    expect((await call('GET', '/settings', owner)).json.blockedCountries).toEqual([]);
    expect((await call('PATCH', '/settings/policy', sara, { blockedCountries: ['IR'] })).status).toBe(403);
    expect((await call('PATCH', '/settings/policy', owner, { blockedCountries: ['ir'] })).status).toBe(400);
    expect((await call('PATCH', '/settings/policy', owner, { blockedCountries: ['ZZ'] })).status).toBe(400);   // not a country code
    const set = await call('PATCH', '/settings/policy', owner, { blockedCountries: ['KP', 'IR', 'KP'] });
    expect(set.status, set.text).toBe(200);
    expect(set.json.blockedCountries).toEqual(['IR', 'KP']);   // sorted, unique
    expect((await call('GET', '/settings', sara)).json.blockedCountries).toEqual(['IR', 'KP']);   // coordinators read it
    const audit = await sql(async (tx) => (await tx.query(`SELECT data FROM audit_entry WHERE action = 'settings.policy_changed' AND data ? 'blockedCountries' ORDER BY at DESC LIMIT 1`)).rows[0]?.data);
    expect(audit.blockedCountries).toMatchObject({ from: [], to: ['IR', 'KP'] });
    expect((await call('PATCH', '/settings/policy', owner, { blockedCountries: [] })).json.blockedCountries).toEqual([]);
  });
  it('a route in a listed country opens a sanctions review (Send stays stopped until a reviewer clears it); taking the country off the list stops asking', async () => {
    const { id } = await rfqWithOption();
    expect((await call('GET', `/rfqs/${id}/sanctions`, sara)).json.blocked).toBe(false);
    await call('PATCH', '/settings/policy', owner, { blockedCountries: ['QA'] });   // the lane ends at Hamad, Qatar
    const screened = await call('POST', `/rfqs/${id}/sanctions/screen`, sara, {});
    expect(screened.status, screened.text).toBe(200);
    expect((await call('GET', `/rfqs/${id}/sanctions`, sara)).json).toMatchObject({ blocked: true });
    await call('PATCH', '/settings/policy', owner, { blockedCountries: [] });
    await call('POST', `/rfqs/${id}/sanctions/screen`, sara, {});
    expect((await call('GET', `/rfqs/${id}/sanctions`, sara)).json.blocked).toBe(false);
  });
});
