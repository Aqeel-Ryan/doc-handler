import 'reflect-metadata';
import { sealedObjectStore } from '@spot/kernel';   // round 5.2: the API is given a sealed store only
import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appDb, closeDbs, ownerDb } from '../../../tools/dev/testkit.ts';
import { createApp } from '../src/app.module.ts';
import { call, company, fakeMail, ins, mailbox, must, noise, q, rfq, server, snapshot, type Res, type Who } from './access-walk.kit.ts';

// The access walk, second pass: ids sent in request BODIES, QUERY strings and HEADERS (the first pass, access-walk.db.test.ts, walks path parameters).
// Every id-like field of every zod schema, every @Query name and every header read in apps/api/src must be classified below: a new one fails the first test.
// The caller is Sara, on her OWN RFQ (so the route itself is allowed), with the field pointing at:
//   (1) an object of ANOTHER of her own RFQs (cross-RFQ mixing: the object must belong to this RFQ),
//   (2) an object of an RFQ she cannot see (Omar's),
//   (3) another person's private object (alert, Aqeel card),
//   (4) another company's object.
// Company-wide objects (partners, customers and contacts, people) take case 4 only (and must be active / belong to their parent where the route needs it).
// A refusal is 400, 404 or 422 and leaves both companies' data as it was. Then the same call with the caller's own id must succeed (so the refusal is about the id).
// docs/records/ACCESS-WALK-2.md ("Routes: ids in bodies and queries") holds the same table in words.

const SRC = join(import.meta.dirname, '../src');
const ID_LIKE = /^(id|ids)$|Id$|Ids$|_id$|_ids$/;

