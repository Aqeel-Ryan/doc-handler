import 'reflect-metadata';
import type { Server } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appDb, closeDbs, ownerDb } from '../../../tools/dev/testkit.ts';
import { createApp } from '../src/app.module.ts';
import { call, card, company, fakeMail, ins, mailbox, must, noise, q, rfq, server, snapshot, type Who } from './access-walk.kit.ts';

// The access walk. The route table comes from the RUNNING app. EVERY route must be classified below: a new route or a new parameter fails the first test.
// Company A: the Owner, Sara (the parent is hers) and Omar (no relation; coordinators see only their own). Company B: another company's Owner and coordinator.
// docs/records/ACCESS-WALK.md holds the same table in words.

/**
 * private : the parent is a person's. Omar and company B get 404; `by` (who may see it) does not.
 * company : company-wide by design. Company B gets 404; any coordinator reaches it (positive control by Omar).
 * owner   : company-wide, Owner only. A coordinator gets 403 (role); the other company's Owner gets 404.
 */
type Access = 'private' | 'company' | 'owner';
interface Route {
  access: Access;
  /** path parameter -> the fixture that fills it (a key of `f`; the object kind is its name) */
  ids: Record<string, string>;
  body?: () => unknown;
  query?: () => string;
  /** the positive control (default sara for private, omar for company, owner for owner) */
  by?: 'sara' | 'owner';
  /** also refused to company A's Owner (the object is one person's alone) */
  notOwner?: boolean;
  /** the positive control destroys or closes something: it runs after the others */
  last?: boolean;
}

const f: Record<string, string> = {};
let app: any, http: Server, A = '', B = '';
let owner: Who, sara: Who, omar: Who, bOwner: Who, bCoord: Who;
const blobs = new Map<string, Uint8Array>();

const priv = (ids: Record<string, string>, body?: () => unknown, more: Partial<Route> = {}): Route => ({ access: 'private', ids, body, ...more });
const wide = (ids: Record<string, string>, body?: () => unknown, more: Partial<Route> = {}): Route => ({ access: 'company', ids, body, ...more });
const own = (ids: Record<string, string>, body?: () => unknown, more: Partial<Route> = {}): Route => ({ access: 'owner', ids, body, ...more });
const RFQ = { id: 'rfq' };
const empty = () => ({});
const quote = () => ({ currency: 'USD', unit_amount: 100, unit: 'per_container', laneIds: [f.lane1] });

