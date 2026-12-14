// round 4.3: the WhatsApp customer line's sealed values need its two keys (fixed test keys, as vitest.setup.ts sets the others)
process.env.WA_TOKEN_KEY ??= Buffer.alloc(32, 31).toString('base64');
process.env.WA_PHONE_KEY ??= Buffer.alloc(32, 32).toString('base64');
import 'reflect-metadata';
import { sealedObjectStore } from '@spot/kernel';   // round 5.2: the API is given a sealed store only
import type { Server } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appDb, closeDbs, ownerDb } from '../../../tools/dev/testkit.ts';
import { withTenant } from '@spot/db';
import { commercialTermsOf } from '@spot/quoting/approval';
import { numberHmac, sealWa, waBind } from '@spot/intake/whatsapp';
import { createApp } from '../src/app.module.ts';
import { call, card, company, fakeMail, ins, mailbox, must, noise, q, rfq, server, snapshot, type Who } from './access-walk.kit.ts';

// The access walk, GENERATED from the running app. The route table comes from Nest itself; EVERY route must be classified below (a new route or a new parameter fails the first test).
// The expectations are not written route by route: each route has a KIND, and the kind says what each of the people below may reach (docs/plans/ROLES.md section 3, as the owner amended it).
// Company A: Sara and Omar (coordinators), Mina (Sara's manager; Managers on), the Owner (policy and aggregate reports only: no RFQ), the Admin. Company B: its Admin, its Owner (also a coordinator) and a coordinator.
// docs/records/ACCESS-WALK.md holds the same table in words.

/**
 * rfq      : the parent is a coordinator's RFQ (Sara's). Sara reaches it; Omar (another coordinator) gets 404, never 403; Mina (Sara's manager) READS (GET) and is refused (403) anything that changes it;
 *            the Owner and the Admin do not see RFQs (404, or 403 where the role is refused first); no one of another company reaches it.
 * person   : the parent is one person's own (a card, a "Not read as RFQs" row, an alert, an Aqeel card). Only that person; every other role and company is refused.
 * mailbox  : a personal mailbox: its person; the Admin may pause, switch off sending and disconnect it (never read it or start it); nobody else.
 * inbox    : the live inbox of a personal mailbox (/inbox/:mailboxId/...): its person reads and changes it, nobody else, not even the Admin, the Manager or an Owner who is not also a coordinator: 404 everywhere.
 *            The common mailbox (read by every coordinator, changed by none) is walked in its own test below.
 * company  : company-wide objects the coordinators work (partners, customers, rate sheets, aliases). Both coordinators reach it; the Manager, the Owner and the Admin do not (403); another company: 404.
 * owner    : the Owner's policy objects (markup rules, the destination tariff, sanctions reviewers). Only the Owner (403 for every other role); another company's Owner: 404.
 * admin    : the Admin's objects (domains, invitations, people). Only the Admin (403 for every other role); another company's Admin: 404.
 * reviewer : decide a sanctions match: only a person the Owner named a reviewer (here: Omar).
 * approver : decide an approval request: ONLY the manager it is addressed to (here: Mina, on Sara's RFQ); every other role is refused (403) before the RFQ is looked at. The six-person proof, with a second manager, is apps/api/test/approvals-api.db.test.ts.
 */
type Kind = 'rfq' | 'person' | 'mailbox' | 'inbox' | 'company' | 'owner' | 'admin' | 'reviewer' | 'approver';
type U = 'sara' | 'omar' | 'mina' | 'owner' | 'admin' | 'bCoord' | 'bOwner' | 'bAdmin';
/** 'ok' = reached (any answer but 401, 403, 404 or a server error); a list = one of these statuses. */
type Want = 'ok' | number[];
interface Route {
  kind: Kind;
  /** path parameter -> the fixture that fills it (a key of `f`; the object kind is its name) */
  ids: Record<string, string>;
  body?: () => unknown;
  query?: () => string;
  /** replaces the kind's expectation for some people */
  grant?: Partial<Record<U, Want>>;
  /** the positive control destroys or closes something: it runs after the others, once */
  last?: boolean;
}

const f: Record<string, string> = {};
let app: any, http: Server, A = '', B = '';
let owner: Who, admin: Who, mina: Who, sara: Who, omar: Who, bOwner: Who, bAdmin: Who, bCoord: Who;
const blobs = new Map<string, Uint8Array>();
/** A mail port that serves one made-up mail: the walk is about WHO may reach the inbox, not about a provider (the providers are walked against their fakes in inbox-api.db.test.ts and packages/mail). */
const walkMsg = { id: 'm', threadId: 't', folderId: 'inbox', subject: 'Hello', from: { name: null, address: 'a@b.test' }, preview: 'Hi', receivedAt: new Date().toISOString(), hasAttachments: true, read: false, flagged: false };
const walkPort = {
  provider: 'imap' as const,
  folders: async () => [{ id: 'inbox', name: 'Inbox', kind: 'inbox' as const, unread: 1, total: 1 }],
  list: async () => ({ items: [walkMsg], nextCursor: null }),
  message: async () => ({ ...walkMsg, to: [], cc: [], messageIdHeader: null, html: null, text: 'Hi', remoteImagesBlocked: 0, imagesShown: false, attachments: [] }),
  conversation: async () => ({ id: 't', messages: [], truncated: false }),
  findByMessageId: async () => null,
  changes: async () => ({ token: 't', newCount: 0, newest: [], unread: 1 }),
  attachment: async () => ({ name: 'a.pdf', type: 'application/pdf', bytes: new TextEncoder().encode('%PDF-1.4 walk') }),
};

/** A compose port that holds one made-up draft: the walk is about WHO may compose, not about a provider (the providers are walked against their fakes in packages/mail/test/compose.db.test.ts, the rules in compose-api.db.test.ts). */
const walkDraft = { id: 'd', mailboxId: 'm', from: 'a@b.test', to: ['x@y.test'], cc: [], bcc: [], subject: 'S', html: '<p>x</p>', text: 'x', attachments: [], attachmentBytes: 0, inReplyTo: null, references: [], threadId: null, messageIdHeader: '<d@t>' };
const walkCompose = {
  provider: 'imap' as const, mailboxId: 'm', address: 'a@b.test',
  start: async () => walkDraft, get: async () => walkDraft, save: async () => walkDraft, addAttachment: async () => walkDraft, removeAttachment: async () => walkDraft, remove: async () => undefined, sendDraft: async () => undefined,
};

const mk = (kind: Kind) => (ids: Record<string, string>, body?: () => unknown, more: Partial<Route> = {}): Route => ({ kind, ids, body, ...more });
const priv = mk('rfq'), person = mk('person'), box = mk('mailbox'), inb = mk('inbox'), wide = mk('company'), own = mk('owner'), adm = mk('admin'), reviewer = mk('reviewer'), approver = mk('approver');
const RFQ = { id: 'rfq' };
const LEG = { id: 'rfq', leg: 'leg' };
const empty = () => ({});
const quote = () => ({ currency: 'USD', unit_amount: 100, unit: 'per_container', laneIds: [f.lane1] });