/** file#field -> how the walk treats it. 'walked' fields have probes below; the rest say why they are not the id of another object. */
const BODY_FIELDS: Record<string, string> = {
  'modules/rfqs/rfqs.controller.ts#id': 'walked: POST /rfqs customer.id (company-wide customer)',
  'modules/rfqs/rfqs.controller.ts#attachmentId': 'not an id: a file name; a new RFQ has no source mail, and the image route matches names only against the RFQ\'s own mail (see ?file)',
  'modules/rfqs/rfqs.controller.ts#fromRfqId': 'walked in apps/api/test/confirmed-once.db.test.ts: Same as RFQ-n (an RFQ that is not the caller\'s own earlier RFQ of this customer answers 404, like an unknown id; another company\'s too)',
  'modules/rfqs/rfqs.controller.ts#toUserId': 'walked: pass on (a person of the company, active)',
  'modules/rfqs/rfqs.controller.ts#customerId': 'walked: pick customer (company-wide)',
  'modules/rfqs/rfqs.controller.ts#contactId': 'walked: pick customer (the contact must be of that customer)',
  'modules/team/team.controller.ts#managerId': 'walked: give a coordinator a manager (an active manager of the company)',
  'modules/customers/customers.controller.ts#otherId': 'walked: "Not a duplicate" on a customer (the other customer must be of this company: company B\'s is a 404)',
  'modules/partners/partners.controller.ts#otherId': 'walked: "Not a duplicate" on a partner (the other partner must be of this company: company B\'s is a 404)',
  'modules/customers/customers.controller.ts#accountOwnerId': 'walked: customer account owner (a person of the company, active)',
  'modules/settings/settings.controller.ts#assigneeId': 'walked: assignment rules (a person of the company, active)',
  'modules/alerts/alerts.controller.ts#ids': 'walked: mark alerts read (a person\'s own)',
  'modules/outcome/outcome.controller.ts#quote_id': 'walked: won on a quotation (of this RFQ)',
  'modules/compare/compare.controller.ts#optionId': 'walked: choose an option (of this RFQ)',
  'modules/compare/compare.controller.ts#customerId': 'walked: markup rule customer (company-wide)',
  'modules/compare/compare.controller.ts#ids': 'walked: markup rule order (the company\'s rules)',
  'modules/sourcing/sourcing.controller.ts#partnerIds': 'walked: start sourcing (company-wide partners, active)',
  'modules/sourcing/sourcing.controller.ts#partnerId': 'walked: paste a reply, quote by hand (company-wide partner)',
  'modules/sourcing/sourcing.controller.ts#replyId': 'walked: quote by hand on a reply (of this RFQ and partner)',
  'modules/inbox/inbox.controller.ts#ids': 'not an object of ours: opaque PROVIDER message ids of the mailbox named in the path, which must be the caller\'s own personal mailbox with the manage tier (bulk; 404 for anyone else, 409 read_only for the common or a read-tier mailbox): walked in access-walk.db.test.ts and inbox-31-api.db.test.ts',
  'modules/inbox/inbox.controller.ts#folderId': 'not an object of ours: an opaque PROVIDER folder id inside the caller\'s own mailbox of the path (move, bulk move); a folder that is not there is the provider\'s 404 (inbox-31-api.db.test.ts)',
  'modules/inbox/inbox.controller.ts#parentId': 'not an object of ours: an opaque PROVIDER folder id inside the caller\'s own mailbox of the path (a new folder inside another; inbox-31-api.db.test.ts)',
  'modules/inbox/inbox.controller.ts#rfqId': 'checked: the panel\'s ?rfqId goes through the usual RFQ visibility (own and unassigned; 404 for anyone else, a Manager included): walked in access-walk.db.test.ts and inbox-3b-api.db.test.ts',
  'modules/rfqs/rfqs.controller.ts#partnerIds': 'walked: "Looks right" starts sourcing through the same startSourcing as sourcing/start (company-wide partners, active)',
  'modules/review/review.controller.ts#id': 'walked: review the price, option.id (an option of this RFQ)',
  'modules/review/review.controller.ts#quoteIds': 'walked: review the price, option.quoteIds (matched only against the CURRENT options of this RFQ)',
  'modules/review/review.controller.ts#quoteId': 'walked: review the price, images[].quoteId (a quote of this RFQ: confirmImageQuote checks the RFQ)',
  'modules/sourcing/sourcing.controller.ts#laneIds': 'walked: paste, pick, quote by hand, quote lanes, quote correction, confirm image figures (lanes of this RFQ)',
  'modules/inbox/chats.controller.ts#contactId': 'checked: linking a WhatsApp number to a customer contact (round 4.3); the contact is looked up under the caller\'s company (row-level security: an unknown or another company\'s contact is 404), tested in whatsapp-api.db.test.ts',
};
/** file?name -> what it is. */
const QUERY_NAMES: Record<string, string> = {
  'modules/rfqs/rfqs.controller.ts?file': 'walked: an attachment NAME, only ever matched against the RFQ\'s own source mail',
  'modules/rfqs/rfqs.controller.ts?scope': 'not an id: a word',
  'modules/rfqs/rfqs.controller.ts?tab': 'not an id: a word',
  'modules/rfqs/rfqs.controller.ts?category': 'not an id: a word (the RFQs page tab: ongoing, success, rejected; the scope filter still applies)',
  'modules/rfqs/rfqs.controller.ts?page': 'not an id: a number (the RFQs page\'s page of 50; the person\'s scope still applies)',
  'modules/operator/operator.controller.ts?limit': 'not an id: a number (how many entries of the operator\'s own history; counts and names only)',
  'modules/rfqs/rfqs.controller.ts?limit': 'not an id: a number (how many of the newest RFQs the person may see; at most 1000)',
  'modules/reports/reports.controller.ts?from': 'not an id: a date (the Owner\'s report range; aggregates only)',
  'modules/reports/reports.controller.ts?to': 'not an id: a date (the Owner\'s report range; aggregates only)',
  'modules/alerts/alerts.controller.ts?before': 'walked: an alert id cursor (the person\'s own)',
  'modules/alerts/alerts.controller.ts?limit': 'not an id: a number',
  'modules/alerts/alerts.controller.ts?unread': 'not an id: a flag (only the person\'s own unread alerts)',
  'modules/quotation/quotation.controller.ts?version': 'not an id: a version number within the RFQ of the path',
  'modules/system/audit.controller.ts?before': 'not an object id: a numeric cursor of the Owner\'s own company audit log (row-level security)',
  'modules/inbox/chats.controller.ts?view': 'not an id: a flag (1 = show a WhatsApp photo or PDF inline, or play a voice note; judged by the bytes)',
  'modules/inbox/inbox.controller.ts?images': 'not an id: a flag (1 = show remote pictures of this one mail)',
  'modules/inbox/inbox.controller.ts?view': 'not an id: a flag (1 = show a picture or PDF attachment inline; the folder, cursor, q and limit of the list are opaque provider values checked in the zod schema, and the mailbox of the path decides whose they are)',
  'modules/archive/archive.controller.ts?before': 'not an id: a date',
  'modules/archive/archive.controller.ts?status': 'not an id: a word',
  'modules/archive/archive.controller.ts?q': 'not an id: search text',
  'modules/archive/archive.controller.ts?from': 'not an id: a date',
  'modules/archive/archive.controller.ts?to': 'not an id: a date',
  'modules/customers/customers.controller.ts?q': 'not an id: search text',
  'modules/places/places.controller.ts?q': 'not an id: search text',
  'modules/places/places.controller.ts?mode': 'not an id: a word',
  'modules/places/places.controller.ts?country': 'not an id: a country code',
  'modules/rates/rates.controller.ts?mode': 'not an id: a word',
  'modules/compare/compare.controller.ts?cost': 'not an id: a number',
  'modules/compare/compare.controller.ts?pct': 'not an id: a number',
  'modules/mailbox/mailbox.controller.ts?kind': 'not an id: a word',
  'modules/mailbox/mailbox.controller.ts?purpose': 'not an id: a word',
  'modules/mailbox/mailbox.controller.ts?state': 'not an id: signed OAuth state bound to the session',
  'modules/mailbox/mailbox.controller.ts?code': 'not an id: the provider\'s OAuth code',
  'modules/mailbox/mailbox.controller.ts?error': 'not an id: the provider\'s error word',
};
/** file[header] -> what it is. */
const HEADERS: Record<string, string> = {
  'modules/choices/choices.controller.ts[CARD_HEADER]': 'a card header on POST /me/choices/change only lets the caller change THEIR OWN answer without the Aqeel-off page; the card is the caller\'s own and checked (aqeel-api.db.test.ts)',
  'modules/approvals/approvals.controller.ts[CARD_HEADER]': 'refused: a decision that carries an Aqeel card is 403 aqeel_cannot_approve (approvals-api.db.test.ts)',
  'modules/aqeel/via-aqeel.interceptor.ts[CARD_HEADER]': 'walked: x-aqeel-card (the person\'s own card, for this route and RFQ)',
  'common/auth.guard.ts[\'x-csrf-token\']': 'not an id: the session\'s CSRF token',
  'modules/operator/operator.guard.ts[\'x-csrf-token\']': 'not an id: the operator session\'s own CSRF token',
  'common/auth.guard.ts[\'x-spot-proxy-secret\']': 'not an id: the proxy secret',
  'common/auth.guard.ts[\'x-spot-client-ip\']': 'not an id: the client address from the proxy',
  'modules/auth/auth.controller.ts[\'user-agent\']': 'not an id',
  'modules/rates/upload-body.ts[\'content-type\']': 'not an id',
  'modules/rates/upload-body.ts[\'content-length\']': 'not an id',
  'modules/footer/footer-body.ts[\'content-type\']': 'not an id',
  'modules/footer/footer-body.ts[\'content-length\']': 'not an id',
  'modules/booking/document-body.ts[\'content-type\']': 'not an id',
  'modules/booking/document-body.ts[\'content-length\']': 'not an id',
  'modules/inbox/compose-body.ts[\'content-type\']': 'not an id',
  'modules/inbox/compose-body.ts[\'content-length\']': 'not an id',
  'modules/rfqs/read-image-body.ts[\'content-type\']': 'not an id',
  'modules/rfqs/read-image-body.ts[\'content-length\']': 'not an id',
  'modules/sanctions/import-body.ts[\'content-type\']': 'not an id',
  'modules/sanctions/import-body.ts[\'content-length\']': 'not an id',
  'modules/whatsapp/webhook-body.ts[\'content-length\']': 'not an id',
  'modules/whatsapp/webhook.controller.ts[\'x-hub-signature-256\']': 'not an id: Meta\'s signature of the raw body, checked against the line\'s app secret before anything is read',
};

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? sources(p) : p.endsWith('.ts') ? [p] : []; });
}
function scan() {
  const body = new Set<string>(), query = new Set<string>(), headers = new Set<string>();
  for (const file of sources(SRC)) {
    const rel = relative(SRC, file).split('\\').join('/');
    const text = readFileSync(file, 'utf8');
    // a key of a zod object: `name: z.…`, or a shared schema (`laneIds: laneIdsBody`)
    for (const m of text.matchAll(/\b([A-Za-z_]+)\??\s*:\s*(?:z\.|[A-Za-z]+(?:Body|Schema)\b)/g)) if (ID_LIKE.test(m[1]!)) body.add(`${rel}#${m[1]}`);
    for (const m of text.matchAll(/@Query\('([^']+)'\)/g)) query.add(`${rel}?${m[1]}`);
    for (const m of text.matchAll(/headers\[([^\]]+)\]/g)) headers.add(`${rel}[${m[1]!.trim()}]`);
  }
  return { body: [...body], query: [...query], headers: [...headers] };
}

