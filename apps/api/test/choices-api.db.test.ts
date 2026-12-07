import 'reflect-metadata';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptInvite } from '@spot/access';
import { withTenant } from '@spot/db';
import { choiceValue, footerOnReplies, saveChoice } from '@spot/kernel';
import { ccCommonByDefault } from '@spot/mail';
import { appDb, bootCompany, closeDbs, inviteVia } from '../../../tools/dev/testkit.ts';
import { createApp } from '../src/app.module.ts';

/**
 * ASK-ONCE CHOICES over the API (decision 18; step 3d): a coordinator is asked once, the answer is kept for that person only and read by the code that decides (cc, footer, quotation routing); the others
 * (the Admin, the Owner, a manager) have no choices at all (404); a value that is not an option, or a key that is not on the list, is refused.
 */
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
  const c = await bootCompany(appDb(), { name: 'Choice Freight', country: 'QA', ownerEmail: 'owner@choice.test', alsoCoordinator: false });
  tenant = c.tenantId;
  await acceptInvite(appDb(), c.inviteToken, 'Olivia Owner', PW);
  owner = await signIn('owner@choice.test');
  admin = await signIn(c.adminEmail);
  const who: Record<string, Who> = {};
  for (const [email, name, key, role] of [['sara@choice.test', 'Sara Coordinator', 'sara', 'coordinator'], ['omar@choice.test', 'Omar Coordinator', 'omar', 'coordinator'], ['mina@choice.test', 'Mina Manager', 'manager', 'manager']] as const) {
    const inv = await inviteVia(appDb(), tenant, email, role);
    await acceptInvite(appDb(), inv.token, name, PW);
    who[key] = await signIn(email);
  }
  ({ sara, omar, manager } = who as Record<string, Who> as never);
});
afterAll(async () => { server?.close(); await closeDbs(); });

const sql = <T>(fn: (tx: import('@spot/db').Tx) => Promise<T>) => withTenant(appDb(), tenant, fn);