const ROUTES: Record<string, Route> = {
  // mailbox: a personal one is its person's (the Admin pauses, switches off sending and disconnects it; never reads it or starts it)
  'POST /mailboxes/:id/allow-send': box({ id: 'mailbox' }, () => ({ allowed: false })),
  'POST /mailboxes/:id/pause': box({ id: 'mailbox' }, () => ({ paused: false }), { grant: { admin: [403] } }),
  'POST /mailboxes/:id/reading': box({ id: 'mailbox' }, () => ({ lookbackDays: 0 }), { grant: { admin: [403] } }),
  'DELETE /mailboxes/:id': box({ id: 'mailbox' }, undefined, { last: true }),
  // round 4.3, the WhatsApp customer line: a chat of a customer number is company-wide like the common mailbox (every coordinator); a Manager, the Owner and the Admin have no chats page (404), another company: 404.
  // The positive controls answer 409 where the 24-hour window is closed (the fixture's customer wrote two days ago): the route was reached and refused nothing it should not.
  'GET /inbox/whatsapp/chats/:party': wide({ party: 'waParty' }, undefined, { grant: { mina: [404], owner: [404], admin: [404], bAdmin: [404] } }),
  'POST /inbox/whatsapp/chats/:party/reply': wide({ party: 'waParty' }, () => ({ text: 'Walk' }), { grant: { mina: [404], owner: [404], admin: [404], bAdmin: [404] } }),
  'POST /inbox/whatsapp/parties/:party/opt-in': wide({ party: 'waParty' }, () => ({ source: 'in_writing' }), { grant: { mina: [404], owner: [404], admin: [404], bAdmin: [404] } }),
  'POST /inbox/whatsapp/parties/:party/contact': wide({ party: 'waParty' }, () => ({ contactId: f.contact }), { grant: { mina: [404], owner: [404], admin: [404], bAdmin: [404] } }),
  'POST /inbox/whatsapp/parties/:party/not-for-us': wide({ party: 'waParty' }, undefined, { grant: { mina: [404], owner: [404], admin: [404], bAdmin: [404] } }),
  'POST /inbox/whatsapp/parties/:party/not-for-us/undo': wide({ party: 'waParty' }, undefined, { grant: { mina: [404], owner: [404], admin: [404], bAdmin: [404] } }),
  // a file of a chat (the owner's ruling, 8 Dec 2026): who may open its chat; the positive control answers 409 (the fixture's file is still being checked)
  'GET /inbox/whatsapp/media/:id': wide({ id: 'waMedia' }, undefined, { grant: { mina: [404], owner: [404], admin: [404], bAdmin: [404] } }),
  'POST /inbox/whatsapp/media/:id/read': wide({ id: 'waMedia' }, undefined, { grant: { mina: [404], owner: [404], admin: [404], bAdmin: [404] } }),
  'POST /inbox/whatsapp/parties/:party/make-rfq': wide({ party: 'waParty' }, undefined, { last: true, grant: { mina: [404], owner: [404], admin: [404], bAdmin: [404] } }),
  // the "need details" draft of an RFQ (decision 69): the RFQ's own rules; a Manager has no chats (404)
  'POST /inbox/whatsapp/rfqs/:rfq/need-details': priv({ rfq: 'rfq' }, undefined, { grant: { mina: [404] } }),
  // the quotation's channel (email or WhatsApp): the person who may send for the RFQ
  'PATCH /rfqs/:id/quotation/channel': priv(RFQ, () => ({ channel: 'email' })),
  // the inbox, live from the provider (a fake port stands in for it here): Sara's own mailbox; every other role and company 404. Message, thread and attachment ids are opaque (any UUID will do for the fake)
  'GET /inbox/:mailboxId/folders': inb({ mailboxId: 'inboxBox' }),
  'GET /inbox/:mailboxId/messages': inb({ mailboxId: 'inboxBox' }),
  'GET /inbox/:mailboxId/messages/:id': inb({ mailboxId: 'inboxBox', id: 'inboxMsg' }),
  'GET /inbox/:mailboxId/threads/:tid': inb({ mailboxId: 'inboxBox', tid: 'inboxThread' }),
  'GET /inbox/:mailboxId/messages/:id/attachments/:aid': inb({ mailboxId: 'inboxBox', id: 'inboxMsg', aid: 'inboxAtt' }),
  'POST /inbox/:mailboxId/messages/:id/read': inb({ mailboxId: 'inboxBox', id: 'inboxMsg' }),
  'POST /inbox/:mailboxId/messages/:id/unread': inb({ mailboxId: 'inboxBox', id: 'inboxMsg' }),
  'POST /inbox/:mailboxId/messages/:id/flag': inb({ mailboxId: 'inboxBox', id: 'inboxMsg' }),
  'POST /inbox/:mailboxId/messages/:id/unflag': inb({ mailboxId: 'inboxBox', id: 'inboxMsg' }),
  'POST /inbox/:mailboxId/messages/:id/archive': inb({ mailboxId: 'inboxBox', id: 'inboxMsg' }),
  // round 3.1 (decision 59): delete to Deleted Items, move, several at once, the person's own folders, download all
  'POST /inbox/:mailboxId/messages/:id/delete': inb({ mailboxId: 'inboxBox', id: 'inboxMsg' }),
  'POST /inbox/:mailboxId/messages/:id/move': inb({ mailboxId: 'inboxBox', id: 'inboxMsg' }, () => ({ folderId: 'inbox' })),
  'POST /inbox/:mailboxId/bulk': inb({ mailboxId: 'inboxBox' }, () => ({ ids: ['m'], action: 'read' })),
  'POST /inbox/:mailboxId/folders': inb({ mailboxId: 'inboxBox' }, () => ({ name: 'Walk' })),
  'PATCH /inbox/:mailboxId/folders/:fid': inb({ mailboxId: 'inboxBox', fid: 'inboxFolder' }, () => ({ name: 'Walk' })),
  'DELETE /inbox/:mailboxId/folders/:fid': inb({ mailboxId: 'inboxBox', fid: 'inboxFolder' }),
  'GET /inbox/:mailboxId/messages/:id/attachments.zip': inb({ mailboxId: 'inboxBox', id: 'inboxMsg' }),
  // 3c: composing, from the person's OWN manage-tier mailbox: its person only; everyone else (the Admin, a Manager, a plain Owner, the other company) 404
  'POST /inbox/:mailboxId/messages/:id/reply': inb({ mailboxId: 'inboxBox', id: 'inboxMsg' }, empty),
  'POST /inbox/:mailboxId/messages/:id/reply-all': inb({ mailboxId: 'inboxBox', id: 'inboxMsg' }, empty),
  'POST /inbox/:mailboxId/messages/:id/forward': inb({ mailboxId: 'inboxBox', id: 'inboxMsg' }, empty),
  'POST /inbox/:mailboxId/drafts': inb({ mailboxId: 'inboxBox' }, () => ({ kind: 'new' })),
  'GET /inbox/:mailboxId/drafts/:id': inb({ mailboxId: 'inboxBox', id: 'inboxMsg' }),
  'PUT /inbox/:mailboxId/drafts/:id': inb({ mailboxId: 'inboxBox', id: 'inboxMsg' }, () => ({ subject: 'Hello' })),
  'DELETE /inbox/:mailboxId/drafts/:id': inb({ mailboxId: 'inboxBox', id: 'inboxMsg' }),
  'POST /inbox/:mailboxId/drafts/:id/attachments': inb({ mailboxId: 'inboxBox', id: 'inboxMsg' }, () => ({ name: 'a.pdf', data: Buffer.from('%PDF-1.4 walk').toString('base64') })),
  'DELETE /inbox/:mailboxId/drafts/:id/attachments/:aid': inb({ mailboxId: 'inboxBox', id: 'inboxMsg', aid: 'inboxAtt' }),
  'POST /inbox/:mailboxId/drafts/:id/send': inb({ mailboxId: 'inboxBox', id: 'inboxMsg' }),
  'POST /inbox/:mailboxId/send-new': inb({ mailboxId: 'inboxBox' }, () => ({ to: ['x@y.test'], subject: 'S', text: 'x' })),
  // "Allow managing mail": by the mailbox's OWN person only, the Admin included (404): the Admin sees the list and the status, nothing more
  'POST /mailboxes/:id/allow-manage': box({ id: 'mailbox' }, () => ({}), { grant: { admin: [404] } }),
  'POST /mailboxes/:id/revoke-manage': box({ id: 'mailbox' }, undefined, { grant: { admin: [404] } }),
  // 3b: what changed (polled every 60 s), a Possible RFQ's two buttons, and the bunch of an RFQ. The old triage routes are gone (a plain 404).
  'GET /inbox/:mailboxId/changes': inb({ mailboxId: 'inboxBox' }),
  'POST /inbox/:mailboxId/messages/:id/make-rfq': inb({ mailboxId: 'inboxBox', id: 'inboxMsg' }),
  'POST /inbox/:mailboxId/messages/:id/read-now': inb({ mailboxId: 'inboxBox', id: 'inboxMsg' }),
  'POST /inbox/:mailboxId/messages/:id/trust-sender': inb({ mailboxId: 'inboxBox', id: 'inboxMsg' }),
  'POST /inbox/:mailboxId/messages/:id/link-rfq': inb({ mailboxId: 'inboxBox', id: 'inboxMsg' }, () => ({ rfqId: '00000000-0000-4000-8000-000000000000' })),
  'POST /inbox/:mailboxId/messages/:id/not-for-us': inb({ mailboxId: 'inboxBox', id: 'inboxMsg' }),
  'POST /inbox/:mailboxId/messages/:id/not-for-us/undo': inb({ mailboxId: 'inboxBox', id: 'inboxMsg' }),
  // the bunch of an RFQ is mail: the coordinator who may see the RFQ reaches it; the Manager reads the RFQ page but NEVER its mail (404); nobody else sees the RFQ
  'GET /inbox/bunch/:rfqId': priv({ rfqId: 'rfq' }, undefined, { grant: { mina: [404] } }),
  // ask a colleague (decision 48) and cargo fit (decision 49): the coordinator who holds the RFQ writes; the Manager reads the RFQ and gets 403 on anything that changes it; any other coordinator, the Owner, the Admin and another company get 404
  // a question to a colleague is MAIL (who was asked, its state, the answer): a Manager gets 404 on all three, like the bunch of an RFQ
  'GET /rfqs/:id/colleague-questions': priv(RFQ, undefined, { grant: { mina: [404] } }),
  'POST /rfqs/:id/colleague-questions': priv(RFQ, () => ({ template: 'space_cutoff', to: 'nobody@outside-walk.test' }), { grant: { mina: [404] } }),
  'POST /rfqs/:id/colleague-questions/:qid/answer': priv({ id: 'rfq', qid: 'colleagueQ' }, () => ({ text: 'Not sent yet' }), { grant: { mina: [404] } }),
  'GET /rfqs/:id/cargo-flags': priv(RFQ),
  'POST /rfqs/:id/cargo-facts/remove': priv(RFQ, () => ({ key: 'piece_weight' })),
  'POST /rfqs/:id/cargo-checks/confirm': priv(RFQ, () => ({ key: 'piece_weight', source: 'model' })),   // round 3.3: a cargo fact the model and the rules read differently, put to the person
  'POST /rfqs/:id/cargo-checks/remove': priv(RFQ, () => ({ key: 'piece_weight' })),
  // the RFQ and what hangs on it
  'GET /rfqs/:id': priv(RFQ),
  // learning (decision 46): what an RFQ's screen shows as recommended (the coordinator who works it; the Manager reads the RFQ and nothing of this), and revoking a learned entry (a coordinator who may see it, and the Owner; never the Admin)
  'GET /rfqs/:id/suggestions': priv(RFQ, undefined, { grant: { mina: [403] } }),
  'POST /rfqs/:id/suggestions/shown': priv(RFQ, () => ({ targets: [] })),
  'POST /rfqs/:id/places/resolve': priv(RFQ, () => ({ text: 'Doha port', mode: 'sea' })),
  'POST /learning/entries/:id/revoke': wide({ id: 'entry' }, undefined, { grant: { owner: 'ok' }, last: true }),
  // a place confirmed on the RFQ (its lanes, the hub) or on one of its quotes (where the rate stops): the RFQ is in the path, the body holds no id (the server works out the customer or the partner for the review log)
  'POST /rfqs/:id/places/confirm': priv(RFQ, empty),
  'POST /rfqs/:id/quotes/:qid/places/confirm': priv({ id: 'rfq', qid: 'quote' }, empty),
  'PATCH /rfqs/:id': priv(RFQ, () => ({ goods: 'Tiles' })),
  'GET /rfqs/:id/parties': priv(RFQ),
  'PUT /rfqs/:id/parties': priv(RFQ, () => ({ notify: { name: 'Quiet Notify Co' } })),
  // the original mail is the coordinator's: a manager reads the RFQ, never its mail
  'GET /rfqs/:id/image-attachment': priv(RFQ, undefined, { query: () => '?file=scan.png', grant: { mina: [404] } }),
  'POST /rfqs/:id/claim': priv(RFQ, empty),
  'POST /rfqs/:id/pass-on': priv(RFQ, () => ({ toUserId: omar.id }), { last: true }),
  'POST /rfqs/:id/customer': priv(RFQ, () => ({ customerId: f.customer, contactId: f.contact })),
  'POST /rfqs/:id/customer-name': priv(RFQ, empty),
  'POST /rfqs/:id/check-request': priv(RFQ, empty),
  'POST /rfqs/:id/not-an-rfq': priv(RFQ, empty, { last: true }),
  'POST /rfqs/:id/review-price': priv(RFQ, () => ({ option: { id: f.option }, quotation: { validUntil: '2099-12-31', marginPct: 10, language: 'en' } })),
  'POST /rfqs/:id/compare/open': priv(RFQ, empty),
  'POST /rfqs/:id/customer-address/confirm': priv(RFQ, empty),
  'POST /rfqs/:id/questions-draft/redo': priv(RFQ, empty),
  'POST /rfqs/:id/release-hold': priv(RFQ, () => ({ note: 'checked by hand' })),
  'POST /rfqs/:id/confirm-image': priv(RFQ, empty),
  'GET /rfqs/:id/lanes-review': priv(RFQ),
  // asked once (decisions 43, 44): an RFQ nobody may see is 404 for all three; "Same as" lists only the person's own earlier RFQs (tested in confirmed-once.db.test.ts)
  'GET /rfqs/:id/repeat-sources': priv(RFQ, undefined, { grant: { mina: [403] } }),
  'POST /rfqs/:id/copy-from': priv(RFQ, () => ({ fromRfqId: '00000000-0000-4000-8000-000000000001' }), { grant: { sara: [404], omar: [404] } }),
  'POST /rfqs/:id/confirmations/undo': priv(RFQ, () => ({ field: 'coverage', target: 'nothing-here' }), { grant: { sara: [404], omar: [404] } }),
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
  'POST /rfqs/:id/messages/:mid/footer/refresh': priv({ id: 'rfq', mid: 'stuckMessage' }, empty),
  'POST /rfqs/:id/messages/:mid/release': priv({ id: 'rfq', mid: 'stuckMessage2' }, empty),
  'POST /rfqs/:id/messages/:mid/send': priv({ id: 'rfq', mid: 'customerDraft' }, () => ({ content_hash: '0'.repeat(64) })),
  // approvals: anyone who may read the RFQ reads them; the coordinator asks again; only the addressed manager decides (the decisions run before 'ask', which would cancel the fixtures)
  'GET /rfqs/:id/approvals': priv(RFQ),
  'POST /rfqs/:id/approvals/:aid/approve': approver({ id: 'rfq', aid: 'approval' }, () => ({ note: 'Fine.' }), { last: true }),
  'POST /rfqs/:id/approvals/:aid/decline': approver({ id: 'rfq', aid: 'approval2' }, () => ({ reason: 'The markup is too thin for this lane.' }), { last: true }),
  // the coordinator who holds the RFQ takes back their own pending request (the manager is refused 403: a manager approves or declines, nothing else); the ask route comes last and cancels nothing this one needs
  'POST /rfqs/:id/approvals/:aid/withdraw': priv({ id: 'rfq', aid: 'approval3' }, empty, { last: true }),
  'POST /rfqs/:id/approvals/ask': priv(RFQ, empty, { last: true }),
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
  'POST /rfqs/:id/quotation': priv(RFQ, () => ({ validUntil: '2099-12-31', marginPct: 10, language: 'en' })),
  'POST /rfqs/:id/quotation/revise': priv(RFQ, () => ({ validUntil: '2099-12-31', marginPct: 10, language: 'en' })),
  'DELETE /rfqs/:id/quotation': priv(RFQ, undefined, { last: true }),
  'PATCH /rfqs/:id/quotation/message': priv(RFQ, () => ({ subject: 'Your quotation' })),
  'GET /rfqs/:id/quotation/pdf': priv(RFQ),
  // decision 53: one version of the quotation (a replaced one included) opened read-only; the version is a number within the RFQ of the path (a query value, not an id)
  'GET /rfqs/:id/quotation/version': priv(RFQ, undefined, { query: () => '?version=1' }),
  'GET /rfqs/:id/outcome': priv(RFQ),
  'POST /rfqs/:id/outcome': priv(RFQ, () => ({ outcome: 'lost', reason_code: 'price' }), { last: true }),
  'POST /rfqs/:id/pause': priv(RFQ, empty, { last: true }),
  'POST /rfqs/:id/resume': priv(RFQ, empty, { last: true }),
  'POST /rfqs/:id/reopen': priv(RFQ, empty, { last: true }),
  // the two hand-over documents (round 2.3): downloads for whoever may read the RFQ (a manager reads them too); never the Owner or the Admin (404)
  'GET /rfqs/:id/handover/operations.pdf': priv(RFQ),
  'GET /rfqs/:id/handover/operations.csv': priv(RFQ),
  'GET /rfqs/:id/handover/accounts.pdf': priv(RFQ),
  'GET /rfqs/:id/handover/accounts.csv': priv(RFQ),
  // decision 66: "Prepare mail" beside each document (the holder only; a manager reads but prepares nothing); an outside address so the walk changes nothing
  'POST /rfqs/:id/handover/operations/mail': priv(RFQ, () => ({ to: 'nobody@outside-walk.test' })),
  'POST /rfqs/:id/handover/accounts/mail': priv(RFQ, () => ({ to: 'nobody@outside-walk.test' })),
  // AFTER WON, the Booking card (round 2.3): the coordinator who holds the RFQ works it; Mina reads it; nobody else reaches it; none of it sends mail
  'GET /rfqs/:id/booking': priv(RFQ),
  'POST /rfqs/:id/booking/parties/confirm': priv(RFQ, empty),
  'POST /rfqs/:id/booking/legs/:leg/protection': priv(LEG, () => ({ answer: 'no', reason_code: 'urgent' })),
  'POST /rfqs/:id/booking/legs/:leg/refresh-protection': priv(LEG, empty),
  'POST /rfqs/:id/booking/legs/:leg/reply-read': priv(LEG, empty),
  'POST /rfqs/:id/booking/legs/:leg/protection-declined': priv(LEG, () => ({ code: 'other' })),
  'POST /rfqs/:id/booking/legs/:leg/draft': priv(LEG, empty),
  'POST /rfqs/:id/booking/legs/:leg/booking-declined': priv(LEG, () => ({ code: 'other' })),
  'POST /rfqs/:id/booking/legs/:leg/details': priv(LEG, () => ({ booking_number: 'BK-1' })),
  'POST /rfqs/:id/booking/legs/:leg/sent-by-hand': priv(LEG, empty),
  'GET /rfqs/:id/answers': priv(RFQ),
  'POST /rfqs/:id/answers/:aid/handled': priv({ id: 'rfq', aid: 'answer' }, empty),
  'POST /rfqs/:id/amendments/:pid/apply': priv({ id: 'rfq', pid: 'change' }, empty),
  'POST /rfqs/:id/amendments/:pid/dismiss': priv({ id: 'rfq', pid: 'change' }, empty),
  'POST /rfqs/:id/cancellation/confirm': priv(RFQ, empty, { last: true }),
  'POST /rfqs/:id/cancellation/resume': priv(RFQ, empty, { last: true }),
  'GET /rfqs/:id/sanctions': priv(RFQ),
  'POST /rfqs/:id/sanctions/screen': priv(RFQ, empty),
  // a hit: its RFQ's people read it (Mina too), and so does a named reviewer (Omar, who sees the match, not the RFQ)
  'GET /sanctions/hits/:id': priv({ id: 'hit' }, undefined, { grant: { omar: 'ok' } }),
  // reviewer-only: anyone the Owner has not named gets 403 whatever the id (a role refusal)
  'POST /sanctions/hits/:id/decide': reviewer({ id: 'hit' }, () => ({ decision: 'not_same', note: 'a different person entirely' }), { last: true }),
  // a person's alone: not even the Owner
  'POST /alerts/:id/read': person({ id: 'alert' }, empty),
  // a trusted sender is its own person's: anyone else's delete answers 200 and removes nothing (intake-api.db.test.ts proves the row stays)
  'DELETE /inbox/trusted-senders/:id': person({ id: 'trustedSender' }, undefined, { last: true, grant: { omar: [200], mina: [403], owner: [403], admin: [403], bCoord: [200], bOwner: [200], bAdmin: [403] } }),
  'GET /aqeel/cards/:id': person({ id: 'aqeelCard' }),
  'POST /aqeel/cards/:id/show-again': person({ id: 'aqeelCard' }, empty, { last: true }),
  'POST /aqeel/cards/:id/dismiss': person({ id: 'aqeelCard' }, empty, { last: true }),
  'POST /aqeel/drafts/:messageId/use-typed': person({ messageId: 'polished' }, empty),
  // company-wide: partners, customers and contacts, rate sheets
  'GET /partners/:id': wide({ id: 'partner' }),
  'PATCH /partners/:id': wide({ id: 'partner' }, () => ({ contact_name: 'Ali' })),
  'POST /partners/:id/capability': wide({ id: 'partner' }, () => ({ capability: 'reefer', mark: 'yes' })),
  'POST /partners/:id/routes': wide({ id: 'partner' }, () => ({ origin_country: 'CN', destination_country: 'QA' })),
  'DELETE /partners/routes/:routeId': wide({ routeId: 'route' }, undefined, { last: true }),
  // the Owner reads a customer (to set its standing terms) and changes nothing else
  'GET /customers/:id': wide({ id: 'customer' }, undefined, { grant: { owner: 'ok' } }),
  // decision 77: the coordinator's OWN remembered margins for a customer: the list is the signed-in coordinator's own (both coordinators reach THEIR list), and for a Manager, the Owner and the Admin there is no such page (404)
  'GET /customers/:id/margins': wide({ id: 'customer' }, undefined, { grant: { mina: [404], owner: [404], admin: [404], bAdmin: [404] } }),
  'PUT /customers/:id/margins/:marginId': person({ id: 'customer', marginId: 'cmargin' }, () => ({ marginPct: 11 })),
  'DELETE /customers/:id/margins/:marginId': person({ id: 'customer', marginId: 'cmargin' }, undefined, { last: true }),
  'PATCH /customers/:id': wide({ id: 'customer' }, () => ({ country: 'QA' })),
  'POST /customers/:id/contacts': wide({ id: 'customer' }, () => ({ name: 'Second Contact' })),
  // decision 47: "Not a duplicate" is a coordinator's decision, recorded with who and when (nothing is merged)
  'POST /customers/:id/not-duplicate': wide({ id: 'customer' }, () => ({ otherId: f.otherCustomer })),
  'POST /partners/:id/not-duplicate': wide({ id: 'partner' }, () => ({ otherId: f.otherPartner })),
  'GET /rates/sheets/:id': wide({ id: 'sheet' }),
  'POST /rates/sheets/:id/activate': wide({ id: 'sheet' }, empty, { last: true }),
  'DELETE /rates/sheets/:id': wide({ id: 'draftSheet' }, undefined, { last: true }),
  // Owner only (policy)
  'PATCH /margin-rules/:rid': own({ rid: 'marginRule' }, () => ({ note: 'checked' })),
  'DELETE /margin-rules/:rid': own({ rid: 'marginRule' }, undefined, { last: true }),
  'PATCH /tariff/:lid': own({ lid: 'tariffLine' }, () => ({ note: 'checked' })),
  'DELETE /tariff/:lid': own({ lid: 'tariffLine' }, undefined, { last: true }),
  'PATCH /sanctions/reviewers/:id': own({ id: 'reviewerCandidate' }, () => ({ sanctionsReviewer: true })),
  // Admin only
  'DELETE /settings/domains/:id': adm({ id: 'domain' }, undefined, { last: true }),
  'DELETE /team/invites/:id': adm({ id: 'invite' }, undefined, { last: true }),
  'PATCH /team/users/:id': adm({ id: 'user' }, () => ({ status: 'active' })),
  'PUT /team/users/:id/manager': adm({ id: 'user' }, () => ({ managerId: mina.id })),
  'POST /team/users/:id/clear-sign-in-limits': adm({ id: 'user' }, () => ({})),
  // round 7.2: an Admin resets a coordinator's or manager's two-step sign-in. The walk gives a WRONG password on purpose (422): the positive control must not sign the fixture person out; the reset itself is tested in team-links-api.db.test.ts
  'POST /team/users/:id/reset-mfa': adm({ id: 'user' }, () => ({ password: 'not-the-password', code: '' }), { grant: { admin: [422] } }),
  // place aliases are the coordinators' (confirm and add)
  'DELETE /settings/aliases/:id': wide({ id: 'alias' }, undefined, { last: true }),
};

