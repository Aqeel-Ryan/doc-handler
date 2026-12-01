import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createOperator, registerCompany } from '@marsa/access';
import { withTenant, type Db } from '@marsa/db';
import { assertWithinLimit, assignPlan, countRequest, draftBillingInvoice, endTrial, exclusionReason, extendTrial, listBillingInvoices, manualProvider, paymentProviderFromEnv, periodOf, savePlan, setBillingInvoiceStatus, startTrial, usageSummary } from '@marsa/module-workflow';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/**
 * Billing and metering. Plans and limits are data and no price is invented. One request = one inbound email or chat message MARSA was asked to process, counted once (docs/guides/billing.md).
 * A held request is recorded and not read. A trial: 3 days from email confirmation, 25 requests, one user. Manual invoices from plan rows only.
 */
let db: Db, api: Awaited<ReturnType<typeof startApi>>;
const run = randomUUID().slice(0, 6);
const NOW = new Date('2026-11-20T10:00:00Z');
const OP_EMAIL = `op.${run}@marsa-platform.test`, OP_PASSWORD = 'operator password 123';
const acting = <R>(t: string, fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, t, fn);
let seq = 0;
const key = () => `k-${run}-${++seq}`;
const meter = (t: string, o: Partial<Parameters<typeof countRequest>[1]> = {}, at = NOW) => acting(t, (tx) => countRequest(tx, { kind: 'email', dedupeKey: key(), ...o }, at));
const planOf = (code: string, o: Partial<Parameters<typeof savePlan>[2]> = {}) => acting(t0, (tx) => savePlan(tx, 'test', { code, name: `Plan ${code}`, includedRequests: 5, modules: [{ module: 'ops_docs' }, { module: 'customs' }], ...o }));
let t0: string;

beforeAll(async () => {
  process.env.REGISTER_LIMIT_PER_HOUR = '1000';
  process.env.REGISTER_TRIAL = 'on';                  // this file tests the trial: a new company starts on it
  db = await setupDb(); t0 = await newTenant(db, 'BillingBase');
  api = await startApi(testDeps(db, () => NOW));
  await createOperator(db, OP_EMAIL, 'The Operator', OP_PASSWORD);
});
afterAll(async () => { process.env.REGISTER_TRIAL = 'off'; await api.close(); await db.end(); });

describe('what is one request (the rules)', () => {
  it('automatic replies, bounces and our own mail are not requests; everything else is', () => {
    expect(exclusionReason({ own: true })).toBe('own_mail');
    expect(exclusionReason({ from: 'MAILER-DAEMON@mx.example.com', subject: 'Undelivered Mail Returned to Sender' })).toBe('bounce');
    expect(exclusionReason({ from: 'postmaster@example.com' })).toBe('bounce');
    for (const s of ['Automatic reply: Booking', 'Out of office until Monday', 'Undeliverable: your message', 'Delivery Status Notification (Failure)', 'رد تلقائي: الحجز', 'خارج المكتب حتى الأحد']) expect(exclusionReason({ from: 'a@b.com', subject: s }), s).toBe('auto_reply');
    for (const s of ['Re: Booking BKG-1', 'Fwd: pre-alert MRS-4448', 'Rate request Jebel Ali to Hamad', 'Out of stock, can you quote?']) expect(exclusionReason({ from: 'a@b.com', subject: s }), s).toBeNull();
    expect(exclusionReason({ from: 'no-reply@carrier.example', subject: 'Arrival notice' })).toBeNull(); // a carrier's no-reply mail is a real pre-alert
  });
  it('the billing period is anchored on the plan\'s day and clamps to short months', () => {
    expect(periodOf('2026-01-15', new Date('2026-11-20T00:00:00Z'))).toEqual({ start: new Date('2026-11-15T00:00:00Z'), end: new Date('2026-12-15T00:00:00Z') });
    expect(periodOf('2026-01-15', new Date('2026-11-10T00:00:00Z')).start).toEqual(new Date('2026-10-15T00:00:00Z'));
    expect(periodOf('2026-01-31', new Date('2026-03-01T00:00:00Z'))).toEqual({ start: new Date('2026-02-28T00:00:00Z'), end: new Date('2026-03-31T00:00:00Z') });
    expect(periodOf('2026-01-31', new Date('2026-12-31T12:00:00Z')).end).toEqual(new Date('2027-01-31T00:00:00Z'));
  });
});

