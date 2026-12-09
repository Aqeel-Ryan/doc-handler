// FAILURE-BEHAVIOUR.md, through the API with fakes only (the FAKE send door, a store that can be switched off, a model that always fails).
// Nothing lost, nothing sent twice, the person told plainly. No real mail server, store or model is touched.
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
import { fakeOutbox } from '../src/modules/send/doors.ts';
import { STORAGE_DOWN } from '../src/common/storage.ts';

/** A store that can be made to fail, as an unreachable S3 would. */
class SwitchableStore extends MemoryObjectStore {
  down = { put: false, get: false };
  override async put(key: string, bytes: Uint8Array, contentType: string) { if (this.down.put) throw new Error('connect ECONNREFUSED 127.0.0.1:4576'); return super.put(key, bytes, contentType); }
  override async get(key: string, versionId?: string | null) { if (this.down.get) throw new Error('connect ECONNREFUSED 127.0.0.1:4576'); return super.get(key, versionId); }
}
const store = new SwitchableStore();
/** The model is down: every call fails. */
const downReader = { id: 'down', async readJson(): Promise<unknown> { throw new Error('model API 529 overloaded'); } };

let server: Server, base = '', tenant = '';
type Who = { cookie: string; csrf: string; id: string };
let sara: Who;
const PW = 'correct-horse-battery';
const cookieOf = (h: Headers) => (h.get('set-cookie') ?? '').split(';')[0]!;
async function call(method: string, path: string, who?: { cookie: string; csrf: string }, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(who ? { cookie: who.cookie, 'x-csrf-token': who.csrf } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text();
  return { status: r.status, json: t && t.startsWith('{') ? JSON.parse(t) : null, text: t };
}
async function signIn(email: string): Promise<Who> {
  const r = await fetch(base + '/auth/sign-in', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PW }) });
  const cookie = cookieOf(r.headers);
  const me = (await call('GET', '/me', { cookie, csrf: '' })).json;
  return { cookie, csrf: me.csrf as string, id: me.user.id as string };
}
const sql = <T>(fn: (tx: import('@spot/db').Tx) => Promise<T>) => withTenant(appDb(), tenant, fn);
const form = () => ({
  customer: { name: 'Zebrafinch Trading Company', email: 'quillon@zebrafinch-trading.test', contactName: 'Quillon' },
  lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 2 } },
  cargo: { goods: 'Tiles', weightKg: '24000' }, incoterm: 'FOB', source: 'form',
});
async function rfqWithOption(): Promise<string> {
  const r = await call('POST', '/rfqs', sara, form());
  expect(r.status, r.text).toBe(201);
  const id = r.json.id as string;
  expect((await call('POST', `/rfqs/${id}/customer-address/confirm`, sara)).status).toBe(200);   // a typed address is confirmed by a person before a quotation goes
  await sql(async (tx) => {
    const o = (await tx.query(
      `INSERT INTO quote_option (tenant_id, rfq_id, run_id, partner_quote_ids, partner_names, currency, price, complete, eligible, valid_until, transit_days, routing)
       VALUES (app_current_tenant(), $1, gen_random_uuid(), ARRAY[gen_random_uuid()], ARRAY['Quetzal Partner'], 'USD', 1000, true, true, '2099-01-01', 20, 'direct') RETURNING id`, [id])).rows[0].id;
    await tx.query(`UPDATE rfq SET chosen_option_id = $2, stage = 'quote' WHERE id = $1`, [id, o]);
  });
  return id;
}
const draft = (id: string) => call('POST', `/rfqs/${id}/quotation`, sara, { validUntil: '2099-12-31', marginPct: 12.5, language: 'en', showRouting: true });
async function makeDraft(id: string) { const r = await draft(id); expect(r.status, r.text).toBe(200); return { mid: r.json.messageId as string, hash: r.json.draft.hash as string }; }
const send = (id: string, mid: string, hash: string) => call('POST', `/rfqs/${id}/messages/${mid}/send`, sara, { content_hash: hash });
const row = (mid: string) => sql(async (tx) => (await tx.query(`SELECT status, error, claimed_by FROM rfq_message WHERE id = $1`, [mid])).rows[0]);

