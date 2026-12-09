// AFTER WON through the API and THE Send route, with the FAKE door (E2E_FAKE_SEND=1): nothing here talks to a mail server. The protection document, the booking confirmation, the checks of the Send route on the two new
// kinds, "Passed on by me", and who may reach what. Every mail below is one press of Send; Won, an answer and a draft send nothing.
const hadFake = process.env.E2E_FAKE_SEND;
process.env.E2E_FAKE_SEND = '1';
import 'reflect-metadata';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptInvite } from '@spot/access';
import { withTenant, type Tx } from '@spot/db';
import { pdfEngineAvailable, setPdfRendererForTests } from '@spot/quoting/pdf';
import { createHash } from 'node:crypto';
import { MemoryObjectStore } from '@spot/storage';
import { fileKeyIdOf, sealedObjectStore } from '@spot/kernel';

/** Remembers what was kept and what was deleted again, so a test can see that no object is left without its row. */
class TrackedStore extends MemoryObjectStore {
  kept = new Set<string>();
  override async put(key: string, bytes: Uint8Array, type?: string) { this.kept.add(key); return super.put(key, bytes, type); }
  override async purge(key: string) { this.kept.delete(key); return super.purge(key); }
}
const store = new TrackedStore();
const sealedStore = sealedObjectStore(store);   // round 5.2: the API is given the sealed store; `store` is the raw one under it
import { appDb, closeDbs, ownerDb, bootCompany, inviteVia } from '../../../tools/dev/testkit.ts';
import { createApp } from '../src/app.module.ts';
import { fakeOutbox } from '../src/modules/send/doors.ts';

type Who = { cookie: string; csrf: string; id: string };
let server: Server, base = '', tenant = '';
let owner: Who, admin: Who, sara: Who, omar: Who;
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
const sql = <T>(fn: (tx: Tx) => Promise<T>) => withTenant(appDb(), tenant, fn);
const CUSTOMER = 'Zebrafinch Trading Company';
const SHIPPER = 'Hanbo Manufacturing Ltd', CONSIGNEE = 'Doha Imports LLC';
const PDF = (tag: string) => Buffer.from(`%PDF-1.4 ${tag}`).toString('base64');
const upload = (who: Who, name: string, tag = name) => call('POST', '/settings/protection-document', who, { name, data: PDF(tag) });
const send = (id: string, mid: string, hash: string, who: Who = sara) => call('POST', `/rfqs/${id}/messages/${mid}/send`, who, { content_hash: hash });
const view = async (id: string, mid: string, who: Who = sara) => (await call('GET', `/rfqs/${id}/messages/${mid}`, who)).json;
let seq = 0;

/** A WON RFQ of Sara's with one partner on the accepted option (rows by SQL; the outcome through the API, so the legs are made the way the product makes them). */
async function wonRfq(o: { parties?: 'mail' | 'person' | null; who?: Who; shipper?: string } = {}): Promise<{ id: string; partnerId: string; legId: string }> {
  const who = o.who ?? sara;
  const id = (await call('POST', '/rfqs', who, {
    customer: { name: `${CUSTOMER} ${++seq}`, email: `quillon${seq}@zebrafinch-trading.test`, contactName: 'Quillon Pemberton' },
    lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 2 } },
    cargo: { goods: 'Tiles', weightKg: '24000' }, incoterm: 'FOB', source: 'form',
  })).json.id as string;
  const partnerId = await sql(async (tx) => {
    const p = (await tx.query(`INSERT INTO freight_partner (tenant_id, name, name_norm, kind, country, emails, language, created_by) VALUES (app_current_tenant(), $1, $2, 'shipping_line', 'CN', ARRAY[$3], 'en', 'test') RETURNING id`, [`Han River Lines ${seq}`, `han river lines ${seq}`, `rates${seq}@han-river.test`])).rows[0].id as string;
    const pq = (await tx.query(`INSERT INTO partner_quote (tenant_id, rfq_id, partner_id, currency, unit_amount, unit, total_amount, transit_days, carrier, source, status) VALUES (app_current_tenant(), $1, $2, 'USD', 1000, 'per_container', 2000, 28, 'MSC', 'hand', 'selected') RETURNING id`, [id, p])).rows[0].id as string;
    const opt = (await tx.query(`INSERT INTO quote_option (tenant_id, rfq_id, run_id, partner_quote_ids, partner_names, currency, price, complete, routing, transit_days) VALUES (app_current_tenant(), $1, gen_random_uuid(), ARRAY[$2::uuid], ARRAY['Han River'], 'USD', 2000, true, 'direct', 28) RETURNING id`, [id, pq])).rows[0].id as string;
    await tx.query(`INSERT INTO customer_quote (tenant_id, rfq_id, version, option_id, currency, cost_amount, margin_pct, sell_amount, margin_confirmed_by, valid_until, language, status, created_by, sent_at) VALUES (app_current_tenant(), $1, 1, $2, 'USD', 2000, 12, 2240, $3, '2099-01-01', 'en', 'sent', $3, now())`, [id, opt, who.id]);
    await tx.query(`UPDATE rfq SET chosen_option_id = $2, stage = 'awaiting' WHERE id = $1`, [id, opt]);
    if (o.parties) await tx.query(`INSERT INTO rfq_party (tenant_id, rfq_id, role, name, country, address_text, source, created_by) VALUES (app_current_tenant(), $1, 'shipper', $2, 'CN', '12 Harbour Road, Ningbo', $4, 'test'), (app_current_tenant(), $1, 'consignee', $3, 'QA', 'Salwa Road, Doha', $4, 'test')`, [id, o.shipper ?? SHIPPER, CONSIGNEE, o.parties]);
    return p;
  });
  const before = fakeOutbox.mails.length;
  const won = await call('POST', `/rfqs/${id}/outcome`, who, { outcome: 'won' });
  expect(won.status, won.text).toBe(200);
  expect(fakeOutbox.mails.length, 'Won sends nothing').toBe(before);
  const legId = (await sql((tx) => tx.query(`SELECT id FROM booking_leg WHERE rfq_id = $1`, [id]))).rows[0].id as string;
  return { id, partnerId, legId };
}
const protectionOn = (cases: { customer?: boolean; partner?: boolean }) => call('PATCH', '/settings/system', admin, { partnerProtectionEnabled: true, protectionCaseNewCustomer: !!cases.customer, protectionCaseNewPartner: !!cases.partner });