const ROUTES: Record<string, Route> = {
  // mailbox: a personal one is its person's (and the Owner's to manage)
  'POST /mailboxes/:id/allow-send': priv({ id: 'mailbox' }, () => ({ allowed: false })),
  'POST /mailboxes/:id/pause': priv({ id: 'mailbox' }, () => ({ paused: false })),
  'POST /mailboxes/:id/reading': priv({ id: 'mailbox' }, () => ({ lookbackDays: 0 })),
  'DELETE /mailboxes/:id': priv({ id: 'mailbox' }, undefined, { last: true }),
  // mail that needs a person (triage card of Sara's personal mailbox) and "Not read as RFQs" (ledger row)
  'GET /triage/:id/mail': priv({ id: 'card' }),
  'POST /triage/:id/make-rfq': priv({ id: 'card2' }, empty, { last: true }),
  'POST /triage/:id/not-for-us': priv({ id: 'card' }, empty, { last: true }),
  'POST /triage/:id/reopen': priv({ id: 'closedCard' }, empty),
  'POST /triage/ignored/:id/make-rfq': priv({ id: 'ledgerRow' }, empty, { notOwner: true, last: true }),
  // the RFQ and what hangs on it
  'GET /rfqs/:id': priv(RFQ),
  'PATCH /rfqs/:id': priv(RFQ, () => ({ goods: 'Tiles' })),
  'GET /rfqs/:id/parties': priv(RFQ),
  'PUT /rfqs/:id/parties': priv(RFQ, () => ({ notify: { name: 'Quiet Notify Co' } })),
  'GET /rfqs/:id/image-attachment': priv(RFQ, undefined, { query: () => '?file=scan.png' }),
  'POST /rfqs/:id/claim': priv(RFQ, empty),
  'POST /rfqs/:id/pass-on': priv(RFQ, () => ({ toUserId: omar.id }), { last: true }),
  'POST /rfqs/:id/reassign': priv(RFQ, () => ({ toUserId: sara.id }), { by: 'owner' }),
  'POST /rfqs/:id/customer': priv(RFQ, () => ({ customerId: f.customer, contactId: f.contact })),
  'POST /rfqs/:id/customer-name': priv(RFQ, empty),
  'POST /rfqs/:id/customer-address/confirm': priv(RFQ, empty),
  'POST /rfqs/:id/release-hold': priv(RFQ, () => ({ note: 'checked by hand' })),
  'POST /rfqs/:id/confirm-image': priv(RFQ, empty),
  'GET /rfqs/:id/lanes-review': priv(RFQ),
  'POST /rfqs/:id/lanes': priv(RFQ, () => ({ mode: 'FCL' })),
  'PATCH /rfqs/:id/lanes/:laneId': priv({ id: 'rfq', laneId: 'lane2' }, () => ({ destText: 'Doha' })),
  'DELETE /rfqs/:id/lanes/:laneId': priv({ id: 'rfq', laneId: 'lane2' }, undefined, { last: true }),
  'POST /rfqs/:id/reviews/:rid/answer': priv({ id: 'rfq', rid: 'review' }, () => ({ answer: 'one_lane_enough' })),
  'POST /rfqs/:id/reviews/:rid/reopen': priv({ id: 'rfq', rid: 'answeredReview' }, empty),
  'GET /rfqs/:id/readiness': priv(RFQ),
  'POST /rfqs/:id/reply-to': priv(RFQ, () => ({ basis: 'customer' })),
  'PATCH /rfqs/:id/messages/:mid': priv({ id: 'rfq', mid: 'customerDraft' }, () => ({ subject: 'Edited' })),
  'GET /rfqs/:id/timeline': priv(RFQ),
  'GET /rfqs/:id/messages/:mid': priv({ id: 'rfq', mid: 'customerDraft' }),
  'POST /rfqs/:id/messages/:mid/reopen': priv({ id: 'rfq', mid: 'failedMessage' }, empty),
  'POST /rfqs/:id/messages/:mid/mark-sent': priv({ id: 'rfq', mid: 'stuckMessage' }, empty),
  'POST /rfqs/:id/messages/:mid/release': priv({ id: 'rfq', mid: 'stuckMessage2' }, empty),
  'POST /rfqs/:id/messages/:mid/send': priv({ id: 'rfq', mid: 'customerDraft' }, () => ({ content_hash: '0'.repeat(64) })),
  // partner requests, replies, files, quotes
  'GET /rfqs/:id/sourcing': priv(RFQ),
  'POST /rfqs/:id/sourcing/start': priv(RFQ, empty),
  'PATCH /rfqs/:id/sourcing/drafts/:mid': priv({ id: 'rfq', mid: 'partnerDraft' }, () => ({ subject: 'Rate request, edited' })),
  'POST /rfqs/:id/sourcing/drafts/:mid/discard': priv({ id: 'rfq', mid: 'partnerDraft' }, empty, { last: true }),
  'POST /rfqs/:id/sourcing/extend': priv(RFQ, () => ({ hours: 2 })),
  'POST /rfqs/:id/sourcing/close': priv(RFQ, empty, { last: true }),
  'POST /rfqs/:id/sourcing/replies': priv(RFQ, () => ({ partnerId: f.partner, text: 'USD 900 per 40HC' })),
  'POST /rfqs/:id/sourcing/replies/:rid/reread': priv({ id: 'rfq', rid: 'reply' }, empty),
  'POST /rfqs/:id/sourcing/replies/:rid/pick': priv({ id: 'rfq', rid: 'reply' }, () => ({ index: 0 })),
  'POST /rfqs/:id/sourcing/replies/:rid/followup': priv({ id: 'rfq', rid: 'reply' }, () => ({ text: 'Please confirm the validity.' })),
  'GET /rfqs/:id/sourcing/replies/:rid/files/:fid': priv({ id: 'rfq', rid: 'reply', fid: 'replyFile' }),
  'POST /rfqs/:id/sourcing/quotes': priv(RFQ, () => ({ ...quote(), partnerId: f.partner })),
  'POST /rfqs/:id/sourcing/quotes/:qid/lanes': priv({ id: 'rfq', qid: 'quote' }, () => ({ laneIds: [f.lane1] })),
  'POST /rfqs/:id/sourcing/quotes/:qid/confirm-image': priv({ id: 'rfq', qid: 'quote' }, empty),
  'PATCH /rfqs/:id/sourcing/quotes/:qid': priv({ id: 'rfq', qid: 'quote' }, () => ({ notes: 'checked on the phone' })),
  'POST /rfqs/:id/sourcing/revise': priv(RFQ, empty),
  'POST /rfqs/:id/sourcing/sheet-quotes': priv(RFQ, empty),
  // comparison, quotation, outcome, hand-over, answers, sanctions status
  'GET /rfqs/:id/compare': priv(RFQ),
  'POST /rfqs/:id/compare/run': priv(RFQ, empty, { last: true }),
  'POST /rfqs/:id/compare/choose': priv(RFQ, () => ({ optionId: f.option })),
  'GET /rfqs/:id/margin': priv(RFQ),
  'GET /rfqs/:id/quotation': priv(RFQ),
  'POST /rfqs/:id/quotation': priv(RFQ, () => ({ marginPct: 10, language: 'en' })),
  'POST /rfqs/:id/quotation/revise': priv(RFQ, () => ({ marginPct: 10, language: 'en' })),
  'DELETE /rfqs/:id/quotation': priv(RFQ, undefined, { last: true }),
  'PATCH /rfqs/:id/quotation/message': priv(RFQ, () => ({ subject: 'Your quotation' })),
  'GET /rfqs/:id/quotation/pdf': priv(RFQ),
  'GET /rfqs/:id/outcome': priv(RFQ),
  'POST /rfqs/:id/outcome': priv(RFQ, () => ({ outcome: 'lost', reason_code: 'price' }), { last: true }),
  'POST /rfqs/:id/pause': priv(RFQ, empty, { last: true }),
  'POST /rfqs/:id/resume': priv(RFQ, empty, { last: true }),
  'POST /rfqs/:id/reopen': priv(RFQ, empty, { last: true }),
  'GET /rfqs/:id/handover.pdf': priv(RFQ),
  'GET /rfqs/:id/handover.csv': priv(RFQ),
  'GET /rfqs/:id/answers': priv(RFQ),
  'POST /rfqs/:id/answers/:aid/handled': priv({ id: 'rfq', aid: 'answer' }, empty),
  'POST /rfqs/:id/amendments/:pid/apply': priv({ id: 'rfq', pid: 'change' }, empty),
  'POST /rfqs/:id/amendments/:pid/dismiss': priv({ id: 'rfq', pid: 'change' }, empty),
  'POST /rfqs/:id/cancellation/confirm': priv(RFQ, empty, { last: true }),
  'POST /rfqs/:id/cancellation/resume': priv(RFQ, empty, { last: true }),
  'GET /rfqs/:id/sanctions': priv(RFQ),
  'POST /rfqs/:id/sanctions/screen': priv(RFQ, empty),
  'GET /sanctions/hits/:id': priv({ id: 'hit' }),
  // reviewer-only: a coordinator who is not a reviewer gets 403 whatever the id (a role refusal)
  'POST /sanctions/hits/:id/decide': own({ id: 'hit' }, () => ({ decision: 'not_same', note: 'a different person entirely' }), { last: true }),
  // a person's alone: not even the Owner
  'POST /alerts/:id/read': priv({ id: 'alert' }, empty, { notOwner: true }),
  'GET /aqeel/cards/:id': priv({ id: 'aqeelCard' }, undefined, { notOwner: true }),
  'POST /aqeel/cards/:id/show-again': priv({ id: 'aqeelCard' }, empty, { notOwner: true, last: true }),
  'POST /aqeel/cards/:id/dismiss': priv({ id: 'aqeelCard' }, empty, { notOwner: true, last: true }),
  'POST /aqeel/drafts/:messageId/use-typed': priv({ messageId: 'polished' }, empty, { notOwner: true }),
  // company-wide: partners, customers and contacts, rate sheets
  'GET /partners/:id': wide({ id: 'partner' }),
  'PATCH /partners/:id': wide({ id: 'partner' }, () => ({ contact_name: 'Ali' })),
  'POST /partners/:id/routes': wide({ id: 'partner' }, () => ({ origin_country: 'CN', destination_country: 'QA' })),
  'DELETE /partners/routes/:routeId': wide({ routeId: 'route' }, undefined, { last: true }),
  'GET /customers/:id': wide({ id: 'customer' }),
  'PATCH /customers/:id': wide({ id: 'customer' }, () => ({ country: 'QA' })),
  'POST /customers/:id/contacts': wide({ id: 'customer' }, () => ({ name: 'Second Contact' })),
  'GET /rates/sheets/:id': wide({ id: 'sheet' }),
  'POST /rates/sheets/:id/activate': wide({ id: 'sheet' }, empty, { last: true }),
  'DELETE /rates/sheets/:id': wide({ id: 'draftSheet' }, undefined, { last: true }),
  // Owner only
  'PATCH /margin-rules/:rid': own({ rid: 'marginRule' }, () => ({ note: 'checked' })),
  'DELETE /margin-rules/:rid': own({ rid: 'marginRule' }, undefined, { last: true }),
  'PATCH /tariff/:lid': own({ lid: 'tariffLine' }, () => ({ note: 'checked' })),
  'DELETE /tariff/:lid': own({ lid: 'tariffLine' }, undefined, { last: true }),
  'DELETE /settings/domains/:id': own({ id: 'domain' }, undefined, { last: true }),
  'DELETE /settings/aliases/:id': own({ id: 'alias' }, undefined, { last: true }),
  'DELETE /team/invites/:id': own({ id: 'invite' }, undefined, { last: true }),
  'PATCH /team/users/:id': own({ id: 'user' }, () => ({ status: 'active' })),
};

