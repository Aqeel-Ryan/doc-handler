import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { customerSendingOn, noteCustomerInbound, planCustomerMessage, sendToCustomer, type ChannelAdapter, type HttpTransport } from '@marsa/channels';
import { withTenant, type Db } from '@marsa/db';
import { Client, newTenant, newUser, setupDb, startApi, testDeps } from './helpers.ts';
import { channelTransport } from '../src/modules/whatsapp/whatsapp.controller.ts';

/**
 * WhatsApp to a customer: the customer's channel preference decides which drafts are made; sending is blocked until Meta verification is switched on; it needs a person's approval of exactly
 * the text (the ApprovalGate); and it follows WhatsApp's 24-hour rule (free text inside the window, the approved template outside it, nothing with neither). Telegram is never a customer channel.
 */
let db: Db, T: string, api: Awaited<ReturnType<typeof startApi>>;
let owner: Client, ops: Client, sales: Client, fin: Client;
const run = randomUUID().slice(0, 6);
const wire: Array<{ url: string; body: any }> = [];
const sql = <R>(fn: Parameters<typeof withTenant<R>>[2]) => withTenant(db, T, fn);
let n = 0;
const phone = () => `+9745${String(1000000 + ++n * 7919).slice(0, 7)}`;
let jobSeq = 0;

/** A shipment with an open job for a customer, whose client record has the given preference. */
async function setup(pref: { channel: 'email' | 'whatsapp' | 'both'; number?: string | null } | null) {
  const email = `buyer${++jobSeq}-${run}@cust${jobSeq}-${run}.example`;
  const shipment = (await sales.post('/shipments', { reference: `WA-${run}-${jobSeq}` })).body.id as string;
  const job = await sql(async (t) => (await t.query(`INSERT INTO job (tenant_id, reference, current_department, stage, created_by, customer_email, customer_name, shipment_id) VALUES (app_current_tenant(), $1, 'operations', 'in_transit', 'test', $2, 'Argus Trading', $3) RETURNING id`, [`JOB-WA-${run}-${jobSeq}`, email, shipment])).rows[0].id as string);
  let clientId: string | null = null;
  if (pref) {
    clientId = await sql(async (t) => (await t.query(`INSERT INTO client (tenant_id, name, name_key, emails, created_by) VALUES (app_current_tenant(), $1, $2, $3, 'test') RETURNING id`, [`Argus ${jobSeq} ${run}`, `argus${jobSeq}${run}`, [email]])).rows[0].id as string);
    const r = await owner.post(`/clients/${clientId}/notice-preference`, { channel: pref.channel, whatsapp: pref.number ?? null });
    expect(r.status).toBe(200);
  }
  return { shipment, job, email, clientId };
}
const arrive = (shipment: string) => ops.post(`/shipments/${shipment}/milestones`, { kind: 'arrived', occurred_at: '2026-11-14T08:00:00Z' });
const drafts = (job: string) => sql(async (t) => (await t.query(`SELECT id, channel, to_whatsapp, to_addrs, body, status, wa_template FROM job_message WHERE job_id = $1 AND kind = 'status_update' ORDER BY channel`, [job])).rows as Array<{ id: string; channel: string; to_whatsapp: string | null; to_addrs: string[]; body: string; status: string; wa_template: boolean | null }>);
const hashOf = async (id: string) => ((await owner.get(`/jobs/${(await sql(async (t) => (await t.query(`SELECT job_id FROM job_message WHERE id = $1`, [id])).rows[0].job_id))}/sales`)).body.messages as Array<{ id: string; content_hash: string }>).find((m) => m.id === id)!.content_hash;
const approvals = () => sql(async (t) => Number((await t.query(`SELECT count(*) AS n FROM approval WHERE kind = 'customer_notification' AND status = 'consumed'`)).rows[0].n));
const settleSandbox = (on: boolean) => sql((t) => t.query(`INSERT INTO company_setting (tenant_id, sandbox_mode, updated_by) VALUES (app_current_tenant(), $1, 'test') ON CONFLICT (tenant_id) DO UPDATE SET sandbox_mode = EXCLUDED.sandbox_mode`, [on]));

beforeAll(async () => {
  Object.assign(process.env, { WA_PHONE_NUMBER_ID: '111', WA_TOKEN: 't', WA_VERIFY_TOKEN: 'v', WA_APP_SECRET: 's' });
  delete process.env.WA_CUSTOMER_SENDING; delete process.env.WA_TEMPLATE_NAME; delete process.env.WA_TEMPLATE_LANG;
  db = await setupDb();
  T = await newTenant(db, 'CustomerWhatsApp');
  api = await startApi(testDeps(db, () => new Date('2026-11-15T10:00:00Z')));
  const mk = async (r: 'owner' | 'sales_manager' | 'operations' | 'finance') => new Client(api.base).signIn((await newUser(db, T, r)).email);
  owner = await mk('owner'); ops = await mk('operations'); sales = await mk('sales_manager'); fin = await mk('finance');
  const t: HttpTransport = { async request(url, init) { wire.push({ url, body: init?.body ? JSON.parse(init.body) : null }); return { status: 200, ok: true, json: async () => ({ messages: [{ id: `wamid.${randomUUID()}` }] }), text: async () => '', bytes: async () => new Uint8Array() }; } };
  channelTransport.current = t;
});
afterAll(async () => { channelTransport.current = undefined; delete process.env.WA_CUSTOMER_SENDING; delete process.env.WA_TEMPLATE_NAME; await api.close(); await db.end(); });