const f: Record<string, string> = {};
let app: any, http: Server, A = '', B = '';
let owner: Who, admin: Who, mina: Who, sara: Who, omar: Who, gone: Who, bOwner: Who, bCoord: Who;
const blobs = new Map<string, Uint8Array>();

/** One RFQ with what hangs on it: a reply, a quote, an option and a SENT quotation of that option. */
async function rfqWithObjects(t: string, assignee: string, partner: string | undefined, key: string, more: Record<string, unknown> = {}, sentQuotation = true) {
  const r = await rfq(t, assignee, { stage: 'sourcing', ...more });
  f[`${key}Rfq`] = r.id; [f[`${key}Lane1`], f[`${key}Lane2`]] = r.laneIds as [string, string];
  f[`${key}Reply`] = await ins(t, 'partner_reply', { rfq_id: r.id, partner_id: partner, source: 'pasted', body: 'USD 900 per 40HC', outcome: 'quote' });
  f[`${key}Quote`] = await ins(t, 'partner_quote', { rfq_id: r.id, partner_id: partner, reply_id: f[`${key}Reply`], lane_id: r.laneIds[0], lane_ids: [r.laneIds[0]], currency: 'USD', unit_amount: 900, unit: 'per_container' });
  f[`${key}Option`] = await ins(t, 'quote_option', { rfq_id: r.id, run_id: randomUUID(), partner_quote_ids: [f[`${key}Quote`]], partner_names: ['Partner'], currency: 'USD', price: 900, complete: true });
  if (sentQuotation) {
    const msg = await ins(t, 'rfq_message', { rfq_id: r.id, kind: 'quotation', recipient_basis: 'customer', to_addrs: ['ahmed@acme.test'], subject: 'Quotation', body: 'Body', status: 'sent', sent_at: new Date(), created_by: `user:${assignee}` });
    f[`${key}Cq`] = await ins(t, 'customer_quote', { rfq_id: r.id, version: 1, option_id: f[`${key}Option`], currency: 'USD', cost_amount: 900, margin_pct: 10, sell_amount: 990, margin_confirmed_by: assignee, valid_until: '2027-12-31', message_id: msg, status: 'sent', sent_at: new Date(), created_by: assignee });
  }
  return r;
}