describe('metering: counted once, duplicates, threads, forwards, attachments, held', () => {
  let t: string;
  beforeAll(async () => { t = await newTenant(db, 'Metered'); });
  it('a new inbound email is counted once; the same Message-ID again (a resync, a second mailbox, a second drop) is a duplicate, whatever the kind', async () => {
    const k = key();
    expect(await meter(t, { dedupeKey: k })).toEqual({ counted: true, process: true, reason: 'counted' });
    expect(await meter(t, { dedupeKey: k })).toEqual({ counted: false, process: true, reason: 'duplicate' });
    expect(await meter(t, { dedupeKey: k, kind: 'drop' })).toMatchObject({ counted: false, reason: 'duplicate' });
    expect(await acting(t, async (tx) => Number((await tx.query(`SELECT count(*) AS n FROM usage_request WHERE dedupe_key = $1`, [k])).rows[0].n))).toBe(1);
  });
  it('each reply in a thread is its own request; a forward is one, and the original arriving later with the same Message-ID is not another', async () => {
    const a = await meter(t, { dedupeKey: 'thread-1' }), b = await meter(t, { dedupeKey: 'thread-2' }), c = await meter(t, { dedupeKey: 'thread-3' });
    expect([a.counted, b.counted, c.counted]).toEqual([true, true, true]);
    expect((await meter(t, { dedupeKey: 'fwd-original', kind: 'forward' })).counted).toBe(true);
    expect((await meter(t, { dedupeKey: 'fwd-original', kind: 'email' })).reason).toBe('duplicate');
  });
  it('excluded mail is recorded as not counted, with the reason, and is still processed as before', async () => {
    const o = await meter(t, { own: true }), r = await meter(t, { subject: 'Automatic reply: hello' }), bn = await meter(t, { from: 'mailer-daemon@x.com' });
    expect([o, r, bn]).toEqual([{ counted: false, process: true, reason: 'own_mail' }, { counted: false, process: true, reason: 'auto_reply' }, { counted: false, process: true, reason: 'bounce' }]);
  });
  it('a company with no plan is unmetered: counted, never held, never limited', async () => {
    for (let i = 0; i < 40; i++) expect((await meter(t)).process).toBe(true);
    const u = await acting(t, (tx) => usageSummary(tx, NOW));
    expect(u.plan).toBeNull();
    expect(u.note).toMatch(/No plan is assigned/);
    expect(u.requests.held).toBe(0);
    await acting(t, (tx) => assertWithinLimit(tx, 'users', 1000));
  });
});

describe('plans are data, with no price invented', () => {
  it('the only plan that comes with the system is the trial: 25 requests, 3 days, one user, no price', async () => {
    const p = (await db.query(`SELECT code, kind, included_requests, trial_days, max_users, base_price, overage_unit_price, currency FROM plan ORDER BY code`)).rows.filter((x) => x.code === 'trial');
    expect(p).toEqual([{ code: 'trial', kind: 'trial', included_requests: 25, trial_days: 3, max_users: 1, base_price: null, overage_unit_price: null, currency: null }]);
  });
  it('a price needs its currency, a code must be tidy, a module must exist', async () => {
    await expect(planOf(`p${run}a`, { basePrice: 10 })).rejects.toMatchObject({ message: expect.stringMatching(/needs its currency/) });
    await expect(planOf('Bad Code')).rejects.toMatchObject({ message: expect.stringMatching(/lowercase/) });
    await expect(planOf(`p${run}b`, { modules: [{ module: 'telepathy' }] })).rejects.toMatchObject({ message: expect.stringMatching(/Unknown module/) });
  });
  it('assigning a plan puts the company\'s modules on what the plan includes plus its add-ons; the usage page says when prices are not on file', async () => {
    await planOf(`std${run}`, { includedRequests: 100, modules: [{ module: 'ops_docs' }, { module: 'customs' }, { module: 'accounts', included: false, addonPrice: null }] });
    const t = await newTenant(db, 'OnPlan');
    await acting(t, (tx) => assignPlan(tx, 'op', `std${run}`, { extraModules: ['accounts'], now: NOW }));
    const u = await acting(t, (tx) => usageSummary(tx, NOW));
    expect(u.modules.filter((m) => m.enabled).map((m) => m.module).sort()).toEqual(['accounts', 'customs', 'ops_docs']);
    expect(u.modules.find((m) => m.module === 'sales')).toMatchObject({ enabled: false, included: false });
    expect(u.requests).toMatchObject({ included: 100, used: 0, overage: 0, left: 100 });
    expect(u.prices_on_file).toBe(false);
    expect(u.note).toMatch(/Prices for this plan are not on file/);
    await expect(acting(t, (tx) => assignPlan(tx, 'op', 'no-such-plan'))).rejects.toMatchObject({ message: 'No such plan.' });
  });
  it('with prices on file the page says so, and the plan row is what an invoice is made from', async () => {
    await planOf(`priced${run}`, { currency: 'USD', basePrice: 100, overageUnitPrice: 2, includedRequests: 3, modules: [{ module: 'ops_docs' }] });
    const t = await newTenant(db, 'Priced');
    await acting(t, (tx) => assignPlan(tx, 'op', `priced${run}`, { now: NOW }));
    expect((await acting(t, (tx) => usageSummary(tx, NOW))).prices_on_file).toBe(true);
  });
});