describe('the customer\'s channel preference', () => {
  it('only a person who manages clients sets it; WhatsApp needs a valid number; Telegram is not a choice', async () => {
    const { clientId } = await setup(null) as { clientId: string | null };
    const c = await sql(async (t) => (await t.query(`INSERT INTO client (tenant_id, name, name_key, created_by) VALUES (app_current_tenant(), $1, $2, 'test') RETURNING id`, [`Pref ${run}`, `pref${run}`])).rows[0].id as string);
    void clientId;
    expect((await fin.post(`/clients/${c}/notice-preference`, { channel: 'email' })).status).toBe(403);
    expect((await owner.post(`/clients/${c}/notice-preference`, { channel: 'whatsapp' })).status).toBe(400); // no number
    expect((await owner.post(`/clients/${c}/notice-preference`, { channel: 'whatsapp', whatsapp: '0555 123' })).status).toBe(400); // not international
    expect((await owner.post(`/clients/${c}/notice-preference`, { channel: 'telegram', whatsapp: '+97455512345' })).status).toBe(400);
    expect((await owner.post(`/clients/${c}/notice-preference`, { channel: 'both', whatsapp: '+974 5551 2345' })).status).toBe(200);
    expect((await owner.get(`/clients/${c}/notice-preference`)).body).toEqual({ channel: 'both', whatsapp: '+97455512345' });
    expect(await sql(async (t) => Number((await t.query(`SELECT count(*) AS n FROM audit_entry WHERE action = 'client.notice_preference'`)).rows[0].n))).toBeGreaterThanOrEqual(1);
  });
});

describe('drafts follow the preference (nothing is sent by making them)', () => {
  it('no preference, or email: one email draft, as before', async () => {
    for (const pref of [null, { channel: 'email' as const }]) {
      const s = await setup(pref);
      expect((await arrive(s.shipment)).body.customer_draft).toBe(true);
      const d = await drafts(s.job);
      expect(d.map((x) => x.channel)).toEqual(['email']);
      expect(d[0]).toMatchObject({ status: 'draft', to_addrs: [s.email] });
    }
  });
  it('WhatsApp: one WhatsApp draft to the number on file and no email draft; it is short and plain', async () => {
    const num = phone();
    const s = await setup({ channel: 'whatsapp', number: num });
    await arrive(s.shipment);
    const d = await drafts(s.job);
    expect(d).toHaveLength(1);
    expect(d[0]).toMatchObject({ channel: 'whatsapp', to_whatsapp: num, status: 'draft', to_addrs: [] });
    expect(d[0]!.body).toMatch(/Arrived/);
    expect(d[0]!.body).not.toMatch(/\n/);
    expect(wire).toHaveLength(0); // nothing left the building
  });
  it('both: an email draft AND a WhatsApp draft', async () => {
    const s = await setup({ channel: 'both', number: phone() });
    await arrive(s.shipment);
    expect((await drafts(s.job)).map((x) => x.channel)).toEqual(['email', 'whatsapp']);
  });
  it('a WhatsApp preference with no usable number on file falls back to an email draft and says why', async () => {
    const s = await setup({ channel: 'email' });
    await sql((t) => t.query(`UPDATE client SET notice_channel = 'whatsapp', notice_whatsapp = NULL WHERE id = $1`, [s.clientId]));
    await arrive(s.shipment);
    expect((await drafts(s.job)).map((x) => x.channel)).toEqual(['email']);
    expect(await sql(async (t) => (await t.query(`SELECT summary FROM job_event WHERE job_id = $1 AND kind = 'tracking.notice_channel'`, [s.job])).rows.length)).toBe(1);
  });
});

