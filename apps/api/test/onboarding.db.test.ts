import 'reflect-metadata';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptInvite } from '@spot/access';
import { withTenant } from '@spot/db';
import { appDb, closeDbs, bootCompany, inviteVia } from '../../../tools/dev/testkit.ts';
import { createApp } from '../src/app.module.ts';

/** Round 6.3 (decision 71): the onboarding interview sets only existing settings, previews before it saves, never touches Send, sanctions, security, cost or the checks, and is the Admin's or the Owner's only. */
let server: Server, base = '', tenant = '';
type Who = { cookie: string; csrf: string };
let admin: Who, owner: Who, sara: Who;
const PW = 'correct-horse-battery';
const cookieOf = (h: Headers) => (h.get('set-cookie') ?? '').split(';')[0]!;
async function call(method: string, path: string, who?: Who, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(who ? { cookie: who.cookie, 'x-csrf-token': who.csrf } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text();
  return { status: r.status, json: t ? JSON.parse(t) : null };
}
async function signIn(email: string): Promise<Who> {
  const r = await fetch(base + '/auth/sign-in', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PW }) });
  const cookie = cookieOf(r.headers);
  const me = (await call('GET', '/me', { cookie, csrf: '' })).json;
  return { cookie, csrf: me.csrf as string };
}
// read through the company's own tenant scope (row-level security applies to every connection): a missing row fails loudly, so "nothing changed" can never pass by comparing two blanks
const row = async () => { const r = (await withTenant(appDb(), tenant, (tx) => tx.query(`SELECT * FROM company_setting`))).rows[0]; expect(r).toBeTruthy(); return r as Record<string, unknown>; };
const audits = async (like: string) => (await withTenant(appDb(), tenant, (tx) => tx.query(`SELECT action, data FROM audit_entry WHERE action LIKE $1 ORDER BY at`, [like]))).rows as { action: string; data: Record<string, unknown> }[];
/** Every column except those named, with the bookkeeping columns left out: what must stay exactly as it was. */
const without = (r: Record<string, unknown>, cols: string[]) => Object.fromEntries(Object.entries(r).filter(([k]) => ![...cols, 'updated_at', 'updated_by'].includes(k)));

beforeAll(async () => {
  const app = await createApp({ db: appDb(), now: () => new Date(), fetchOriginal: async () => null });
  await app.listen(0, '127.0.0.1');
  server = app.getHttpServer();
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const c = await bootCompany(appDb(), { name: 'Onboarding Freight', country: 'QA', ownerEmail: 'owner@onboarding.test' });
  tenant = c.tenantId;
  await acceptInvite(appDb(), c.inviteToken, 'Olivia Owner', PW);
  const inv = await inviteVia(appDb(), tenant, 'sara@onboarding.test', 'coordinator');
  await acceptInvite(appDb(), inv.token, 'Sara Coordinator', PW);
  admin = await signIn(c.adminEmail); owner = await signIn('owner@onboarding.test'); sara = await signIn('sara@onboarding.test');
});
afterAll(async () => { server?.close(); await closeDbs(); });

describe('who has the interview', () => {
  it('only the Admin and the Owner: a coordinator is refused on both routes', async () => {
    expect((await call('GET', '/settings/onboarding', sara)).status).toBe(403);
    expect((await call('POST', '/settings/onboarding', sara, { skip: true })).status).toBe(403);
  });
  it('each gets their own: the Admin the technical one, the Owner the policy one; neither can answer the other\'s questions', async () => {
    expect((await call('GET', '/settings/onboarding', admin)).json).toMatchObject({ role: 'admin', state: null });
    expect((await call('GET', '/settings/onboarding', owner)).json).toMatchObject({ role: 'owner', state: null });
    expect((await call('POST', '/settings/onboarding', owner, { answers: { 'admin.managers': 'yes' } })).status).toBe(400);
    expect((await call('POST', '/settings/onboarding', admin, { answers: { 'owner.currency': 'eur' } })).status).toBe(400);
  });
});