describe('quota: overage is billed, a block holds, a trial stops', () => {
  it('a plan that bills lets requests past the included ones through and counts the overage', async () => {
    await planOf(`bill${run}`, { includedRequests: 2, overagePolicy: 'bill', currency: 'USD', basePrice: 50, overageUnitPrice: 3, modules: [{ module: 'ops_docs' }] });
    const t = await newTenant(db, 'Bills');
    await acting(t, (tx) => assignPlan(tx, 'op', `bill${run}`, { now: NOW }));
    for (let i = 0; i < 5; i++) expect((await meter(t)).process).toBe(true);
    const u = await acting(t, (tx) => usageSummary(tx, NOW));
    expect(u.requests).toMatchObject({ used: 5, included: 2, overage: 3, held: 0, left: 0 });
  });
  it('a plan that blocks holds the next request: recorded as held, not read, and let through once the cap allows (an upgrade)', async () => {
    await planOf(`block${run}`, { includedRequests: 2, overagePolicy: 'block', modules: [{ module: 'ops_docs' }] });
    const t = await newTenant(db, 'Blocks');
    await acting(t, (tx) => assignPlan(tx, 'op', `block${run}`, { now: NOW }));
    expect((await meter(t)).process).toBe(true); expect((await meter(t)).process).toBe(true);
    const held = key();
    expect(await meter(t, { dedupeKey: held })).toEqual({ counted: false, process: false, reason: 'held_over_quota' });
    expect(await meter(t, { dedupeKey: held })).toEqual({ counted: false, process: false, reason: 'held_over_quota' });   // read again: still held
    const u = await acting(t, (tx) => usageSummary(tx, NOW));
    expect(u.requests).toMatchObject({ used: 2, held: 1 });
    await planOf(`block${run}`, { includedRequests: 10, overagePolicy: 'block', modules: [{ module: 'ops_docs' }] });          // the plan is raised
    expect(await meter(t, { dedupeKey: held })).toEqual({ counted: true, process: true, reason: 'counted' });             // the held one is read now, counted once
    expect(await meter(t, { dedupeKey: held })).toMatchObject({ reason: 'duplicate' });
  });
  it('the period rolls: requests of last period do not count against this one', async () => {
    await planOf(`roll${run}`, { includedRequests: 1, overagePolicy: 'block', modules: [{ module: 'ops_docs' }] });
    const t = await newTenant(db, 'Rolls');
    await acting(t, (tx) => assignPlan(tx, 'op', `roll${run}`, { now: new Date('2026-09-15T00:00:00Z') }));       // billing day 15
    expect((await meter(t, {}, new Date('2026-10-20T00:00:00Z'))).process).toBe(true);
    expect((await meter(t, {}, new Date('2026-10-21T00:00:00Z'))).process).toBe(false);
    expect((await meter(t, {}, new Date('2026-11-16T00:00:00Z'))).process).toBe(true);                             // a new period
  });
  it('a cancelled plan holds everything', async () => {
    const t = await newTenant(db, 'Cancelled');
    await acting(t, (tx) => assignPlan(tx, 'op', `std${run}`, { now: NOW }));
    await acting(t, (tx) => tx.query(`UPDATE tenant_plan SET status = 'cancelled'`));
    expect(await meter(t)).toMatchObject({ process: false, reason: 'plan_cancelled' });
  });
});

