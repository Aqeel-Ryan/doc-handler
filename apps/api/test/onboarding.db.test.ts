import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { registerCompany } from '@marsa/access';
import { withTenant, type Db } from '@marsa/db';
import { ensureInboundAddress, onboardingState, startTrial, tenantForRecipient } from '@marsa/module-workflow';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';

/** Self-serve onboarding: the company's own inbound address, the signed endpoint that receives forwarded mail, the first shipment made for a first mail, and how far along it is. */
const SECRET = 'inbound-secret-for-tests-0123456789';
const DOMAIN = 'in.marsa-test.example';
const pdf = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../test-corpus/documents/05_packing_list.pdf'));
let db: Db, T: string, api: Awaited<ReturnType<typeof startApi>>, owner: Client, staff: Client;
const run = randomUUID().slice(0, 6);
const acting = <R>(t: string, fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, t, fn);
const eml = (id: string, subject: string, withPdf = true) => [`Message-ID: <${id}-${run}@forwarder.example.test>`, 'From: customer@cust.example.test', 'To: x@y', `Subject: ${subject}`, 'Date: Fri, 20 Nov 2026 09:00:00 +0000', 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="B"', '', '--B', 'Content-Type: text/plain', '', 'Please see attached.',
  ...(withPdf ? ['--B', 'Content-Type: application/pdf; name="pl.pdf"', 'Content-Disposition: attachment; filename="pl.pdf"', 'Content-Transfer-Encoding: base64', '', Buffer.concat([pdf, Buffer.from(`\n%${id}-${run}\n`)]).toString('base64').replace(/(.{76})/g, '$1\r\n')] : []), '--B--', ''].join('\r\n');
const hook = (c: { post: (p: string, b: unknown, h?: Record<string, string>) => Promise<{ status: number; body: any }> }, recipient: string, raw: string, secret = SECRET) => c.post('/webhooks/inbound-email', { recipient, raw_base64: Buffer.from(raw).toString('base64') }, { 'x-inbound-secret': secret });

beforeAll(async () => {
  process.env.REGISTER_TRIAL = 'on'; process.env.INBOUND_MAIL_DOMAIN = DOMAIN; process.env.INBOUND_WEBHOOK_SECRET = SECRET;
  db = await setupDb(); T = await newTenant(db, 'Onboard');
  const deps = testDeps(db); (deps.queue as unknown as { handler: unknown }).handler = async () => {};
  api = await startApi(deps);
  owner = await new Client(api.base).signIn((await newUser(db, T, 'owner')).email);
  staff = await new Client(api.base).signIn((await newUser(db, T, 'operations')).email);
});
afterAll(async () => { process.env.REGISTER_TRIAL = 'off'; delete process.env.INBOUND_MAIL_DOMAIN; delete process.env.INBOUND_WEBHOOK_SECRET; await api.close(); await db.end(); });

describe('the company\'s own address', () => {
  it('starts with no step done; the Owner makes the address once (random, at our domain); others cannot', async () => {
    const s0 = (await owner.get('/onboarding')).body;
    expect(s0).toMatchObject({ address: null, mailbox_connected: false, first_email_at: null, complete: false, forwarding_ready: true });
    expect(s0.steps.map((s: { done: boolean }) => s.done)).toEqual([false, false, false]);
    expect((await staff.post('/onboarding/address', {})).status).toBe(403);
    const a = (await owner.post('/onboarding/address', {})).body.address as string;
    expect(a).toMatch(new RegExp(`^in-[a-z2-7]{12}@${DOMAIN.replace(/\./g, '\\.')}$`));
    expect((await owner.post('/onboarding/address', {})).body.address).toBe(a);        // the same ever after
    expect((await owner.get('/onboarding')).body.steps[0].done).toBe(true);
  });
  it('another company\'s address is different, and an address maps to its own company only', async () => {
    const other = await newTenant(db, 'OnboardOther');
    const ou = await new Client(api.base).signIn((await newUser(db, other, 'owner')).email);
    const a = (await owner.get('/onboarding')).body.address as string, b = (await ou.post('/onboarding/address', {})).body.address as string;
    expect(a).not.toBe(b);
    expect(await tenantForRecipient(db, a)).toBe(T);
    expect(await tenantForRecipient(db, b)).toBe(other);
    expect(await tenantForRecipient(db, `Sales Team <${a.toUpperCase()}>`)).toBe(T);      // a display name and capitals do not matter
    expect(await tenantForRecipient(db, a.replace(DOMAIN, 'other.example'))).toBeNull();  // not our domain
    expect(await tenantForRecipient(db, 'in-aaaaaaaaaaaa@' + DOMAIN)).toBeNull();
    expect(await tenantForRecipient(db, 'boss@' + DOMAIN)).toBeNull();
  });
});