async function fixtures() {
  const a = await company('Ids A Freight', 'ids-a.test', ['sara', 'omar', 'gone'], { manager: 'mina' });
  [A, owner, sara, omar, gone] = [a.tenant, ...a.who] as [string, Who, Who, Who, Who];
  admin = a.admin; mina = a.manager!;   // the Owner here is also a coordinator (the account that makes partners and customers); a.admin deactivates
  const b = await company('Ids B Freight', 'ids-b.test', ['bella']);
  [B, bOwner, bCoord] = [b.tenant, ...b.who] as [string, Who, Who];
  await must(call('PATCH', `/team/users/${gone.id}`, a.admin, { status: 'deactivated' }));

  // company-wide: partners (one switched off), customers and contacts, a markup rule; and company B's
  f.partner = (await must(call('POST', '/partners', owner, { name: 'Ids Seaway', emails: ['rates@ids-seaway.test'] }))).id;
  await must(call('POST', `/partners/${f.partner}/routes`, owner, { origin_country: 'ZZ', destination_country: 'ZZ' }));
  f.partnerOther = (await must(call('POST', '/partners', owner, { name: 'Ids Other Lines', emails: ['rates@ids-other.test'] }))).id;
  f.partnerOff = (await must(call('POST', '/partners', owner, { name: 'Ids Switched Off', emails: ['rates@ids-off.test'] }))).id;
  await must(call('PATCH', `/partners/${f.partnerOff}`, owner, { active: false }));
  f.customer = (await must(call('POST', '/customers', owner, { name: 'Ids Acme', contacts: [{ name: 'Ahmed', email: 'ahmed@ids-acme.test' }] }))).id;
  await must(call('PATCH', `/customers/${f.customer}`, owner, { accountOwnerId: owner.id }));   // owned: the account owner may hand it on, and only to an active coordinator of the company
  f.contact = (await q(A, `SELECT id FROM customer_contact WHERE customer_id = $1`, [f.customer]))[0]!.id;
  f.otherCustomer = (await must(call('POST', '/customers', owner, { name: 'Ids Other', contacts: [{ name: 'Oto' }] }))).id;
  f.otherContact = (await q(A, `SELECT id FROM customer_contact WHERE customer_id = $1`, [f.otherCustomer]))[0]!.id;
  f.marginRule = (await must(call('POST', '/margin-rules', owner, { marginPct: 15 }))).id;
  f.bPartner = (await must(call('POST', '/partners', bOwner, { name: 'Ids B Partner', emails: ['b@ids-partner.test'] }))).id;
  f.bCustomer = (await must(call('POST', '/customers', bOwner, { name: 'Ids B Customer', contacts: [{ name: 'Bo' }] }))).id;
  f.bContact = (await q(B, `SELECT id FROM customer_contact WHERE customer_id = $1`, [f.bCustomer]))[0]!.id;
  f.bMarginRule = (await must(call('POST', '/margin-rules', bOwner, { marginPct: 5 }))).id;

  // Sara's own RFQ S1 (the one every call is made on): ready for partner requests, no quotation sent, its source mail holds scan.png
  const box = await mailbox(A, sara.id, 'personal');
  const src1 = await noise(A, box);
  const s1 = await rfqWithObjects(A, sara.id, f.partner, 's1', {
    customer_id: f.customer, contact_id: f.contact, goods: 'Tiles', weight_kg: 1000, volume_cbm: 10, ready_date: '2027-01-10', incoterm: 'FOB',
    source_ledger_id: src1.id, image_read_fields: JSON.stringify({ goods: { attachmentId: 'scan.png', filename: 'scan.png', evidence: 'Tiles' } }), image_confirmed_at: new Date(),
  }, false);
  const equipment = JSON.stringify({ containerType: '40HC', count: 1 });
  await q(A, `UPDATE rfq_lane SET origin_locode = 'ZZIDA', dest_locode = 'ZZIDB', equipment = $2 WHERE id = $1`, [s1.laneIds[0], equipment]);
  await q(A, `UPDATE rfq_lane SET origin_locode = 'ZZIDB', dest_locode = 'ZZIDC', equipment = $2 WHERE id = $1`, [s1.laneIds[1], equipment]);
  f.s1NeedsLane = await ins(A, 'partner_quote', { rfq_id: f.s1Rfq, partner_id: f.partner, currency: 'USD', unit_amount: 700, unit: 'per_container', needs_lane: true });
  f.s1Image = await ins(A, 'partner_quote', { rfq_id: f.s1Rfq, partner_id: f.partner, lane_id: f.s1Lane2, lane_ids: [f.s1Lane2], currency: 'USD', unit_amount: 650, unit: 'per_container', read_from_image: true });
  f.s1Options = await ins(A, 'partner_reply', { rfq_id: f.s1Rfq, partner_id: f.partner, source: 'pasted', body: 'USD 3.700 per 40HC', outcome: 'options',
    note: JSON.stringify({ reason: 'disagree', options: [{ currency: 'USD', unit_amount: 3700, unit: 'per_container' }, { currency: 'USD', unit_amount: 3.7, unit: 'per_container' }] }) });

  // Sara's RFQ for the outcome (a sent quotation) and one to pass on; her OTHER RFQ S2 (case 1), its source mail holds other.png
  await rfqWithObjects(A, sara.id, f.partner, 'won', { stage: 'quote' });
  f.passRfq = (await rfq(A, sara.id)).id;
  // Sara's ONE-lane RFQ: a lane id there was once ignored, whatever it named
  const one = await rfqWithObjects(A, sara.id, f.partner, 'one', {}, false);
  await q(A, `UPDATE partner_quote SET lane_ids = NULL, lane_id = NULL WHERE lane_id = $1`, [one.laneIds[1]]);
  await q(A, `DELETE FROM rfq_lane WHERE id = $1`, [one.laneIds[1]]);
  f.oneOptions = await ins(A, 'partner_reply', { rfq_id: f.oneRfq, partner_id: f.partner, source: 'pasted', body: 'USD 3.700 per 40HC', outcome: 'options',
    note: JSON.stringify({ reason: 'disagree', options: [{ currency: 'USD', unit_amount: 3700, unit: 'per_container' }, { currency: 'USD', unit_amount: 3.7, unit: 'per_container' }] }) });
  const src2 = await noise(A, box);
  fakeMail[src2.ref] = { ...fakeMail[src2.ref]!, attachments: fakeMail[src2.ref]!.attachments.map((x) => ({ ...x, filename: 'other.png' })) };
  await rfqWithObjects(A, sara.id, f.partner, 's2', { stage: 'quote', source_ledger_id: src2.id, image_read_fields: JSON.stringify({ goods: { attachmentId: 'other.png', filename: 'other.png', evidence: 'Tiles' } }) });
  // Omar's RFQ (case 2: Sara cannot see it) and company B's (case 4)
  await rfqWithObjects(A, omar.id, f.partner, 'o', { stage: 'quote' });
  await rfqWithObjects(B, bOwner.id, f.bPartner, 'b', { stage: 'quote' });

  // private objects: alerts and Aqeel cards (Sara's for S2, Omar's for S1, company B's)
  f.saraAlert = await ins(A, 'alert', { user_id: sara.id, kind: 'draft_ready', rfq_id: f.s1Rfq, text: 'Sara\'s alert.' });
  f.omarAlert = await ins(A, 'alert', { user_id: omar.id, kind: 'draft_ready', rfq_id: f.oRfq, text: 'Omar\'s alert.' });
  f.bAlert = await ins(B, 'alert', { user_id: bOwner.id, kind: 'draft_ready', rfq_id: f.bRfq, text: 'B\'s alert.' });
  const cardOf = async (t: string, user: string, rfqId: string) => ins(t, 'aqeel_card', { user_id: user, conversation_id: await ins(t, 'aqeel_conversation', { user_id: user }), action: 'extend', rfq_id: rfqId, expires_at: new Date(Date.now() + 3_600_000) });
  f.saraCardS2 = await cardOf(A, sara.id, f.s2Rfq!);
  f.omarCardS1 = await cardOf(A, omar.id, f.s1Rfq!);
  f.bCard = await cardOf(B, bOwner.id, f.bRfq!);
}

beforeAll(async () => {
  await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ('ZZIDA','ZZ','Idsland Origin','1-------','walk-ids'), ('ZZIDB','ZZ','Idsland Hub','1-------','walk-ids'), ('ZZIDC','ZZ','Idsland Dest','1-------','walk-ids') ON CONFLICT DO NOTHING`);
  app = await createApp({
    db: appDb(), now: () => new Date(), fetchOriginal: async (_db, _mb, ref) => fakeMail[ref] ?? null,
    scanner: { scan: async () => ({ clean: true }) },
    files: { store: sealedObjectStore({ ensureReady: async () => {}, put: async (k: string, v: Uint8Array) => { blobs.set(k, v); return { versionId: null }; }, get: async (k: string) => blobs.get(k)!, purge: async () => 0 }), scanner: { scan: async () => ({ clean: true }) } as never },
  });
  await app.listen(0, '127.0.0.1');
  http = app.getHttpServer();
  server.base = `http://127.0.0.1:${(http.address() as { port: number }).port}`;
  await fixtures();
}, 180_000);