describe('ask-once choices', () => {
  it('pending lists the unanswered choices asked about, with both languages; an answer is kept for that person only and is not asked again', async () => {
    const first = await call('GET', '/me/choices/pending?keys=cc_common,quotation_routing', sara);
    expect(first.status, first.text).toBe(200);
    expect(first.json.choices.map((c: { key: string }) => c.key)).toEqual(['cc_common', 'quotation_routing']);
    expect(first.json.choices[0].question.ar).toMatch(/[؀-ۿ]/);
    expect(first.json.values).toEqual({ cc_common: 'yes', quotation_routing: 'hide' });   // the product's own answers until the person answers
    const put = await call('PUT', '/me/choices/cc_common', sara, { value: 'no' });
    expect(put.status, put.text).toBe(200);
    const after = await call('GET', '/me/choices/pending?keys=cc_common,quotation_routing', sara);
    expect(after.json.choices.map((c: { key: string }) => c.key)).toEqual(['quotation_routing']);
    expect(after.json.values.cc_common).toBe('no');
    const other = await call('GET', '/me/choices/pending?keys=cc_common', omar);
    expect(other.json.choices.map((c: { key: string }) => c.key)).toEqual(['cc_common']);   // another coordinator is still asked
    await sql(async (tx) => {
      expect(await ccCommonByDefault(sara.id, { tx })).toBe(false);   // the code that decides reads each person's own answer
      expect(await ccCommonByDefault(omar.id, { tx })).toBe(true);
    });
  });
  it('the footer choice is asked only of someone who has a footer; a change replaces the answer; the audit holds only the two codes', async () => {
    expect((await call('GET', '/me/choices/pending?keys=footer_on_replies', sara)).json.choices).toEqual([]);   // no footer yet: nothing to decide
    expect((await call('PUT', '/me/footer', sara, { lines: ['Sara Coordinator', 'Choice Freight'] })).status).toBe(200);
    expect((await call('GET', '/me/choices/pending?keys=footer_on_replies', sara)).json.choices.map((c: { key: string }) => c.key)).toEqual(['footer_on_replies']);
    await call('PUT', '/me/choices/footer_on_replies', sara, { value: 'new_only' });
    await sql(async (tx) => {
      expect(await footerOnReplies(sara.id, { tx })).toBe(false);
      expect(await choiceValue({ tx }, sara.id, 'footer_on_replies')).toBe('new_only');
      const a = (await tx.query(`SELECT data FROM audit_entry WHERE action = 'choice.saved' ORDER BY id DESC LIMIT 1`)).rows[0];
      expect(a.data).toEqual({ key: 'footer_on_replies', value: 'new_only' });
    });
    expect((await call('PUT', '/me/choices/footer_on_replies', sara, { value: 'all' })).status).toBe(409);   // with Aqeel on a given answer is changed by asking Aqeel
    await sql(async (tx) => { await saveChoice(tx, { userId: sara.id, key: 'footer_on_replies', value: 'all', actor: 'test' }); expect(await footerOnReplies(sara.id, { tx })).toBe(true); });
  });
  it('a choice whose consumer is not built is never listed as pending and cannot be saved (404); one that is built is asked only when what it controls has come up for the person (409 not_asked_yet)', async () => {
    const all = 'passed_on_moment,shipper_details_in_booking,plain_yes_from_customer,partner_deadline_passed,quotation_layout,draft_language_unknown,quotation_routing,cc_common,footer_on_replies';
    const r = await call('GET', `/me/choices/pending?keys=${all}`, omar);
    for (const k of ['partner_deadline_passed', 'quotation_layout']) expect(r.json.choices.map((c: { key: string }) => c.key), k).not.toContain(k);
    expect((await call('PUT', '/me/choices/partner_deadline_passed', omar, { value: 'wait_for_me' })).status).toBe(404);
    // round 2.3: choices 1, 2 and 3 are built, and asked only where they apply: omar holds no won RFQ and has had no plain yes, so none is asked and none can be saved yet
    for (const k of ['passed_on_moment', 'shipper_details_in_booking', 'plain_yes_from_customer']) expect(r.json.choices.map((c: { key: string }) => c.key), k).not.toContain(k);
    for (const [k, v] of [['passed_on_moment', 'partner_reply'], ['shipper_details_in_booking', 'name_only'], ['plain_yes_from_customer', 'record_won']] as const) {
      const put = await call('PUT', `/me/choices/${k}`, omar, { value: v });
      expect(put.status, k).toBe(409); expect(put.json.error.code).toBe('not_asked_yet');
    }
  });
  it('"My choices" (decision 39) exists only while Aqeel is off for the company, lists only the caller\'s own answers, and a change is refused while Aqeel is on', async () => {
    await call('PUT', '/me/choices/quotation_routing', omar, { value: 'show' });
    expect((await call('GET', '/me/choices', omar)).status).toBe(409);   // Aqeel is on: the page does not exist (the screen answers 404)
    const again = await call('PUT', '/me/choices/quotation_routing', omar, { value: 'hide' });
    expect(again.status).toBe(409); expect(again.json.error.code).toBe('answered');   // changed by asking Aqeel
    expect((await call('PATCH', '/settings/system', admin, { aqeelEnabled: false })).status).toBe(200);
    try {
      const mine = await call('GET', '/me/choices', omar);
      expect(mine.status, mine.text).toBe(200);
      expect(mine.json.choices.map((c: { key: string; value: string }) => [c.key, c.value])).toEqual([['quotation_routing', 'show']]);
      expect(mine.json.choices[0].question.en).toMatch(/routed/);   // the same words as the question
      expect((await call('POST', '/me/choices/change', omar, { key: 'quotation_routing', value: 'hide' })).status).toBe(200);   // changed on the page
      expect((await call('GET', '/me/choices', omar)).json.choices[0].value).toBe('hide');
      expect((await call('GET', '/me/choices', sara)).json.choices.map((c: { key: string }) => c.key)).not.toContain('quotation_routing');   // not Omar's answers
      for (const who of [admin, owner, manager]) expect((await call('GET', '/me/choices', who)).status).toBe(404);   // nobody else has the page
    } finally { await call('PATCH', '/settings/system', admin, { aqeelEnabled: true }); }
    expect((await call('GET', '/me/choices', omar)).status).toBe(409);
  });
  it('refuses a value that is not an option (422), a key that is not on the list (404), an unknown field (400), and everyone who does not write mail (404)', async () => {
    expect((await call('PUT', '/me/choices/cc_common', sara, { value: 'maybe' })).status).toBe(422);
    expect((await call('PUT', '/me/choices/send_without_asking', sara, { value: 'yes' })).status).toBe(404);
    expect((await call('PUT', '/me/choices/cc_common', sara, { value: 'yes', extra: 1 })).status).toBe(400);
    for (const who of [admin, owner, manager]) {
      expect((await call('GET', '/me/choices/pending?keys=cc_common', who)).status).toBe(404);
      expect((await call('PUT', '/me/choices/cc_common', who, { value: 'yes' })).status).toBe(404);
    }
  });
});