beforeAll(async () => {
  setPdfRendererForTests(async () => new TextEncoder().encode('%PDF-1.4 fake'));
  await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ('CNSHA','CN','Shanghai','1-------','test'), ('QAHMD','QA','BGN/PCGN1956 - HAMAD','1-------','test') ON CONFLICT DO NOTHING`);
  const app = await createApp({ db: appDb(), now: () => new Date(), files: { store: sealedStore, scanner: { scan: async () => ({ clean: true }) } as never } });
  await app.listen(0, '127.0.0.1');
  server = app.getHttpServer();
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const c = await bootCompany(appDb(), { name: 'Booking API Freight', country: 'QA', ownerEmail: 'owner@booking.test' });
  tenant = c.tenantId;
  await acceptInvite(appDb(), c.inviteToken, 'Olivia Owner', PW);
  owner = await signIn('owner@booking.test');
  admin = await signIn(c.adminEmail);
  for (const [email, name, key] of [['sara@booking.test', 'Sara Coordinator', 'sara'], ['omar@booking.test', 'Omar Coordinator', 'omar']] as const) {
    const inv = await inviteVia(appDb(), tenant, email, 'coordinator');
    await acceptInvite(appDb(), inv.token, name, PW);
    if (key === 'sara') sara = await signIn(email); else omar = await signIn(email);
  }
  await sql((tx) => tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address, send_allowed) VALUES (app_current_tenant(), $1, 'personal', 'imap', 'sara@booking.test', true)`, [sara.id]));
});
afterAll(async () => {
  if (hadFake === undefined) delete process.env.E2E_FAKE_SEND; else process.env.E2E_FAKE_SEND = hadFake;
  server?.close();
  setPdfRendererForTests(null);
  await sql(async (tx) => { await tx.query(`DELETE FROM partner_route`); await tx.query(`DELETE FROM rfq_lane`); await tx.query(`DELETE FROM company_port_alias`); }).catch(() => undefined);
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code IN ('CNSHA','QAHMD')`).catch(() => undefined);
  await closeDbs();
});

describe('the company document: the Owner only, a PDF, versions', () => {
  it('only the Owner uploads and replaces it (403 for a coordinator and the Admin); a PDF of at most 10 MB; a replacement is a new version and the old one stays on record', async () => {
    expect((await upload(sara, 'a.pdf')).status).toBe(403);
    expect((await upload(admin, 'a.pdf')).status).toBe(403);
    expect((await call('GET', '/settings/protection-document', sara)).status).toBe(403);
    expect((await call('POST', '/settings/protection-document', owner, { name: 'a.pdf', data: Buffer.from('not a pdf at all').toString('base64') })).status).toBe(422);
    expect((await call('POST', '/settings/protection-document', owner, { name: 'a.pdf' })).status).toBe(400);
    const one = await upload(owner, 'Partner-protection.pdf', 'one');
    expect(one.status, one.text).toBe(200); expect(one.json).toMatchObject({ version: 1, replaced: false });
    const two = await upload(owner, 'Partner-protection-2.pdf', 'two');
    expect(two.json).toMatchObject({ version: 2, replaced: true });
    const cur = (await call('GET', '/settings/protection-document', owner)).json;
    expect(cur.current).toMatchObject({ version: 2, filename: 'Partner-protection-2.pdf' });
    expect(cur.history).toHaveLength(1); expect(cur.history[0]).toMatchObject({ version: 1 });
    expect((await sql((tx) => tx.query(`SELECT count(*)::int AS n FROM company_document WHERE replaced_at IS NULL`))).rows[0].n).toBe(1);
    expect((await sql((tx) => tx.query(`SELECT action FROM audit_entry WHERE action LIKE 'company_document.%' ORDER BY id`))).rows.map((r) => r.action)).toEqual(['company_document.uploaded', 'company_document.replaced']);
  });
});

describe('the protection document through the Send route', () => {
  it('Won sends nothing; Yes writes a DRAFT; [check:protection_document_current] a replaced document refuses Send until the draft is brought up to date; one press sends one mail with the document and nothing of the customer', async () => {
    expect((await protectionOn({ customer: true })).status).toBe(200);
    const { id, legId } = await wonRfq();
    const b = (await call('GET', `/rfqs/${id}/booking`, sara)).json;
    expect(b).toMatchObject({ rfqStatus: 'won', protectionOn: true, canEdit: true });
    expect(b.legs[0]).toMatchObject({ state: 'asking', cases: ['new_customer'] });
    const before = fakeOutbox.mails.length;
    const yes = await call('POST', `/rfqs/${id}/booking/legs/${legId}/protection`, sara, { answer: 'yes' });
    expect(yes.status, yes.text).toBe(200);
    expect(fakeOutbox.mails.length).toBe(before);   // a draft: nothing was sent
    const mid = yes.json.messageId as string;
    const v1 = await view(id, mid);
    expect(v1).toMatchObject({ kind: 'partner_protection', status: 'draft', attachment: { filename: 'Partner-protection-2.pdf' } });
    // the Owner replaces the document after the draft was made
    expect((await upload(owner, 'Partner-protection-3.pdf', 'three')).status).toBe(200);
    expect((await call('GET', `/rfqs/${id}/booking`, sara)).json.legs[0].documentReplaced).toBe(true);
    const refused = await send(id, mid, v1.hash);
    expect(refused.status).toBe(409); expect(refused.json.error.code).toBe('document_replaced');
    expect(fakeOutbox.mails.length).toBe(before);
    const fresh = await call('POST', `/rfqs/${id}/booking/legs/${legId}/refresh-protection`, sara);
    expect(fresh.status, fresh.text).toBe(200);
    const v2 = await view(id, mid);
    expect(v2.hash).not.toBe(v1.hash); expect(v2.attachment.filename).toBe('Partner-protection-3.pdf');
    expect((await send(id, mid, v1.hash)).status).toBe(409);   // the old hash is not what is stored now
    const ok = await send(id, mid, v2.hash);
    expect(ok.status, ok.text).toBe(200);
    expect(fakeOutbox.mails.length).toBe(before + 1);
    const mail = fakeOutbox.mails.at(-1)!;
    expect(mail.attachments).toHaveLength(1);
    expect(mail.attachments[0]).toMatchObject({ filename: 'Partner-protection-3.pdf', mimeType: 'application/pdf' });
    for (const x of [CUSTOMER, 'Pemberton', 'Shanghai', 'tiles', 'USD']) expect(`${mail.subject}\n${mail.text}`, x).not.toContain(x);
    expect((await call('GET', `/rfqs/${id}/booking`, sara)).json.legs[0].state).toBe('protection_sent');
    const logged = (await sql((tx) => tx.query(`SELECT data FROM audit_entry WHERE action = 'protection.drafted' AND entity_id = $1`, [legId]))).rows[0].data;
    expect(logged).toMatchObject({ document_version: 2 });   // each message records which file it was made with
  });

  it('[check:protection_resolved_before_booking] [check:booking_reply_read] a tampered draft that names the customer is refused at Send (422, the no-customer rule for the new kind); a booking confirmation is refused until the protection step is over and the reply was read', async () => {
    const { id, legId } = await wonRfq({ parties: 'person' });
    const yes = await call('POST', `/rfqs/${id}/booking/legs/${legId}/protection`, sara, { answer: 'yes' });
    const mid = yes.json.messageId as string;
    await sql((tx) => tx.query(`UPDATE rfq_message SET body = body || $2 WHERE id = $1`, [mid, `\nFor ${CUSTOMER} ${seq}.`]));
    const bad = await send(id, mid, (await view(id, mid)).hash);
    expect(bad.status).toBe(422); expect(bad.json.error.code).toBe('customer_in_partner_message');
    // a booking confirmation made out of turn (here by SQL) is not sent while the leg still asks about the protection document
    const m2 = (await sql((tx) => tx.query(
      `INSERT INTO rfq_message (tenant_id, rfq_id, kind, recipient_basis, to_addrs, subject, body, language, partner_id, leg_id, created_by) VALUES (app_current_tenant(), $1, 'partner_booking', 'partner', ARRAY['rates@han-river.test'], 's', 'b', 'en', (SELECT partner_id FROM booking_leg WHERE id = $2), $2, 'user:test') RETURNING id`, [id, legId]))).rows[0].id as string;
    await sql((tx) => tx.query(`UPDATE booking_leg SET protection_message_id = NULL, protection_answer = NULL, answered_at = NULL, answered_by = NULL, confirmation_message_id = $2 WHERE id = $1`, [legId, m2]));
    const early = await send(id, m2, (await view(id, m2)).hash);
    expect(early.status).toBe(409); expect(early.json.error.code).toBe('booking_blocked');
    // the protection step was answered Yes, sent and replied to, but the reply was not read
    await sql(async (tx) => {
      await tx.query(`UPDATE rfq_message SET status = 'sent', sent_at = now() WHERE id = $1`, [mid]);
      await tx.query(`UPDATE booking_leg SET protection_message_id = $2, protection_answer = 'yes', answered_at = now(), answered_by = $3 WHERE id = $1`, [legId, mid, sara.id]);
      await tx.query(`INSERT INTO partner_reply (tenant_id, rfq_id, partner_id, source, subject, body, received_at, purpose) VALUES (app_current_tenant(), $1, (SELECT partner_id FROM booking_leg WHERE id = $2), 'pasted', 'Re', 'Signed', now(), 'protection')`, [id, legId]);
    });
    const unread = await send(id, m2, (await view(id, m2)).hash);
    expect(unread.status).toBe(409); expect(unread.json.error.code).toBe('booking_blocked'); expect(unread.json.error.message).toContain('Read the partner');
  });
});

describe('the booking confirmation through the Send route', () => {
  it('[check:booking_parties_complete] refused until the shipper and consignee are named and checked; then a draft with the partner\'s own rate, one mail, no customer and no cost; Booking confirmed, the two documents and "Passed on by me"', async () => {
    await call('PATCH', '/settings/system', admin, { partnerProtectionEnabled: false });
    const { id, legId } = await wonRfq({ parties: 'mail', shipper: 'Sanctioned Exports Company' });
    const no = await call('POST', `/rfqs/${id}/booking/legs/${legId}/draft`, sara);
    expect(no.status).toBe(409); expect(no.json.error.message).toContain('Looks right');   // a party read from the customer's mail is checked by a person first
    expect((await call('POST', `/rfqs/${id}/booking/parties/confirm`, omar)).status).toBe(404);   // not his RFQ
    expect((await call('POST', `/rfqs/${id}/booking/parties/confirm`, sara)).status).toBe(200);
    const before = fakeOutbox.mails.length;
    const d = await call('POST', `/rfqs/${id}/booking/legs/${legId}/draft`, sara);
    expect(d.status, d.text).toBe(200);
    expect(fakeOutbox.mails.length).toBe(before);
    const mid = d.json.messageId as string;
    const v = await view(id, mid);
    expect(v).toMatchObject({ kind: 'partner_booking', status: 'draft' });
    expect(v.body).toContain('Shipper: Sanctioned Exports Company, CN, 12 Harbour Road, Ningbo');
    expect(v.body).toContain('USD 1,000.00 per container');
    for (const x of [CUSTOMER, 'Pemberton', '2,240', '2,000', 'markup', 'margin']) expect(v.body.toLowerCase(), x).not.toContain(x.toLowerCase());
    // sanctions: a party on a list blocks the booking confirmation like any other message
    const csv = (name: string) => `ref,type,name,name_ar,aliases,country,dob,id_numbers,remarks\nSYN-9,entity,${name},,,,,,SYNTHETIC\n`;
    expect((await call('POST', '/sanctions/lists/import', admin, { name: 'Hit Watch', format: 'csv', content: csv('Sanctioned Exports Company'), listDate: new Date().toISOString().slice(0, 10) })).status).toBe(200);
    const blocked = await send(id, mid, v.hash);
    expect(blocked.status).toBe(409); expect(blocked.json.error.code).toBe('sanctions_blocked');
    expect(fakeOutbox.mails.length).toBe(before);
  });

  it('a clean booking confirmation: Owner and Admin cannot reach the RFQ or its Booking card (404); one press, one mail; the leg is confirmed; the RFQ moves to Passed on by me and stays Sara\'s; the documents', async () => {
    await call('PATCH', '/settings/system', admin, { partnerProtectionEnabled: false });
    expect((await call('PUT', '/me/choices/passed_on_moment', omar, { value: 'confirmation_sent' })).status).toBe(409);   // asked only once an RFQ is won (omar holds none)
    const { id, legId } = await wonRfq({ parties: 'person' });
    expect((await call('PUT', '/me/choices/passed_on_moment', sara, { value: 'confirmation_sent' })).status).toBe(200);
    expect((await call('PUT', '/me/choices/shipper_details_in_booking', sara, { value: 'name_only' })).status).toBe(200);
    for (const who of [owner, admin, omar]) {
      expect((await call('GET', `/rfqs/${id}/booking`, who)).status).toBe(404);
      expect((await call('POST', `/rfqs/${id}/booking/legs/${legId}/draft`, who)).status).toBe(404);
    }
    const before = fakeOutbox.mails.length;
    const d = await call('POST', `/rfqs/${id}/booking/legs/${legId}/draft`, sara);
    const mid = d.json.messageId as string;
    const v = await view(id, mid);
    expect(v.body).toContain(`Shipper: ${SHIPPER}\n`); expect(v.body).not.toContain('Ningbo');   // choice 2: name only
    expect((await call('GET', `/rfqs?scope=passed&tab=all`, sara)).json.items.map((r: { id: string }) => r.id)).not.toContain(id);
    // a WON RFQ that is not yet passed on stays reachable (its Booking card): it is in Mine, in the default list and in the unassigned-or-mine tabs, with its state "Won"
    for (const path of ['/rfqs?scope=mine&tab=all', '/rfqs?tab=all', '/rfqs?scope=mine&tab=todo']) {
      const hit = (await call('GET', path, sara)).json.items.find((r: { id: string }) => r.id === id);
      expect(hit, path).toMatchObject({ status: 'Won' });
    }
    expect((await send(id, mid, v.hash, owner)).status).toBe(404);   // nobody but the person who holds the RFQ
    const ok = await send(id, mid, v.hash);
    expect(ok.status, ok.text).toBe(200);
    expect(fakeOutbox.mails.length).toBe(before + 1);
    const mail = fakeOutbox.mails.at(-1)!;
    expect(mail.to).toEqual([`rates${seq}@han-river.test`]);
    expect(mail.text).not.toContain(CUSTOMER);
    const b = (await call('GET', `/rfqs/${id}/booking`, sara)).json;
    expect(b).toMatchObject({ allConfirmed: true });
    expect(b.passedOnAt).not.toBeNull();
    const rfq = (await sql((tx) => tx.query(`SELECT assignee_id, status, booking_confirmed_at FROM rfq WHERE id = $1`, [id]))).rows[0];
    expect(rfq).toMatchObject({ assignee_id: sara.id, status: 'won' }); expect(rfq.booking_confirmed_at).not.toBeNull();
    const passed = (await call('GET', `/rfqs?scope=passed&tab=all`, sara)).json;
    expect(passed.items.map((r: { id: string }) => r.id)).toContain(id);   // a WON RFQ, closed, is in the list
    expect((await call('GET', `/rfqs?scope=mine&tab=all`, sara)).json.items.map((r: { id: string }) => r.id)).not.toContain(id);
    expect(passed.counts.passed).toBeGreaterThan(0);
    const ops = await call('GET', `/rfqs/${id}/handover/operations.csv`, sara);
    const acc = await call('GET', `/rfqs/${id}/handover/accounts.csv`, sara);
    expect(ops.status).toBe(200); expect(acc.status).toBe(200);
    expect(ops.text).not.toContain('USD'); expect(acc.text).toContain('USD 2,240.00'); expect(acc.text).not.toMatch(/markup|profit|margin/i);
    for (const who of [owner, admin, omar]) expect((await call('GET', `/rfqs/${id}/handover/accounts.csv`, who)).status).toBe(404);
    // the same press twice sends once
    expect((await send(id, mid, v.hash)).status).toBe(409);
    expect(fakeOutbox.mails.length).toBe(before + 1);
  });
});

// DECISION 66: a hand-over document can be SENT. "Prepare mail" makes a draft to an address INSIDE the company with the document attached; the person presses Send through THE Send route; an outside address is
// refused at the draft, at an edit and at Send. Visibility is unchanged (the RFQ's holder only).
describe('decision 66: the hand-over mail', () => {
  it('inside addresses only (draft, edit, Send); the PDF read is the PDF sent; one press, one mail; on the timeline and in the audit; reopen cancels an unsent draft', async (ctx) => {
    await call('PATCH', '/settings/system', admin, { partnerProtectionEnabled: false });
    const { id, legId } = await wonRfq({ parties: 'person' });
    const path = `/rfqs/${id}/handover/accounts/mail`;
    // not before a booking confirmation was sent (the same rule as the download)
    const early = await call('POST', path, sara, { to: 'omar@booking.test' });
    expect(early.status).toBe(409); expect(early.json.error.code).toBe('booking_not_confirmed');
    await sql((tx) => tx.query(`UPDATE booking_leg SET confirmed_at = now(), confirmed_by = $2, confirmed_how = 'by_hand' WHERE id = $1`, [legId, sara.id]));
    for (const who of [owner, admin, omar]) expect((await call('POST', path, who, { to: 'omar@booking.test' })).status).toBe(404);
    const drafts = async () => Number((await sql((tx) => tx.query(`SELECT count(*)::int AS n FROM rfq_message WHERE rfq_id = $1 AND kind = 'handover'`, [id]))).rows[0].n);
    const out = await call('POST', path, sara, { to: 'accounts@outside-firm.example' });
    expect(out.status).toBe(422); expect(out.json.error.code).toBe('outside_address');
    expect(out.json.error.message).toContain('A hand-over document goes only to a person of the company');
    expect((await call('POST', path, sara, { to: 'not-an-address' })).status).toBe(422);
    expect(await drafts()).toBe(0);
    if (!(await pdfEngineAvailable())) { expect((await call('POST', path, sara, { to: 'omar@booking.test' })).status).toBe(503); ctx.skip(); return; }
    const before = fakeOutbox.mails.length;
    const made = await call('POST', path, sara, { to: 'Omar@Booking.test' });
    expect(made.status, made.text).toBe(200);
    expect(fakeOutbox.mails.length, 'a draft sends nothing').toBe(before);
    const mid = made.json.messageId as string;
    const f = (await sql((tx) => tx.query(`SELECT object_key, handover_kind, filename, sha256, company_document_id FROM message_file WHERE message_id = $1`, [mid]))).rows[0];
    expect(f).toMatchObject({ handover_kind: 'accounts', company_document_id: null });
    expect(store.kept.has(f.object_key)).toBe(true);
    expect(fileKeyIdOf(await store.get(f.object_key))).toBe('default');   // kept sealed (round 5.2)
    const stored = await sealedStore.get(f.object_key);
    expect(createHash('sha256').update(stored).digest('hex')).toBe(String(f.sha256).trim());
    let v = await view(id, mid);
    expect(v).toMatchObject({ kind: 'handover', to: ['omar@booking.test'], status: 'draft' });
    expect(v.attachment.filename).toMatch(/^Handover-accounts-.+\.pdf$/);
    expect(v.body).toContain('Internal: do not send to the customer');
    // the booking card lists it; a Manager-style reader is not tested here (none in this company); the RFQ's holder only
    expect((await call('GET', `/rfqs/${id}/booking`, sara)).json.handoverMails).toMatchObject([{ kind: 'accounts', messageId: mid, status: 'draft' }]);
    // an edit of the Cc to an outside address is refused; an edit made anywhere else (here: the database) is refused at Send
    const cc = await call('PATCH', `/rfqs/${id}/messages/${mid}`, sara, { cc: ['someone@outside-firm.example'] });
    expect(cc.status).toBe(422); expect(cc.json.error.message).toContain('A hand-over document goes only');
    await sql((tx) => tx.query(`UPDATE rfq_message SET to_addrs = ARRAY['accounts@outside-firm.example'] WHERE id = $1`, [mid]));
    v = await view(id, mid);
    const refused = await send(id, mid, v.hash);
    expect(refused.status).toBe(422); expect(refused.json.error.code).toBe('outside_recipient');
    expect(fakeOutbox.mails.length).toBe(before);
    // a new draft replaces the unsent one; Send through THE Send route: one mail, to the colleague, with the PDF that was read
    const again = await call('POST', path, sara, { to: 'omar@booking.test' });
    const mid2 = again.json.messageId as string;
    expect((await sql((tx) => tx.query(`SELECT status FROM rfq_message WHERE id = $1`, [mid]))).rows[0].status).toBe('cancelled');
    v = await view(id, mid2);
    const ok = await send(id, mid2, v.hash);
    expect(ok.status, ok.text).toBe(200);
    expect(fakeOutbox.mails.length).toBe(before + 1);
    const mail = fakeOutbox.mails.at(-1)!;
    expect(mail.to).toEqual(['omar@booking.test']);
    const pdf = mail.attachments.find((a) => a.mimeType === 'application/pdf')!;
    expect(pdf.filename).toMatch(/^Handover-accounts-.+\.pdf$/);
    const f2 = (await sql((tx) => tx.query(`SELECT sha256 FROM message_file WHERE message_id = $1`, [mid2]))).rows[0];
    expect(createHash('sha256').update(Buffer.from(pdf.base64, 'base64')).digest('hex')).toBe(String(f2.sha256).trim());
    expect((await send(id, mid2, v.hash)).status).toBe(409);   // one press, one mail
    expect(fakeOutbox.mails.length).toBe(before + 1);
    const tl = (await sql((tx) => tx.query(`SELECT kind FROM timeline_event WHERE rfq_id = $1 ORDER BY id`, [id]))).rows.map((r) => r.kind);
    expect(tl.filter((k) => k === 'handover.mail_drafted')).toHaveLength(2); expect(tl).toContain('message.sent');
    const au = (await sql((tx) => tx.query(`SELECT action FROM audit_entry WHERE entity_id = $1`, [mid2]))).rows.map((r) => r.action);
    expect(au).toContain('handover.accounts.drafted'); expect(au).toContain('message.sent');
    expect((await call('GET', `/rfqs/${id}/booking`, sara)).json.handoverMails).toMatchObject([{ kind: 'accounts', messageId: mid2, status: 'sent' }]);
    // reopening the RFQ cancels an unsent draft; the sent mail stays on record
    const ops = await call('POST', `/rfqs/${id}/handover/operations/mail`, sara, { to: 'omar@booking.test' });
    expect(ops.status).toBe(200);
    expect((await call('POST', `/rfqs/${id}/reopen`, sara, {})).status).toBe(200);
    const st = (await sql((tx) => tx.query(`SELECT id, status FROM rfq_message WHERE id = ANY($1)`, [[mid2, ops.json.messageId]]))).rows;
    expect(Object.fromEntries(st.map((r) => [r.id, r.status]))).toEqual({ [mid2]: 'sent', [ops.json.messageId]: 'cancelled' });
  });
});

// The review log (docs/records/REVIEW-LOG.md; decisions 15 and 18): the service function that does the person's act writes the row in the same transaction, only a person's act is logged, and a refused act leaves nothing.
describe('the review-log hooks of After Won', () => {
  const log = (id: string) => sql(async (tx) => (await tx.query(`SELECT kind, field, person_answer, system_answer FROM review_log WHERE rfq_id = $1 AND kind IN ('protection_choice', 'booking', 'parties') ORDER BY id`, [id])).rows);
  it('[hook:protection_choice] Yes and No (with the reason) are one row each, the cases that applied as the system answer; a refused answer leaves none; the choice is not a learnable kind', async () => {
    await protectionOn({ customer: true });
    expect((await upload(owner, 'Partner-protection-4.pdf', 'four')).status).toBe(200);
    const a = await wonRfq();
    expect((await call('POST', `/rfqs/${a.id}/booking/legs/${a.legId}/protection`, sara, { answer: 'no' })).status).toBe(400);   // no reason: refused, nothing logged
    expect(await log(a.id)).toEqual([]);
    expect((await call('POST', `/rfqs/${a.id}/booking/legs/${a.legId}/protection`, sara, { answer: 'yes' })).status).toBe(200);
    expect(await log(a.id)).toEqual([{ kind: 'protection_choice', field: 'send_document', person_answer: 'yes', system_answer: { cases: ['new_customer'] } }]);
    const b = await wonRfq();
    expect((await call('POST', `/rfqs/${b.id}/booking/legs/${b.legId}/protection`, sara, { answer: 'no', reason_code: 'urgent' })).status).toBe(200);
    expect(await log(b.id)).toEqual([{ kind: 'protection_choice', field: 'skip', person_answer: { answer: 'no', reason: 'urgent' }, system_answer: { cases: ['new_customer'] } }]);
    const { KIND_RULES } = await import('@spot/kernel');
    expect(KIND_RULES.protection_choice.learnable).toBe(false);   // never pre-filled, never suggested (decision 2, second batch; decision 19)
  });
  it('[hook:booking] the reply tick, a declined document, a declined booking and "I sent it myself" are one row each (codes, never text); the parties check is a `parties` row', async () => {
    await protectionOn({ customer: true });
    const a = await wonRfq({ parties: 'mail' });
    await call('POST', `/rfqs/${a.id}/booking/legs/${a.legId}/protection`, sara, { answer: 'yes' });
    await sql((tx) => tx.query(`UPDATE rfq_message SET status = 'sent', sent_at = now() WHERE leg_id = $1`, [a.legId]));
    expect((await call('POST', `/rfqs/${a.id}/booking/legs/${a.legId}/protection-declined`, sara, { code: 'made_up' })).status).toBe(400);
    expect((await call('POST', `/rfqs/${a.id}/booking/legs/${a.legId}/protection-declined`, sara, { code: 'terms_not_accepted' })).status).toBe(200);
    await call('POST', `/rfqs/${a.id}/booking/legs/${a.legId}/protection`, sara, { answer: 'no', reason_code: 'other' });   // book anyway
    await call('POST', `/rfqs/${a.id}/booking/parties/confirm`, sara);
    expect((await call('POST', `/rfqs/${a.id}/booking/legs/${a.legId}/sent-by-hand`, sara)).status).toBe(200);
    expect((await call('POST', `/rfqs/${a.id}/booking/legs/${a.legId}/booking-declined`, sara, { code: 'no_capacity' })).status).toBe(200);
    expect((await log(a.id)).map((r) => `${r.kind}/${r.field}`)).toEqual(['protection_choice/send_document', 'booking/document_declined', 'protection_choice/skip', 'parties/confirm', 'booking/sent_by_hand', 'booking/booking_declined']);
    const b = await wonRfq();
    await call('PATCH', '/settings/system', admin, { partnerProtectionEnabled: true, protectionCaseNewCustomer: true });
    const c = await wonRfq();
    await call('POST', `/rfqs/${c.id}/booking/legs/${c.legId}/protection`, sara, { answer: 'yes' });
    await sql(async (tx) => {
      await tx.query(`UPDATE rfq_message SET status = 'sent', sent_at = now() WHERE leg_id = $1`, [c.legId]);
      await tx.query(`INSERT INTO partner_reply (tenant_id, rfq_id, partner_id, source, subject, body, received_at, purpose) VALUES (app_current_tenant(), $1, $2, 'pasted', 'Re', 'Signed', now(), 'protection')`, [c.id, c.partnerId]);
    });
    expect((await call('POST', `/rfqs/${c.id}/booking/legs/${c.legId}/reply-read`, sara)).status).toBe(200);
    expect((await call('POST', `/rfqs/${c.id}/booking/legs/${c.legId}/reply-read`, sara)).status).toBe(409);
    expect((await log(c.id)).map((r) => `${r.kind}/${r.field}`)).toEqual(['protection_choice/send_document', 'booking/reply_read']);
    expect(JSON.stringify(await log(c.id))).not.toMatch(/Signed/);
    void b;
  });
});

describe('two first uploads at the same moment (review item 9)', () => {
  it('both succeed (one becomes version 1, the other the next), exactly one version is current, and no stored object is left without its row', async () => {
    await sql((tx) => tx.query(`UPDATE company_document SET replaced_at = coalesce(replaced_at, now()), replaced_by = coalesce(replaced_by, uploaded_by)`));   // start with no current version
    const [x, y] = await Promise.all([upload(owner, 'Race-A.pdf', 'raceA'), upload(owner, 'Race-B.pdf', 'raceB')]);
    expect([x.status, y.status]).toEqual([200, 200]);
    const rows = (await sql((tx) => tx.query(`SELECT object_key, replaced_at FROM company_document`))).rows;
    expect(rows.filter((r) => !r.replaced_at)).toHaveLength(1);
    const handoverKeys = (await sql((tx) => tx.query(`SELECT object_key FROM message_file WHERE object_key IS NOT NULL`))).rows.map((r) => r.object_key as string);   // the hand-over PDFs of decision 66, each with its row
    expect(new Set([...rows.map((r) => r.object_key), ...handoverKeys])).toEqual(store.kept);   // every kept object has its row: the loser's first object was deleted again
  });
});