afterAll(async () => {
  http?.close();
  for (const t of [A, B]) if (t) for (const table of ['rate_surcharge', 'rate_line', 'destination_tariff', 'company_port_alias']) await q(t, `DELETE FROM ${table}`);
  if (A) await q(A, `UPDATE rfq_lane SET origin_locode = NULL, dest_locode = NULL WHERE origin_locode LIKE 'ZZID%' OR dest_locode LIKE 'ZZID%'`);
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'walk-ids'`);
  await closeDbs();
});

type Probe = { label: string; who: () => Who; method: string; path: () => string; body?: () => unknown; want?: number[] };
const S1 = () => `/rfqs/${f.s1Rfq}`;
const quote = (more: Record<string, unknown> = {}) => ({ currency: 'USD', unit_amount: 100, unit: 'per_container', partnerId: f.partner, laneIds: [f.s1Lane1], ...more });
const REFUSED = [400, 404, 422];

/** (case, route, field, the call). Each must be refused and change nothing. */
const PROBES: Array<[string, string, string, Probe]> = [];
const add = (cas: string, route: string, field: string, p: Omit<Probe, 'who'> & { who?: () => Who }) => PROBES.push([cas, route, field, { who: () => sara, ...p }]);
for (const [cas, k] of [['1', 's2'], ['2', 'o'], ['4', 'b']] as const) {
  add(cas, 'POST /rfqs/:id/compare/choose', 'optionId', { label: `option of ${k}`, method: 'POST', path: () => `${S1()}/compare/choose`, body: () => ({ optionId: f[`${k}Option`] }) });
  add(cas, 'POST /rfqs/:id/review-price', 'id', { label: `option of ${k}`, method: 'POST', path: () => `${S1()}/review-price`, body: () => ({ option: { id: f[`${k}Option`] }, quotation: { validUntil: '2099-12-31', marginPct: 10, language: 'en' } }) });
  add(cas, 'POST /rfqs/:id/review-price', 'quoteIds', { label: `quotes of ${k}`, method: 'POST', path: () => `${S1()}/review-price`, body: () => ({ option: { quoteIds: [f[`${k}Quote`]] }, quotation: { validUntil: '2099-12-31', marginPct: 10, language: 'en' } }) });
  add(cas, 'POST /rfqs/:id/review-price', 'quoteId', { label: `quote of ${k}`, method: 'POST', path: () => `${S1()}/review-price`, body: () => ({ images: [{ quoteId: f[`${k}Quote`] }], option: { id: f.s1Option }, quotation: { validUntil: '2099-12-31', marginPct: 10, language: 'en' } }) });
  add(cas, 'POST /rfqs/:id/outcome', 'quote_id', { label: `sent quotation of ${k}`, method: 'POST', path: () => `/rfqs/${f.wonRfq}/outcome`, body: () => ({ outcome: 'won', quote_id: f[`${k}Cq`] }) });
  add(cas, 'POST /rfqs/:id/sourcing/quotes', 'replyId', { label: `reply of ${k}`, method: 'POST', path: () => `${S1()}/sourcing/quotes`, body: () => quote({ replyId: f[`${k}Reply`] }) });
  for (const lane of ['Lane1', 'Lane2']) {
    const lanes = () => [f[`${k}${lane}`]];
    add(cas, 'POST /rfqs/:id/sourcing/quotes', 'laneIds', { label: `${lane} of ${k}`, method: 'POST', path: () => `${S1()}/sourcing/quotes`, body: () => quote({ laneIds: lanes() }) });
    add(cas, 'POST /rfqs/:id/sourcing/replies', 'laneIds', { label: `${lane} of ${k}`, method: 'POST', path: () => `${S1()}/sourcing/replies`, body: () => ({ partnerId: f.partner, text: 'USD 950 per 40HC', laneIds: lanes() }) });
    add(cas, 'POST /rfqs/:id/sourcing/replies/:rid/pick', 'laneIds', { label: `${lane} of ${k}`, method: 'POST', path: () => `${S1()}/sourcing/replies/${f.s1Options}/pick`, body: () => ({ index: 0, laneIds: lanes() }) });
    add(cas, 'POST /rfqs/:id/sourcing/quotes/:qid/lanes', 'laneIds', { label: `${lane} of ${k}`, method: 'POST', path: () => `${S1()}/sourcing/quotes/${f.s1NeedsLane}/lanes`, body: () => ({ laneIds: lanes() }) });
    add(cas, 'PATCH /rfqs/:id/sourcing/quotes/:qid', 'laneIds', { label: `${lane} of ${k}`, method: 'PATCH', path: () => `${S1()}/sourcing/quotes/${f.s1Quote}`, body: () => ({ laneIds: lanes() }) });
    add(cas, 'POST /rfqs/:id/sourcing/quotes/:qid/confirm-image', 'figures.laneIds', { label: `${lane} of ${k}`, method: 'POST', path: () => `${S1()}/sourcing/quotes/${f.s1Image}/confirm-image`, body: () => ({ figures: { laneIds: lanes() } }) });
  }
  // a mix: one lane of this RFQ and one of the other
  add(cas, 'POST /rfqs/:id/sourcing/quotes', 'laneIds', { label: `own lane 1 + lane 2 of ${k}`, method: 'POST', path: () => `${S1()}/sourcing/quotes`, body: () => quote({ laneIds: [f.s1Lane1, f[`${k}Lane2`]] }) });
}
for (const [cas, k] of [['1', 's2'], ['2', 'o'], ['4', 'b']] as const) {
  const ONE = () => `/rfqs/${f.oneRfq}`;
  const lanes = () => [f[`${k}Lane1`]];
  add(cas, 'POST /rfqs/:id/sourcing/quotes', 'laneIds', { label: `one-lane RFQ, lane of ${k}`, method: 'POST', path: () => `${ONE()}/sourcing/quotes`, body: () => quote({ laneIds: lanes() }) });
  add(cas, 'POST /rfqs/:id/sourcing/replies', 'laneIds', { label: `one-lane RFQ, lane of ${k}`, method: 'POST', path: () => `${ONE()}/sourcing/replies`, body: () => ({ partnerId: f.partner, text: 'USD 950 per 40HC', laneIds: lanes() }) });
  add(cas, 'POST /rfqs/:id/sourcing/replies/:rid/pick', 'laneIds', { label: `one-lane RFQ, lane of ${k}`, method: 'POST', path: () => `${ONE()}/sourcing/replies/${f.oneOptions}/pick`, body: () => ({ index: 0, laneIds: lanes() }) });
  add(cas, 'PATCH /rfqs/:id/sourcing/quotes/:qid', 'laneIds', { label: `one-lane RFQ, lane of ${k}`, method: 'PATCH', path: () => `${ONE()}/sourcing/quotes/${f.oneQuote}`, body: () => ({ laneIds: lanes() }) });
}
add('1', 'GET /rfqs/:id/image-attachment', '?file', { label: 'attachment name of S2\'s mail', method: 'GET', path: () => `${S1()}/image-attachment?file=other.png` });
// company-wide objects: another company's (case 4); also a switched-off partner, a deactivated person, a contact of another customer
add('4', 'POST /rfqs/:id/sourcing/start', 'partnerIds', { label: 'company B\'s partner', method: 'POST', path: () => `${S1()}/sourcing/start`, body: () => ({ partnerIds: [f.bPartner] }) });
add('4', 'POST /rfqs/:id/sourcing/start', 'partnerIds', { label: 'own partner + company B\'s', method: 'POST', path: () => `${S1()}/sourcing/start`, body: () => ({ partnerIds: [f.partner, f.bPartner] }) });
add('active', 'POST /rfqs/:id/sourcing/start', 'partnerIds', { label: 'switched-off partner', method: 'POST', path: () => `${S1()}/sourcing/start`, body: () => ({ partnerIds: [f.partnerOff] }) });
add('4', 'POST /rfqs/:id/sourcing/replies', 'partnerId', { label: 'company B\'s partner', method: 'POST', path: () => `${S1()}/sourcing/replies`, body: () => ({ partnerId: f.bPartner, text: 'USD 1 per 40HC', laneIds: [f.s1Lane1] }) });
add('4', 'POST /rfqs/:id/sourcing/quotes', 'partnerId', { label: 'company B\'s partner', method: 'POST', path: () => `${S1()}/sourcing/quotes`, body: () => quote({ partnerId: f.bPartner }) });
add('parent', 'POST /rfqs/:id/sourcing/quotes', 'partnerId', { label: 'own reply of another partner', method: 'POST', path: () => `${S1()}/sourcing/quotes`, body: () => quote({ partnerId: f.partnerOther, replyId: f.s1Reply }) });
add('4', 'POST /rfqs', 'customer.id', { label: 'company B\'s customer', method: 'POST', path: () => '/rfqs', body: () => ({ lane: { mode: 'FCL' }, customer: { id: f.bCustomer } }) });
add('4', 'POST /rfqs/:id/customer', 'customerId', { label: 'company B\'s customer', method: 'POST', path: () => `${S1()}/customer`, body: () => ({ customerId: f.bCustomer }) });
add('4', 'POST /rfqs/:id/customer', 'contactId', { label: 'company B\'s contact', method: 'POST', path: () => `${S1()}/customer`, body: () => ({ customerId: f.customer, contactId: f.bContact }) });
add('parent', 'POST /rfqs/:id/customer', 'contactId', { label: 'contact of another customer', method: 'POST', path: () => `${S1()}/customer`, body: () => ({ customerId: f.customer, contactId: f.otherContact }) });
add('4', 'POST /rfqs/:id/copy-from', 'fromRfqId', { label: 'company B\'s RFQ', method: 'POST', path: () => `${S1()}/copy-from`, body: () => ({ fromRfqId: f.bRfq }) });
add('parent', 'POST /rfqs/:id/copy-from', 'fromRfqId', { label: 'another coordinator\'s RFQ', method: 'POST', path: () => `${S1()}/copy-from`, body: () => ({ fromRfqId: f.oRfq }) });
add('4', 'POST /rfqs/:id/pass-on', 'toUserId', { label: 'company B\'s person', method: 'POST', path: () => `/rfqs/${f.passRfq}/pass-on`, body: () => ({ toUserId: bCoord.id }) });
add('active', 'POST /rfqs/:id/pass-on', 'toUserId', { label: 'deactivated colleague', method: 'POST', path: () => `/rfqs/${f.passRfq}/pass-on`, body: () => ({ toUserId: gone.id }) });
add('4', 'PUT /team/users/:id/manager', 'managerId', { label: 'company B\'s person', who: () => admin, method: 'PUT', path: () => `/team/users/${omar.id}/manager`, body: () => ({ managerId: bCoord.id }) });
add('active', 'PUT /team/users/:id/manager', 'managerId', { label: 'a coordinator, not a manager', who: () => admin, method: 'PUT', path: () => `/team/users/${omar.id}/manager`, body: () => ({ managerId: sara.id }) });
add('active', 'PUT /team/users/:id/manager', 'managerId', { label: 'a deactivated person', who: () => admin, method: 'PUT', path: () => `/team/users/${omar.id}/manager`, body: () => ({ managerId: gone.id }) });
add('4', 'POST /customers/:id/not-duplicate', 'otherId', { label: 'company B\'s customer', who: () => owner, method: 'POST', path: () => `/customers/${f.customer}/not-duplicate`, body: () => ({ otherId: f.bCustomer }) });
add('4', 'POST /partners/:id/not-duplicate', 'otherId', { label: 'company B\'s partner', who: () => owner, method: 'POST', path: () => `/partners/${f.partner}/not-duplicate`, body: () => ({ otherId: f.bPartner }) });
add('4', 'PATCH /customers/:id', 'accountOwnerId', { label: 'company B\'s person', who: () => owner, method: 'PATCH', path: () => `/customers/${f.customer}`, body: () => ({ accountOwnerId: bCoord.id }) });
add('active', 'PATCH /customers/:id', 'accountOwnerId', { label: 'deactivated colleague', who: () => owner, method: 'PATCH', path: () => `/customers/${f.customer}`, body: () => ({ accountOwnerId: gone.id }) });
add('4', 'PUT /settings/assignment-rules', 'assigneeId', { label: 'company B\'s person', who: () => owner, method: 'PUT', path: () => '/settings/assignment-rules', body: () => [{ assigneeId: bCoord.id }] });
add('active', 'PUT /settings/assignment-rules', 'assigneeId', { label: 'deactivated colleague', who: () => owner, method: 'PUT', path: () => '/settings/assignment-rules', body: () => [{ assigneeId: gone.id }] });
add('4', 'POST /margin-rules', 'customerId', { label: 'company B\'s customer', who: () => owner, method: 'POST', path: () => '/margin-rules', body: () => ({ marginPct: 3, customerId: f.bCustomer }) });
add('4', 'PATCH /margin-rules/:rid', 'customerId', { label: 'company B\'s customer', who: () => owner, method: 'PATCH', path: () => `/margin-rules/${f.marginRule}`, body: () => ({ customerId: f.bCustomer }) });
add('4', 'PUT /margin-rules/order', 'ids', { label: 'company B\'s rule', who: () => owner, method: 'PUT', path: () => '/margin-rules/order', body: () => ({ ids: [f.bMarginRule] }) });
add('4', 'PUT /margin-rules/order', 'ids', { label: 'own rule + company B\'s', who: () => owner, method: 'PUT', path: () => '/margin-rules/order', body: () => ({ ids: [f.marginRule, f.bMarginRule] }) });

/** The same routes with the caller's own ids: each must succeed, so the refusals above are about the id. Run after the refusals (they change data). */
const CONTROLS: Array<[string, Probe]> = [
  // first: the quotes these two change are superseded once the later controls price the same lanes
  ['POST /rfqs/:id/sourcing/quotes/:qid/confirm-image', { label: 'own lanes', who: () => sara, method: 'POST', path: () => `${S1()}/sourcing/quotes/${f.s1Image}/confirm-image`, body: () => ({ figures: { laneIds: [f.s1Lane1, f.s1Lane2] } }) }],
  ['PATCH /rfqs/:id/sourcing/quotes/:qid', { label: 'own lanes', who: () => sara, method: 'PATCH', path: () => `${S1()}/sourcing/quotes/${f.s1Quote}`, body: () => ({ laneIds: [f.s1Lane1, f.s1Lane2] }) }],
  ['POST /rfqs/:id/sourcing/start', { label: 'own active partner', who: () => sara, method: 'POST', path: () => `${S1()}/sourcing/start`, body: () => ({ partnerIds: [f.partner] }) }],
  ['POST /rfqs/:id/sourcing/replies/:rid/pick', { label: 'own lane', who: () => sara, method: 'POST', path: () => `${S1()}/sourcing/replies/${f.s1Options}/pick`, body: () => ({ index: 0, laneIds: [f.s1Lane1] }) }],
  ['POST /rfqs/:id/sourcing/quotes/:qid/lanes', { label: 'own lane', who: () => sara, method: 'POST', path: () => `${S1()}/sourcing/quotes/${f.s1NeedsLane}/lanes`, body: () => ({ laneIds: [f.s1Lane2] }) }],
  ['POST /rfqs/:id/compare/choose', { label: 'own option', who: () => sara, method: 'POST', path: () => `${S1()}/compare/choose`, body: () => ({ optionId: f.s1Option, coverage: { answer: 'yes' } }) }],
  ['POST /rfqs/:id/sourcing/quotes', { label: 'own reply and lane', who: () => sara, method: 'POST', path: () => `${S1()}/sourcing/quotes`, body: () => quote({ replyId: f.s1Reply }) }],
  ['POST /rfqs/:id/sourcing/quotes', { label: 'one-lane RFQ, its own lane', who: () => sara, method: 'POST', path: () => `/rfqs/${f.oneRfq}/sourcing/quotes`, body: () => quote({ laneIds: [f.oneLane1] }) }],
  ['POST /rfqs/:id/sourcing/quotes', { label: 'one-lane RFQ, no lane named', who: () => sara, method: 'POST', path: () => `/rfqs/${f.oneRfq}/sourcing/quotes`, body: () => quote({ laneIds: undefined, unit_amount: 120 }) }],
  ['POST /rfqs/:id/sourcing/replies', { label: 'own partner and lane', who: () => sara, method: 'POST', path: () => `${S1()}/sourcing/replies`, body: () => ({ partnerId: f.partner, text: 'USD 950 per 40HC', laneIds: [f.s1Lane1] }) }],
  ['GET /rfqs/:id/image-attachment', { label: 'own mail\'s attachment', who: () => sara, method: 'GET', path: () => `${S1()}/image-attachment?file=scan.png` }],
  ['POST /rfqs/:id/customer', { label: 'own customer and contact', who: () => sara, method: 'POST', path: () => `${S1()}/customer`, body: () => ({ customerId: f.customer, contactId: f.contact }) }],
  ['POST /rfqs', { label: 'own customer', who: () => sara, method: 'POST', path: () => '/rfqs', body: () => ({ lane: { mode: 'FCL' }, customer: { id: f.customer } }) }],
  ['PUT /team/users/:id/manager', { label: 'an active manager of the company', who: () => admin, method: 'PUT', path: () => `/team/users/${omar.id}/manager`, body: () => ({ managerId: mina.id }) }],
  ['PATCH /customers/:id', { label: 'active colleague', who: () => owner, method: 'PATCH', path: () => `/customers/${f.customer}`, body: () => ({ accountOwnerId: sara.id }) }],
  ['PUT /settings/assignment-rules', { label: 'active colleague', who: () => owner, method: 'PUT', path: () => '/settings/assignment-rules', body: () => [{ assigneeId: sara.id }] }],
  ['POST /margin-rules', { label: 'own customer', who: () => owner, method: 'POST', path: () => '/margin-rules', body: () => ({ marginPct: 3, customerId: f.customer }) }],
  ['PATCH /margin-rules/:rid', { label: 'own customer', who: () => owner, method: 'PATCH', path: () => `/margin-rules/${f.marginRule}`, body: () => ({ customerId: f.otherCustomer }) }],
  ['POST /rfqs/:id/outcome', { label: 'own sent quotation', who: () => sara, method: 'POST', path: () => `/rfqs/${f.wonRfq}/outcome`, body: () => ({ outcome: 'won', quote_id: f.wonCq }) }],
];

const send = (p: Probe): Promise<Res> => call(p.method, p.path(), p.who(), p.body?.());
const codeOf = (r: Res) => (r.json && typeof r.json === 'object' ? (r.json.code ?? r.json.error?.code ?? '') : '');
/** What each probe returned, for the record (printed once at the end). */
const record: string[] = [];

describe('the access walk, second pass: ids in bodies, queries and headers', () => {
  it('classifies every id-like body field, every query name and every header the API reads', () => {
    const found = scan();
    expect(found.body.length).toBeGreaterThan(10);
    expect(found.body.filter((k) => !(k in BODY_FIELDS)), 'id-like body fields the walk does not classify').toEqual([]);
    expect(Object.keys(BODY_FIELDS).filter((k) => !found.body.includes(k)), 'classified body fields no longer in the code').toEqual([]);
    expect(found.query.filter((k) => !(k in QUERY_NAMES)), 'query names the walk does not classify').toEqual([]);
    expect(Object.keys(QUERY_NAMES).filter((k) => !found.query.includes(k)), 'classified query names no longer in the code').toEqual([]);
    expect(found.headers.filter((k) => !(k in HEADERS)), 'headers the walk does not classify').toEqual([]);
    expect(Object.keys(HEADERS).filter((k) => !found.headers.includes(k)), 'classified headers no longer in the code').toEqual([]);
    // every walked body field has a probe
    const probed = new Set(PROBES.map(([, , field]) => field.replace(/^figures\./, '').replace(/^customer\./, '')));
    for (const [k, why] of Object.entries(BODY_FIELDS)) if (why.startsWith('walked')) expect(probed.has(k.split('#')[1]!) || k.endsWith('#ids'), `no probe for ${k}`).toBe(true);
  });

  it('refuses an id of another RFQ, of an RFQ the caller cannot see, or of another company, and changes nothing', async () => {
    const beforeA = await snapshot(A), beforeB = await snapshot(B);
    const holes: string[] = [];
    for (const [cas, route, field, p] of PROBES) {
      const r = await send(p);
      record.push(`| ${cas} | \`${route}\` | \`${field}\` | ${p.label} | ${r.status} ${codeOf(r)} |`);
      if (!(p.want ?? REFUSED).includes(r.status)) holes.push(`${route} ${field} (${p.label}): ${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
      const nowA = await snapshot(A), nowB = await snapshot(B);
      const changed = [...Object.keys(nowA).filter((t) => nowA[t] !== beforeA[t]).map((t) => `A.${t}`), ...Object.keys(nowB).filter((t) => nowB[t] !== beforeB[t]).map((t) => `B.${t}`)];
      if (changed.length) { holes.push(`${route} ${field} (${p.label}) changed ${changed.join(', ')}`); Object.assign(beforeA, nowA); Object.assign(beforeB, nowB); }
    }
    expect(holes).toEqual([]);
  }, 180_000);

  it('ignores another person\'s alert ids and cursor', async () => {
    const before = await snapshot(A);
    for (const [cas, id] of [['3', f.omarAlert], ['4', f.bAlert]] as const) {
      const r = await call('POST', '/alerts/read', sara, { ids: [id] });
      record.push(`| ${cas} | \`POST /alerts/read\` | \`ids\` | ${cas === '3' ? 'Omar\'s alert' : 'company B\'s alert'} | ${r.status}, marked ${r.json.marked} |`);
      expect(r.json.marked).toBe(0);
      const l = await call('GET', `/alerts?before=${id}`, sara);
      record.push(`| ${cas} | \`GET /alerts\` | \`?before\` | ${cas === '3' ? 'Omar\'s alert' : 'company B\'s alert'} | ${l.status}, ${l.json.items.length} item(s) |`);
      expect(l.json.items).toEqual([]);
    }
    expect(await snapshot(A)).toEqual(before);
    expect((await call('GET', '/alerts', sara)).json.items.map((x: { id: string }) => x.id)).toContain(f.saraAlert);
  });

  it('ignores an x-aqeel-card header naming a card of another RFQ, another person or another company (the card stays unused)', async () => {
    for (const [cas, label, card, t] of [['1', 'Sara\'s card for S2', f.saraCardS2, A], ['3', 'Omar\'s card for S1', f.omarCardS1, A], ['4', 'company B\'s card', f.bCard, B]] as const) {
      const r = await call('POST', `${S1()}/sourcing/extend`, sara, { hours: 2 }, { 'x-aqeel-card': card! });
      const state = (await q(t, `SELECT state FROM aqeel_card WHERE id = $1`, [card]))[0]!.state;
      record.push(`| ${cas} | \`POST /rfqs/:id/sourcing/extend\` (any card route) | \`x-aqeel-card\` | ${label} | ${r.status}; card ${state} |`);
      expect(state).toBe('pending');
    }
  });

  it('lets the same routes through with the caller\'s own ids (so the refusals are about the id)', async () => {
    const wrong: string[] = [];
    for (const [route, p] of CONTROLS) {
      const r = await send(p);
      record.push(`| control | \`${route}\` | | ${p.label} | ${r.status} ${codeOf(r)} |`);
      if (r.status >= 300) wrong.push(`${route} (${p.label}): ${r.status} ${JSON.stringify(r.json).slice(0, 240)}`);
    }
    // a switched-off partner: refused for new requests, and (owner's decision, 5 Dec 2026) a pasted reply or a typed quote for it is refused too: 409, with the plain message
    for (const [route, body] of [['POST /rfqs/:id/sourcing/replies', { partnerId: f.partnerOff, text: 'USD 990 per 40HC', laneIds: [f.s1Lane1] }], ['POST /rfqs/:id/sourcing/quotes', quote({ partnerId: f.partnerOff })]] as const) {
      const r = await call('POST', `${S1()}/sourcing/${route.endsWith('replies') ? 'replies' : 'quotes'}`, sara, body);
      record.push(`| switched-off partner | \`${route}\` | \`partnerId\` | refused, must be switched on first | ${r.status} ${codeOf(r)} |`);
      if (r.status !== 409 || !/switched off/.test(String(r.json?.error?.message))) wrong.push(`${route} (switched-off partner): expected 409 'switched off', got ${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
    }
    console.log(['| Case | Route | Field | Pointing at | Answer |', '|---|---|---|---|---|', ...record].join('\n'));
    expect(wrong).toEqual([]);
  }, 180_000);
});
