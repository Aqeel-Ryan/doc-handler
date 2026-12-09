// The quotation API and THE Send route, with the FAKE door (E2E_FAKE_SEND=1): nothing here talks to a mail server, and no real mail is ever sent.
const hadFake = process.env.E2E_FAKE_SEND;
process.env.E2E_FAKE_SEND = '1';
import 'reflect-metadata';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptInvite } from '@spot/access';
import { withTenant } from '@spot/db';
import { setPdfRendererForTests } from '@spot/quoting/pdf';
import { MemoryObjectStore } from '@spot/storage';
import { sealedObjectStore } from '@spot/kernel';
import { appDb, closeDbs, ownerDb, bootCompany, inviteVia } from '../../../tools/dev/testkit.ts';
import { createApp } from '../src/app.module.ts';
import { fakeOutbox } from '../src/modules/send/doors.ts';

let server: Server, base = '', tenant = '';
type Who = { cookie: string; csrf: string; id: string };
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
const sql = <T>(fn: (tx: import('@spot/db').Tx) => Promise<T>) => withTenant(appDb(), tenant, fn);

const CUSTOMER = 'Zebrafinch Trading Company', CUSTOMER_MAIL = 'quillon@zebrafinch-trading.test', SECRET_PARTNER = 'Quetzalcoatl Shipping Partner';
const form = () => ({
  customer: { name: CUSTOMER, email: CUSTOMER_MAIL, contactName: 'Quillon' },
  lane: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSHA', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 2 } },
  cargo: { goods: 'Tiles', weightKg: '24000' }, incoterm: 'FOB', source: 'form',
});
/** An RFQ of sara's with a chosen, complete, eligible option (cost 1000, a partner with a distinctive name). */
async function rfqWithOption(who: Who = sara, confirmAddress = true): Promise<string> {
  const id = (await call('POST', '/rfqs', who, form())).json.id as string;
  // a typed address is "not confirmed" until a person confirms it (owner item 2): these tests confirm it first, the address test below does not
  if (confirmAddress) expect((await call('POST', `/rfqs/${id}/customer-address/confirm`, who)).status).toBe(200);
  await sql(async (tx) => {
    const o = (await tx.query(
      `INSERT INTO quote_option (tenant_id, rfq_id, run_id, partner_quote_ids, partner_names, currency, price, complete, eligible, valid_until, transit_days, routing)
       VALUES (app_current_tenant(), $1, gen_random_uuid(), ARRAY[gen_random_uuid()], ARRAY[$2], 'USD', 1000, true, true, '2099-01-01', 20, 'direct') RETURNING id`, [id, SECRET_PARTNER])).rows[0].id;
    await tx.query(`UPDATE rfq SET chosen_option_id = $2, stage = 'quote' WHERE id = $1`, [id, o]);
  });
  return id;
}
async function makeDraft(id: string, who: Who = sara, margin = 12.5): Promise<{ mid: string; hash: string; json: any }> {
  const r = await call('POST', `/rfqs/${id}/quotation`, who, { validUntil: '2099-12-31', marginPct: margin, language: 'en', showRouting: true });
  expect(r.status, r.text).toBe(200);
  return { mid: r.json.messageId, hash: r.json.draft.hash, json: r.json };
}
const send = (id: string, mid: string, hash: string, who: Who = sara) => call('POST', `/rfqs/${id}/messages/${mid}/send`, who, { content_hash: hash });
const status = (mid: string) => sql(async (tx) => (await tx.query(`SELECT status, error, rfc_message_id_hash, sent_at, claimed_by FROM rfq_message WHERE id = $1`, [mid])).rows[0]);