beforeAll(async () => {
  setPdfRendererForTests(async () => new TextEncoder().encode('%PDF-1.4 fake quotation'));
  await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ('CNSHA','CN','Shanghai','1-------','test'), ('QAHMD','QA','BGN/PCGN1956 - HAMAD','1-------','test') ON CONFLICT DO NOTHING`);
  const app = await createApp({ db: appDb(), now: () => new Date(), reader: downReader as never, files: { store: sealedObjectStore(store), scanner: { scan: async () => ({ clean: true }) } as never } });
  await app.listen(0, '127.0.0.1');
  server = app.getHttpServer();
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const c = await bootCompany(appDb(), { name: 'Failure Freight', country: 'QA', ownerEmail: 'owner@fail.test' });
  tenant = c.tenantId;
  await acceptInvite(appDb(), c.inviteToken, 'Olivia Owner', PW);
  const inv = await inviteVia(appDb(), tenant, 'sara@fail.test', 'coordinator');
  await acceptInvite(appDb(), inv.token, 'Sara Coordinator', PW);
  sara = await signIn('sara@fail.test');
  await sql(async (tx) => {
    await tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address, send_allowed) VALUES (app_current_tenant(), $1, 'personal', 'imap', 'sara@fail.test', true)`, [sara.id]);
    await tx.query(`UPDATE company_setting SET aqeel_enabled = true`);
  });
});
afterAll(async () => {
  if (hadFake === undefined) delete process.env.E2E_FAKE_SEND; else process.env.E2E_FAKE_SEND = hadFake;
  server?.close();
  setPdfRendererForTests(null);
  // the company's starter aliases point at the test places: they and the lanes go first, then the places (shared reference rows)
  await sql(async (tx) => { await tx.query(`DELETE FROM rfq_lane`); await tx.query(`DELETE FROM company_port_alias`); }).catch((e) => console.error('CLEANUP-FAILURE', e.message));
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code IN ('CNSHA','QAHMD')`).catch((e) => console.error('CLEANUP-FAILURE', e.message));
  await closeDbs();
});

describe('a send that fails halfway: the mail server took it, then our record failed', () => {
  it('the person is told it went and not to send again; the message stays claimed; a second Send is refused; exactly one mail left', async () => {
    const id = await rfqWithOption();
    const d = await makeDraft(id);
    const o = ownerDb();
    await o.query(`CREATE OR REPLACE FUNCTION spot_test_record_fails() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.status = 'sent' AND NEW.id = '${d.mid}'::uuid THEN RAISE EXCEPTION 'database unavailable'; END IF; RETURN NEW; END $$`);
    await o.query(`DROP TRIGGER IF EXISTS spot_test_record_fails ON rfq_message`);
    await o.query(`CREATE TRIGGER spot_test_record_fails BEFORE UPDATE ON rfq_message FOR EACH ROW EXECUTE FUNCTION spot_test_record_fails()`);
    const before = fakeOutbox.mails.length;
    try {
      const r = await send(id, d.mid, d.hash);
      expect(r.status, r.text).toBe(500);
      expect(r.json.error).toMatchObject({ code: 'sent_not_recorded', message: 'The mail was sent, but Spot could not record it. Do not send it again: check your Sent folder. The message stays locked so it cannot go twice.' });
      expect(fakeOutbox.mails.length).toBe(before + 1);
      expect(await row(d.mid)).toMatchObject({ status: 'sending', claimed_by: sara.id });
      // the person (or a double click, or a retry) presses Send again: nothing goes
      expect((await send(id, d.mid, d.hash)).status).toBe(409);
      expect((await call('POST', `/rfqs/${id}/messages/${d.mid}/reopen`, sara)).status).toBe(409);   // only a FAILED message can be opened again
    } finally {
      await o.query(`DROP TRIGGER IF EXISTS spot_test_record_fails ON rfq_message`);
      await o.query(`DROP FUNCTION IF EXISTS spot_test_record_fails()`);
    }
    expect((await send(id, d.mid, d.hash)).status).toBe(409);   // still claimed after the database is back
    expect(fakeOutbox.mails.length).toBe(before + 1);
  });
});

describe('the mail provider fails during Send', () => {
  it('an error after the mail was handed over: failed, with a reason that says it may have gone; reopening is a person\'s choice; one mail per Send', async () => {
    const id = await rfqWithOption();
    const d = await makeDraft(id);
    const before = fakeOutbox.mails.length;
    fakeOutbox.failNext = 'socket hang up after DATA';
    const r = await send(id, d.mid, d.hash);
    expect(r.status, r.text).toBe(502);
    expect(r.json.error).toMatchObject({ code: 'send_unsure', message: 'The mail server did not answer properly, so the mail may have gone. Check your Sent folder before you open it again and send.' });
    expect(await row(d.mid)).toMatchObject({ status: 'failed', error: 'The mail server did not answer properly: the mail may have gone. Check your Sent folder before trying again.', claimed_by: null });
    expect((await send(id, d.mid, d.hash)).json.error.code).toBe('not_a_draft');   // no automatic retry
    expect(fakeOutbox.mails.length).toBe(before);
    expect((await call('POST', `/rfqs/${id}/messages/${d.mid}/reopen`, sara)).status).toBe(200);
    expect((await send(id, d.mid, d.hash)).status).toBe(200);
    expect(fakeOutbox.mails.length).toBe(before + 1);
  });
});

describe('file storage is down', () => {
  it('making a quotation: a plain 503, nothing half made; when storage is back the same request works', async () => {
    const id = await rfqWithOption();
    store.down.put = true;
    try {
      const r = await draft(id);
      expect(r.status).toBe(503);
      expect(r.json.error).toMatchObject({ code: 'storage_down', message: STORAGE_DOWN });
      expect(await sql(async (tx) => (await tx.query(`SELECT count(*)::int AS n FROM customer_quote WHERE rfq_id = $1`, [id])).rows[0].n)).toBe(0);
      expect(await sql(async (tx) => (await tx.query(`SELECT count(*)::int AS n FROM rfq_message WHERE rfq_id = $1 AND kind = 'quotation'`, [id])).rows[0].n)).toBe(0);
    } finally { store.down.put = false; }
    expect((await draft(id)).status).toBe(200);
  });

  it('showing the PDF: a plain 503; sending a quotation whose PDF cannot be read: nothing sent, failed with a plain reason, and it can be sent once storage is back', async () => {
    const id = await rfqWithOption();
    const d = await makeDraft(id);
    store.down.get = true;
    const before = fakeOutbox.mails.length;
    try {
      const pdf = await call('GET', `/rfqs/${id}/quotation/pdf`, sara);
      expect(pdf.status).toBe(503);
      expect(pdf.json.error).toMatchObject({ code: 'storage_down', message: STORAGE_DOWN });
      const r = await send(id, d.mid, d.hash);
      expect(r.status, r.text).toBe(502);
      expect(r.json.error).toMatchObject({ code: 'send_failed', message: 'The quotation PDF could not be read from file storage. Nothing was sent. Try again in a few minutes.' });
      expect(await row(d.mid)).toMatchObject({ status: 'failed', error: 'The quotation PDF could not be read from file storage. Nothing was sent. Try again in a few minutes.' });
      expect(fakeOutbox.mails.length).toBe(before);
    } finally { store.down.get = false; }
    expect((await call('POST', `/rfqs/${id}/messages/${d.mid}/reopen`, sara)).status).toBe(200);
    expect((await send(id, d.mid, d.hash)).status).toBe(200);
    expect(fakeOutbox.mails.length).toBe(before + 1);
  });
});

describe('the model is down', () => {
  it('Aqeel says plainly that it cannot read free questions, and points at what still works (en and ar)', async () => {
    const en = await call('POST', '/aqeel/ask', sara, { question: 'which of my customers seem unhappy lately and why' });
    expect(en.status, en.text).toBe(200);
    expect(en.json.answer).toContain('I cannot read free questions right now. The buttons still work');
    expect(en.json.cards).toEqual([]);
    const ar = await fetch(base + '/aqeel/ask', { method: 'POST', headers: { 'content-type': 'application/json', cookie: `${sara.cookie}; lang=ar`, 'x-csrf-token': sara.csrf }, body: JSON.stringify({ question: 'أي العملاء غير راضين مؤخرا ولماذا' }) });
    expect(ar.status).toBe(200);
    expect(((await ar.json()) as { answer: string }).answer).toContain('لا أستطيع قراءة الأسئلة الحرة الآن');
  });

  it('a new RFQ typed on the form is made by the rules: the model being down changes nothing', async () => {
    const r = await call('POST', '/rfqs', sara, form());
    expect(r.status, r.text).toBe(201);
  });
});