describe('sending a WhatsApp draft to a customer', () => {
  let s: Awaited<ReturnType<typeof setup>>, num: string, msg: string, hash: string;
  beforeAll(async () => {
    num = phone();
    s = await setup({ channel: 'whatsapp', number: num });
    await arrive(s.shipment);
    msg = (await drafts(s.job))[0]!.id;
    hash = await hashOf(msg);
  });
  const send = (h = hash) => owner.post(`/job-messages/${msg}/send-whatsapp`, { content_hash: h });

  it('is blocked until Meta verification is switched on: nothing is sent, nothing is approved, the draft stays a draft', async () => {
    expect(customerSendingOn({})).toBe(false);
    const before = await approvals();
    const r = await send();
    expect(r.status).toBe(409);
    expect(JSON.stringify(r.body)).toMatch(/Meta business verification/);
    expect(wire).toHaveLength(0);
    expect(await approvals()).toBe(before);
    expect((await drafts(s.job)).find((d) => d.id === msg)!.status).toBe('draft');
  });
  it('even when switched on it refuses while Sandbox is on (WhatsApp has no redirect)', async () => {
    process.env.WA_CUSTOMER_SENDING = 'on';
    await settleSandbox(true);
    const r = await send();
    expect(r.status).toBe(409);
    expect(JSON.stringify(r.body)).toMatch(/Sandbox is on/);
    expect(wire).toHaveLength(0);
  });
  it('outside the 24-hour window with no template: not sent, says why, nothing approved', async () => {
    await settleSandbox(false);
    const before = await approvals();
    const r = await send();
    expect(r.status).toBe(409);
    expect(JSON.stringify(r.body)).toMatch(/24 hours.*template/);
    expect(wire).toHaveLength(0);
    expect(await approvals()).toBe(before);
    expect((await drafts(s.job)).find((d) => d.id === msg)!.status).toBe('failed'); // can be tried again
  });
  it('a changed text needs a new approval: the old hash is refused; another channel\'s send route refuses it too', async () => {
    expect((await send('0'.repeat(64))).status).toBe(409);
    const email = await owner.post(`/job-messages/${msg}/send`, { content_hash: hash });
    expect(email.status).toBe(409);
  });
  it('outside the window WITH the approved template: only the template goes, the text as its one parameter, with the approval recorded', async () => {
    process.env.WA_TEMPLATE_NAME = 'shipment_update'; process.env.WA_TEMPLATE_LANG = 'en';
    const before = await approvals();
    const r = await send();
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: 'sent', channel: 'whatsapp', template: true, window_open: false });
    expect(wire).toHaveLength(1);
    expect(wire[0]!.body).toMatchObject({ to: num.replace(/^\+/, ''), type: 'template', template: { name: 'shipment_update', language: { code: 'en' } } });
    expect(JSON.stringify(wire[0]!.body)).toContain('Arrived');
    expect(await approvals()).toBe(before + 1);
    expect((await drafts(s.job)).find((d) => d.id === msg)).toMatchObject({ status: 'sent', wa_template: true });
    expect((await send()).status).toBe(409); // sent once; a second click cannot send again
    expect(wire).toHaveLength(1);
  });
  it('inside the window (the customer wrote in the last 24 hours) free text goes as written, not as a template', async () => {
    const num2 = phone();
    const s2 = await setup({ channel: 'whatsapp', number: num2 });
    await arrive(s2.shipment);
    const m2 = (await drafts(s2.job))[0]!.id;
    await noteCustomerInbound(db, num2, new Date(Date.now() - 3_600_000));
    wire.length = 0;
    const r = await owner.post(`/job-messages/${m2}/send-whatsapp`, { content_hash: await hashOf(m2) });
    expect(r.body).toMatchObject({ status: 'sent', template: false, window_open: true });
    expect(wire[0]!.body).toMatchObject({ type: 'text' });
  });
  it('a person without the right to send cannot', async () => {
    const s3 = await setup({ channel: 'whatsapp', number: phone() });
    await arrive(s3.shipment);
    const m3 = (await drafts(s3.job))[0]!.id;
    expect((await ops.post(`/job-messages/${m3}/send-whatsapp`, { content_hash: await hashOf(m3) })).status).toBeGreaterThanOrEqual(403); // not Operations' to send (403, or 404 where it cannot see the job)
  });
});

describe('the rules in the code, not only in the route', () => {
  const NOW = new Date('2026-11-15T10:00:00Z');
  it('the 24-hour rule: inside = text, outside = template, outside with none = blocked', () => {
    const tpl = { name: 't', language: 'en' };
    expect(planCustomerMessage({ lastInboundAt: new Date('2026-11-14T11:00:00Z'), now: NOW, template: null }).mode).toBe('text');
    expect(planCustomerMessage({ lastInboundAt: new Date('2026-11-14T09:00:00Z'), now: NOW, template: tpl }).mode).toBe('template');
    expect(planCustomerMessage({ lastInboundAt: null, now: NOW, template: tpl }).mode).toBe('template');
    expect(planCustomerMessage({ lastInboundAt: null, now: NOW, template: null }).mode).toBe('blocked');
  });
  it('Telegram is never a customer channel, whatever the plan or grant', async () => {
    const tg: ChannelAdapter = { kind: 'telegram', verify: () => ({ ok: true }), parse: () => [], async send() { throw new Error('must not be reached'); }, async fetchMedia() { throw new Error('no'); } };
    expect(await sendToCustomer(tg, '123456789', 'hi', { mode: 'text' }, undefined as never)).toMatchObject({ sent: false, error: expect.stringMatching(/WhatsApp or email/) });
  });
  it('a blocked plan sends nothing even with a grant', async () => {
    let called = false;
    const wa: ChannelAdapter = { kind: 'whatsapp', verify: () => ({ ok: true }), parse: () => [], async send() { called = true; return { ok: true }; }, async fetchMedia() { throw new Error('no'); } };
    expect(await sendToCustomer(wa, '+97455512345', 'hi', { mode: 'blocked', reason: 'x' }, undefined as never)).toMatchObject({ sent: false });
    expect(called).toBe(false);
  });
});
