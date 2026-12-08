import 'reflect-metadata';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptInvite } from '@spot/access';
import { withTenant } from '@spot/db';
import { CHOICES, PLANNER_CHOICES } from '@spot/kernel';
import { appDb, bootCompany, closeDbs, inviteVia } from '../../../tools/dev/testkit.ts';
import { createApp } from '../src/app.module.ts';

/** THE LCL DIGEST SWITCH over the API (decisions 50 and 51): asked once, only when THIS person has a quotation on an LCL lane; off until answered; one person's answer never reaches another; the address is INSIDE the company only. */
interface Who { cookie: string; csrf: string; id: string }
const PW = 'correct-horse-battery';
let server: Server, base = '', tenant = '';
let sara: Who, omar: Who, owner: Who, admin: Who, manager: Who;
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

beforeAll(async () => {
  const app = await createApp({ db: appDb(), now: () => new Date(), files: null });
  await app.listen(0, '127.0.0.1');
  server = app.getHttpServer();
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const c = await bootCompany(appDb(), { name: 'LCL Freight', country: 'QA', ownerEmail: 'owner@lcl.test', alsoCoordinator: false });
  tenant = c.tenantId;
  await acceptInvite(appDb(), c.inviteToken, 'Olivia Owner', PW);
  owner = await signIn('owner@lcl.test');
  admin = await signIn(c.adminEmail);
  const who: Record<string, Who> = {};
  for (const [email, name, key, role] of [['sara@lcl.test', 'Sara Coordinator', 'sara', 'coordinator'], ['omar@lcl.test', 'Omar Coordinator', 'omar', 'coordinator'], ['mina@lcl.test', 'Mina Manager', 'manager', 'manager']] as const) {
    const inv = await inviteVia(appDb(), tenant, email, role);
    await acceptInvite(appDb(), inv.token, name, PW);
    who[key] = await signIn(email);
  }
  ({ sara, omar, manager } = who as Record<string, Who> as never);
});
afterAll(async () => { server?.close(); await closeDbs(); });

const sql = <T>(fn: (tx: import('@spot/db').Tx) => Promise<T>) => withTenant(appDb(), tenant, fn);


const DOMAIN = 'lcl.test';
beforeAll(async () => { await sql((tx) => tx.query(`INSERT INTO company_domain (tenant_id, domain) VALUES (app_current_tenant(), $1) ON CONFLICT DO NOTHING`, [DOMAIN])); });

/** A quotation by `who` on an LCL RFQ (rows only, as the quotation service makes them). */
async function quoteOnLcl(who: Who, mode = 'LCL') {
  await sql(async (tx) => {
    const rfq = (await tx.query(`INSERT INTO rfq (tenant_id, reference, assignee_id, created_by_id) VALUES (app_current_tenant(), $1, $2, $2) RETURNING id`, [`RFQ-2026-${Math.floor(Math.random() * 90000) + 1000}`, who.id])).rows[0].id as string;
    await tx.query(`INSERT INTO rfq_lane (tenant_id, rfq_id, seq, mode, origin_text, dest_text, equipment) VALUES (app_current_tenant(), $1, 1, $2, 'Shanghai', 'Hamad', '{"cbm": 5, "kg": 900}')`, [rfq, mode]);
    const opt = (await tx.query(`INSERT INTO quote_option (tenant_id, rfq_id, run_id, partner_quote_ids, partner_names, currency, price, complete, routing, transit_days) VALUES (app_current_tenant(), $1, gen_random_uuid(), ARRAY[gen_random_uuid()], ARRAY['P'], 'USD', 100, true, 'direct', 20) RETURNING id`, [rfq])).rows[0].id as string;
    await tx.query(`INSERT INTO customer_quote (tenant_id, rfq_id, version, option_id, currency, cost_amount, margin_pct, sell_amount, margin_confirmed_by, valid_until, status, created_by) VALUES (app_current_tenant(), $1, 1, $2, 'USD', 100, 10, 110, $3, '2099-01-01', 'draft', $3)`, [rfq, opt, who.id]);
  });
}
const pending = async (who: Who) => (await call('GET', '/me/choices/pending?keys=lcl_digest', who)).json.choices.map((c: { key: string }) => c.key) as string[];