/** Path parameters that are not the id of a company's object. Each has its own check below. */
const NOT_AN_ID: Record<string, string> = {
  'GET /mailboxes/:provider(google|microsoft)/start': 'provider is one of two words',
  'GET /mailboxes/:provider(google|microsoft)/callback': 'provider is one of two words; the state is signed and bound to the session',
  'POST /inbox/notices/:key/seen': 'a fixed word (the notice key), not an id: it marks the caller\'s own row only',
  'PUT /me/choices/:key': 'a fixed word (the choice key), not an id: it saves the caller\'s own row only, and only a value of the fixed list (apps/api/test/choices-api.db.test.ts walks it)',
  'GET /invites/:token': 'public: the token is a secret, not an id',
  'POST /invites/:token/accept': 'public: the token is a secret, not an id',
  'PATCH /email-templates/:kind/:lang': 'a name, not an id: writes the caller\'s own company only (Owner)',
  'DELETE /email-templates/:kind/:lang': 'a name, not an id: writes the caller\'s own company only (Owner)',
  // round 4.3: Meta's webhook for the WhatsApp customer line (no session): the key is an unguessable secret of one line (the registry holds its hash), not an object id; the body's signature is the proof (whatsapp-api.db.test.ts)
  'GET /webhooks/whatsapp/:key': 'public: the key is a secret, not an id; the handshake also needs the verify value',
  'POST /webhooks/whatsapp/:key': 'public: the key is a secret, not an id; nothing is read before the signature (X-Hub-Signature-256) passes',
};