/** Path parameters that are not the id of a company's object. Each has its own check below. */
const NOT_AN_ID: Record<string, string> = {
  'GET /mailboxes/:provider(google|microsoft)/start': 'provider is one of two words',
  'GET /mailboxes/:provider(google|microsoft)/callback': 'provider is one of two words; the state is signed and bound to the session',
  'GET /invites/:token': 'public: the token is a secret, not an id',
  'POST /invites/:token/accept': 'public: the token is a secret, not an id',
  'PATCH /email-templates/:kind/:lang': 'a name, not an id: writes the caller\'s own company only (Owner)',
  'DELETE /email-templates/:kind/:lang': 'a name, not an id: writes the caller\'s own company only (Owner)',
};

/** Routes with no path parameter. 'refs' = it takes the id of an object in its query, body or headers: walked in the "ids in query, body and headers" test. */
const NO_PARAM: Record<string, 'no id' | 'refs'> = Object.fromEntries([
  ...['GET /health', 'POST /auth/sign-in', 'POST /auth/mfa', 'POST /auth/sign-out', 'GET /me', 'GET /me/lockout-notice', 'PATCH /me', 'POST /me/password', 'POST /me/mfa/start', 'POST /me/mfa/confirm', 'POST /me/mfa/disable',
    'GET /team', 'POST /team/invites', 'GET /mailboxes', 'POST /mailboxes/imap', 'GET /settings', 'PATCH /settings', 'POST /settings/domains', 'PUT /settings/holidays', 'GET /settings/aliases', 'POST /settings/aliases', 'GET /settings/assignment-rules',
    'GET /customers', 'POST /customers', 'GET /places/search', 'POST /places/resolve', 'POST /places/confirm', 'GET /triage', 'GET /triage/ignored', 'GET /rfqs', 'POST /rfqs/read-text', 'POST /rfqs/read-image',
    'GET /partners', 'GET /partners/template', 'POST /partners', 'POST /partners/import/preview', 'POST /partners/import', 'GET /margin-rules', 'GET /margin-rules/preview', 'GET /tariff', 'POST /tariff', 'GET /fx', 'POST /fx',
    'GET /rates/sheets', 'GET /rates/template', 'POST /rates/sheets/preview', 'POST /rates/sheets', 'GET /sanctions/lists', 'POST /sanctions/lists/import', 'GET /sanctions/open-hits', 'GET /email-templates', 'POST /email-templates/preview',
    'GET /alerts/count', 'GET /archive', 'GET /archive/stats', 'GET /audit', 'GET /aqeel/status', 'POST /aqeel/ask', 'GET /aqeel/conversation', 'DELETE /aqeel/conversation', 'GET /aqeel/usage'].map((k) => [k, 'no id']),
  ...['GET /alerts', 'POST /alerts/read', 'POST /rfqs', 'PUT /settings/assignment-rules', 'POST /margin-rules', 'PUT /margin-rules/order'].map((k) => [k, 'refs']),
]) as Record<string, 'no id' | 'refs'>;