describe('the LCL digest question', () => {
  it('is asked only after THIS person has a quotation on an LCL lane: not before, not for a quotation on another mode, not because someone else has one', async () => {
    expect(await pending(sara)).toEqual([]);
    const early = await call('PUT', '/me/choices/lcl_digest', sara, { value: 'on' });   // not asked yet: the server refuses the answer too
    expect(early.status).toBe(409);
    expect(early.json.error.code).toBe('not_asked_yet');
    expect((await call('GET', '/me/lcl-digest', sara)).json.answered).toBe(false);
    await quoteOnLcl(omar);   // another person's LCL quotation
    expect(await pending(sara)).toEqual([]);
    await quoteOnLcl(sara, 'FCL');
    expect(await pending(sara)).toEqual([]);
    await quoteOnLcl(sara);
    expect(await pending(sara)).toEqual(['lcl_digest']);
    const p = (await call('GET', '/me/choices/pending?keys=lcl_digest', sara)).json;
    expect(p.values.lcl_digest).toBe('off');   // off until the person answers
    const c = p.choices[0];
    expect(c.options.map((o: { value: string }) => o.value)).toEqual(['on', 'off']);
    for (const t of [c.question, ...c.options.flatMap((o: any) => [o.label, o.line])]) { expect(t.en.length).toBeGreaterThan(3); expect(t.ar).toMatch(/[؀-ۿ]/); }
    expect(c.options[0].line.en).toMatch(/no prices/);   // one line on what each option does
  });

  it('A answers on: A is not asked again and has it on; B (who also quoted on an LCL lane) is still asked, still off, and nothing of B changed', async () => {
    expect((await call('PUT', '/me/choices/lcl_digest', sara, { value: 'on' })).status).toBe(200);
    expect(await pending(sara)).toEqual([]);
    expect((await call('GET', '/me/lcl-digest', sara)).json).toMatchObject({ on: true, answered: true, address: null });
    expect(await pending(omar)).toEqual(['lcl_digest']);   // B's own first quotation made it pending for B only
    expect((await call('GET', '/me/lcl-digest', omar)).json).toMatchObject({ on: false, answered: false });
    expect((await call('PUT', '/me/choices/lcl_digest', sara, { value: 'off' })).status).toBe(409);   // answered once; a change is a change
  });

  it('with Aqeel ON a change goes through Aqeel only (decisions 39, 51): the plain route says ask Aqeel, the card\'s own press changes it; with Aqeel OFF the page changes it (the card route is proved in the Aqeel tests); B is unaffected in both directions', async () => {
    await sql((tx) => tx.query(`UPDATE company_setting SET aqeel_enabled = true`));
    expect((await call('POST', '/me/choices/change', sara, { key: 'lcl_digest', value: 'off' })).status).toBe(409);
    expect((await call('GET', '/me/lcl-digest', sara)).json.on).toBe(true);
    await sql((tx) => tx.query(`UPDATE company_setting SET aqeel_enabled = false`));
    const ch = await call('POST', '/me/choices/change', sara, { key: 'lcl_digest', value: 'off' });
    expect(ch.status, ch.text).toBe(200);
    expect((await call('GET', '/me/lcl-digest', sara)).json.on).toBe(false);
    expect((await call('GET', '/me/lcl-digest', omar)).json).toMatchObject({ on: false, answered: false });
    expect((await call('PUT', '/me/choices/lcl_digest', omar, { value: 'on' })).status).toBe(200);
    expect((await call('GET', '/me/lcl-digest', omar)).json.on).toBe(true);
    expect((await call('GET', '/me/lcl-digest', sara)).json.on).toBe(false);
    // every choice says "ask Aqeel" while Aqeel is on
    await sql((tx) => tx.query(`UPDATE company_setting SET aqeel_enabled = true`));
    expect((await call('POST', '/me/choices/change', sara, { key: 'lcl_digest', value: 'on' })).status).toBe(409);
    expect((await call('POST', '/me/choices/change', sara, { key: 'cc_common', value: 'no' })).status).toBe(409);
    // the saved answers: one row per person
    const rows = await sql(async (tx) => (await tx.query(`SELECT user_id, value FROM user_choice WHERE key = 'lcl_digest' ORDER BY value`)).rows);
    expect(rows).toEqual([{ user_id: sara.id, value: 'off' }, { user_id: omar.id, value: 'on' }].sort((a, b) => a.value.localeCompare(b.value)));
  });

  it('Aqeel\'s planner names the key: it is on the ask-once list and on the planner\'s list (batch 2 recording run)', () => {
    expect(CHOICES.map((c) => c.key)).toContain('lcl_digest');
    expect(PLANNER_CHOICES.map((c) => c.key)).toContain('lcl_digest');
    expect(PLANNER_CHOICES).toHaveLength(26);   // round 4.3 added choice 11 (the WhatsApp follow-up, decision 69); round 5.0 the fifteen WhatsApp updates (12 to 26): the planner prompt is recorded again in round 5.3
  });

  it('nobody but a person who writes mail has it (404): the Admin, the Owner who is not a coordinator, a manager', async () => {
    for (const who of [admin, owner, manager]) {
      expect((await call('GET', '/me/lcl-digest', who)).status).toBe(404);
      expect((await call('PUT', '/me/lcl-digest/address', who, { address: `a@${DOMAIN}` })).status).toBe(404);
    }
  });
});