type Role = 'coord' | 'mgr' | 'owner' | 'admin';
const EVERYONE: Role[] = ['coord', 'mgr', 'owner', 'admin'];
/**
 * Routes with no path parameter, and who may reach them (the matrix, as code). `allow`: the roles that pass the role check; every other role gets 403 (a role refusal, with a body that would be valid).
 * 'public': no session. 'filtered': every role may ask, and what comes back is only what the person may see (an empty list for the roles that have none). `body` for the routes that take one.
 */
interface Open { allow: Role[] | 'public' | 'filtered'; body?: () => unknown; refs?: boolean; /** the status the roles that may not enter get when it is not 403 (a page that does not exist for them: 404) */ denied?: number }
const open = (allow: Open['allow'], more: Partial<Open> = {}): Open => ({ allow, ...more });
const NO_PARAM: Record<string, Open> = {
  'GET /health': open('public'), 'POST /auth/sign-in': open('public'), 'POST /auth/mfa': open('public'), 'POST /auth/forgot-password': open('public'), 'POST /auth/reset-password': open('public'),
  'POST /auth/sign-out': open(EVERYONE), 'GET /me': open(EVERYONE), 'GET /me/lockout-notice': open(EVERYONE), 'PATCH /me': open(EVERYONE), 'POST /me/password': open(EVERYONE),
  'POST /me/mfa/start': open(EVERYONE), 'POST /me/mfa/confirm': open(EVERYONE), 'POST /me/mfa/disable': open(EVERYONE),
  'GET /team': open(['coord', 'owner', 'admin']), 'POST /team/invites': open(['admin'], { body: () => ({ email: 'nobody@walk-a.test', role: 'coordinator' }) }),
  'GET /inbox/mailboxes': open(['coord']), 'GET /mailboxes': open('filtered'), 'POST /mailboxes/imap': open(['coord'], { body: () => ({ kind: 'personal', address: 'x@walk-a.test' }) }),
  'GET /settings': open(EVERYONE), 'PATCH /settings/policy': open(['owner'], { body: () => ({}) }), 'PATCH /settings/system': open(['admin'], { body: () => ({}) }),
  // round 6.3: the set-up questions are the Admin's and the Owner's only (a coordinator and a Manager get 403); the body {skip: false} saves and marks nothing
  'GET /settings/onboarding': open(['admin', 'owner']), 'POST /settings/onboarding': open(['admin', 'owner'], { body: () => ({}) }),
  'POST /settings/domains': open(['admin'], { body: () => ({ domain: 'walk-a-more.test' }) }), 'PUT /settings/holidays': open(['owner'], { body: () => [] }),
  'GET /settings/aliases': open(['coord']), 'POST /settings/aliases': open(['coord'], { body: () => ({ written: 'nowhere', locode: 'ZZWKB' }) }),
  'GET /settings/assignment-rules': open(['owner']), 'PUT /settings/assignment-rules': open(['owner'], { body: () => [], refs: true }),
  'GET /customers': open(['coord', 'owner']), 'POST /customers': open(['coord'], { body: () => ({ name: 'Nobody Ltd' }) }),
  'GET /places/search': open(EVERYONE), 'POST /places/resolve': open(EVERYONE), 'POST /places/confirm': open(['coord'], { body: () => ({}) }),
  'GET /inbox/notices': open(['coord']),
  'GET /learning/entries': open(['coord', 'owner']), 'GET /learning/settings': open(['owner']), 'PUT /learning/pause': open(['owner'], { body: () => ({ paused: false }) }), 'PUT /learning/kinds': open(['owner'], { body: () => ({ kind: 'place', trusted: false }) }),
  // the person's OWN footer (step 3c part 2): a coordinator only; for everyone else there is no such page (404, the Admin, the Owner and a manager included); there is no id in any path, so no one can name another person's
  'GET /me/choices/pending': open(['coord'], { denied: 404 }), 'GET /me/choices': open(['coord'], { denied: 404 }), 'POST /me/choices/change': open(['coord'], { denied: 404, body: () => ({ key: 'cc_common', value: 'yes' }) }),
  // the weekly LCL list (decision 50): the person's own switch, address and digests; no id in any path or body, so nobody can name another person's
  // decision 77: the person's own default margin; no id in any path or body
  'GET /me/default-margin': open(['coord'], { denied: 404 }), 'PUT /me/default-margin': open(['coord'], { denied: 404, body: () => ({ marginPct: 12 }) }),
    'GET /me/lcl-digest': open(['coord'], { denied: 404 }), 'PUT /me/lcl-digest/address': open(['coord'], { denied: 404, body: () => ({ address: 'x@outside-walk.test' }) }),
  'GET /me/footer': open(['coord'], { denied: 404 }), 'PUT /me/footer': open(['coord'], { denied: 404, body: () => ({ lines: ['Walk'] }) }), 'POST /me/footer/logo': open(['coord'], { denied: 404, body: () => ({ data: 'AAAA' }) }),
  'GET /me/footer/quote-template': open(['coord'], { denied: 404 }), 'PUT /me/footer/quote-template': open(['coord'], { denied: 404, body: () => ({ priceNote: '', conditions: '', excluded: '', note: '', closing: '' }) }),
  'DELETE /me/footer/logo': open(['coord'], { denied: 404 }), 'DELETE /me/footer': open(['coord'], { denied: 404 }), 'POST /me/footer/preview': open(['coord'], { denied: 404, body: () => ({ lines: ['Walk'] }) }),
  'GET /inbox/compose-hints': open(['coord'], { denied: 404 }),
  // the one source (round 3.2): the tags of the rows and the smart folders / "Needs me" (the To do list is gone); only a person with an inbox, and only what they may see (decision 12)
  'GET /inbox/work': open(['coord']), 'GET /inbox/rfqs': open(['coord']), 'GET /inbox/panel': open(['coord']), 'GET /inbox/trusted-senders': open(['coord', 'mgr', 'owner', 'admin']),
  // address suggestions for To, Cc and Bcc (round 3.1): only a person with an inbox; what comes back is what that person may already see (inbox-31-api.db.test.ts)
  'GET /inbox/suggest': open(['coord']),
  // round 4.3: the chat rows of the one list (an RFQ chat as its RFQ's visibility, ordinary chats for coordinators); no page for a Manager, the Owner and the Admin (404): a chat is the customer's mail
  'GET /inbox/whatsapp/chats': open(['coord'], { denied: 404 }),
  // the Admin's WhatsApp line settings (decision 33: the retention days; the line's on/off)
  'GET /settings/whatsapp': open(['admin']), 'PATCH /settings/whatsapp': open(['admin'], { body: () => ({}) }),
  // round 4.5: the Admin's connection screen: connect a line (the secrets are sealed, never shown back) and "Sync with Meta"; Admin only (an incomplete line and a line not connected change nothing)
  'PUT /settings/whatsapp/line': open(['admin'], { body: () => ({ line: 'customer' }) }), 'POST /settings/whatsapp/sync': open(['admin'], { body: () => ({ line: 'staff' }) }),
  // round 4.4 (decision 67): the person's OWN staff line on their account page: a coordinator or a Manager; for a plain Owner and the Admin there is no such page (404); no id in any path or body
  'GET /me/whatsapp': open(['coord', 'mgr'], { denied: 404 }), 'POST /me/whatsapp/link-code': open(['coord', 'mgr'], { denied: 404 }), 'DELETE /me/whatsapp': open(['coord', 'mgr'], { denied: 404 }),
  'PUT /me/whatsapp/alerts': open(['coord', 'mgr'], { denied: 404, body: () => ({ kind: 'rfq_new', on: false }) }),
  'GET /rfqs': open(['coord', 'mgr']), 'POST /rfqs': open(['coord'], { body: () => ({ lane: { mode: 'FCL' } }), refs: true }),
  'POST /rfqs/read-text': open(['coord'], { body: () => ({ text: 'Please quote Shanghai to Doha' }) }), 'POST /rfqs/read-image': open(['coord'], { body: () => ({ files: [] }) }),
  'GET /partners': open(['coord']), 'GET /partners/template': open(['coord']), 'POST /partners': open(['coord'], { body: () => ({ name: 'No Lines', emails: ['x@nolines.test'] }) }),
  'POST /partners/import/preview': open(['coord'], { body: () => ({ csv: 'name,email\n' }) }), 'POST /partners/import': open(['coord'], { body: () => ({ csv: 'name,email\n' }) }),
  'GET /margin-rules': open(['owner', 'coord']), 'GET /margin-rules/preview': open(EVERYONE), 'POST /margin-rules': open(['owner'], { body: () => ({ marginPct: 1 }), refs: true }), 'PUT /margin-rules/order': open(['owner'], { body: () => ({ ids: [] }), refs: true }),
  'GET /tariff': open(['owner', 'coord']), 'POST /tariff': open(['owner'], { body: () => ({}) }),
  'GET /fx': open(['coord']), 'POST /fx': open(['coord'], { body: () => ({}) }),
  'GET /rates/sheets': open(['coord']), 'GET /rates/template': open(['coord']), 'POST /rates/sheets/preview': open(['coord'], { body: () => ({}) }), 'POST /rates/sheets': open(['coord'], { body: () => ({}) }),
  'GET /sanctions/lists': open(['coord', 'owner', 'admin']), 'POST /sanctions/lists/import': open(['admin'], { body: () => ({}) }), 'GET /sanctions/open-hits': open([]),
  'GET /sanctions/reviewers': open(['owner']),
  'GET /email-templates': open(['owner']), 'POST /email-templates/preview': open(['owner'], { body: () => ({ kind: 'x', language: 'en', subject: 's', body: 'b' }) }),
  'GET /alerts': open(EVERYONE, { refs: true }), 'GET /alerts/count': open(EVERYONE), 'POST /alerts/read': open(EVERYONE, { refs: true }),
  // decision 47: the Owner's dataset export (one ZIP of the company's own data); the Owner only, rate-limited, audited
  'POST /dataset/export': open(['owner'], { body: () => ({}) }),
  // the company's partner protection document (decision 16): the Owner only; no id in any path
  'GET /settings/protection-document': open(['owner']), 'POST /settings/protection-document': open(['owner'], { body: () => ({ name: 'walk.pdf', data: 'AAAA' }) }),
  'GET /reports': open(['owner']), 'GET /reports/accuracy': open(['owner', 'coord']), 'GET /archive': open(['coord', 'mgr']), 'GET /archive/stats': open(['coord', 'mgr']), 'GET /audit': open(['owner', 'admin']),
  'GET /aqeel/status': open(['coord']), 'POST /aqeel/ask': open(['coord'], { body: () => ({ question: 'what needs me?' }) }), 'GET /aqeel/conversation': open(['coord']), 'DELETE /aqeel/conversation': open(['coord']), 'GET /aqeel/usage': open(['admin']),
};