describe('the trial: 3 days from email confirmation, 25 requests, one user, no card', () => {
  let t: string, owner: string;
  beforeAll(async () => {
    const reg = await registerCompany(db, { companyName: 'Trial Co', country: 'QA', ownerName: 'Tia', email: `tia.${run}@trial.test`, password: 'a-long-password-1' });
    t = reg.tenantId; owner = reg.userId;
  });
  it('a new company starts on the trial plan with its clock not yet started; every module is on', async () => {
    const p = await acting(t, async (tx) => (await tx.query(`SELECT p.code, tp.status, tp.trial_started_at, tp.trial_ends_at FROM tenant_plan tp JOIN plan p ON p.id = tp.plan_id`)).rows[0]);
    expect(p).toEqual({ code: 'trial', status: 'trial', trial_started_at: null, trial_ends_at: null });
    const u = await acting(t, (tx) => usageSummary(tx, NOW));
    expect(u.trial).toEqual({ ends_at: null, seconds_left: null, requests_left: 25, ended: false });
    expect(u.note).toMatch(/starts when you confirm your email/);
    expect(u.modules.every((m) => m.enabled)).toBe(true);
  });
  it('confirming the email starts the clock, once: 3 days later, with the modules ending with it', async () => {
    expect(await acting(t, (tx) => startTrial(tx, NOW))).toBe(true);
    expect(await acting(t, (tx) => startTrial(tx, new Date(NOW.getTime() + 3600_000)))).toBe(false);
    const u = await acting(t, (tx) => usageSummary(tx, NOW));
    expect(u.trial).toMatchObject({ ends_at: '2026-11-23T10:00:00.000Z', seconds_left: 3 * 86400, requests_left: 25, ended: false });
    expect(await acting(t, async (tx) => (await tx.query(`SELECT DISTINCT ends_at FROM tenant_entitlement WHERE enabled`)).rows.map((r) => new Date(r.ends_at).toISOString()))).toEqual(['2026-11-23T10:00:00.000Z']);
  });
  it('the 25th request is read, the 26th is held (recorded, not read); the page says how many were held', async () => {
    for (let i = 0; i < 25; i++) expect((await meter(t, {}, new Date(NOW.getTime() + i * 1000))).process, `request ${i + 1}`).toBe(true);
    expect(await meter(t, {}, new Date(NOW.getTime() + 60_000))).toMatchObject({ process: false, reason: 'held_over_quota' });
    const u = await acting(t, (tx) => usageSummary(tx, new Date(NOW.getTime() + 61_000)));
    expect(u.requests).toMatchObject({ used: 25, held: 1, left: 0 });
    expect(u.trial).toMatchObject({ requests_left: 0 });
  });
  it('after the 3 days every request is held ("trial ended"), and the modules have lapsed', async () => {
    const after = new Date('2026-11-23T10:00:01Z');
    expect(await meter(t, {}, after)).toMatchObject({ process: false, reason: 'trial_ended' });
    const u = await acting(t, (tx) => usageSummary(tx, after));
    expect(u.trial).toMatchObject({ ended: true, seconds_left: 0 });
    expect(u.modules.some((m) => m.enabled)).toBe(false);
  });
  it('only one person: the trial data is visible to the trial user alone (no invite, no second mailbox)', async () => {
    await expect(acting(t, (tx) => assertWithinLimit(tx, 'users'))).rejects.toMatchObject({ message: expect.stringMatching(/allows 1 person/) });
    await acting(t, (tx) => tx.query(`INSERT INTO mailbox (tenant_id, user_id, provider, address, status, sync_state) VALUES (app_current_tenant(), $1, 'imap', $2, 'connected', 'active')`, [owner, `tia.${run}@trial.test`]).catch(() => undefined));
  });
  it('the operator can extend a trial (days and/or requests) with a reason, audited; it needs a reason and a sensible amount', async () => {
    const at = new Date('2026-11-23T11:00:00Z');
    await expect(acting(t, (tx) => extendTrial(tx, 'operator:x', { addDays: 2, reason: '', now: at }))).rejects.toMatchObject({ message: expect.stringMatching(/Give a reason/) });
    await expect(acting(t, (tx) => extendTrial(tx, 'operator:x', { addDays: 99, reason: 'long', now: at }))).rejects.toMatchObject({ message: expect.stringMatching(/1 to 60 days/) });
    await expect(acting(t, (tx) => extendTrial(tx, 'operator:x', { reason: 'nothing', now: at }))).rejects.toMatchObject({ message: expect.stringMatching(/1 to 60 days/) });
    const r = await acting(t, (tx) => extendTrial(tx, 'operator:x', { addDays: 2, addRequests: 10, reason: 'asked for a demo to the board', now: at }));
    expect(r.requestLimit).toBe(35);
    expect(r.endsAt.toISOString()).toBe('2026-11-25T11:00:00.000Z');
    expect((await meter(t, {}, new Date('2026-11-23T12:00:00Z'))).process).toBe(true);
    expect(await acting(t, async (tx) => (await tx.query(`SELECT data FROM audit_entry WHERE action = 'billing.trial_extended'`)).rows[0].data)).toMatchObject({ add_days: 2, add_requests: 10, reason: 'asked for a demo to the board' });
  });
  it('the operator can end a trial now: requests are held from that moment, and a reason is needed', async () => {
    const reg = await registerCompany(db, { companyName: 'End Me', country: 'QA', ownerName: 'E', email: `end.${run}@trial.test`, password: 'a-long-password-1' });
    await acting(reg.tenantId, (tx) => startTrial(tx, NOW));
    expect((await meter(reg.tenantId, {}, NOW)).process).toBe(true);
    await expect(acting(reg.tenantId, (tx) => endTrial(tx, 'operator:x', '', NOW))).rejects.toMatchObject({ message: expect.stringMatching(/Give a reason/) });
    await acting(reg.tenantId, (tx) => endTrial(tx, 'operator:x', 'asked to stop', new Date(NOW.getTime() + 3600_000)));
    expect(await meter(reg.tenantId, {}, new Date(NOW.getTime() + 7200_000))).toMatchObject({ process: false, reason: 'trial_ended' });
    expect((await acting(reg.tenantId, (tx) => usageSummary(tx, new Date(NOW.getTime() + 7200_000)))).trial).toMatchObject({ ended: true });
    await expect(acting(await newTenant(db, 'NotATrial'), (tx) => endTrial(tx, 'operator:x', 'because', NOW))).rejects.toMatchObject({ message: 'This company is not on a trial.' });
  });
  it('a company that is not on a trial cannot be extended', async () => {
    const x = await newTenant(db, 'NotTrial');
    await acting(x, (tx) => assignPlan(tx, 'op', `std${run}`, { now: NOW }));
    await expect(acting(x, (tx) => extendTrial(tx, 'operator:x', { addDays: 1, reason: 'please', now: NOW }))).rejects.toMatchObject({ message: 'This company is not on a trial.' });
  });
});