describe('the Admin\'s interview', () => {
  it('without confirmation nothing is saved: the reply is the confirm card, with the value each answer replaces', async () => {
    const before = await row();
    const r = await call('POST', '/settings/onboarding', admin, { answers: { 'admin.managers': 'yes', 'admin.common_mailbox': 'RFQ@Onboarding.test', 'admin.protection': 'unsure' } });
    expect(r.status).toBe(200);
    expect(r.json.state).toBe('preview');
    expect(r.json.card).toEqual([
      { question: 'admin.common_mailbox', answer: 'typed', field: 'commonMailboxAddress', value: 'rfq@onboarding.test', from: null },
      { question: 'admin.managers', answer: 'yes', field: 'managersEnabled', value: true, from: false },
    ]);
    expect(await row()).toEqual(before);
    expect((await call('GET', '/settings/onboarding', admin)).json.state).toBeNull();
  });
  it('confirmed: only the answered settings change, nothing else in the row, through the Admin\'s own audit entry and a "done" mark; every answer can be changed later on the existing page', async () => {
    const before = await row();
    const r = await call('POST', '/settings/onboarding', admin, { confirmed: true, answers: { 'admin.managers': 'yes', 'admin.common_mailbox': 'rfq@onboarding.test', 'admin.protection': 'unsure' } });
    expect(r.json.state).toBe('done');
    const after = await row();
    expect(after.managers_enabled).toBe(true);
    expect(after.common_mailbox_address).toBe('rfq@onboarding.test');
    expect(without(after, ['managers_enabled', 'common_mailbox_address'])).toEqual(without(before, ['managers_enabled', 'common_mailbox_address']));   // protection (unsure) and every Send, sanctions, security and cost column stand exactly as they were
    expect((await audits('settings.system_changed')).length).toBe(1);
    const done = await audits('settings.onboarding_admin_done');
    expect(done).toHaveLength(1);
    expect(done[0]!.data).toEqual({ answered: { 'admin.common_mailbox': 'typed', 'admin.managers': 'yes' } });   // ids only: the typed address is in the settings entry, not here
    expect((await call('GET', '/settings/onboarding', admin)).json.state).toBe('done');
    expect((await call('PATCH', '/settings/system', admin, { managersEnabled: false })).status).toBe(200);   // changed later on the existing route
  });
  it('a value the route\'s own limits refuse is refused here too, and nothing is saved or marked done', async () => {
    const before = await row();
    const r = await call('POST', '/settings/onboarding', admin, { confirmed: true, answers: { 'admin.common_mailbox': 'not an address' } });
    expect(r.status).toBe(400);
    expect(await row()).toEqual(before);
  });
});

describe('the Owner\'s interview', () => {
  it('every answer set at once: only the five policy settings change; Send, sanctions, security, cost, approvals and WhatsApp prices stand exactly as they were', async () => {
    const before = await row();
    const answers = { 'owner.days': 'mon_fri', 'owner.currency': 'eur', 'owner.markup': '14', 'owner.terms': 'yes', 'owner.wait': 'h72' };
    const r = await call('POST', '/settings/onboarding', owner, { confirmed: true, answers });
    expect(r.json.state).toBe('done');
    const after = await row();
    expect([after.working_days, after.quote_currency, Number(after.default_margin_pct), after.payment_terms_enabled, after.rfq_wait_hours]).toEqual([[1, 2, 3, 4, 5], 'EUR', 14, true, 72]);
    const set = ['working_days', 'quote_currency', 'default_margin_pct', 'payment_terms_enabled', 'rfq_wait_hours'];
    expect(without(after, set)).toEqual(without(before, set));
    for (const c of ['send_hourly_cap', 'sanctions_max_age_days', 'sanctions_review_threshold', 'blocked_countries', 'mfa_required', 'mail_via_gateway', 'image_reads_per_day', 'aqeel_enabled', 'approval_markup_policy', 'approval_wait_hours', 'whatsapp_prices_enabled', 'min_margin_pct']) expect(after[c], c).toEqual(before[c]);
    expect((await audits('settings.policy_changed')).length).toBe(1);
    expect(await audits('settings.onboarding_owner_done')).toHaveLength(1);
  });
  it('"not sure" for everything saves nothing and still marks it done; skipping marks it skipped and saves nothing', async () => {
    const before = await row();
    const all = { 'owner.days': 'unsure', 'owner.currency': 'unsure', 'owner.markup': 'unsure', 'owner.terms': 'unsure', 'owner.wait': 'unsure' };
    expect((await call('POST', '/settings/onboarding', owner, { confirmed: true, answers: all })).json).toMatchObject({ state: 'done', card: [] });
    expect((await call('POST', '/settings/onboarding', owner, { skip: true })).json.state).toBe('skipped');
    expect(await row()).toEqual(before);
    expect((await call('GET', '/settings/onboarding', owner)).json.state).toBe('skipped');   // the latest mark wins
  });
  it('the interview cannot be used to set a setting it does not ask about: an unknown key is a 400, and a stray body field is a 400', async () => {
    const before = await row();
    expect((await call('POST', '/settings/onboarding', owner, { confirmed: true, answers: { 'owner.sendHourlyCap': '500' } })).status).toBe(400);
    expect((await call('POST', '/settings/onboarding', owner, { confirmed: true, answers: {}, patch: { blockedCountries: [] } })).status).toBe(400);
    expect(await row()).toEqual(before);
  });
});