describe('the address is INSIDE the company, one per person', () => {
  it('a display-name form or a quoted form is not an address: refused whatever the company domain is', async () => {
    for (const address of [`a@${DOMAIN} <evil@x.com>`, `"a@b"@${DOMAIN}`, `<a@${DOMAIN}>`, `a@${DOMAIN}, b@x.com`]) {
      const r = await call('PUT', '/me/lcl-digest/address', sara, { address });
      expect(r.status, address).toBe(422);
    }
    expect((await call('GET', '/me/lcl-digest', sara)).json.address).toBeNull();
  });
  it('an outside address is refused (422) and nothing is saved; an inside one is saved for that person only', async () => {
    const out = await call('PUT', '/me/lcl-digest/address', sara, { address: 'boss@outside-company.test' });
    expect(out.status).toBe(422);
    expect(out.json.error.code).toBe('outside_address');
    expect((await call('GET', '/me/lcl-digest', sara)).json.address).toBeNull();
    expect((await call('PUT', '/me/lcl-digest/address', sara, { address: 'not an address' })).status).toBe(422);
    const ok = await call('PUT', '/me/lcl-digest/address', sara, { address: `Operations@${DOMAIN}` });
    expect(ok.status, ok.text).toBe(200);
    expect((await call('GET', '/me/lcl-digest', sara)).json.address).toBe(`operations@${DOMAIN}`);
    expect((await call('GET', '/me/lcl-digest', omar)).json.address).toBeNull();   // B's is not A's
    expect((await call('PUT', '/me/lcl-digest/address', omar, { address: `omar.boss@${DOMAIN}` })).status).toBe(200);
    expect((await call('GET', '/me/lcl-digest', sara)).json.address).toBe(`operations@${DOMAIN}`);
  });
  it('the digests a person sees are their own', async () => {
    await sql(async (tx) => {
      await tx.query(`INSERT INTO lcl_digest (tenant_id, user_id, week_start, to_addr, subject, body, rfq_count) VALUES (app_current_tenant(), $1, '2026-11-09', $2, 'LCL RFQs, week of 2026-11-09', 'SARA ONLY', 1), (app_current_tenant(), $3, '2026-11-09', $2, 'LCL RFQs, week of 2026-11-09', 'OMAR ONLY', 1)`, [sara.id, `operations@${DOMAIN}`, omar.id]);
    });
    const a = (await call('GET', '/me/lcl-digest', sara)).json, b = (await call('GET', '/me/lcl-digest', omar)).json;
    expect(a.digests.map((d: any) => d.body)).toEqual(['SARA ONLY']);
    expect(b.digests.map((d: any) => d.body)).toEqual(['OMAR ONLY']);
  });
});