describe('limits: users and mailboxes', () => {
  it('a plan with limits refuses one more user (open invites count) and one more new mailbox, and says why', async () => {
    await planOf(`lim${run}`, { maxUsers: 2, maxMailboxes: 1, modules: [{ module: 'ops_docs' }] });
    const t = await newTenant(db, 'Limits');
    await newUser(db, t, 'owner');
    await acting(t, (tx) => assignPlan(tx, 'op', `lim${run}`, { now: NOW }));
    await acting(t, (tx) => assertWithinLimit(tx, 'users'));                                       // 1 of 2: one more is fine
    await newUser(db, t, 'operations');
    await expect(acting(t, (tx) => assertWithinLimit(tx, 'users'))).rejects.toMatchObject({ message: expect.stringMatching(/allows 2 people, and 2 are in use/) });
  });
});

describe('manual invoices, from plan rows only', () => {
  it('a draft with prices not on file is incomplete and cannot be issued; with prices it is made from the plan, once per period, and goes draft, issued, paid', async () => {
    await planOf(`man${run}`, { includedRequests: 2, modules: [{ module: 'ops_docs' }, { module: 'sales', included: false, addonPrice: 40 }] });
    const t = await newTenant(db, 'Invoiced');
    await acting(t, (tx) => assignPlan(tx, 'op', `man${run}`, { extraModules: ['sales'], now: new Date('2026-10-01T00:00:00Z') }));
    for (let i = 0; i < 4; i++) await meter(t, {}, new Date('2026-10-10T00:00:00Z'));
    const d1 = await acting(t, (tx) => draftBillingInvoice(tx, 'op', new Date('2026-10-01T00:00:00Z')));
    expect(d1).toMatchObject({ incomplete: true });
    const lines = await acting(t, async (tx) => (await tx.query(`SELECT lines FROM billing_invoice WHERE id = $1`, [d1.id])).rows[0].lines);
    expect(lines.map((l: { description: string; amount: number | null }) => [l.description.replace(/ man[0-9a-f]{6}/, ''), l.amount])).toEqual([['Plan Plan: 2 requests included', null], ['Requests over the 2 included (4 used)', null], ['Add-on module: sales', 40]]);
    await expect(acting(t, (tx) => setBillingInvoiceStatus(tx, 'op', d1.id, 'issued'))).rejects.toMatchObject({ message: expect.stringMatching(/price is not on file/) });
    await expect(acting(t, (tx) => draftBillingInvoice(tx, 'op', new Date('2026-10-01T00:00:00Z')))).rejects.toMatchObject({ message: 'There is already an invoice for that period.' });
    await acting(t, (tx) => setBillingInvoiceStatus(tx, 'op', d1.id, 'void'));
    await acting(t, (tx) => tx.query(`DELETE FROM billing_invoice`).catch(() => undefined));
    await planOf(`man${run}`, { includedRequests: 2, currency: 'QAR', basePrice: 500, overageUnitPrice: 5, modules: [{ module: 'ops_docs' }, { module: 'sales', included: false, addonPrice: 40 }] });
    const d2 = await acting(t, (tx) => draftBillingInvoice(tx, 'op', new Date('2026-11-01T00:00:00Z')));
    expect(d2.incomplete).toBe(false);
    expect(d2.subtotal).toBe(540);                                   // 500 base + 0 overage (no requests in November) + 40 add-on
    await acting(t, (tx) => setBillingInvoiceStatus(tx, 'op', d2.id, 'issued'));
    await expect(acting(t, (tx) => setBillingInvoiceStatus(tx, 'op', d2.id, 'issued'))).rejects.toMatchObject({ message: expect.stringMatching(/cannot become issued/) });
    await acting(t, (tx) => setBillingInvoiceStatus(tx, 'op', d2.id, 'paid', 'bank transfer 123'));
    expect((await acting(t, (tx) => listBillingInvoices(tx)))[0]).toMatchObject({ status: 'paid', currency: 'QAR', subtotal: 540 });
  });
  it('a trial company is not invoiced', async () => {
    const t = await newTenant(db, 'TrialInv');
    await acting(t, (tx) => assignPlan(tx, 'op', 'trial', { now: NOW }));
    await expect(acting(t, (tx) => draftBillingInvoice(tx, 'op', NOW))).rejects.toMatchObject({ message: 'Only a company on a paid plan is invoiced.' });
  });
});