beforeAll(async () => {
  setPdfRendererForTests(async () => new TextEncoder().encode('%PDF-1.4 fake quotation'));
  await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ('CNSHA','CN','Shanghai','1-------','test'), ('QAHMD','QA','BGN/PCGN1956 - HAMAD','1-------','test') ON CONFLICT DO NOTHING`);
  const app = await createApp({ db: appDb(), now: () => new Date(), files: { store: sealedObjectStore(new MemoryObjectStore()), scanner: { scan: async () => ({ clean: true }) } as never } });
  await app.listen(0, '127.0.0.1');
  server = app.getHttpServer();
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const c = await bootCompany(appDb(), { name: 'Send API Freight', country: 'QA', ownerEmail: 'owner@send.test' });
  tenant = c.tenantId;
  await acceptInvite(appDb(), c.inviteToken, 'Olivia Owner', PW);
  owner = await signIn('owner@send.test');
  admin = await signIn(c.adminEmail);
  expect((await call('PATCH', '/settings/policy', owner, { defaultMarginPct: 12 })).status).toBe(200);   // the Owner SETS a default markup: a new company has none (MARSA supplies no figure)
  for (const [email, name, key] of [['sara@send.test', 'Sara Coordinator', 'sara'], ['omar@send.test', 'Omar Coordinator', 'omar']] as const) {
    const inv = await inviteVia(appDb(), tenant, email, 'coordinator');
    await acceptInvite(appDb(), inv.token, name, PW);
    if (key === 'sara') sara = await signIn(email); else omar = await signIn(email);
  }
  await sql(async (tx) => {
    await tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address, send_allowed) VALUES (app_current_tenant(), $1, 'personal', 'imap', 'sara@send.test', true)`, [sara.id]);
    await tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address, send_allowed) VALUES (app_current_tenant(), $1, 'common', 'imap', 'rfq@send.test', false)`, [owner.id]);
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

describe('the quotation API', () => {
  it('the margin is never defaulted: a body without it is refused, and nothing is drafted', async () => {
    const id = await rfqWithOption();
    expect((await call('POST', `/rfqs/${id}/quotation`, sara, { language: 'en' })).status).toBe(400);
    expect((await call('POST', `/rfqs/${id}/quotation`, sara, { validUntil: '2099-12-31', marginPct: 100, language: 'en' })).status).toBe(400);
    const view = (await call('GET', `/rfqs/${id}/quotation`, sara)).json;
    expect(view.quotation).toBeNull();
    expect(view.margin.suggestedPct).toBe(12);   // shown as a suggestion only
    expect(view.chosen).toMatchObject({ cost: 1000, currency: 'USD', usable: true });
  });
  it('[check:customer_name_confirmed] THE SERVER refuses a quotation while the customer name is not confirmed (409 not_ready), with the same words the page shows; once confirmed it is drafted (docs/records/CHECKS-INVENTORY.md)', async () => {
    const id = await rfqWithOption();
    await sql(async (tx) => { await tx.query(`UPDATE customer SET name_confirmed = false WHERE id = (SELECT customer_id FROM rfq WHERE id = $1)`, [id]); });
    const r = await call('POST', `/rfqs/${id}/quotation`, sara, { validUntil: '2099-12-31', marginPct: 12.5, language: 'en', showRouting: false });
    expect(r.status, r.text).toBe(409);
    expect(r.json.error.code).toBe('not_ready');
    expect(JSON.stringify(r.json.error.params.missing)).toMatch(/customer_name/);
    expect((await call('GET', `/rfqs/${id}/quotation`, sara)).json.quotation).toBeNull();   // nothing was drafted
    await sql(async (tx) => { await tx.query(`UPDATE customer SET name_confirmed = true WHERE id = (SELECT customer_id FROM rfq WHERE id = $1)`, [id]); });
    expect((await call('POST', `/rfqs/${id}/quotation`, sara, { validUntil: '2099-12-31', marginPct: 12.5, language: 'en', showRouting: false })).status).toBe(200);
  });
  it('drafts with the margin, returns cost and margin to the person, never in the mail, and streams the PDF only for a visible RFQ', async () => {
    const id = await rfqWithOption();
    const d = await makeDraft(id, sara, 12.5);
    expect(d.json.quotation).toMatchObject({ version: 1, cost: 1000, marginPct: 12.5, sell: 1125, belowMinimum: false });
    expect(d.json.draft).toMatchObject({ kind: 'quotation', status: 'draft', to: [CUSTOMER_MAIL] });
    expect(d.json.draft.attachment.filename).toMatch(/^Quotation-RFQ-\d{4}-\d+-v1\.pdf$/);
    expect(d.json.draft.sanctions.notScreened).toBe('Sanctions lists are not loaded: this was not screened.');
    expect(d.json.draft.sanctions.blocked).toBe(false);
    expect(d.json.draft.body + d.json.draft.subject).not.toMatch(/1000|12\.5|margin|Quetzalcoatl/i);
    const pdf = await fetch(`${base}/rfqs/${id}/quotation/pdf`, { headers: { cookie: sara.cookie } });
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get('content-type')).toBe('application/pdf');
    expect((await fetch(`${base}/rfqs/${id}/quotation/pdf`, { headers: { cookie: omar.cookie } })).status).toBe(404);
    expect((await call('POST', `/rfqs/${id}/quotation`, omar, { validUntil: '2099-12-31', marginPct: 5, language: 'en' })).status).toBe(404);
    // an edit changes the hash; a withdrawn draft is gone
    const edited = await call('PATCH', `/rfqs/${id}/quotation/message`, sara, { body: `${d.json.draft.body}\nP.S. Thank you.` });
    expect(edited.json.hash).not.toBe(d.hash);
    expect((await call('DELETE', `/rfqs/${id}/quotation`, sara)).status).toBe(200);
    expect((await call('GET', `/rfqs/${id}/quotation`, sara)).json.quotation).toBeNull();
  });
  it('an option that is not usable is refused with its stored reason', async () => {
    const id = await rfqWithOption();
    await sql((tx) => tx.query(`UPDATE quote_option SET eligible = false, ineligible_reason = 'Arrives after the needed-by date.' WHERE rfq_id = $1`, [id]));
    const r = await call('POST', `/rfqs/${id}/quotation`, sara, { validUntil: '2099-12-31', marginPct: 10, language: 'en' });
    expect(r.status).toBe(422);
    expect(r.json.error.message).toMatch(/needed-by/);
  });
  it('email templates: the Owner only, unknown placeholders and customer placeholders in partner kinds are refused, restore returns the built-in wording', async () => {
    expect((await call('GET', '/email-templates', sara)).status).toBe(403);
    const list = (await call('GET', '/email-templates', owner)).json.items;
    expect(list).toHaveLength(12);
    expect((await call('PATCH', '/email-templates/quotation/en', owner, { subject: 'Hi', body: 'Dear {{nobody}}' })).status).toBe(400);
    const bad = await call('PATCH', '/email-templates/partner_request/en', owner, { subject: 'Rate', body: 'For {{customer_name}}' });
    expect(bad.status).toBe(400);
    expect(bad.json.error.message).toMatch(/never sees the customer/);
    expect((await call('PATCH', '/email-templates/partner_request/en', owner, { subject: 'Rate {{reference}}', body: 'Route {{route}}' })).status).toBe(200);
    expect((await call('PATCH', '/email-templates/quotation/ar', owner, { subject: 'عرض {{reference}}', body: 'السعر {{price}}' })).status).toBe(200);
    expect((await call('POST', '/email-templates/preview', owner, { kind: 'quotation', language: 'en', subject: 'S {{reference}}', body: 'B {{price}}' })).json).toMatchObject({ subject: 'S RFQ-2026-0042', body: 'B USD 1,450.00' });
    expect((await call('DELETE', '/email-templates/quotation/ar', owner)).status).toBe(200);
    expect((await call('GET', '/email-templates', owner)).json.items.find((t: { kind: string; language: string }) => t.kind === 'quotation' && t.language === 'ar').custom).toBe(false);
  });
});

describe('the Send route', () => {
  it('sends exactly what was read: one mail, the PDF attached, no cost or margin; the draft becomes sent and the reply will link back', async () => {
    fakeOutbox.mails.length = 0;
    const id = await rfqWithOption();
    const d = await makeDraft(id);
    const r = await send(id, d.mid, d.hash);
    expect(r.status, r.text).toBe(200);
    expect(r.json).toMatchObject({ status: 'sent', to: [CUSTOMER_MAIL], notScreened: 'Sanctions lists are not loaded: this was not screened.' });
    expect(fakeOutbox.mails).toHaveLength(1);
    const m = fakeOutbox.mails[0]!;
    expect(m).toMatchObject({ from: 'sara@send.test', to: [CUSTOMER_MAIL] });
    expect(m.attachments).toHaveLength(1);
    expect(m.attachments[0]).toMatchObject({ mimeType: 'application/pdf' });
    expect(Buffer.from(m.attachments[0]!.base64, 'base64').toString()).toContain('%PDF');
    expect(m.text + m.subject).not.toMatch(/1000\.00|1,000|12\.5|margin|Quetzalcoatl/i);
    const row = await status(d.mid);
    expect(row.status).toBe('sent'); expect(row.rfc_message_id_hash).toMatch(/^[0-9a-f]{64}$/); expect(row.sent_at).not.toBeNull();
    await sql(async (tx) => {
      expect((await tx.query(`SELECT status, sent_at FROM customer_quote WHERE message_id = $1`, [d.mid])).rows[0]).toMatchObject({ status: 'sent' });
      expect((await tx.query(`SELECT stage FROM rfq WHERE id = $1`, [id])).rows[0].stage).toBe('awaiting');
      expect((await tx.query(`SELECT 1 FROM rfq_mail_link WHERE rfq_id = $1 AND role = 'sent' AND key_hash = $2`, [id, row.rfc_message_id_hash])).rowCount).toBe(1);
      expect((await tx.query(`SELECT 1 FROM timeline_event WHERE rfq_id = $1 AND kind = 'message.sent'`, [id])).rowCount).toBe(1);
      expect((await tx.query(`SELECT 1 FROM audit_entry WHERE entity_id = $1 AND action = 'message.sent'`, [d.mid])).rowCount).toBe(1);
    });
    expect((await send(id, d.mid, d.hash)).json.error.code).toBe('already_sent');
    expect(fakeOutbox.mails).toHaveLength(1);
  });

  it('[check:customer_address_confirmed] an address that is not confirmed: the quotation is refused 409 with a plain message and nothing is sent; one click confirms it (recorded), then it sends', async () => {
    const before = fakeOutbox.mails.length;
    const id = await rfqWithOption(sara, false);
    expect((await call('GET', `/rfqs/${id}`, sara)).json.rfq.customerAddress).toMatchObject({ address: CUSTOMER_MAIL, source: 'typed', confirmed: false, mentioned: [] });
    const d = await makeDraft(id);
    const refused = await send(id, d.mid, d.hash);
    expect(refused.status).toBe(409);
    expect(refused.json.error).toMatchObject({ code: 'address_not_confirmed', params: { address: CUSTOMER_MAIL } });
    expect(refused.json.error.message).toContain('is not confirmed');
    expect((await status(d.mid)).status).toBe('draft');
    expect(fakeOutbox.mails).toHaveLength(before);
    expect((await call('POST', `/rfqs/${id}/customer-address/confirm`, omar)).status).toBe(404);   // not visible to him
    const ok = await call('POST', `/rfqs/${id}/customer-address/confirm`, sara);
    expect(ok.status, ok.text).toBe(200);
    expect((await call('POST', `/rfqs/${id}/customer-address/confirm`, sara)).json.error.code).toBe('already_confirmed');
    const view = (await call('GET', `/rfqs/${id}`, sara)).json.rfq.customerAddress;
    expect(view).toMatchObject({ confirmed: true, confirmedBy: 'Sara Coordinator' });
    await sql(async (tx) => {
      expect((await tx.query(`SELECT 1 FROM timeline_event WHERE rfq_id = $1 AND kind = 'rfq.customer_address_confirmed' AND actor = $2`, [id, `user:${sara.id}`])).rowCount).toBe(1);
      expect((await tx.query(`SELECT 1 FROM audit_entry WHERE entity_id = $1 AND action = 'rfq.customer_address_confirmed'`, [id])).rowCount).toBe(1);
      expect((await tx.query(`SELECT 1 FROM timeline_event WHERE rfq_id = $1 AND kind = 'message.blocked' AND data->>'why' = 'address_not_confirmed'`, [id])).rowCount).toBe(1);
    });
    const sent = await send(id, d.mid, d.hash);
    expect(sent.status, sent.text).toBe(200);
    expect(fakeOutbox.mails).toHaveLength(before + 1);
  });

  it('the customer questions and a reminder are refused the same way; another address a person chose is not stopped by the address check', async () => {
    const id = await rfqWithOption(sara, false);
    const draft = (kind: string, to: string) => sql(async (tx) => (await tx.query(
      `INSERT INTO rfq_message (tenant_id, rfq_id, kind, status, recipient_basis, to_addrs, cc_addrs, subject, body, language, created_by) VALUES (app_current_tenant(), $1, $2, 'draft', 'customer', $3, '{}', 'About your request', 'Dear Quillon, a short note.', 'en', 'system:test') RETURNING id`,
      [id, kind, [to]])).rows[0].id as string);
    const tryIt = async (mid: string) => { const v = (await call('GET', `/rfqs/${id}/messages/${mid}`, sara)).json; return send(id, mid, v.hash); };
    for (const kind of ['customer_questions', 'customer_reminder']) expect((await tryIt(await draft(kind, CUSTOMER_MAIL))).json.error.code, kind).toBe('address_not_confirmed');
    // another address (a contact a person picked from the customer list) is the person's choice: the address check does not stop it
    const other = await tryIt(await draft('customer_reminder', 'buyer.two@zebrafinch-trading.test'));
    expect(other.json?.error?.code).not.toBe('address_not_confirmed');
  });

  it('[check:quotation_current_and_valid] a quotation that is past its validity, or was replaced or withdrawn, is not sent: 409 quotation_expired / quotation_not_current, nothing leaves', async () => {
    const id = await rfqWithOption();
    const { mid, hash } = await makeDraft(id);
    await sql(async (tx) => { await tx.query(`UPDATE customer_quote SET valid_until = '2000-01-01' WHERE rfq_id = $1`, [id]); });
    const expired = await send(id, mid, hash);
    expect(expired.status, expired.text).toBe(409);
    expect(expired.json.error.code).toBe('quotation_expired');
    await sql(async (tx) => { await tx.query(`UPDATE customer_quote SET valid_until = '2099-01-01', status = 'withdrawn' WHERE rfq_id = $1`, [id]); });
    const now = ((await call('GET', `/rfqs/${id}/messages/${mid}`, sara)).json.hash as string) ?? hash;   // what the person reads now
    const replaced = await send(id, mid, now);
    expect(replaced.status, replaced.text).toBe(409);
    expect(replaced.json.error.code).toBe('quotation_not_current');
    expect((await status(mid)).status).toBe('draft');
  });
  it('[check:content_hash] a wrong hash is 409 changed_read_again with the current text, and nothing is sent', async () => {
    const before = fakeOutbox.mails.length;
    const id = await rfqWithOption();
    const d = await makeDraft(id);
    const r = await send(id, d.mid, 'a'.repeat(64));
    expect(r.status).toBe(409);
    expect(r.json.error.code).toBe('changed_read_again');
    expect(r.json.error.params.current).toMatchObject({ hash: d.hash, to: [CUSTOMER_MAIL] });
    expect((await status(d.mid)).status).toBe('draft');
    expect((await call('POST', `/rfqs/${id}/messages/${d.mid}/send`, sara, { content_hash: 'nope' })).status).toBe(400);
    expect(fakeOutbox.mails).toHaveLength(before);
  });

  it('the signature is added at send: the first click answers 409 with the new text and hash and sends nothing; the second, with that hash, sends', async () => {
    const before = fakeOutbox.mails.length;
    const id = await rfqWithOption();
    const d = await makeDraft(id);
    await sql((tx) => tx.query(`UPDATE app_user SET signature = 'Sara Coordinator | Send API Freight | +974 5555 0000' WHERE id = $1`, [sara.id]));
    const first = await send(id, d.mid, d.hash);
    expect(first.status).toBe(409);
    expect(first.json.error.code).toBe('signature_changed_show_again');
    const cur = first.json.error.params.current;
    expect(cur.body.endsWith('+974 5555 0000')).toBe(true);
    expect(cur.hash).not.toBe(d.hash);
    expect(fakeOutbox.mails).toHaveLength(before);
    expect((await status(d.mid)).status).toBe('draft');
    const second = await send(id, d.mid, cur.hash);
    expect(second.status, second.text).toBe(200);
    expect(fakeOutbox.mails).toHaveLength(before + 1);
    expect(fakeOutbox.mails.at(-1)!.text).toContain('+974 5555 0000');
    await sql((tx) => tx.query(`UPDATE app_user SET signature = NULL WHERE id = $1`, [sara.id]));
  });

  it('a double click sends once: the other call is 409 already_sending (or already_sent)', async () => {
    const before = fakeOutbox.mails.length;
    const id = await rfqWithOption();
    const d = await makeDraft(id);
    const [a, b] = await Promise.all([send(id, d.mid, d.hash), send(id, d.mid, d.hash)]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect([a, b].find((x) => x.status === 409)!.json.error.code).toMatch(/^already_(sending|sent)$/);
    expect(fakeOutbox.mails).toHaveLength(before + 1);
  });

  it('[check:send_limits_and_mailbox] the hourly cap is per mailbox and answers 429', async () => {
    await sql((tx) => tx.query(`UPDATE company_setting SET send_hourly_cap = 1`));
    const id = await rfqWithOption();
    const d = await makeDraft(id);
    const before = fakeOutbox.mails.length;
    const r = await send(id, d.mid, d.hash);
    expect(r.status).toBe(429);
    expect(r.json.error.code).toBe('hourly_cap');
    expect(fakeOutbox.mails).toHaveLength(before);
    expect((await status(d.mid)).status).toBe('draft');
    await sql((tx) => tx.query(`UPDATE company_setting SET send_hourly_cap = 30`));
  });

  it('a common mailbox never sends: refused with a clear message when the person has no mailbox of their own', async () => {
    const id = await rfqWithOption(omar);
    const d = await makeDraft(id, omar);
    await sql((tx) => tx.query(`UPDATE rfq_message SET mailbox_id = (SELECT id FROM mailbox WHERE kind = 'common') WHERE id = $1`, [d.mid]));
    const r = await send(id, d.mid, d.hash, omar);
    expect(r.status).toBe(409);
    expect(r.json.error.code).toBe('common_mailbox_read_only');
    expect(r.json.error.message).toMatch(/read-only and never sends/);
    expect((await status(d.mid)).status).toBe('draft');
    // with the person's own mailbox the same draft goes from THAT one
    await sql((tx) => tx.query(`INSERT INTO mailbox (tenant_id, user_id, kind, provider, address, send_allowed) VALUES (app_current_tenant(), $1, 'personal', 'imap', 'omar@send.test', true)`, [omar.id]));
    const before = fakeOutbox.mails.length;
    expect((await send(id, d.mid, d.hash, omar)).status).toBe(200);
    expect(fakeOutbox.mails.at(-1)!.from).toBe('omar@send.test');
    expect(fakeOutbox.mails).toHaveLength(before + 1);
  });

  it('an RFQ the person may not see is 404; one they see but may not change is 403', async () => {
    const id = await rfqWithOption(sara);
    const d = await makeDraft(id);
    expect((await send(id, d.mid, d.hash, omar)).status).toBe(404);
    await sql((tx) => tx.query(`UPDATE rfq SET passed_from_id = $2 WHERE id = $1`, [id, omar.id]));   // Omar once held it
    expect((await send(id, d.mid, d.hash, omar)).status).toBe(403);
    await sql((tx) => tx.query(`UPDATE rfq SET passed_from_id = NULL WHERE id = $1`, [id]));
    expect((await send('00000000-0000-4000-8000-000000000000', d.mid, d.hash)).status).toBe(404);
    expect((await call('POST', `/rfqs/${id}/messages/00000000-0000-4000-8000-000000000000/send`, sara, { content_hash: d.hash })).status).toBe(404);
    expect((await call('POST', `/rfqs/${id}/messages/${d.mid}/send`, undefined, { content_hash: d.hash })).status).toBe(401);
    expect((await status(d.mid)).status).toBe('draft');
  });

  it('a draft is never addressed to the inside sender unless the person chose the requester', async () => {
    const id = await rfqWithOption();
    await sql((tx) => tx.query(`UPDATE rfq SET requested_by_email = 'insider@send.test' WHERE id = $1`, [id]));
    const d = await makeDraft(id);
    expect(d.json.draft.to).toEqual([CUSTOMER_MAIL]);
    expect(d.json.draft.recipientBasis).toBe('customer');
    // edited in the database to the inside sender, basis still 'customer': refused at send
    await sql((tx) => tx.query(`UPDATE rfq_message SET to_addrs = ARRAY['insider@send.test'] WHERE id = $1`, [d.mid]));
    const hash = (await call('GET', `/rfqs/${id}/messages/${d.mid}`, sara)).json.hash;
    const r = await send(id, d.mid, hash);
    expect(r.status).toBe(422);
    expect(r.json.error.code).toBe('inside_recipient');
    // with the requester chosen it goes there
    await sql((tx) => tx.query(`UPDATE rfq_message SET recipient_basis = 'requester' WHERE id = $1`, [d.mid]));
    expect((await send(id, d.mid, hash)).status).toBe(200);
  });

  it('[check:no_customer_in_partner_text] a partner-facing draft goes through the same route, and one that names the customer is refused 422 even when edited in the database', async () => {
    const id = await rfqWithOption();
    const pid = await sql(async (tx) => (await tx.query(`INSERT INTO freight_partner (tenant_id, name, name_norm, kind, country, emails, language, created_by) VALUES (app_current_tenant(), 'Seaway Test Lines', 'seaway test lines', 'shipping_line', 'CN', ARRAY['rates@seaway-test.test'], 'en', 'test') RETURNING id`)).rows[0].id as string);
    const mid = await sql(async (tx) => (await tx.query(
      `INSERT INTO rfq_message (tenant_id, rfq_id, kind, recipient_basis, to_addrs, subject, body, partner_id, created_by) VALUES (app_current_tenant(), $1, 'partner_request', 'partner', ARRAY['rates@seaway-test.test'], 'Rate request', 'Please quote Shanghai to Hamad.', $2, 'test') RETURNING id`, [id, pid])).rows[0].id as string);
    const view = (await call('GET', `/rfqs/${id}/messages/${mid}`, sara)).json;
    await sql((tx) => tx.query(`UPDATE rfq_message SET body = body || ' This is for ${CUSTOMER}.' WHERE id = $1`, [mid]));
    const dirty = (await call('GET', `/rfqs/${id}/messages/${mid}`, sara)).json;
    const refused = await send(id, mid, dirty.hash);
    expect(refused.status).toBe(422);
    expect(refused.json.error.code).toBe('customer_in_partner_message');
    expect((await status(mid)).status).toBe('draft');
    await sql((tx) => tx.query(`UPDATE rfq_message SET body = 'Please quote Shanghai to Hamad.' WHERE id = $1`, [mid]));
    const before = fakeOutbox.mails.length;
    const ok = await send(id, mid, view.hash);
    expect(ok.status, ok.text).toBe(200);
    expect(fakeOutbox.mails).toHaveLength(before + 1);
    expect(fakeOutbox.mails.at(-1)!.to).toEqual(['rates@seaway-test.test']);
    // sending a partner message does not move the RFQ to "awaiting the customer"
    expect((await sql(async (tx) => (await tx.query(`SELECT stage FROM rfq WHERE id = $1`, [id])).rows[0].stage))).toBe('quote');
  });

  it('a failure is recorded short (never the mail text), the claim is released, and a person decides to open it again', async () => {
    const id = await rfqWithOption();
    const d = await makeDraft(id);
    fakeOutbox.failNext = 'smtp exploded with the secret body text';
    const r = await send(id, d.mid, d.hash);
    expect(r.status).toBe(502);
    // an unknown error once the mail was handed to the door: it may have gone, and the person is told so (FAILURE-BEHAVIOUR.md)
    expect(r.json.error.code).toBe('send_unsure');
    const row = await status(d.mid);
    expect(row.status).toBe('failed');
    expect(row.error).toBe('The mail server did not answer properly: the mail may have gone. Check your Sent folder before trying again.');
    expect(row.claimed_by).toBeNull();
    expect((await send(id, d.mid, d.hash)).json.error.code).toBe('not_a_draft');
    expect((await call('POST', `/rfqs/${id}/messages/${d.mid}/reopen`, sara)).status).toBe(200);
    expect((await send(id, d.mid, d.hash)).status).toBe(200);
  });

  it('[check:sanctions_match_blocks] stale lists add a warning (not a block); a list that matches blocks with the hits and sends nothing', async () => {
    const csv = (name: string) => `ref,type,name,name_ar,aliases,country,dob,id_numbers,remarks\nSYN-1,entity,${name},,,,,,SYNTHETIC\n`;
    const imp = (name: string, listDate: string, content: string) => call('POST', '/sanctions/lists/import', admin, { name, format: 'csv', content, listDate });
    expect((await imp('Old Watch', '2026-01-01', csv('Nobody Matches Ltd'))).status).toBe(200);
    const id = await rfqWithOption();
    const d = await makeDraft(id);
    expect(d.json.draft.sanctions.notScreened).toBeNull();
    expect(d.json.draft.sanctions.warnings[0]).toMatch(/“Old Watch” is \d+ days old/);
    const ok = await send(id, d.mid, d.hash);
    expect(ok.status, ok.text).toBe(200);
    expect(ok.json.warnings[0]).toMatch(/Old Watch/);

    const id2 = await rfqWithOption();
    const d2 = await makeDraft(id2);
    expect((await imp('Hit Watch', new Date().toISOString().slice(0, 10), csv(CUSTOMER))).status).toBe(200);
    const before = fakeOutbox.mails.length;
    const blocked = await send(id2, d2.mid, d2.hash);
    expect(blocked.status).toBe(409);
    expect(blocked.json.error.code).toBe('sanctions_blocked');
    expect(blocked.json.error.params.hits.length).toBeGreaterThan(0);
    expect(fakeOutbox.mails).toHaveLength(before);
    expect((await status(d2.mid)).status).toBe('draft');
    const view = (await call('GET', `/rfqs/${id2}/messages/${d2.mid}`, sara)).json;
    expect(view.sanctions.blocked).toBe(true);
  });
});

// A message stuck in 'sending': after the wait a PERSON says "it went" or "it did not go". Nothing is retried or sent by itself.
describe('a message stuck in sending: the person decides', () => {
  /** A quotation draft the process "died" on: claimed, never recorded. `minutesAgo` is how long ago the claim was taken. */
  async function stuck(minutesAgo: number): Promise<{ id: string; mid: string; hash: string }> {
    const id = await rfqWithOption();
    const d = await makeDraft(id);
    await sql((tx) => tx.query(`UPDATE rfq_message SET status = 'sending', claimed_at = now() - make_interval(mins => $2), claimed_by = $3 WHERE id = $1`, [d.mid, minutesAgo, sara.id]));
    return { id, mid: d.mid, hash: d.hash };
  }
  const decide = (id: string, mid: string, which: 'mark-sent' | 'release', who: Who = sara) => call('POST', `/rfqs/${id}/messages/${mid}/${which}`, who);

  it('before the wait: the view is not stuck and both choices are refused 409 too_early; nothing changes', async () => {
    const s = await stuck(2);
    const view = (await call('GET', `/rfqs/${s.id}/messages/${s.mid}`, sara)).json;
    expect(view).toMatchObject({ status: 'sending', stuck: false, stuckAfterSeconds: 600 });
    for (const which of ['mark-sent', 'release'] as const) {
      const r = await decide(s.id, s.mid, which);
      expect(r.status).toBe(409);
      expect(r.json.error.code).toBe('too_early');
      expect(r.json.error.params.waitSeconds).toBeGreaterThan(0);
    }
    expect(await status(s.mid)).toMatchObject({ status: 'sending', claimed_by: sara.id });
  });
  it('a message that is not sending has nothing to decide (409 not_sending)', async () => {
    const id = await rfqWithOption();
    const d = await makeDraft(id);
    expect((await decide(id, d.mid, 'mark-sent')).json.error.code).toBe('not_sending');
    expect((await decide(id, d.mid, 'release')).json.error.code).toBe('not_sending');
    expect((await status(d.mid)).status).toBe('draft');
  });
  it('"It went": recorded as sent with sent_at, the quotation sent, the timeline says sent, the audit says a person confirmed; nothing is mailed; a second click is refused', async () => {
    const s = await stuck(11);
    expect((await call('GET', `/rfqs/${s.id}/messages/${s.mid}`, sara)).json).toMatchObject({ status: 'sending', stuck: true });
    const before = fakeOutbox.mails.length;
    const r = await decide(s.id, s.mid, 'mark-sent');
    expect(r.status, r.text).toBe(200);
    expect(r.json).toMatchObject({ status: 'sent' });
    expect(fakeOutbox.mails).toHaveLength(before);
    const row = await status(s.mid);
    expect(row.status).toBe('sent');
    expect(row.sent_at).not.toBeNull();
    await sql(async (tx) => {
      expect((await tx.query(`SELECT status, sent_at FROM customer_quote WHERE message_id = $1`, [s.mid])).rows[0]).toMatchObject({ status: 'sent' });
      expect((await tx.query(`SELECT data FROM timeline_event WHERE rfq_id = $1 AND kind = 'message.sent'`, [s.id])).rows[0].data).toMatchObject({ confirmed_by_person: true });
      expect((await tx.query(`SELECT 1 FROM audit_entry WHERE action = 'message.marked_sent' AND entity_id = $1`, [s.mid])).rowCount).toBe(1);
    });
    expect((await decide(s.id, s.mid, 'mark-sent')).json.error.code).toBe('not_sending');
    expect((await send(s.id, s.mid, s.hash)).json.error.code).toBe('already_sent');
  });
  it('"It did not go": a draft again with its text, the claim cleared; the old hash and every send guard still apply; a person sends once', async () => {
    for (const t of ['sanction_hit', 'sanction_screening', 'sanction_entry', 'sanction_list']) await withTenant(ownerDb(), tenant, (tx) => tx.query(`DELETE FROM ${t}`));   // earlier tests left a match: this one is about the claim
    const s = await stuck(11);
    const r = await decide(s.id, s.mid, 'release');
    expect(r.status, r.text).toBe(200);
    expect(r.json).toMatchObject({ status: 'draft' });
    const row = await status(s.mid);
    expect(row).toMatchObject({ status: 'draft', claimed_by: null, error: null, sent_at: null });
    await sql(async (tx) => {
      expect((await tx.query(`SELECT 1 FROM audit_entry WHERE action = 'message.released_to_draft' AND entity_id = $1`, [s.mid])).rowCount).toBe(1);
      expect((await tx.query(`SELECT 1 FROM timeline_event WHERE rfq_id = $1 AND kind = 'message.reopened'`, [s.id])).rowCount).toBe(1);
    });
    const before = fakeOutbox.mails.length;
    expect((await send(s.id, s.mid, 'f'.repeat(64))).json.error.code).toBe('changed_read_again');   // the hash guard
    expect(fakeOutbox.mails).toHaveLength(before);
    const view = (await call('GET', `/rfqs/${s.id}/messages/${s.mid}`, sara)).json;
    expect(view.body.length).toBeGreaterThan(20);   // the content is kept
    let go = await send(s.id, s.mid, view.hash);
    if (go.json?.error?.code === 'signature_changed_show_again') go = await send(s.id, s.mid, go.json.error.params.current.hash);   // the guards run again: the signature is shown first
    expect(go.status, go.text).toBe(200);
    expect(fakeOutbox.mails).toHaveLength(before + 1);
  });
  it('[check:no_send_without_person] only someone who may send for this RFQ: not seen is 404, seen but not theirs is 403, signed out 401', async () => {
    const s = await stuck(11);
    for (const which of ['mark-sent', 'release'] as const) expect((await decide(s.id, s.mid, which, omar)).status).toBe(404);
    await sql((tx) => tx.query(`UPDATE rfq SET passed_from_id = $2 WHERE id = $1`, [s.id, omar.id]));
    for (const which of ['mark-sent', 'release'] as const) expect((await decide(s.id, s.mid, which, omar)).status).toBe(403);
    await sql((tx) => tx.query(`UPDATE rfq SET passed_from_id = NULL WHERE id = $1`, [s.id]));
    expect((await call('POST', `/rfqs/${s.id}/messages/${s.mid}/release`)).status).toBe(401);
    expect((await call('POST', `/rfqs/${s.id}/messages/00000000-0000-4000-8000-000000000000/release`, sara)).status).toBe(404);
    expect((await status(s.mid)).status).toBe('sending');
  });
});