describe('forwarded mail', () => {
  it('needs the secret; an unknown address looks the same as a known one and does nothing', async () => {
    const c = new Client(api.base);
    const addr = (await owner.get('/onboarding')).body.address as string;
    expect((await hook(c, addr, eml('a', 'x'), 'wrong-secret-wrong-secret-wrong')).status).toBe(403);
    expect((await c.post('/webhooks/inbound-email', { recipient: addr, raw_base64: 'AA==' })).status).toBe(403);   // no secret at all
    const r = await hook(c, `in-aaaaaaaaaaaa@${DOMAIN}`, eml('b', 'x'));
    expect(r.body).toEqual({ status: 'accepted' });
    expect(await acting(T, async (tx) => Number((await tx.query(`SELECT count(*) AS n FROM mail_message`)).rows[0].n))).toBe(0);
  });
  it('a mail with a document that matches nothing starts the company\'s first shipment, files the document, and counts as one request', async () => {
    const c = new Client(api.base), addr = (await owner.get('/onboarding')).body.address as string;
    expect((await hook(c, addr, eml('first', 'Packing list for you'))).body).toEqual({ status: 'accepted' });
    const ships = await acting(T, async (tx) => (await tx.query(`SELECT reference FROM shipment`)).rows.map((r) => r.reference));
    expect(ships).toEqual(['FWD-001']);
    expect(await acting(T, async (tx) => Number((await tx.query(`SELECT count(*) AS n FROM document`)).rows[0].n))).toBe(1);
    expect(await acting(T, async (tx) => (await tx.query(`SELECT kind, counted FROM usage_request`)).rows)).toEqual([{ kind: 'forward', counted: true }]);
    const s = (await owner.get('/onboarding')).body;
    expect(s.steps.map((x: { done: boolean }) => x.done)).toEqual([true, true, false]);          // choose, first email, review still to do
    expect(s.first_document).toMatchObject({ shipment_id: expect.any(String), filename: 'pl.pdf' });
    expect(s.review_open).toBe(true);
    expect(s.complete).toBe(false);
  });
  it('the same mail again is one request and files nothing more; a mail naming a shipment goes to that shipment, not a new one', async () => {
    const c = new Client(api.base), addr = (await owner.get('/onboarding')).body.address as string;
    await hook(c, addr, eml('first', 'Packing list for you'));
    expect(await acting(T, async (tx) => Number((await tx.query(`SELECT count(*) AS n FROM usage_request`)).rows[0].n))).toBe(1);
    expect(await acting(T, async (tx) => Number((await tx.query(`SELECT count(*) AS n FROM shipment`)).rows[0].n))).toBe(1);
    await hook(c, addr, eml('second', 'Re: FWD-001 revised packing list'));
    expect(await acting(T, async (tx) => Number((await tx.query(`SELECT count(*) AS n FROM shipment`)).rows[0].n))).toBe(1);
    expect(await acting(T, async (tx) => Number((await tx.query(`SELECT count(*) AS n FROM document`)).rows[0].n))).toBe(2);
  });
  it('a mail with no document and no reference makes no shipment (it is only a mail)', async () => {
    const c = new Client(api.base), addr = (await owner.get('/onboarding')).body.address as string;
    await hook(c, addr, eml('chat', 'Hello, a question', false));
    expect(await acting(T, async (tx) => Number((await tx.query(`SELECT count(*) AS n FROM shipment`)).rows[0].n))).toBe(1);
  });
  it('the step "review" is done once the first document is reviewed', async () => {
    await acting(T, (tx) => tx.query(`UPDATE document SET status = 'applied' WHERE id = (SELECT id FROM document ORDER BY created_at LIMIT 1)`));
    const s = (await owner.get('/onboarding')).body;
    expect(s.complete).toBe(true);
    expect(s.steps.map((x: { done: boolean }) => x.done)).toEqual([true, true, true]);
  });
  it('a trial that is used up holds a forwarded mail: accepted, recorded as held, not read', async () => {
    const reg = await registerCompany(db, { companyName: 'Fwd Trial', country: 'QA', ownerName: 'F', email: `f.${run}@trial.test`, password: 'a-long-password-1' });
    await acting(reg.tenantId, (tx) => startTrial(tx, new Date()));
    await acting(reg.tenantId, (tx) => tx.query(`UPDATE tenant_plan SET trial_request_limit = 1`));
    const addr = await acting(reg.tenantId, (tx) => ensureInboundAddress(tx, reg.tenantId));
    const c = new Client(api.base);
    await hook(c, `${addr}@${DOMAIN}`, eml('t1', 'one'));
    await hook(c, `${addr}@${DOMAIN}`, eml('t2', 'two'));
    expect(await acting(reg.tenantId, async (tx) => (await tx.query(`SELECT reason FROM usage_request ORDER BY at`)).rows.map((r) => r.reason))).toEqual(['counted', 'held_over_quota']);
    expect(await acting(reg.tenantId, async (tx) => Number((await tx.query(`SELECT count(*) AS n FROM mail_message`)).rows[0].n))).toBe(1);
    expect((await acting(reg.tenantId, (tx) => onboardingState(tx, reg.tenantId))).first_email_at).not.toBeNull();
  });
});

describe('not set up', () => {
  it('without a configured domain and secret the endpoint says so and the page says forwarding is not ready', async () => {
    const d = process.env.INBOUND_MAIL_DOMAIN; delete process.env.INBOUND_MAIL_DOMAIN;
    try {
      expect((await new Client(api.base).post('/webhooks/inbound-email', { recipient: 'x@y', raw_base64: 'AA==' }, { 'x-inbound-secret': SECRET })).body).toEqual({ status: 'not_set_up' });
      expect((await owner.get('/onboarding')).body).toMatchObject({ forwarding_ready: false, address: null });
    } finally { process.env.INBOUND_MAIL_DOMAIN = d; }
  });
});