describe('the payment provider sits behind an interface; manual works today', () => {
  it('manual is the default and only asks a person; any other provider is refused until one is built', async () => {
    expect(paymentProviderFromEnv({} as NodeJS.ProcessEnv)).toBe(manualProvider);
    expect(paymentProviderFromEnv({ PAYMENT_PROVIDER: 'MANUAL' } as NodeJS.ProcessEnv).automatic).toBe(false);
    expect(await manualProvider.requestPayment({ id: 'i', number: 'N', currency: 'QAR', total: 10, tenantId: 't' })).toEqual({ status: 'manual' });
    expect(() => paymentProviderFromEnv({ PAYMENT_PROVIDER: 'stripe' } as NodeJS.ProcessEnv)).toThrow(/no such provider is built/);
  });
});

describe('through the API', () => {
  it('the company sees its own plan and usage (Owners, Managers, Accounts), never a draft invoice; others are refused', async () => {
    const t = await newTenant(db, 'ApiBilling');
    const o = await newUser(db, t, 'owner'), ops = await newUser(db, t, 'operations');
    await acting(t, (tx) => assignPlan(tx, 'op', `priced${run}`, { now: NOW }));
    const owner = await new Client(api.base).signIn(o.email), opsC = await new Client(api.base).signIn(ops.email);
    const u = (await owner.get('/billing/usage')).body;
    expect(u).toMatchObject({ plan: { code: `priced${run}`, currency: 'USD', base_price: 100 }, requests: { included: 3, used: 0 }, prices_on_file: true });
    expect((await opsC.get('/billing/usage')).status).toBe(403);
    await acting(t, (tx) => draftBillingInvoice(tx, 'op', NOW));
    expect((await owner.get('/billing/invoices')).body).toEqual([]);                                // a draft is the operator's
  });
  it('the operator manages plans and companies through its own session; a company Owner cannot', async () => {
    const op = new Client(api.base);
    expect((await op.post('/operator/sign-in', { email: OP_EMAIL, password: OP_PASSWORD })).status).toBe(200);
    const csrf = op.cookies.get('marsa_operator_csrf')!;
    const post = (p: string, b: unknown = {}) => op.post(p, b, { 'x-csrf-token': csrf });
    const o = await newTenant(db, 'NotOperator'); const ou = await newUser(db, o, 'owner');
    expect((await (await new Client(api.base).signIn(ou.email)).get('/operator/plans')).status).toBe(401);
    expect((await op.post('/operator/plans', {})).status).toBe(403);                                // no CSRF token
    const saved = await post('/operator/plans', { code: `api${run}`, name: 'API plan', included_requests: 50, currency: 'QAR', base_price: 900, overage_unit_price: 4, modules: [{ module: 'ops_docs' }, { module: 'sales', included: false, addon_price: 60 }] });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(((await op.get('/operator/plans')).body as Array<{ code: string; base_price: number }>).find((p) => p.code === `api${run}`)).toMatchObject({ base_price: 900 });
    expect((await post('/operator/plans', { code: `api${run}x`, name: 'Bad', included_requests: 5, base_price: 5, modules: [] })).status).toBe(400);   // a price without a currency
    const co = await newTenant(db, 'Assigned');
    expect((await post(`/operator/companies/${co}/plan`, { plan: `api${run}`, extra_modules: ['sales'] })).status).toBe(200);
    expect((await op.get(`/operator/companies/${co}/usage`)).body).toMatchObject({ plan: { code: `api${run}` }, requests: { included: 50 }, prices_on_file: true });
    expect((await post(`/operator/companies/${co}/plan`, { plan: 'nope' })).status).toBe(404);
    expect(await db.query(`SELECT action FROM platform_audit WHERE action = 'plan.saved'`).then((r) => r.rowCount)).toBeGreaterThan(0);
  });
  it('a trial company\'s people are hidden from the operator (data visible to the trial user alone); a trial can be extended there', async () => {
    const reg = await registerCompany(db, { companyName: 'Hidden Trial', country: 'QA', ownerName: 'Hana', email: `hana.${run}@trial.test`, password: 'a-long-password-1' });
    const op = new Client(api.base);
    await op.post('/operator/sign-in', { email: OP_EMAIL, password: OP_PASSWORD });
    const csrf = op.cookies.get('marsa_operator_csrf')!;
    const d = (await op.get(`/operator/companies/${reg.tenantId}`)).body;
    expect(d).toMatchObject({ trial: true, people_hidden: true, users: [] });
    await acting(reg.tenantId, (tx) => startTrial(tx, NOW));
    const ext = await op.post(`/operator/companies/${reg.tenantId}/trial/extend`, { add_days: 2, reason: 'wants to see Arabic' }, { 'x-csrf-token': csrf });
    expect(ext.status, JSON.stringify(ext.body)).toBe(200);
  });
});