const registered = (): string[] => {
  const stack = (app.getHttpAdapter().getInstance() as any)._router.stack as Array<{ route?: { path: string; methods: Record<string, boolean> } }>;
  return [...new Set(stack.flatMap((l) => (l.route ? Object.keys(l.route.methods).map((m) => `${m.toUpperCase()} ${l.route!.path}`) : [])))];
};

async function fixtures() {
  const a = await company('Walk A Freight', 'walk-a.test', ['sara', 'omar']);
  [A, owner, sara, omar] = [a.tenant, ...a.who] as [string, Who, Who, Who];
  const b = await company('Walk B Freight', 'walk-b.test', ['bella']);
  [B, bOwner, bCoord] = [b.tenant, ...b.who] as [string, Who, Who];
  f.user = sara.id;

  f.mailbox = await mailbox(A, sara.id, 'personal');
  f.card = await card(A, f.mailbox);
  f.card2 = await card(A, f.mailbox);
  f.closedCard = await card(A, f.mailbox);
  await q(A, `UPDATE triage_item SET state = 'not_for_us', resolved_by = $2, resolved_at = now() WHERE id = $1`, [f.closedCard, `user:${sara.id}`]);
  f.ledgerRow = (await noise(A, f.mailbox)).id;

  f.partner = (await must(call('POST', '/partners', owner, { name: 'Seaway Lines', emails: ['rates@seaway.test'] }))).id;
  f.route = (await must(call('POST', `/partners/${f.partner}/routes`, owner, { origin_country: 'CN', destination_country: 'QA' }))).id;
  f.customer = (await must(call('POST', '/customers', owner, { name: 'Acme Trading', contacts: [{ name: 'Ahmed', email: 'ahmed@acme.test' }] }))).id;
  f.contact = (await q(A, `SELECT id FROM customer_contact WHERE customer_id = $1`, [f.customer]))[0]!.id;
  f.otherCustomer = (await must(call('POST', '/customers', owner, { name: 'Other Customer', contacts: [{ name: 'Oto' }] }))).id;
  f.otherContact = (await q(A, `SELECT id FROM customer_contact WHERE customer_id = $1`, [f.otherCustomer]))[0]!.id;

  const attLedger = (await noise(A, f.mailbox));
  const mine = await rfq(A, sara.id, { customer_id: f.customer, contact_id: f.contact, stage: 'quote', source_ledger_id: attLedger.id, image_read_fields: JSON.stringify({ goods: { attachmentId: 'scan.png', filename: 'scan.png', evidence: 'Tiles' } }) });
  f.rfq = mine.id; [f.lane1, f.lane2] = mine.laneIds as [string, string];
  const message = (kind: string, more: Record<string, unknown> = {}) => ins(A, 'rfq_message', { rfq_id: f.rfq, kind, recipient_basis: kind.startsWith('partner') ? 'partner' : 'customer', to_addrs: [kind.startsWith('partner') ? 'rates@seaway.test' : 'ahmed@acme.test'], subject: 'Subject', body: 'Body text', created_by: `user:${sara.id}`, ...(kind.startsWith('partner') ? { partner_id: f.partner, lane_ids: [f.lane1] } : {}), ...more });
  f.customerDraft = await message('customer_reply');
  f.failedMessage = await message('customer_reply', { status: 'failed' });
  f.stuckMessage = await message('customer_reply', { status: 'sending', claimed_at: new Date(Date.now() - 3600_000), claimed_by: sara.id });
  f.stuckMessage2 = await message('customer_reply', { status: 'sending', claimed_at: new Date(Date.now() - 3600_000), claimed_by: sara.id });
  f.partnerDraft = await message('partner_request');
  f.polished = await message('partner_followup', { body: 'Polished words' });
  f.reply = await ins(A, 'partner_reply', { rfq_id: f.rfq, partner_id: f.partner, source: 'pasted', body: 'USD 900 per 40HC, valid to 30 June', outcome: 'nothing' });
  blobs.set('walk/rates.pdf', new Uint8Array([37, 80, 68, 70]));
  f.replyFile = await ins(A, 'partner_reply_file', { reply_id: f.reply, filename: 'rates.pdf', mime_type: 'application/pdf', bytes: 4, sha256: 'a'.repeat(64), object_key: 'walk/rates.pdf', status: 'stored' });
  f.quote = await ins(A, 'partner_quote', { rfq_id: f.rfq, partner_id: f.partner, reply_id: f.reply, lane_id: f.lane1, lane_ids: [f.lane1], currency: 'USD', unit_amount: 900, unit: 'per_container' });
  f.option = await ins(A, 'quote_option', { rfq_id: f.rfq, run_id: randomUUID(), partner_quote_ids: [f.quote], partner_names: ['Seaway Lines'], currency: 'USD', price: 900, complete: true });
  const quotationMessage = await message('quotation');
  blobs.set('walk/quotation.pdf', new Uint8Array([37, 80, 68, 70]));
  f.customerQuote = await ins(A, 'customer_quote', { rfq_id: f.rfq, version: 1, option_id: f.option, currency: 'USD', cost_amount: 900, margin_pct: 10, sell_amount: 990, margin_confirmed_by: sara.id, valid_until: '2027-12-31', message_id: quotationMessage, pdf_key: 'walk/quotation.pdf', pdf_sha256: createHash('sha256').update(blobs.get('walk/quotation.pdf')!).digest('hex'), created_by: sara.id });
  await q(A, `UPDATE rfq SET chosen_option_id = $2 WHERE id = $1`, [f.rfq, f.option]);
  f.review = await ins(A, 'lane_review', { rfq_id: f.rfq, kind: 'price_stops_short', evidence_key: 'one', state: 'open' });
  f.answeredReview = await ins(A, 'lane_review', { rfq_id: f.rfq, kind: 'price_stops_short', evidence_key: 'two', state: 'answered', answer: 'one_lane_enough', answered_by: `user:${sara.id}` });
  f.answer = await ins(A, 'customer_answer', { rfq_id: f.rfq, intent: 'question', read_by: 'rules' });
  f.change = await ins(A, 'amendment_proposal', { rfq_id: f.rfq, kind: 'change', changes: '{}' });
  await ins(A, 'amendment_proposal', { rfq_id: f.rfq, kind: 'cancel', changes: '{}' });
  f.alert = await ins(A, 'alert', { user_id: sara.id, kind: 'draft_ready', rfq_id: f.rfq, text: 'A draft is ready.' });

  const conversation = await ins(A, 'aqeel_conversation', { user_id: sara.id });
  f.aqeelCard = await ins(A, 'aqeel_card', { user_id: sara.id, conversation_id: conversation, action: 'claim', rfq_id: f.rfq, expires_at: new Date(Date.now() + 3_600_000) });
  await q(A, `INSERT INTO aqeel_polish (message_id, tenant_id, user_id, typed_body, polished_body) VALUES ($1, app_current_tenant(), $2, 'Typed words', 'Polished words')`, [f.polished, sara.id]);

  await must(call('POST', '/sanctions/lists/import', owner, { name: 'Walk list', format: 'csv', content: 'ref,type,name,name_ar,aliases,country,dob,id_numbers,remarks\nSYN-1,individual,Mohammed Al Rashid,,,QA,1970-01-01,P1,SYNTHETIC test entry\n' }));
  await must(call('PUT', `/rfqs/${f.rfq}/parties`, sara, { consignee: { name: 'Mohammed Al Rashid' } }));
  f.hit = (await q(A, `SELECT id FROM sanction_hit WHERE rfq_id = $1 AND status = 'open' LIMIT 1`, [f.rfq]))[0]!.id;

  const csv = ['type,origin,destination,equipment,basis,rate,label,section', 'rate,ZZWKA,ZZWKB,40HC,per container,2400,Ocean freight,freight'].join('\n');
  f.sheet = (await must(call('POST', '/rates/sheets', owner, { name: 'Walk sheet', mode: 'FCL', currency: 'USD', csv, validFrom: '2026-01-01', validTo: '2099-12-31' }))).id;
  f.draftSheet = (await must(call('POST', '/rates/sheets', owner, { name: 'Walk draft', mode: 'FCL', currency: 'USD', csv, validFrom: '2026-01-01', validTo: '2099-12-31' }))).id;
  f.marginRule = (await must(call('POST', '/margin-rules', owner, { marginPct: 15 }))).id;
  f.tariffLine = (await must(call('POST', '/tariff', owner, { locode: 'ZZWKB', mode: 'FCL', label: 'THC', amount: 100, currency: 'QAR', basis: 'per_container', validFrom: '2026-01-01' }))).id;
  f.domain = (await must(call('POST', '/settings/domains', owner, { domain: 'walk-a-freight.test' }))).id;
  await must(call('POST', '/settings/aliases', owner, { written: 'walk port', locode: 'ZZWKB' }));
  f.alias = (await q(A, `SELECT id FROM company_port_alias WHERE alias_norm ILIKE 'walk%'`))[0]!.id;
  await must(call('POST', '/team/invites', owner, { email: 'invited@walk-a.test', role: 'coordinator' }));
  f.invite = (await q(A, `SELECT id FROM auth_token WHERE email = 'invited@walk-a.test'`))[0]!.id;

  // the callers' own parents, for the swapped-parent and foreign-reference calls
  const omars = await rfq(A, omar.id, { stage: 'quote' });
  f.omarRfq = omars.id; f.omarLane = omars.laneIds[0]!;
  f.omarQuote = await ins(A, 'partner_quote', { rfq_id: f.omarRfq, partner_id: f.partner, currency: 'USD', unit_amount: 800, unit: 'per_container', needs_lane: true });
  f.omarPlainRfq = (await rfq(A, omar.id)).id;
  f.bRfq = (await rfq(B, bOwner.id, { stage: 'quote' })).id;
  f.bPartner = (await must(call('POST', '/partners', bOwner, { name: 'B Partner', emails: ['b@partner.test'] }))).id;
  f.bCustomer = (await must(call('POST', '/customers', bOwner, { name: 'B Customer', contacts: [{ name: 'Bo' }] }))).id;
  f.bContact = (await q(B, `SELECT id FROM customer_contact WHERE customer_id = $1`, [f.bCustomer]))[0]!.id;
  f.bMarginRule = (await must(call('POST', '/margin-rules', bOwner, { marginPct: 5 }))).id;
}

