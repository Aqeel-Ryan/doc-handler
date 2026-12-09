// The REVISED QUOTATION (decision 53) end to end through the API, with the FAKE door (E2E_FAKE_SEND=1): nothing here talks to a mail server, and no real mail is ever sent.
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

let server: Server, base = '', tenant = '';
type Who = { cookie: string; csrf: string; id: string };
let owner: Who, admin: Who, sara: Who, omar: Who, mina: Who;
const PW = 'correct-horse-battery';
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

beforeAll(async () => {
  setPdfRendererForTests(async () => new TextEncoder().encode('%PDF-1.4 fake quotation'));
  await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ('CNSHA','CN','Shanghai','1-------','test'), ('QAHMD','QA','BGN/PCGN1956 - HAMAD','1-------','test') ON CONFLICT DO NOTHING`);
  const app = await createApp({ db: appDb(), now: () => new Date(), files: { store: sealedObjectStore(new MemoryObjectStore()), scanner: { scan: async () => ({ clean: true }) } as never } });
  await app.listen(0, '127.0.0.1');
  server = app.getHttpServer();
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const c = await bootCompany(appDb(), { name: 'Revision API Freight', country: 'QA', ownerEmail: 'owner@revision.test' });
  tenant = c.tenantId;
  await acceptInvite(appDb(), c.inviteToken, 'Olivia Owner', PW);
  owner = await signIn('owner@revision.test');
  admin = await signIn(c.adminEmail);
  expect((await call('PATCH', '/settings/policy', owner, { defaultMarginPct: 12 })).status).toBe(200);   // the Owner SETS a default markup: a new company has none (MARSA supplies no figure)
  for (const [email, name, key] of [['sara@revision.test', 'Sara Coordinator', 'sara'], ['omar@revision.test', 'Omar Coordinator', 'omar']] as const) {
    const inv = await inviteVia(appDb(), tenant, email, 'coordinator');
    await acceptInvite(appDb(), inv.token, name, PW);
    if (key === 'sara') sara = await signIn(email); else omar = await signIn(email);
  }
  const minv = await inviteVia(appDb(), tenant, 'mina@revision.test', 'manager');
  await acceptInvite(appDb(), minv.token, 'Mina Manager', PW);
  mina = await signIn('mina@revision.test');
  expect((await call('PATCH', '/settings/system', admin, { managersEnabled: true })).status).toBe(200);
  expect((await call('PUT', `/team/users/${omar.id}/manager`, admin, { managerId: mina.id })).status).toBe(200);
  await sql(async (tx) => {
    await tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address, send_allowed) VALUES (app_current_tenant(), $1, 'personal', 'imap', 'omar@revision.test', true)`, [omar.id]);
    await tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address, send_allowed) VALUES (app_current_tenant(), $1, 'personal', 'imap', 'sara@revision.test', true)`, [sara.id]);
    await tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address, send_allowed) VALUES (app_current_tenant(), $1, 'common', 'imap', 'rfq@revision.test', false)`, [owner.id]);
  });
});
afterAll(async () => {
  // the fake door is for this file only: the other API tests must not see its routes
  if (hadFake === undefined) delete process.env.E2E_FAKE_SEND; else process.env.E2E_FAKE_SEND = hadFake;
  server?.close();
  setPdfRendererForTests(null);
  await sql(async (tx) => { await tx.query(`DELETE FROM partner_route`); await tx.query(`DELETE FROM rfq_lane`); await tx.query(`DELETE FROM company_port_alias`); }).catch(() => undefined);
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code IN ('CNSHA','QAHMD')`).catch(() => undefined);
  await closeDbs();
});


let n = 0;
const uniq = () => `${Date.now().toString(36)}${++n}`;
const form = () => {
  const u = uniq();
  return {
    customer: { name: `Revision Trading ${u}`, email: `ahmed@revision-${u}.test`, contactName: 'Ahmed' },
    lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 2 } },
    cargo: { goods: 'Tiles', weightKg: '24000' }, incoterm: 'FOB', source: 'form',
  };
};
const quotation = (over: Record<string, unknown> = {}) => ({ validUntil: '2099-12-31', marginPct: 12.5, language: 'en', showRouting: false, ...over });
const sendIt = (id: string, mid: string, hash: string, who: Who = sara) => call('POST', `/rfqs/${id}/messages/${mid}/send`, who, { content_hash: hash });
/** An RFQ with one partner quote (USD 900), compared, with the quotation made through Review the price (version 1) and SENT. */
async function sentRfq(who: Who = sara, approve?: Who): Promise<{ id: string; partnerId: string; quoteId: string; v1: { mid: string; hash: string } }> {
  const id = (await call('POST', '/rfqs', who, form())).json.id as string;
  expect((await call('POST', `/rfqs/${id}/customer-address/confirm`, who)).status).toBe(200);
  await sql(async (tx) => { await tx.query(`UPDATE rfq SET incoterm = NULL, stage = 'sourcing' WHERE id = $1`, [id]); });
  const p = (await call('POST', '/partners', who, { name: `Alpha Lines ${uniq()}`, emails: [`rates@alpha-${uniq()}.test`] })).json;
  const q = await call('POST', `/rfqs/${id}/sourcing/quotes`, who, { partnerId: p.id, currency: 'USD', unit_amount: 900, unit: 'lump_sum', transit_days: 25, valid_until: '2099-01-01', routing: 'direct' });
  expect(q.status, q.text).toBe(200);
  const run = await call('POST', `/rfqs/${id}/compare/run`, who);
  expect(run.status, run.text).toBe(200);
  const r = await call('POST', `/rfqs/${id}/review-price`, who, { option: { id: run.json.options[0].id }, coverage: { answer: 'yes' }, quotation: quotation() });
  expect(r.status, r.text).toBe(200);
  if (approve) await approveAll(id, approve);
  const s = await sendIt(id, r.json.messageId, r.json.draft.hash, who);
  expect(s.status, s.text).toBe(200);
  return { id, partnerId: p.id as string, quoteId: q.json.quoteId as string, v1: { mid: r.json.messageId, hash: r.json.draft.hash } };
}
/** The manager approves every pending request of the RFQ (what the Owner's policy asks for). */
async function approveAll(id: string, manager: Who) {
  const reqs = (await call('GET', `/rfqs/${id}/approvals`, manager)).json.requests as Array<{ id: string; status: string }>;
  for (const x of reqs.filter((r) => r.status === 'pending')) expect((await call('POST', `/rfqs/${id}/approvals/${x.id}/approve`, manager, {})).status).toBe(200);
}
/** The customer's change, applied by the person (the one amendment route): the containers go from 2 to 3. */
async function applyChange(id: string, who: Who = sara) {   // (the apply route is a person's click)
  const pid = await sql(async (tx) => (await tx.query(`INSERT INTO amendment_proposal (tenant_id, rfq_id, kind, changes) VALUES (app_current_tenant(), $1, 'change', $2) RETURNING id`, [id, JSON.stringify({ containers: { from: 2, to: 3 } })])).rows[0].id as string);
  return call('POST', `/rfqs/${id}/amendments/${pid}/apply`, who);
}
/** The partner answers the changed request: a new quote (USD 950), compared, ready to review. */
async function reQuote(id: string, partnerId: string, amount = 950, who: Who = sara): Promise<string> {
  const q = await call('POST', `/rfqs/${id}/sourcing/quotes`, who, { partnerId, currency: 'USD', unit_amount: amount, unit: 'lump_sum', transit_days: 25, valid_until: '2099-01-01', routing: 'direct' });
  expect(q.status, q.text).toBe(200);
  const run = await call('POST', `/rfqs/${id}/compare/run`, who);
  expect(run.status, run.text).toBe(200);
  return run.json.options[0].id as string;
}
const versions = (id: string) => sql(async (tx) => (await tx.query(`SELECT version, status, replaced_by_version, replaced_at, sent_at FROM customer_quote WHERE rfq_id = $1 ORDER BY version`, [id])).rows);
const revisionAt = (id: string) => sql(async (tx) => (await tx.query(`SELECT revision_opened_at FROM rfq WHERE id = $1`, [id])).rows[0].revision_opened_at as Date | null);

describe('the revised quotation, end to end (decision 53)', () => {
  it('[answered:sent_quotation_locks_until_change] while a sent quotation stands and no change was applied, comparing, choosing and a new version are refused (as before)', async () => {
    const { id } = await sentRfq();
    const run = await call('POST', `/rfqs/${id}/compare/run`, sara);
    expect(run.status).toBe(409);   // (the stage is awaiting: the comparison is closed for that reason as well as for the sent quotation)
    const opt = (await call('GET', `/rfqs/${id}/compare`, sara)).json.options[0].id;
    expect((await call('POST', `/rfqs/${id}/compare/choose`, sara, { optionId: opt })).status).toBe(409);
    expect((await call('POST', `/rfqs/${id}/quotation/revise`, sara, quotation())).status).toBe(409);
    expect((await call('POST', `/rfqs/${id}/review-price`, sara, { option: { id: opt }, quotation: quotation() })).status).toBe(409);
    expect((await versions(id)).map((v) => v.status)).toEqual(['sent']);
    expect(await revisionAt(id)).toBeNull();
  });

  it('[answered:revised_version_replaces_on_send] [answered:coverage_carried_into_revision] the change opens the revision; version 2 is made through Review the price beside the sent one, says it replaces it, and Send marks version 1 replaced; version 1 stays openable', async () => {
    const { id, partnerId, v1 } = await sentRfq();
    fakeOutbox.mails.length = 0;
    const ap = await applyChange(id);
    expect(ap.status, ap.text).toBe(200);
    expect(ap.json.revisionOpened).toBe(1);
    expect(await revisionAt(id)).not.toBeNull();
    // the customer still holds version 1: it is untouched, and the screens say a revision is open
    expect((await versions(id)).map((v) => [v.version, v.status, v.replaced_by_version])).toEqual([[1, 'sent', null]]);
    const optionId = await reQuote(id, partnerId);
    const cmp = (await call('GET', `/rfqs/${id}/compare`, sara)).json;
    expect(cmp).toMatchObject({ quotationSent: false, revision: { standingVersion: 1 } });
    const view0 = (await call('GET', `/rfqs/${id}/quotation`, sara)).json;
    expect(view0.revision).toEqual({ open: true, standingVersion: 1 });
    expect(view0.quotation).toMatchObject({ version: 1, status: 'sent' });
    // version 2 through Review the price (the one request): the same answers, the same checks
    const r = await call('POST', `/rfqs/${id}/review-price`, sara, { option: { id: optionId }, quotation: quotation({ marginPct: 10 }) });
    expect(r.status, r.text).toBe(200);
    expect(r.json.quotation).toMatchObject({ version: 2, status: 'draft', cost: 950, replaces: { version: 1 } });
    expect(r.json.draft.body).toMatch(/This replaces our quotation of \d{1,2} [A-Z][a-z]{2} \d{4} \(version 1\)\./);
    expect(r.json.draft.subject).toMatch(/\(version 2\)$/);
    expect((await versions(id)).map((v) => [v.version, v.status, v.replaced_by_version])).toEqual([[1, 'sent', null], [2, 'draft', null]]);   // nothing replaced until Send
    const mid = await sql(async (tx) => (await tx.query(`SELECT status FROM rfq_message WHERE id = $1`, [v1.mid])).rows[0].status);
    expect(mid).toBe('sent');
    // Send: the one route, every check; a wrong hash is refused first and nothing changes
    expect((await sendIt(id, r.json.messageId, 'f'.repeat(64))).status).toBe(409);
    expect((await versions(id)).map((v) => v.status)).toEqual(['sent', 'draft']);
    expect(fakeOutbox.mails).toHaveLength(0);
    const s = await sendIt(id, r.json.messageId, r.json.draft.hash);
    expect(s.status, s.text).toBe(200);
    expect(fakeOutbox.mails).toHaveLength(1);
    const rows = await versions(id);
    expect(rows.map((v) => [v.version, v.status, v.replaced_by_version])).toEqual([[1, 'superseded', 2], [2, 'sent', null]]);
    expect(rows[0]!.replaced_at).not.toBeNull();
    expect(await revisionAt(id)).toBeNull();
    // the earlier one is shown as replaced and can still be opened read-only: summary, mail and PDF
    const view = (await call('GET', `/rfqs/${id}/quotation`, sara)).json;
    expect(view.quotation).toMatchObject({ version: 2, status: 'sent', replaces: { version: 1 } });
    expect(view.history).toHaveLength(1);
    expect(view.history[0]).toMatchObject({ version: 1, status: 'superseded', replacedByVersion: 2 });
    expect(view.revision).toEqual({ open: false, standingVersion: null });
    const old = await call('GET', `/rfqs/${id}/quotation/version?version=1`, sara);
    expect(old.status, old.text).toBe(200);
    expect(old.json.quotation).toMatchObject({ version: 1, status: 'superseded', replacedByVersion: 2, sell: 1012.5 });
    expect(old.json.draft).toMatchObject({ kind: 'quotation', status: 'sent' });
    expect(old.json.draft.body).not.toMatch(/replaces/i);
    expect((await call('GET', `/rfqs/${id}/quotation/version?version=9`, sara)).status).toBe(404);
    expect((await call('GET', `/rfqs/${id}/quotation/version?version=1`, omar)).status).toBe(404);
    expect((await fetch(`${base}/rfqs/${id}/quotation/pdf?version=1`, { headers: { cookie: sara.cookie } })).status).toBe(200);
    // the timeline and the audit say it
    const kinds = await sql(async (tx) => (await tx.query(`SELECT kind FROM timeline_event WHERE rfq_id = $1`, [id])).rows.map((x) => x.kind as string));
    expect(kinds).toEqual(expect.arrayContaining(['quotation.revision_opened', 'quotation.drafted', 'quotation.replaced']));
    // the new version stands again: the comparison and the choice are closed as before
    expect((await call('POST', `/rfqs/${id}/compare/run`, sara)).status).toBe(409);
    expect((await call('POST', `/rfqs/${id}/quotation/revise`, sara, quotation())).status).toBe(409);
  });

  it('[answered:withdrawn_revision_leaves_earlier_standing] a withdrawn new draft leaves the earlier version valid and standing, and the revision open; a second change keeps it open and the stale draft is not sent', async () => {
    const { id, partnerId } = await sentRfq();
    expect((await applyChange(id)).status).toBe(200);
    const optionId = await reQuote(id, partnerId);
    const r = await call('POST', `/rfqs/${id}/review-price`, sara, { option: { id: optionId }, quotation: quotation() });
    expect(r.status, r.text).toBe(200);
    expect((await call('DELETE', `/rfqs/${id}/quotation`, sara)).status).toBe(200);
    expect((await versions(id)).map((v) => [v.version, v.status, v.replaced_by_version])).toEqual([[1, 'sent', null], [2, 'withdrawn', null]]);
    expect(await revisionAt(id)).not.toBeNull();
    expect((await call('GET', `/rfqs/${id}/quotation`, sara)).json.quotation).toMatchObject({ version: 1, status: 'sent' });
    expect(await sql(async (tx) => (await tx.query(`SELECT status FROM rfq_message WHERE id = $1`, [r.json.messageId])).rows[0].status)).toBe('cancelled');
    // a new try, then the customer changes the request again before it is sent: the draft rests on options that were set aside, so Send refuses it
    const again = await call('POST', `/rfqs/${id}/review-price`, sara, { option: { id: optionId }, quotation: quotation() });
    expect(again.status, again.text).toBe(200);
    expect((await applyChange(id)).status).toBe(200);
    expect(await revisionAt(id)).not.toBeNull();
    fakeOutbox.mails.length = 0;
    const s = await sendIt(id, again.json.messageId, again.json.draft.hash);
    expect(s.status, s.text).toBe(409);
    expect(s.json.error.code).toBe('quotation_not_current');
    expect(fakeOutbox.mails).toHaveLength(0);
    expect((await versions(id)).map((v) => v.status)).toEqual(['sent', 'withdrawn', 'draft']);
  });

  it('[answered:revised_version_send_checks_again] the new version is checked again at Send: its own validity, its own content hash, a manager\'s approval asked again (never carried from version 1) and the sanctions check', async () => {
    // validity (decision 56) and the content hash
    const a = await sentRfq();
    expect((await applyChange(a.id)).status).toBe(200);
    const optionId = await reQuote(a.id, a.partnerId);
    const past = await call('POST', `/rfqs/${a.id}/review-price`, sara, { option: { id: optionId }, quotation: quotation({ validUntil: '2020-01-01' }) });
    expect(past.status).toBe(400);
    expect((await versions(a.id)).map((v) => v.status)).toEqual(['sent']);   // the refusal changed nothing (all or nothing)
    const r = await call('POST', `/rfqs/${a.id}/review-price`, sara, { option: { id: optionId }, quotation: quotation({ validUntil: '2098-06-30' }) });
    expect(r.status, r.text).toBe(200);
    expect(r.json.quotation.validUntil).toBe('2098-06-30');
    const edited = await call('PATCH', `/rfqs/${a.id}/quotation/message`, sara, { body: `${r.json.draft.body}\nP.S. Thank you.` });
    expect(edited.status).toBe(200);
    fakeOutbox.mails.length = 0;
    expect((await sendIt(a.id, r.json.messageId, r.json.draft.hash)).status).toBe(409);   // the hash of what was read before the edit
    expect((await sendIt(a.id, r.json.messageId, edited.json.hash)).status).toBe(200);
    expect(fakeOutbox.mails).toHaveLength(1);

    // approval: the Owner's policy asks the manager for every markup; version 1 was approved, version 2 is asked again and waits
    expect((await call('PATCH', '/settings/policy', owner, { approvalMarkupPolicy: 'always' })).status).toBe(200);
    try {
      const b = await sentRfq(omar, mina);
      expect((await applyChange(b.id, omar)).status).toBe(200);
      const opt2 = await reQuote(b.id, b.partnerId, 950, omar);
      const r2 = await call('POST', `/rfqs/${b.id}/review-price`, omar, { option: { id: opt2 }, quotation: quotation() });
      expect(r2.status, r2.text).toBe(200);
      expect(r2.json.approval).toMatchObject({ blocked: true });
      fakeOutbox.mails.length = 0;
      const waiting = await sendIt(b.id, r2.json.messageId, r2.json.draft.hash, omar);
      expect(waiting.status).toBe(409);
      expect(waiting.json.error.code).toBe('waiting_for_approval');
      expect(fakeOutbox.mails).toHaveLength(0);
      expect((await versions(b.id)).map((v) => v.status)).toEqual(['sent', 'draft']);   // version 1 stays what the customer holds while version 2 waits
      await approveAll(b.id, mina);
      expect((await sendIt(b.id, r2.json.messageId, r2.json.draft.hash, omar)).status).toBe(200);
      expect((await versions(b.id)).map((v) => [v.status, v.replaced_by_version])).toEqual([['superseded', 2], ['sent', null]]);
    } finally {
      expect((await call('PATCH', '/settings/policy', owner, { approvalMarkupPolicy: 'none' })).status).toBe(200);
    }

    // sanctions: a list that matches the customer blocks the Send of the new version, and version 1 keeps standing
    const c = await sentRfq();
    const customerName = await sql(async (tx) => (await tx.query(`SELECT c.name FROM rfq r JOIN customer c ON c.id = r.customer_id WHERE r.id = $1`, [c.id])).rows[0].name as string);
    expect((await applyChange(c.id)).status).toBe(200);
    const opt3 = await reQuote(c.id, c.partnerId);
    const r3 = await call('POST', `/rfqs/${c.id}/review-price`, sara, { option: { id: opt3 }, quotation: quotation() });
    expect(r3.status, r3.text).toBe(200);
    const csv = `ref,type,name,name_ar,aliases,country,dob,id_numbers,remarks\nSYN-9,entity,${customerName},,,,,,SYNTHETIC\n`;
    expect((await call('POST', '/sanctions/lists/import', admin, { name: 'Hit Watch', format: 'csv', content: csv, listDate: new Date().toISOString().slice(0, 10) })).status).toBe(200);
    fakeOutbox.mails.length = 0;
    const blocked = await sendIt(c.id, r3.json.messageId, r3.json.draft.hash);
    expect(blocked.status).toBe(409);
    expect(blocked.json.error.code).toBe('sanctions_blocked');
    expect(fakeOutbox.mails).toHaveLength(0);
    expect((await versions(c.id)).map((v) => v.status)).toEqual(['sent', 'draft']);
  });
});