const registered = (): string[] => {
  const stack = (app.getHttpAdapter().getInstance() as any)._router.stack as Array<{ route?: { path: string; methods: Record<string, boolean> } }>;
  return [...new Set(stack.flatMap((l) => (l.route ? Object.keys(l.route.methods).map((m) => `${m.toUpperCase()} ${l.route!.path}`) : [])))];
};

async function fixtures() {
  const a = await company('Walk A Freight', 'walk-a.test', ['sara', 'omar'], { owner: 'plain', manager: 'mina' });   // Mina is Sara's manager (Managers on); the Owner is a plain Owner
  [A, owner, sara, omar] = [a.tenant, ...a.who] as [string, Who, Who, Who];
  admin = a.admin; mina = a.manager!;
  const b = await company('Walk B Freight', 'walk-b.test', ['bella']);   // its Owner is also a coordinator: it makes company B's partners and customers
  [B, bOwner, bCoord] = [b.tenant, ...b.who] as [string, Who, Who];
  bAdmin = b.admin;
  f.user = sara.id;
  f.reviewerCandidate = omar.id;
  await must(call('PATCH', `/sanctions/reviewers/${omar.id}`, owner, { sanctionsReviewer: true }));   // the Owner names Omar a sanctions reviewer

  f.mailbox = await mailbox(A, sara.id, 'personal');
  // the inbox: Sara's own mailbox connected with the manage tier, and opaque ids for what the fake port serves
  f.inboxBox = await mailbox(A, sara.id, 'personal');
  await q(A, `UPDATE mailbox SET mail_tier = 'manage' WHERE id = $1`, [f.inboxBox]);
  f.inboxMsg = randomUUID(); f.inboxThread = randomUUID(); f.inboxAtt = randomUUID(); f.inboxFolder = randomUUID();
  f.card = await card(A, f.mailbox);
  f.card2 = await card(A, f.mailbox);
  f.closedCard = await card(A, f.mailbox);
  await q(A, `UPDATE triage_item SET state = 'not_for_us', resolved_by = $2, resolved_at = now() WHERE id = $1`, [f.closedCard, `user:${sara.id}`]);
  f.ledgerRow = (await noise(A, f.mailbox)).id;

  f.partner = (await must(call('POST', '/partners', sara, { name: 'Seaway Lines', emails: ['rates@seaway.test'] }))).id;
  f.route = (await must(call('POST', `/partners/${f.partner}/routes`, sara, { origin_country: 'CN', destination_country: 'QA' }))).id;
  f.otherPartner = (await must(call('POST', '/partners', sara, { name: 'Harbour Express', emails: ['rates@harbour.test'] }))).id;
  f.customer = (await must(call('POST', '/customers', sara, { name: 'Acme Trading', contacts: [{ name: 'Ahmed', email: 'ahmed@acme.test' }] }))).id;
  f.contact = (await q(A, `SELECT id FROM customer_contact WHERE customer_id = $1`, [f.customer]))[0]!.id;
  f.otherCustomer = (await must(call('POST', '/customers', sara, { name: 'Other Customer', contacts: [{ name: 'Oto' }] }))).id;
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
  f.colleagueMessage = await message('colleague_question', { recipient_basis: 'manual', to_addrs: ['ops@walk-a.test'] });
  f.colleagueQ = await ins(A, 'colleague_question', { rfq_id: f.rfq, message_id: f.colleagueMessage, template: 'other', to_addr: 'ops@walk-a.test', asked_by: sara.id });
  f.polished = await message('partner_followup', { body: 'Polished words' });
  f.reply = await ins(A, 'partner_reply', { rfq_id: f.rfq, partner_id: f.partner, source: 'pasted', body: 'USD 900 per 40HC, valid to 30 June', outcome: 'nothing' });
  blobs.set('walk/rates.pdf', new Uint8Array([37, 80, 68, 70]));
  f.replyFile = await ins(A, 'partner_reply_file', { reply_id: f.reply, filename: 'rates.pdf', mime_type: 'application/pdf', bytes: 4, sha256: 'a'.repeat(64), object_key: 'walk/rates.pdf', status: 'stored' });
  f.quote = await ins(A, 'partner_quote', { rfq_id: f.rfq, partner_id: f.partner, reply_id: f.reply, lane_id: f.lane1, lane_ids: [f.lane1], currency: 'USD', unit_amount: 900, unit: 'per_container' });
  f.leg = await ins(A, 'booking_leg', { rfq_id: f.rfq, partner_id: f.partner, lane_ids: [f.lane1], cases: [] });
  f.option = await ins(A, 'quote_option', { rfq_id: f.rfq, run_id: randomUUID(), partner_quote_ids: [f.quote], partner_names: ['Seaway Lines'], currency: 'USD', price: 900, complete: true });
  const quotationMessage = await message('quotation');
  blobs.set('walk/quotation.pdf', new Uint8Array([37, 80, 68, 70]));
  f.customerQuote = await ins(A, 'customer_quote', { rfq_id: f.rfq, version: 1, option_id: f.option, currency: 'USD', cost_amount: 900, margin_pct: 10, sell_amount: 990, margin_confirmed_by: sara.id, valid_until: '2027-12-31', message_id: quotationMessage, pdf_key: 'walk/quotation.pdf', pdf_sha256: createHash('sha256').update(blobs.get('walk/quotation.pdf')!).digest('hex'), created_by: sara.id });
  await q(A, `UPDATE rfq SET chosen_option_id = $2 WHERE id = $1`, [f.rfq, f.option]);
  // two pending approval requests addressed to Mina (Sara's manager), for the terms this quotation has now
  const terms = await withTenant(appDb(), A, (tx) => commercialTermsOf(tx, f.customerQuote!));
  f.approval = await ins(A, 'approval_request', { rfq_id: f.rfq, kind: 'markup', subject_id: f.customerQuote, terms_hash: terms!.hash, requested_by: sara.id, manager_id: mina.id });
  f.approval2 = await ins(A, 'approval_request', { rfq_id: f.rfq, kind: 'credit', subject_id: f.customerQuote, terms_hash: terms!.hash, requested_by: sara.id, manager_id: mina.id });
  f.approval3 = await ins(A, 'approval_request', { rfq_id: f.rfq, kind: 'protection_skip', subject_id: f.customerQuote, terms_hash: terms!.hash, requested_by: sara.id, manager_id: mina.id });
  f.review = await ins(A, 'lane_review', { rfq_id: f.rfq, kind: 'price_stops_short', evidence_key: 'one', state: 'open' });
  f.answeredReview = await ins(A, 'lane_review', { rfq_id: f.rfq, kind: 'price_stops_short', evidence_key: 'two', state: 'answered', answer: 'one_lane_enough', answered_by: `user:${sara.id}` });
  f.answer = await ins(A, 'customer_answer', { rfq_id: f.rfq, intent: 'question', read_by: 'rules' });
  f.change = await ins(A, 'amendment_proposal', { rfq_id: f.rfq, kind: 'change', changes: '{}' });
  await ins(A, 'amendment_proposal', { rfq_id: f.rfq, kind: 'cancel', changes: '{}' });
  f.cmargin = await ins(A, 'customer_margin', { customer_id: f.customer, user_id: sara.id, mode: 'FCL', origin_locode: 'CNSHA', dest_locode: 'QAHMD', margin_pct: 9, set_how: 'quoted' });
  f.trustedSender = await ins(A, 'user_trusted_sender', { user_id: sara.id, address: 'walk@trusted.test' });
  f.alert = await ins(A, 'alert', { user_id: sara.id, kind: 'draft_ready', rfq_id: f.rfq, text: 'A draft is ready.' });
  // round 4.3: company A's WhatsApp customer line (switched on) and one customer number that wrote two days ago (its window is closed)
  const waLine = await ins(A, 'whatsapp_connection', { purpose: 'customer', phone_number_id: '1234567', status: 'connected', enabled: true, created_by: 'system:walk' });
  f.waParty = randomUUID();
  await q(A, `INSERT INTO wa_party (id, tenant_id, connection_id, number_sealed, number_hmac, last_inbound_at) VALUES ($1, app_current_tenant(), $2, $3, $4, now() - interval '2 days')`, [f.waParty, waLine, sealWa('97455509999', waBind('wa_party', 'number', f.waParty)), numberHmac('97455509999')]);
  const waMsg = randomUUID();
  await q(A, `INSERT INTO wa_message (id, tenant_id, party_id, direction, wamid, kind, body_sealed, status, at, expires_at, sorted) VALUES ($1, app_current_tenant(), $2, 'in', 'wamid.walk1', 'text', $3, 'received', now() - interval '2 days', now() + interval '28 days', 'possible')`, [waMsg, f.waParty, sealWa('Need a quote for 2 pallets', waBind('wa_message', 'body', waMsg))]);
  f.waMedia = await ins(A, 'wa_media', { message_id: waMsg, meta_media_id: 'walk-file', expires_at: new Date(Date.now() + 28 * 86_400_000) });

  const conversation = await ins(A, 'aqeel_conversation', { user_id: sara.id });
  f.aqeelCard = await ins(A, 'aqeel_card', { user_id: sara.id, conversation_id: conversation, action: 'claim', rfq_id: f.rfq, expires_at: new Date(Date.now() + 3_600_000) });
  await q(A, `INSERT INTO aqeel_polish (message_id, tenant_id, user_id, typed_body, polished_body) VALUES ($1, app_current_tenant(), $2, 'Typed words', 'Polished words')`, [f.polished, sara.id]);

  await must(call('POST', '/sanctions/lists/import', admin, { name: 'Walk list', format: 'csv', content: 'ref,type,name,name_ar,aliases,country,dob,id_numbers,remarks\nSYN-1,individual,Mohammed Al Rashid,,,QA,1970-01-01,P1,SYNTHETIC test entry\n' }));
  await must(call('PUT', `/rfqs/${f.rfq}/parties`, sara, { consignee: { name: 'Mohammed Al Rashid' } }));
  f.hit = (await q(A, `SELECT id FROM sanction_hit WHERE rfq_id = $1 AND status = 'open' LIMIT 1`, [f.rfq]))[0]!.id;

  const csv = ['type,origin,destination,equipment,basis,rate,label,section', 'rate,ZZWKA,ZZWKB,40HC,per container,2400,Ocean freight,freight'].join('\n');
  f.sheet = (await must(call('POST', '/rates/sheets', sara, { name: 'Walk sheet', mode: 'FCL', currency: 'USD', csv, validFrom: '2026-01-01', validTo: '2099-12-31' }))).id;
  f.draftSheet = (await must(call('POST', '/rates/sheets', sara, { name: 'Walk draft', mode: 'FCL', currency: 'USD', csv, validFrom: '2026-01-01', validTo: '2099-12-31' }))).id;
  f.marginRule = (await must(call('POST', '/margin-rules', owner, { marginPct: 15 }))).id;
  f.tariffLine = (await must(call('POST', '/tariff', owner, { locode: 'ZZWKB', mode: 'FCL', label: 'THC', amount: 100, currency: 'QAR', basis: 'per_container', validFrom: '2026-01-01' }))).id;
  f.domain = (await must(call('POST', '/settings/domains', admin, { domain: 'walk-a-freight.test' }))).id;
  await must(call('POST', '/settings/aliases', sara, { written: 'walk port', locode: 'ZZWKB' }));
  f.alias = (await q(A, `SELECT id FROM company_port_alias WHERE alias_norm ILIKE 'walk%'`))[0]!.id;
  f.entry = await ins(A, 'learned_entry', { kind: 'place', ctx_type: 'company', key_hash: 'c'.repeat(64), value: JSON.stringify('ZZWKB'), created_by: sara.id });
  await must(call('POST', '/team/invites', admin, { email: 'invited@walk-a.test', role: 'coordinator' }));
  f.invite = (await q(A, `SELECT id FROM auth_token WHERE email = 'invited@walk-a.test'`))[0]!.id;

  // the callers' own parents, for the swapped-parent and foreign-reference calls
  const omars = await rfq(A, omar.id, { stage: 'quote' });
  f.omarRfq = omars.id; f.omarLane = omars.laneIds[0]!;
  f.omarQuote = await ins(A, 'partner_quote', { rfq_id: f.omarRfq, partner_id: f.partner, currency: 'USD', unit_amount: 800, unit: 'per_container', needs_lane: true });
  f.omarPlainRfq = (await rfq(A, omar.id)).id;
  f.uRfq = (await rfq(A, sara.id, { assignee_id: null, created_by_id: null })).id;   // unassigned: both coordinators see it, the manager and the Owner do not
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
    inbox: { withPort: async (_db, _mb, _o, run) => run(walkPort, {} as never), manage: async () => undefined, manageFolder: async () => null },
    compose: { withPort: (async (_db: unknown, mb: string, _u: string, _o: unknown, run: (p: unknown, m: unknown, r: unknown) => Promise<unknown>) => run(walkCompose, { id: mb, address: 'a@b.test', sendAllowed: true, sendPaused: false }, walkPort)) as never },
    files: { store: sealedObjectStore({ ensureReady: async () => {}, put: async (k: string, v: Uint8Array) => { blobs.set(k, v); return { versionId: null }; }, get: async (k: string) => blobs.get(k)!, purge: async () => 0 }), scanner: { scan: async () => ({ clean: true }) } as never },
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
/** Calls made per person (the report of the walk: how many routes each of the six people was tried on). */
const tally = new Map<string, number>();
const count = (who: Who) => tally.set(who.id, (tally.get(who.id) ?? 0) + 1);
const hit = (key: string, r: Route, who: Who, over: Record<string, string> = {}, headers: Record<string, string> = {}) => { count(who); return call(split(key)[0], urlOf(key, r, over), who, r.body?.(), headers); };
const people = (): Record<U, Who> => ({ sara, omar, mina, owner, admin, bCoord, bOwner, bAdmin });
const ORDER: U[] = ['sara', 'omar', 'mina', 'owner', 'admin', 'bCoord', 'bOwner', 'bAdmin'];
const REFUSED_ANY = [403, 404];

/** What each person may reach on a route, from its kind (the matrix). `GET` is a read: the manager reads what is his coordinators', and changes nothing. */
function expected(key: string, r: Route): Record<U, Want> {
  const read = split(key)[0] === 'GET';
  const base: Record<U, Want> = (() => {
    switch (r.kind) {
      case 'rfq': return { sara: 'ok', omar: [404], mina: read ? 'ok' : [403], owner: read ? [404] : REFUSED_ANY, admin: read ? [404] : REFUSED_ANY, bCoord: [404], bOwner: [404], bAdmin: read ? [404] : REFUSED_ANY };
      case 'person': return { sara: 'ok', omar: [404], mina: REFUSED_ANY, owner: REFUSED_ANY, admin: REFUSED_ANY, bCoord: [404], bOwner: [404], bAdmin: REFUSED_ANY };
      case 'mailbox': return { sara: 'ok', omar: [404], mina: [404], owner: [404], admin: 'ok', bCoord: [404], bOwner: [404], bAdmin: [404] };
      case 'inbox': return { sara: 'ok', omar: [404], mina: [404], owner: [404], admin: [404], bCoord: [404], bOwner: [404], bAdmin: [404] };
      case 'company': return { sara: 'ok', omar: 'ok', mina: [403], owner: [403], admin: [403], bCoord: [404], bOwner: [404], bAdmin: [403] };
      case 'owner': return { sara: [403], omar: [403], mina: [403], owner: 'ok', admin: [403], bCoord: [403], bOwner: [404], bAdmin: [403] };
      case 'admin': return { sara: [403], omar: [403], mina: [403], owner: [403], admin: 'ok', bCoord: [403], bOwner: [403], bAdmin: [404] };
      case 'approver': return { sara: [403], omar: [403], mina: 'ok', owner: [403], admin: [403], bCoord: [403], bOwner: [403], bAdmin: [403] };
      case 'reviewer': return { sara: [403], omar: 'ok', mina: [403], owner: [403], admin: [403], bCoord: [403], bOwner: [403], bAdmin: [403] };
    }
  })();
  return { ...base, ...r.grant };
}
const reached = (status: number) => ![401, 403, 404].includes(status) && status < 500;
const judge = (got: number, want: Want) => (want === 'ok' ? reached(got) : want.includes(got));

describe('the access walk', () => {
  afterAll(() => {
    const names = people();
    console.log(`ACCESS-WALK routes: ${Object.keys(ROUTES).length} with an object id, ${Object.keys(NO_PARAM).length} without, ${Object.keys(NOT_AN_ID).length} not an id; calls per person: ${ORDER.map((u) => `${u} ${tally.get(names[u].id) ?? 0}`).join(', ')}`);
  });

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
    // no route offers "all RFQs", a reassign, or the old single settings write
    expect(live.filter((k) => /reassign|^PATCH \/settings$/.test(k))).toEqual([]);
  });

  it('refuses every person what the matrix refuses, on every route with an object id, and changes nothing', async () => {
    const before = await snapshot(A), bBefore = await snapshot(B);
    const holes: string[] = [];
    for (const [key, r] of Object.entries(ROUTES)) {
      const want = expected(key, r);
      for (const u of ORDER) {
        if (want[u] === 'ok' && (split(key)[0] !== 'GET' || u === 'sara' || u === 'omar' || u === 'admin')) continue;   // a person's own reach is run below, after the refusals (it changes things)
        const got = (await hit(key, r, people()[u])).status;
        if (!judge(got, want[u])) holes.push(`${key} as ${u}: ${got}, wanted ${want[u] === 'ok' ? 'a reach' : (want[u] as number[]).join(' or ')}`);
      }
    }
    expect(holes).toEqual([]);
    expect(await snapshot(A)).toEqual(before);
    expect(await snapshot(B)).toEqual(bBefore);
  }, 300_000);

  it('a coordinator opens NO RFQ that is neither theirs nor unassigned, on any route that carries an RFQ id', async () => {
    const holes: string[] = [];
    const before = await snapshot(A);
    for (const [key, r] of Object.entries(ROUTES)) {
      if (r.kind !== 'rfq' || r.ids.id !== 'rfq' || Object.keys(r.ids).length !== 1) continue;
      // Sara on Omar's RFQ, Omar on Sara's: 404 (never 403) on every route
      for (const [who, name, id] of [[sara, 'Sara', f.omarRfq!], [omar, 'Omar', f.rfq!]] as const) {
        const got = (await hit(key, r, who, { id })).status;
        if (got !== 404) holes.push(`${key} as ${name} on the other's RFQ: ${got}`);
      }
      // the manager on a coordinator he does not manage, and on an unassigned RFQ: nothing (404 on a read)
      for (const [id, label] of [[f.omarRfq!, 'a coordinator he does not manage'], [f.uRfq!, 'an unassigned RFQ']] as const) {
        const got = (await hit(key, r, mina, { id })).status;
        if (!(split(key)[0] === 'GET' ? [404] : REFUSED_ANY).includes(got)) holes.push(`${key} as Mina on ${label}: ${got}`);
      }
      // the Owner and the Admin on any RFQ at all, unassigned included
      for (const [who, name] of [[owner, 'the Owner'], [admin, 'the Admin']] as const) {
        const got = (await hit(key, r, who, { id: f.uRfq! })).status;
        if (!(split(key)[0] === 'GET' ? [404] : REFUSED_ANY).includes(got)) holes.push(`${key} as ${name} on an unassigned RFQ: ${got}`);
      }
    }
    expect(holes).toEqual([]);
    expect(await snapshot(A)).toEqual(before);
    // an unassigned RFQ IS reachable to both coordinators (they may claim it)
    for (const who of [sara, omar]) expect((await call('GET', `/rfqs/${f.uRfq}`, who)).status).toBe(200);
  }, 300_000);

  it('the routes without an id: each role gets in or is refused with 403, as the matrix says; the lists hold only what the person may see', async () => {
    const holes: string[] = [];
    const as: Array<[Role, Who]> = [['coord', sara], ['mgr', mina], ['owner', owner], ['admin', admin]];
    for (const [key, o] of Object.entries(NO_PARAM)) {
      if (o.allow === 'public') continue;
      const [method, path] = split(key);
      for (const [role, who] of as) {
        const mayEnter = o.allow === 'filtered' || (o.allow as Role[]).includes(role);
        if (mayEnter && method !== 'GET') continue;
        if (mayEnter && !(path === '/rfqs' || path.startsWith('/archive') || path === '/audit')) continue;   // positive reads of the lists below are checked separately
        count(who);
        const got = (await call(method, path, who, o.body?.())).status;
        if (!mayEnter && got !== (o.denied ?? 403)) holes.push(`${key} as the ${role}: ${got}, wanted ${o.denied ?? 403}`);
        if (mayEnter && !reached(got)) holes.push(`${key} as the ${role}: ${got}, wanted a reach`);
      }
    }
    expect(holes).toEqual([]);
    // who sees which RFQs (Sara's S, Omar's O, the unassigned U)
    const refs = async (who: Who) => ((await call('GET', '/rfqs?tab=all', who)).json.items as Array<{ id: string }>).map((i) => i.id);
    const sRefs = await refs(sara), oRefs = await refs(omar), mRefs = await refs(mina);
    expect(sRefs).toContain(f.rfq); expect(sRefs).toContain(f.uRfq); expect(sRefs).not.toContain(f.omarRfq);
    expect(oRefs).toContain(f.omarRfq); expect(oRefs).toContain(f.uRfq); expect(oRefs).not.toContain(f.rfq);
    expect(mRefs).toContain(f.rfq); expect(mRefs).not.toContain(f.omarRfq); expect(mRefs).not.toContain(f.uRfq);
    expect((await call('GET', '/rfqs?scope=all', sara)).status).toBe(400);   // there is no "all RFQs"
    for (const who of [owner, admin]) expect((await call('GET', '/rfqs', who)).status).toBe(403);
    // mail: "Needs me" and the smart folders are RFQ work and nothing else; only a coordinator has them (the others are refused, a Manager included: their list is on the board)
    const needs = (await call('GET', '/inbox/rfqs?folder=needs_me', sara)).json;
    expect(needs.counts.needs_me).toBeGreaterThanOrEqual(0);
    expect(needs.items.map((i: { rfqId: string }) => i.rfqId)).not.toContain(f.omarRfq);
    const tagged = (await call('GET', `/inbox/work?ids=${f.rfq},${f.omarRfq}`, sara)).json.items.map((i: { rfqId: string }) => i.rfqId);
    expect(tagged).toContain(f.rfq); expect(tagged).not.toContain(f.omarRfq);
    expect((await call('GET', `/inbox/work?ids=${f.rfq}`, omar)).json.items).toEqual([]);   // another coordinator's RFQ: absent, never a tag
    for (const who of [mina, owner, admin]) for (const path of ['/inbox/rfqs?folder=needs_me', `/inbox/work?ids=${f.rfq}`]) expect((await call('GET', path, who)).status, path).toBe(403);
    for (const who of [sara, omar, mina, owner, admin]) expect((await call('GET', '/inbox/todo', who)).status, 'the To do list is gone').toBe(404);
    // the old "Mail that needs a person" and "Not read as RFQs" routes answer 404 for everybody
    for (const who of [sara, omar, mina, owner, admin]) for (const path of ['/triage', '/triage/ignored']) expect((await call('GET', path, who)).status, path).toBe(404);
    // an RFQ the person may not see has no panel and no bunch (404), a Manager's included
    for (const who of [omar, mina, owner, admin]) expect((await call('GET', `/inbox/panel?rfqId=${f.rfq}`, who)).status, 'panel').toBe(who === omar ? 404 : 403);
    for (const who of [omar, mina, owner, admin]) expect((await call('GET', `/inbox/bunch/${f.rfq}`, who)).status, 'bunch').toBe(404);
    expect((await call('GET', `/inbox/panel?rfqId=${f.rfq}`, sara)).status).toBe(200);
    expect((await call('GET', `/inbox/bunch/${f.rfq}`, sara)).status).toBe(200);
    // mailboxes: the Admin sees the list (address and status), the Owner and the Manager none, a coordinator her own
    expect(((await call('GET', '/mailboxes', admin)).json.items as Array<{ id: string }>).map((m) => m.id)).toContain(f.mailbox);
    expect((await call('GET', '/mailboxes', omar)).json.items).toEqual([]);
    for (const who of [owner, mina]) expect((await call('GET', '/mailboxes', who)).json.items).toEqual([]);
    // settings: the Admin never receives a markup, payment-terms or margin field; the Owner no system field
    const adminSettings = (await call('GET', '/settings', admin)).json, ownerSettings = (await call('GET', '/settings', owner)).json;
    for (const k of ['defaultMarginPct', 'minMarginPct', 'paymentTermsEnabled', 'approvalMarkupPolicy', 'quoteCurrency']) expect(adminSettings[k], `Admin gets ${k}`).toBeUndefined();
    for (const k of ['mfaRequired', 'aqeelEnabled', 'managersEnabled', 'domains', 'imageReadsPerDay']) expect(ownerSettings[k], `Owner gets ${k}`).toBeUndefined();
    expect(adminSettings.mfaRequired).toBe(false); expect(ownerSettings.defaultMarginPct).toBeDefined();
    expect((await call('GET', '/settings', mina)).json.defaultMarginPct).toBeUndefined();
  }, 300_000);

  it('refuses another parent\'s child under the caller\'s own RFQ (404, nothing changes)', async () => {
    const before = await snapshot(A);
    const holes: string[] = [];
    for (const [key, r] of Object.entries(ROUTES)) {
      if (Object.keys(r.ids).length < 2 || r.ids.id !== 'rfq') continue;
      if (r.kind === 'approver') continue;   // a coordinator is refused (403) before any RFQ is looked at; a manager's swapped parent is walked in approvals-api.db.test.ts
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
    await refused('account owner from another company', sara, 'PATCH', `/customers/${f.customer}`, { accountOwnerId: bCoord.id }, [403, 422]);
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

  it('the inbox lists only the person\'s own mailbox and the common one; the common mailbox is read by both coordinators and changed by none; everyone else and the other company get nothing', async () => {
    const common = await ins(A, 'mailbox', { user_id: admin.id, kind: 'common', provider: 'imap', address: `common-${randomUUID().slice(0, 6)}@walk-a.test` });
    try {
      const ids = async (who: Who) => ((await call('GET', '/inbox/mailboxes', who)).json.items as Array<{ id: string; kind: string; canManage: boolean }>);
      const s = await ids(sara), o = await ids(omar);
      expect(s.map((m) => m.id).sort()).toEqual([f.mailbox!, f.inboxBox!, common].sort());   // her two personal mailboxes and the common one
      expect(s.find((m) => m.id === f.inboxBox)!.canManage).toBe(true);
      expect(s.find((m) => m.id === common)!.canManage).toBe(false);
      expect(o.map((m) => m.id)).toEqual([common]);   // Sara's personal mailbox is not Omar's, ever
      for (const who of [mina, owner, admin, bCoord, bOwner, bAdmin]) {
        const got = (await call('GET', '/inbox/mailboxes', who)).status;
        expect([403, 200]).toContain(got);
        if (got === 200) expect((await call('GET', '/inbox/mailboxes', who)).json.items.map((m: { id: string }) => m.id)).not.toContain(common);
      }
      for (const [who, name] of [[sara, 'sara'], [omar, 'omar']] as const) {
        for (const p of [`/inbox/${common}/folders`, `/inbox/${common}/messages`, `/inbox/${common}/messages/${f.inboxMsg}`, `/inbox/${common}/threads/${f.inboxThread}`, `/inbox/${common}/messages/${f.inboxMsg}/attachments/${f.inboxAtt}`]) {
          expect((await call('GET', p, who)).status, `${name} ${p}`).toBe(200);
        }
        for (const verb of ['read', 'unread', 'flag', 'unflag', 'archive']) {
          const r = await call('POST', `/inbox/${common}/messages/${f.inboxMsg}/${verb}`, who);
          expect([r.status, r.json?.error?.message], `${name} ${verb} on the common mailbox`).toEqual([409, 'This mailbox is connected read-only.']);
        }
      }
      for (const [who, name] of [[mina, 'mina'], [owner, 'owner'], [admin, 'admin'], [bCoord, 'bCoord'], [bOwner, 'bOwner'], [bAdmin, 'bAdmin']] as const) {
        for (const [m, p] of [['GET', `/inbox/${common}/folders`], ['GET', `/inbox/${common}/messages`], ['GET', `/inbox/${common}/messages/${f.inboxMsg}`], ['POST', `/inbox/${common}/messages/${f.inboxMsg}/read`]] as const) {
          expect((await call(m, p, who)).status, `${name} ${m} ${p}`).toBe(404);
        }
      }
      // Sara's personal mailbox: Omar 404 on every read and every change, and nothing was touched
      for (const p of [`/inbox/${f.inboxBox}/folders`, `/inbox/${f.inboxBox}/messages`]) expect((await call('GET', p, omar)).status).toBe(404);
      expect((await call('POST', `/inbox/${f.inboxBox}/messages/${f.inboxMsg}/read`, omar)).status).toBe(404);
      // a mailbox that is not a UUID, or does not exist, is the same 404
      expect((await call('GET', '/inbox/not-a-uuid/folders', sara)).status).toBe(404);
      expect((await call('GET', `/inbox/${randomUUID()}/folders`, sara)).status).toBe(404);
    } finally { await q(A, `UPDATE mailbox SET status = 'disconnected' WHERE id = $1`, [common]); }
  }, 120_000);

  it('lets the people the matrix names reach each object (so a refusal above means something)', async () => {
    const wrong: string[] = [];
    const rank = ([k, r]: [string, Route]) => (k.endsWith('/pass-on') ? 3 : k === 'DELETE /rfqs/:id/quotation' ? 1 : r.last ? 2 : 0);   // withdraw the quotation before the lane goes; passing the RFQ on ends Sara's right to change it
    const ordered = Object.entries(ROUTES).sort((a, b) => rank(a) - rank(b));
    for (const [key, r] of ordered) {
      const want = expected(key, r);
      for (const u of ORDER) {
        if (want[u] !== 'ok' || (split(key)[0] === 'GET' && u !== 'sara' && u !== 'omar' && u !== 'admin')) continue;   // other people's reads were run with the refusals
        const got = await hit(key, r, people()[u]);
        if (!reached(got.status)) wrong.push(`${key} as ${u}: ${got.status} ${JSON.stringify(got.json).slice(0, 160)}`);
        if (r.last) break;
      }
    }
    expect(wrong).toEqual([]);
  }, 300_000);
});