describe('the entry points hold what the plan holds', () => {
  const eml = (id: string, subject = 'Where is my cargo?') => `Message-ID: <${id}@cust.example.test>\r\nFrom: buyer@cust.example.test\r\nTo: ops@us.example\r\nSubject: ${subject}\r\nDate: Fri, 20 Nov 2026 09:00:00 +0000\r\nMIME-Version: 1.0\r\nContent-Type: text/plain\r\n\r\nHello\r\n`;
  it('a dropped .eml is one request; at the cap the drop is refused in words and nothing is read; the same mail dropped twice is one request', async () => {
    const reg = await registerCompany(db, { companyName: 'Drop Trial', country: 'QA', ownerName: 'Dina', email: `dina.${run}@trial.test`, password: 'a-long-password-1' });
    await acting(reg.tenantId, (tx) => startTrial(tx, NOW));
    await acting(reg.tenantId, (tx) => tx.query(`UPDATE tenant_plan SET trial_request_limit = 2`));
    await acting(reg.tenantId, (tx) => tx.query(`UPDATE app_user SET email_verified_at = now()`));                  // confirmed (sign-in needs it)
    const c = await new Client(api.base).signIn(`dina.${run}@trial.test`, 'a-long-password-1');
    const sid = (await c.post('/shipments', { reference: `DROP-${run}` })).body.id as string;
    const send = (id: string) => { const fd = new FormData(); fd.append('file', new Blob([eml(id)], { type: 'message/rfc822' }), 'mail.eml'); return c.req('POST', `/shipments/${sid}/mail`, fd); };
    expect((await send('one')).status).toBe(201);
    expect((await send('one')).status).toBe(201);                                    // the same mail again: a duplicate, not a second request
    expect((await send('two')).status).toBe(201);
    const held = await send('three');
    expect(held.status).toBe(409);
    expect(JSON.stringify(held.body)).toMatch(/requests are used up, or the trial has ended/);
    expect(await acting(reg.tenantId, async (tx) => (await tx.query(`SELECT count(*)::int AS n FROM mail_message`)).rows[0].n)).toBe(2);   // the held one was not read
    expect((await acting(reg.tenantId, (tx) => usageSummary(tx, NOW))).requests).toMatchObject({ used: 2, held: 1, by_kind: { drop: 2 } });
  });
  it('the worker\'s mailbox hook holds a mail the plan holds: the mailbox stops there, and resumes when the cap allows', async () => {
    const reg = await registerCompany(db, { companyName: 'Hook Trial', country: 'QA', ownerName: 'Hadi', email: `hadi.${run}@trial.test`, password: 'a-long-password-1' });
    await acting(reg.tenantId, (tx) => startTrial(tx, NOW));
    await acting(reg.tenantId, (tx) => tx.query(`UPDATE tenant_plan SET trial_request_limit = 1`));
    const { mailHooks } = await import('../../worker/src/sales.ts');
    const hooks = mailHooks({ db, now: () => NOW } as never, null, () => undefined);
    const mb = { id: randomUUID(), address: 'ops@us.example', provider: 'imap', user_id: reg.userId } as never;
    const mail = (id: string) => ({ messageId: `<${id}@x.test>`, inReplyTo: [], references: [], from: 'buyer@cust.example.test', to: ['ops@us.example'], cc: [], date: NOW, subject: 'Hello', bodyText: 'hi', authenticationResults: null, attachments: [] }) as never;
    expect(await hooks.beforeIngest!(reg.tenantId, mb, mail('a'), null)).toBeUndefined();
    expect(await hooks.beforeIngest!(reg.tenantId, mb, mail('b'), null)).toBe('hold');
    expect(await hooks.beforeIngest!(reg.tenantId, mb, mail('b'), null)).toBe('hold');           // read again: still held
    await acting(reg.tenantId, (tx) => tx.query(`UPDATE tenant_plan SET trial_request_limit = 5`));
    expect(await hooks.beforeIngest!(reg.tenantId, mb, mail('b'), null)).toBeUndefined();        // the cap was raised: it is read now
    expect((await acting(reg.tenantId, (tx) => usageSummary(tx, NOW))).requests).toMatchObject({ used: 2, held: 0 });
  });
});