beforeAll(async () => {
  // made-up places (country ZZ), so no name another test resolves becomes ambiguous
  await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ('ZZWKA','ZZ','Walkland Origin','1-------','walk'), ('ZZWKB','ZZ','Walkland Dest','1-------','walk') ON CONFLICT DO NOTHING`);
  app = await createApp({
    db: appDb(), now: () => new Date(), fetchOriginal: async (_db, _mb, ref) => fakeMail[ref] ?? fakeMail[ref.replace(/^att-/, '')] ?? null,
    scanner: { scan: async () => ({ clean: true }) },
    files: { store: { ensureReady: async () => {}, put: async (k, v) => { blobs.set(k, v); return { versionId: null }; }, get: async (k) => blobs.get(k)!, purge: async () => 0 }, scanner: { scan: async () => ({ clean: true }) } as never },
  });
  await app.listen(0, '127.0.0.1');
  http = app.getHttpServer();
  server.base = `http://127.0.0.1:${(http.address() as { port: number }).port}`;
  await fixtures();
}, 180_000);

afterAll(async () => {
  http?.close();
  // what points at the made-up places goes first, then the places (the unlocode tests need the shared table free of references)
  for (const t of [A, B]) if (t) for (const table of ['rate_surcharge', 'rate_line', 'destination_tariff', 'company_port_alias']) await q(t, `DELETE FROM ${table}`);
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'walk'`);
  await closeDbs();
});

const split = (key: string) => key.split(' ') as [string, string];
const urlOf = (key: string, r: Route, over: Record<string, string> = {}) => split(key)[1].replace(/:([A-Za-z]+)/g, (_m, p: string) => over[p] ?? f[r.ids[p]!]!) + (r.query?.() ?? '');
const hit = (key: string, r: Route, who: Who, over: Record<string, string> = {}, headers: Record<string, string> = {}) => call(split(key)[0], urlOf(key, r, over), who, r.body?.(), headers);

describe('the access walk', () => {
  it('classifies every route of the running app, and every path parameter of it', () => {
    const live = registered().filter((k) => !k.includes('/__e2e/'));
    expect(live.length).toBeGreaterThan(100);
    const known = (k: string) => (k.includes('/:') ? k in ROUTES || k in NOT_AN_ID : k in NO_PARAM);
    expect(live.filter((k) => !known(k)), 'routes the walk cannot classify').toEqual([]);
    expect([...Object.keys(ROUTES), ...Object.keys(NOT_AN_ID), ...Object.keys(NO_PARAM)].filter((k) => !live.includes(k)), 'classified but no longer registered').toEqual([]);
    for (const [k, r] of Object.entries(ROUTES)) {
      expect([...split(k)[1].matchAll(/:([A-Za-z]+)/g)].map((m) => m[1]), `parameters of ${k}`).toEqual(Object.keys(r.ids));
      for (const key of Object.values(r.ids)) expect(f[key], `${k}: no fixture "${key}"`).toMatch(/^[0-9a-f-]{36}$/);
    }
  });

  it('refuses a colleague and another company with 404, and changes nothing', async () => {
    const before = await snapshot(A);
    const holes: string[] = [];
    const expectStatus = async (label: string, p: Promise<{ status: number }>, want: number) => { const got = (await p).status; if (got !== want) holes.push(`${label}: ${got}, wanted ${want}`); };
    for (const [key, r] of Object.entries(ROUTES)) {
      await expectStatus(`${key} as the other company's Owner`, hit(key, r, bOwner), 404);
      if (r.access === 'private') {
        await expectStatus(`${key} as a colleague`, hit(key, r, omar), 404);
        await expectStatus(`${key} as the other company's coordinator`, hit(key, r, bCoord), 404);
        if (r.notOwner) await expectStatus(`${key} as the company's Owner`, hit(key, r, owner), 404);
      } else if (r.access === 'owner') {
        await expectStatus(`${key} as a coordinator (role)`, hit(key, r, omar), 403);
      } else {
        await expectStatus(`${key} as the other company's coordinator`, hit(key, r, bCoord), 404);
      }
    }
    expect(holes).toEqual([]);
    expect(await snapshot(A)).toEqual(before);
  }, 180_000);

  it('refuses another parent\'s child under the caller\'s own RFQ (404, nothing changes)', async () => {
    const before = await snapshot(A);
    const holes: string[] = [];
    for (const [key, r] of Object.entries(ROUTES)) {
      if (Object.keys(r.ids).length < 2 || r.ids.id !== 'rfq') continue;
      for (const [label, who, own_] of [['colleague', omar, f.omarRfq!], ['other company', bOwner, f.bRfq!]] as const) {
        const got = (await hit(key, r, who, { id: own_ })).status;
        if (got !== 404) holes.push(`${key} with the ${label}'s own RFQ and Sara's child: ${got}`);
      }
    }
    expect(holes).toEqual([]);
    expect(await snapshot(A)).toEqual(before);
  }, 180_000);

  it('refuses a foreign id in a query, a body or a header, without effect', async () => {
    const bBefore = await snapshot(B);
    const before = await snapshot(A);
    const holes: string[] = [];
    const refused = async (label: string, who: Who, method: string, path: string, body: unknown, want: number[]) => {
      const r = await call(method, path, who, body);
      if (!want.includes(r.status)) holes.push(`${label}: ${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
    };
    const mine = `/rfqs/${f.omarRfq}`, theirs = `/rfqs/${f.bRfq}`;
    // partner, reply, quote, option, lane, quotation
    await refused('start sourcing with another company\'s partner', omar, 'POST', `${mine}/sourcing/start`, { partnerIds: [f.bPartner] }, [404, 409, 422]);
    await refused('paste a reply for another company\'s partner', omar, 'POST', `${mine}/sourcing/replies`, { partnerId: f.bPartner, text: 'USD 1' }, [404]);
    await refused('paste a reply for company A\'s partner (B)', bOwner, 'POST', `${theirs}/sourcing/replies`, { partnerId: f.partner, text: 'USD 1' }, [404]);
    await refused('paste a reply on a colleague\'s lane', omar, 'POST', `${mine}/sourcing/replies`, { partnerId: f.partner, text: 'USD 1', laneIds: [f.lane1] }, [400]);
    await refused('quote by hand for another company\'s partner', omar, 'POST', `${mine}/sourcing/quotes`, { ...quote(), laneIds: [f.omarLane], partnerId: f.bPartner }, [404]);
    await refused('quote by hand on a colleague\'s reply', omar, 'POST', `${mine}/sourcing/quotes`, { ...quote(), laneIds: [f.omarLane], partnerId: f.partner, replyId: f.reply }, [404]);
    await refused('quote by hand on a colleague\'s lane', omar, 'POST', `${mine}/sourcing/quotes`, { ...quote(), partnerId: f.partner }, [400]);
    await refused('give own quote a colleague\'s lane', omar, 'POST', `${mine}/sourcing/quotes/${f.omarQuote}/lanes`, { laneIds: [f.lane1] }, [400]);
    await refused('correct own quote to a colleague\'s lane', omar, 'PATCH', `${mine}/sourcing/quotes/${f.omarQuote}`, { laneIds: [f.lane1] }, [400]);
    await refused('choose a colleague\'s option', omar, 'POST', `${mine}/compare/choose`, { optionId: f.option }, [404]);
    await refused('choose company A\'s option (B)', bOwner, 'POST', `${theirs}/compare/choose`, { optionId: f.option }, [404, 409]);
    await refused('win on a colleague\'s quotation', omar, 'POST', `${mine}/outcome`, { outcome: 'won', quote_id: f.customerQuote }, [400]);
    await refused('read a colleague\'s image attachment through own RFQ', omar, 'GET', `${mine}/image-attachment?file=scan.png`, undefined, [404]);
    // customer, contact, person
    const form = { lane: { mode: 'FCL' }, customer: { id: f.bCustomer } };
    await refused('new RFQ for another company\'s customer', omar, 'POST', '/rfqs', form, [422]);
    await refused('pick another company\'s customer', omar, 'POST', `${mine}/customer`, { customerId: f.bCustomer }, [422]);
    await refused('pick company A\'s customer (B)', bOwner, 'POST', `${theirs}/customer`, { customerId: f.customer }, [422]);
    await refused('pick a contact of another customer', omar, 'POST', `${mine}/customer`, { customerId: f.customer, contactId: f.otherContact }, [422]);
    await refused('pick another company\'s contact', omar, 'POST', `${mine}/customer`, { customerId: f.customer, contactId: f.bContact }, [422]);
    await refused('pass on to another company\'s person', omar, 'POST', `${mine}/pass-on`, { toUserId: bCoord.id }, [400]);
    await refused('reassign to another company\'s person', owner, 'POST', `${mine}/reassign`, { toUserId: bCoord.id }, [400]);
    await refused('account owner from another company', owner, 'PATCH', `/customers/${f.customer}`, { accountOwnerId: bCoord.id }, [422]);
    await refused('assignment rule for another company\'s person', owner, 'PUT', '/settings/assignment-rules', [{ assigneeId: bCoord.id }], [422]);
    await refused('markup rule for another company\'s customer', owner, 'POST', '/margin-rules', { marginPct: 3, customerId: f.bCustomer }, [400]);
    await refused('markup rule changed to another company\'s customer', owner, 'PATCH', `/margin-rules/${f.marginRule}`, { customerId: f.bCustomer }, [400]);
    await refused('order another company\'s markup rule', owner, 'PUT', '/margin-rules/order', { ids: [f.bMarginRule] }, [400]);
    await refused('order company A\'s markup rule (B)', bOwner, 'PUT', '/margin-rules/order', { ids: [f.marginRule] }, [400]);
    // alerts
    for (const who of [omar, owner, bOwner]) {
      const r = await call('POST', '/alerts/read', who, { ids: [f.alert] });
      if (r.status !== 200 || r.json.marked !== 0) holes.push(`mark a person's alert read: ${r.status} ${JSON.stringify(r.json)}`);
      const l = await call('GET', `/alerts?before=${f.alert}`, who);
      if (l.status !== 200 || l.json.items.length !== 0) holes.push(`page alerts before a person's alert: ${l.status}, ${l.json.items?.length} item(s)`);
    }
    // the x-aqeel-card header naming a colleague's card
    await call('POST', `${mine}/claim`, omar, {}, { 'x-aqeel-card': f.aqeelCard! });
    await call('POST', `${theirs}/claim`, bOwner, {}, { 'x-aqeel-card': f.aqeelCard! });
    expect(holes).toEqual([]);
    const after = await snapshot(A);
    expect(after).toEqual(before);
    expect((await snapshot(B)).partner_reply).toBe(bBefore.partner_reply);
    // ids a route ignores must leave no trace of the foreign object
    await call('POST', `/rfqs/${f.omarPlainRfq}/outcome`, omar, { outcome: 'lost', reason_code: 'price', quote_id: f.customerQuote });
    expect((await q(A, `SELECT quote_id FROM rfq_outcome WHERE rfq_id = $1`, [f.omarPlainRfq]))[0]?.quote_id ?? null).toBeNull();
    // Aqeel's conversation and usage carry no id: nobody else's words come back
    expect((await call('GET', '/aqeel/conversation', omar)).json.messages).toEqual([]);
  }, 180_000);

  it('refuses the hand-edit undo of a draft on an RFQ the person can no longer see', async () => {
    const gone = (await rfq(A, omar.id)).id;
    const mid = await ins(A, 'rfq_message', { rfq_id: gone, kind: 'partner_followup', recipient_basis: 'partner', to_addrs: ['rates@seaway.test'], subject: 'S', body: 'Polished words', partner_id: f.partner, created_by: `user:${sara.id}` });
    await q(A, `INSERT INTO aqeel_polish (message_id, tenant_id, user_id, typed_body, polished_body) VALUES ($1, app_current_tenant(), $2, 'Typed words', 'Polished words')`, [mid, sara.id]);
    const r = await call('POST', `/aqeel/drafts/${mid}/use-typed`, sara, {});
    expect(r.status, JSON.stringify(r.json)).toBe(404);
    expect((await q(A, `SELECT body FROM rfq_message WHERE id = $1`, [mid]))[0].body).toBe('Polished words');
  });

  it('keeps names and secrets to their own company', async () => {
    expect((await call('GET', `/invites/${randomUUID()}`)).status).toBe(404);
    expect((await call('POST', `/invites/${randomUUID()}/accept`, undefined, { displayName: 'X', password: 'correct-horse-battery' })).status).toBe(404);
    const t = (await call('GET', '/email-templates', owner)).json.items[0] as { kind: string; language: string };
    const before = await snapshot(A);
    for (const [method, body] of [['PATCH', { subject: 'Hello', body: 'Hello there' }], ['DELETE', undefined]] as const) {
      expect((await call(method, `/email-templates/${t.kind}/${t.language}`, omar, body)).status).toBe(403);
      await call(method, `/email-templates/${t.kind}/${t.language}`, bOwner, body);
    }
    expect((await snapshot(A)).email_template).toBe(before.email_template);
  });

  it('lets the person who may see each object reach it (so a 404 above means something)', async () => {
    const wrong: string[] = [];
    const rank = ([k, r]: [string, Route]) => (k.endsWith('/pass-on') ? 3 : k === 'DELETE /rfqs/:id/quotation' ? 1 : r.last ? 2 : 0);   // withdraw the quotation before the lane goes; passing the RFQ on ends Sara's right to change it
    const ordered = Object.entries(ROUTES).sort((a, b) => rank(a) - rank(b));
    for (const [key, r] of ordered) {
      const who = r.by === 'owner' || r.access === 'owner' ? owner : r.by === 'sara' || r.access === 'private' ? sara : omar;
      const got = await hit(key, r, who);
      if ([401, 403, 404].includes(got.status) || got.status >= 500) wrong.push(`${key}: ${got.status} ${JSON.stringify(got.json).slice(0, 160)}`);
    }
    expect(wrong).toEqual([]);
  }, 180_000);
});
