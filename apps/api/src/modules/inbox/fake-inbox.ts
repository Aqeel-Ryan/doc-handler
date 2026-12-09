import { Controller, Get, Headers, HttpCode, Post, Body, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { withTenant, type Db } from '@spot/db';
import {
  InboxNotFound, InboxUnsupported, MailUnavailable, sanitizeInboxHtml, sortPage,
  type FolderOp, type InboxAttachmentBytes, type InboxChanges, type InboxConversation, type InboxFolder, type InboxMessage, type InboxPage, type ListOptions, type MailReadPort, type ManageOp, type ManageResult,
} from '@spot/mail/inbox';
import {
  applyFooter, buildMailItem, checkPatch, COMPOSE_LIMIT, ComposeGone, ComposeInvalid, firstDraft, type ComposeDraft, type ComposePort, type DraftPatch, type FooterContext, type FooterDraftKind, type MailItem, type StartArgs,
} from '@spot/mail';
import { Public } from '../../common/auth.guard.ts';
import { notFound } from '../../common/errors.ts';
import type { ComposeDeps, InboxDeps } from '../../common/deps.ts';
import { fakeMailFetch } from '../rfqs/fake-mail.ts';
import { scannedPdf, textPdf } from './fake-pdf.ts';

/**
 * THE FAKE MAIL PROVIDER FOR THE BROWSER TESTS (test only). With E2E_FAKE_MAIL=1 (and NODE_ENV not production) the inbox routes read a seeded mailbox held in this process's memory
 * instead of Microsoft, Gmail or an IMAP server: nothing is contacted, nothing is stored in the database. It behaves like a provider: reading never changes a mail's state; only the
 * explicit changes (read, unread, flag, unflag, archive, delete to Deleted Items, move, and the person's own folders) do, and each is recorded so a spec can prove WHAT was called and HOW OFTEN
 * (GET /__e2e/inbox/state). It does everything a provider can: every filter, every order (`sortedBy: 'server'`) and a search of the whole mailbox.
 * Nothing sets the switch but e2e/run.ts; the controller below is registered only by it (app.module.ts) and answers 404 otherwise as well.
 */
export const fakeInboxEnabled = (env: NodeJS.ProcessEnv = process.env): boolean => env.E2E_FAKE_MAIL === '1' && env.NODE_ENV !== 'production';

interface FakeAttachment { id: string; name: string; type: string; bytes: Buffer; inline?: boolean }
interface FakeMsg {
  id: string; threadId: string; folder: string; subject: string; from: { name: string | null; address: string }; to: Array<{ name: string | null; address: string }>; cc: Array<{ name: string | null; address: string }>;
  at: string; html?: string; text: string; read: boolean; flagged: boolean; attachments: FakeAttachment[];
  /** Microsoft 365 only (Graph's webLink): present on the mails that stand for a Microsoft mailbox's mail. */
  webLink?: string;
  /** The headers a mail answering another carries (the fake's `add` can set them): they tie it to an RFQ's mail. */
  inReplyTo?: string; references?: string[];
  /** Set on a message that is a DRAFT the person is writing (folder 'drafts'): what a provider keeps besides the words. */
  draft?: DraftExtra;
}
interface DraftFile { name: string; type: string; bytes: Uint8Array; inline: boolean; contentId: string | null }
interface DraftExtra { bcc: string[]; inReplyTo: string | null; references: string[]; messageId: string; threadId: string | null; files: DraftFile[] }
const FOLDERS: Array<{ id: string; name: string; kind: InboxFolder['kind'] }> = [
  { id: 'inbox', name: 'Inbox', kind: 'inbox' }, { id: 'sent', name: 'Sent Items', kind: 'sent' }, { id: 'drafts', name: 'Drafts', kind: 'drafts' },
  { id: 'archive', name: 'Archive', kind: 'archive' }, { id: 'junk', name: 'Junk Email', kind: 'junk' }, { id: 'deleted', name: 'Deleted Items', kind: 'trash' },
];
/** The person's own folders of one mailbox (made, renamed and deleted through the folder routes). */
interface OwnFolder { id: string; name: string; parentId: string | null }

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
/** The IMAP form of a mail's id in the INBOX (UIDVALIDITY 1): what the list shows, and what the intake and the RFQ refs hold is `1:<uid>`. */
export const imapId = (uid: number): string => `${Buffer.from('INBOX', 'utf8').toString('base64url')}.1.${uid}`;
/** The first uid of each language's seeded RFQ mails (e2e/seed.ts uses the same numbers): English 100s, Arabic 200s. */
export const UID_BASE = { en: 100, ar: 200 } as const;
const ICS = Buffer.from('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nSUMMARY:Weekly freight sync\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n');

const T0 = Date.parse('2026-12-04T12:00:00Z');
const ago = (minutes: number) => new Date(T0 - minutes * 60_000).toISOString();
const a = (name: string | null, address: string) => ({ name, address });
const SARA = a('Sara Coordinator', 'sara@e2e.test');

function saraMessages(): FakeMsg[] {
  const base = { to: [SARA], cc: [] as FakeMsg['cc'], flagged: false, attachments: [] as FakeAttachment[], folder: 'inbox' };
  const m: FakeMsg[] = [
    { ...base, id: 'm-plain', threadId: 't-plain', subject: 'Plain unread enquiry', from: a('Layla Haddad', 'layla@carrier-one.test'), at: ago(5), text: 'Good morning.\n\nCan you confirm the sailing for next week?\n\nThanks,\nLayla', read: false },
    { ...base, id: 'm-read', threadId: 't-read', subject: 'Port schedule already read', from: a('Port Office', 'schedule@port.test'), at: ago(15), text: 'The schedule for the week is attached in the portal.', read: true },
    { ...base, id: 'm-flag', threadId: 't-flag', subject: 'Customs paperwork flagged', from: a('Yousef Karimi', 'yousef@broker.test'), at: ago(25), text: 'Please look at the customs paperwork before Thursday.', read: true, flagged: true },
    { ...base, id: 'm-thread-1', threadId: 't-thread', subject: 'Pricing for Jebel Ali', from: a('Noor Salem', 'noor@buyer.test'), at: ago(300), text: 'Hello, we need a price for 2x40HC to Jebel Ali.', read: true },
    { ...base, id: 'm-thread-2', threadId: 't-thread', subject: 'Re: Pricing for Jebel Ali', from: SARA, to: [a('Noor Salem', 'noor@buyer.test')], cc: [a('Manager Desk', 'desk@e2e.test')], at: ago(200), text: 'Thank you Noor, we are asking the carriers and will come back today.', read: true, folder: 'inbox' },
    { ...base, id: 'm-thread-3', threadId: 't-thread', subject: 'Re: Pricing for Jebel Ali', from: a('Noor Salem', 'noor@buyer.test'), at: ago(35), text: 'Great, please send it before noon.', html: '<p>Great, please send it <b>before noon</b>.</p><p>Noor</p>', read: false },
    { ...base, id: 'm-attach', threadId: 't-attach', subject: 'Documents attached', from: a('Booking Desk', 'bookings@carrier-two.test'), at: ago(45), text: 'The booking confirmation and a photo of the cargo are attached.', read: false,
      attachments: [{ id: 'a-pdf', name: 'Booking-confirmation-4471.pdf', type: 'application/pdf', bytes: PDF }, { id: 'a-png', name: 'cargo-photo.png', type: 'image/png', bytes: PNG }] },
    { ...base, id: 'm-remote', threadId: 't-remote', subject: 'Offer with a picture', from: a('Promo Sender', 'offers@shipping-news.test'), at: ago(55), text: 'Our new offer. Picture below.', read: false,
      html: '<p>Our new offer.</p><p><img src="https://images.e2e.invalid/banner.png" alt="Offer banner" width="120" height="40"></p><p><a href="https://example.com/offer?utm=1">See the offer</a></p>' },
    { ...base, id: 'm-arabic', threadId: 't-arabic', subject: 'طلب عرض سعر شحن حاوية', from: a('محمد العلي', 'mohammed@gulf-trade.test'), at: ago(65), read: false,
      text: 'السلام عليكم، نرجو تزويدنا بعرض سعر لشحن حاوية 40 قدم من شنغهاي إلى حمد.', html: '<p>السلام عليكم،</p><p>نرجو تزويدنا بعرض سعر لشحن حاوية 40 قدم من شنغهاي إلى ميناء حمد.</p><p>شكراً</p>' },
    { ...base, id: 'm-script', threadId: 't-script', subject: 'Script payload test', from: a('Mallory', 'mallory@evil.test'), at: ago(75), read: false, text: 'Hello',
      html: '<p>Hello</p><script>window.__pwned=1;alert("pwned")</script><img src="x" onerror="window.__pwned=1;alert(2)"><a href="javascript:window.__pwned=1">click me</a><iframe src="https://evil.test"></iframe><p onclick="window.__pwned=1">safe text</p>' },
    { ...base, id: 'm-invite', threadId: 't-invite', subject: 'Invitation: Weekly freight sync', from: a('Calendar', 'calendar@carrier-one.test'), at: ago(85), read: false, text: 'You are invited to the Weekly freight sync on Monday at 10:00.',
      attachments: [{ id: 'a-ics', name: 'invite.ics', type: 'text/calendar', bytes: ICS }] },
  ];
  // the PDFs of the "View" check (tools generate them: no binary is committed): a text PDF with a known word, and a scan (a picture of print, no text)
  m.push({ ...base, id: 'm-pdfs', threadId: 't-pdfs', subject: 'PDF files for viewing', from: a('Docs Desk', 'docs@carrier-one.test'), at: ago(95), read: false, text: 'A booking confirmation (text) and a scanned packing list (a picture of print) are attached.',
    attachments: [{ id: 'a-text', name: 'Booking-text.pdf', type: 'application/pdf', bytes: textPdf() }, { id: 'a-scan', name: 'Packing-list-scan.pdf', type: 'application/pdf', bytes: scannedPdf() }] });
  // a mail that stands for a Microsoft 365 mailbox's mail: Graph's webLink ("Open in Outlook"); the others (Gmail, IMAP) have none
  m.push({ ...base, id: 'm-ms', threadId: 't-ms', subject: 'Invitation from Microsoft 365: Carrier review', from: a('Outlook Calendar', 'calendar@carrier-two.test'), at: ago(105), read: true, text: 'You are invited to the Carrier review on Tuesday at 14:00.',
    webLink: 'https://outlook.office.com/mail/id/AAMkAD-e2e-carrier-review', attachments: [{ id: 'a-ics2', name: 'review.ics', type: 'text/calendar', bytes: ICS }] });
  // the browser tests' RFQ scenarios, one set per language project (e2e/seed.ts makes the RFQs and refs that match these ids)
  for (const [L, b] of Object.entries(UID_BASE) as Array<['en' | 'ar', number]>) {
    const buyer = a(`Bunch Buyer ${L}`, `buyer@bunch-${L}.test`);
    m.push({ ...base, id: imapId(b + 1), threadId: `t-bunch-${L}`, subject: `Quotation request 2x40HC Shanghai to Hamad (bunch ${L})`, from: buyer, at: ago(125), read: false, text: `Hello, we need a price for 2 x 40HC from Shanghai to Hamad, ready next month. Please confirm.\n\nRegards, Bunch Buyer ${L}` });
    m.push({ ...base, id: imapId(b + 2), threadId: `t-bunch-${L}`, subject: `Re: Quotation request 2x40HC Shanghai to Hamad (bunch ${L})`, from: a('Wei Rates', 'rates@e2e-seaway.test'), at: ago(115), read: false, text: `Hi, we can offer this lane. Our rates are attached in the portal. Wei` });
    m.push({ id: `bunch-sent-${L}`, threadId: `t-bunch-${L}`, folder: 'sent', subject: `Re: Quotation request 2x40HC Shanghai to Hamad (bunch ${L})`, from: SARA, to: [buyer], cc: [], at: ago(110), text: 'Thank you, we are asking our partners and will come back.', read: true, flagged: false, attachments: [] });
    // Possible RFQs: one the person can turn into an RFQ, one they can say "not for us" to (and undo)
    m.push({ ...base, id: imapId(b + 10), threadId: `t-make-${L}`, subject: `Quotation request 1x40HC Shanghai to Hamad (make ${L})`, from: a(`New Buyer ${L}`, `newbuyer-${L}@possible.test`), at: ago(135), read: false, text: `Hello, please quote 1 x 40HC from Shanghai to Hamad, ready next month. Cargo: ceramic tiles.\n\nRegards, New Buyer ${L}` });
    // a known partner's answer that no RFQ holds (decision 41): the OLDEST mail of the list, so no other spec's order moves; its mark is stored by the seed (e2e/seed.ts)
    m.push({ ...base, id: imapId(b + 14), threadId: `t-pru-${L}`, subject: `Re: rates for the lane (partner unlinked ${L})`, from: a('Wei Rates', 'rates@e2e-seaway.test'), at: ago(3000 + b), read: true, text: 'All-in USD 2,350 per container, valid until 15 Dec.' });
    m.push({ ...base, id: imapId(b + 11), threadId: `t-nfu-${L}`, subject: `Rate request 1x20GP Shanghai to Hamad (not for us ${L})`, from: a(`Maybe Buyer ${L}`, `maybe-${L}@possible.test`), at: ago(145), read: true, text: 'Could you give me your rate for one 20GP from Shanghai to Hamad?' });
    m.push({ ...base, id: imapId(b + 12), threadId: `t-stored-${L}`, subject: `Needs a look: shipment request (stored ${L})`, from: a(`Stored Sender ${L}`, `stored-${L}@possible.test`), at: ago(155), read: true, text: 'Please see the attachment for the request.' });
    m.push({ ...base, id: imapId(b + 13), threadId: `t-quiet-${L}`, subject: `New rates effective 1 Dec (quiet ${L})`, from: a(`Rates Desk ${L}`, `rates-${L}@possible.test`), at: ago(165), read: true, text: 'Our new rates for the Shanghai to Hamad lane are in the portal.' });
    // urgency and mood: two RFQs of the customer's mail (the browser test then delivers a new urgent / a calm mail through the intake)
    m.push({ ...base, id: imapId(b + 20), threadId: `t-mood-${L}`, subject: `Shipment question (mood urgent ${L})`, from: a(`Mood Buyer ${L}`, `buyer@mood-urgent-${L}.test`), at: ago(175), read: true, text: 'Hello, a question about our shipment.' });
    m.push({ ...base, id: imapId(b + 21), threadId: `t-calm-${L}`, subject: `Shipment question (mood calm ${L})`, from: a(`Calm Buyer ${L}`, `buyer@mood-calm-${L}.test`), at: ago(185), read: true, text: 'Hello, a question about our shipment.' });
  }
  // older filler (read), so the list is more than one page (25) and "Older" has something to load
  for (let i = 1; i <= 22; i++) m.push({ ...base, id: `m-old-${String(i).padStart(2, '0')}`, threadId: `t-old-${i}`, subject: `Weekly rates bulletin ${i}`, from: a('Rates Bulletin', 'bulletin@rates.test'), at: ago(1000 + i * 60), text: `Rates bulletin number ${i}.`, read: true });
  return m;
}
function omarMessages(): FakeMsg[] {
  const o = a('Omar Coordinator', 'omar@e2e.test');
  return [
    { id: 'o-1', threadId: 'ot-1', folder: 'inbox', subject: 'Omar private mail', from: a('Dina', 'dina@elsewhere.test'), to: [o], cc: [], at: ago(10), text: 'This mail is only for Omar.', read: false, flagged: false, attachments: [] },
    { id: 'o-2', threadId: 'ot-2', folder: 'inbox', subject: 'Omar second mail', from: a('Dina', 'dina@elsewhere.test'), to: [o], cc: [], at: ago(20), text: 'Another one.', read: true, flagged: false, attachments: [] },
  ];
}
function commonMessages(): FakeMsg[] {  // (the common mailbox)
  const c = a('RFQ desk', 'rfq@e2e.test');
  return [
    { id: 'c-1', threadId: 'ct-1', folder: 'inbox', subject: 'Common mailbox request', from: a('New Customer', 'newcustomer@buyer.test'), to: [c], cc: [], at: ago(8), text: 'Please quote 1x20GP Shanghai to Hamad.', read: false, flagged: false, attachments: [] },
    { id: 'c-2', threadId: 'ct-2', folder: 'inbox', subject: 'Common mailbox thanks', from: a('Old Customer', 'oldcustomer@buyer.test'), to: [c], cc: [], at: ago(18), text: 'Thanks for the quotation.', read: true, flagged: false, attachments: [] },
  ];
}

interface Write { address: string; id: string; op: string }
/** Every mail the fake provider was asked to SEND from a draft (the plain compose path), as the provider would hold it. Read it at GET /__e2e/inbox/outbox. */
export interface SentRecord {
  id: string; at: string; from: string; to: string[]; cc: string[]; bcc: string[]; subject: string; text: string; html: string; messageId: string; inReplyTo: string | null; references: string[];
  attachments: Array<{ name: string; type: string; size: number; inline: boolean; contentId: string | null }>;
}
interface FakeState {
  boxes: Map<string, FakeMsg[]>; own: Map<string, OwnFolder[]>; writes: Write[]; reads: { lists: number; opens: number; folders: number; attachments: number; changes: number }; down: boolean; slowMs: number;
  /** Compose: the calls asked of the fake (the browser test proves HOW OFTEN), the mail it sent, and the failure switches. */
  compose: { calls: Array<{ address: string; op: string }>; outbox: SentRecord[]; sendDown: boolean; saveDown: boolean; sendDelayMs: number };
}
const fresh = (): FakeState => ({
  boxes: new Map([['sara@e2e.test', saraMessages()], ['omar@e2e.test', omarMessages()], ['rfq@e2e.test', commonMessages()]]), own: new Map(), writes: [], reads: { lists: 0, opens: 0, folders: 0, attachments: 0, changes: 0 }, down: false, slowMs: 0,
  compose: { calls: [], outbox: [], sendDown: false, saveDown: false, sendDelayMs: 0 },
});
let state = fresh();
let arrivals = 0;
let folderSeq = 0;
export const resetFakeInbox = (): void => { state = fresh(); };

const addrOfCache = new Map<string, string>();
/** The mailbox's address, from the company's own row (the one thing taken from the database; no mail is). */
async function addressOf(db: Db, mailboxId: string): Promise<string> {
  const hit = addrOfCache.get(mailboxId);
  if (hit) return hit;
  const t = (await db.query(`SELECT tenant_id FROM mailbox_registry WHERE mailbox_id = $1`, [mailboxId])).rows[0]?.tenant_id as string | undefined;
  if (!t) throw new InboxNotFound('no such mailbox');
  const address = await withTenant(db, t, async (tx) => (await tx.query(`SELECT lower(address) AS a FROM mailbox WHERE id = $1`, [mailboxId])).rows[0]?.a as string | undefined);
  if (!address) throw new InboxNotFound('no such mailbox');
  addrOfCache.set(mailboxId, address);
  return address;
}

const summary = (m: FakeMsg) => ({ id: m.id, threadId: m.threadId, folderId: m.folder, subject: m.subject, from: m.from, preview: m.text.replace(/\s+/g, ' ').slice(0, 160), receivedAt: m.at, hasAttachments: m.attachments.some((x) => !x.inline), read: m.read, flagged: m.flagged, size: m.text.length + m.attachments.reduce((n, x) => n + x.bytes.length, 0), ...(m.webLink ? { webLink: m.webLink } : {}) });
function full(m: FakeMsg, showImages: boolean): InboxMessage {
  const san = m.html !== undefined ? sanitizeInboxHtml(m.html, { showImages }) : null;
  return {
    ...summary(m), to: m.to, cc: m.cc, messageIdHeader: `<${m.id}@e2e.test>`, html: san ? san.html : null, text: m.text,
    ...(m.inReplyTo ? { inReplyTo: m.inReplyTo } : {}), ...(m.references ? { references: m.references } : {}), remoteImagesBlocked: san ? san.remoteBlocked : 0, imagesShown: showImages && !!san,
    attachments: m.attachments.map((x) => ({ id: x.id, name: x.name, type: x.type, size: x.bytes.length, inline: !!x.inline })),
  };
}

class FakePort implements MailReadPort {
  readonly provider = 'imap' as const;
  constructor(private readonly address: string) {}
  private msgs = () => state.boxes.get(this.address) ?? [];
  private async gate() { if (state.down) throw new MailUnavailable('the fake provider is switched off'); if (state.slowMs) await new Promise((r) => setTimeout(r, state.slowMs)); }
  async folders(): Promise<InboxFolder[]> {
    await this.gate(); state.reads.folders++;
    const count = (id: string) => { const inF = this.msgs().filter((m) => m.folder === id); return { unread: inF.filter((m) => !m.read).length, total: inF.length }; };
    const own = state.own.get(this.address) ?? [];
    const path = (f: OwnFolder): string => { const p = f.parentId ? own.find((x) => x.id === f.parentId) : null; return p ? `${path(p)} / ${f.name}` : f.name; };
    return [
      ...FOLDERS.map((f) => ({ ...f, ...count(f.id), parentId: null, custom: false })),
      ...own.map((f) => ({ id: f.id, name: path(f), kind: 'other' as const, ...count(f.id), parentId: f.parentId, custom: true })),
    ];
  }
  /** Every filter, order and search field, done here in full (a real provider may only order the page: see the ports). */
  async list(folderId: string, o: ListOptions = {}): Promise<InboxPage> {
    await this.gate(); state.reads.lists++;
    const q = o.q?.toLowerCase().trim();
    const s = o.search ?? {};
    const has = (hay: string, v?: string) => !v?.trim() || hay.toLowerCase().includes(v.trim().toLowerCase());
    const day = (at: string) => at.slice(0, 10);
    const me = (o.me ?? this.address).toLowerCase();
    const all = this.msgs().filter((m) => (o.scope === 'all' || m.folder === folderId)
      && (!q || `${m.subject} ${m.from.name ?? ''} ${m.from.address} ${m.text}`.toLowerCase().includes(q))
      && (o.filter !== 'unread' || !m.read) && (o.filter !== 'flagged' || m.flagged) && (o.filter !== 'to_me' || m.to.some((t) => t.address.toLowerCase() === me))
      && ((o.filter !== 'has_files' && !s.hasFiles) || m.attachments.some((x) => !x.inline))
      && has(`${m.from.name ?? ''} ${m.from.address}`, s.from) && has(m.to.map((t) => `${t.name ?? ''} ${t.address}`).join(' '), s.to) && has(m.subject, s.subject)
      && (!s.after || day(m.at) >= s.after) && (!s.before || day(m.at) <= s.before));
    const sorted = sortPage(all.sort((x, y) => y.at.localeCompare(x.at)).map(summary), o.sort ?? 'date', o.dir ?? 'desc');
    const start = Number(o.cursor ?? 0) || 0, size = o.limit ?? 25;
    return { items: sorted.slice(start, start + size), nextCursor: start + size < sorted.length ? String(start + size) : null, sortedBy: 'server', scope: o.scope === 'all' ? 'all' : 'folder' };
  }
  async message(id: string, o: { showImages?: boolean } = {}): Promise<InboxMessage> {
    await this.gate(); state.reads.opens++;
    const m = this.msgs().find((x) => x.id === id);
    if (!m) throw new InboxNotFound('gone');
    return full(m, !!o.showImages);
  }
  async conversation(threadId: string, o: { showImages?: boolean } = {}): Promise<InboxConversation> {
    await this.gate(); state.reads.opens++;
    const ms = this.msgs().filter((m) => m.threadId === threadId).sort((x, y) => x.at.localeCompare(y.at));
    if (!ms.length) throw new InboxNotFound('gone');
    return { id: threadId, messages: ms.map((m) => full(m, !!o.showImages)), truncated: false };
  }
  async findByMessageId(header: string): Promise<string | null> {
    await this.gate();
    return this.msgs().find((m) => `<${m.id}@e2e.test>` === header)?.id ?? null;
  }
  /** The fake's "what changed": the token is the ids seen, so a mail added since shows as new. Never changes a mail. */
  async changes(folderId: string, token: string | null): Promise<InboxChanges> {
    await this.gate(); state.reads.changes++;
    const inF = this.msgs().filter((m) => m.folder === folderId).sort((x, y) => y.at.localeCompare(x.at));
    let seen: string[] | null = null;
    try { seen = token ? (JSON.parse(Buffer.from(token, 'base64url').toString('utf8')) as string[]) : null; } catch { seen = null; }
    const fresh = seen ? inF.filter((m) => !seen!.includes(m.id)) : [];
    return { token: Buffer.from(JSON.stringify(inF.map((m) => m.id)), 'utf8').toString('base64url'), newCount: fresh.length, newest: fresh.slice(0, 25).map((m) => m.id), unread: inF.filter((m) => !m.read).length };
  }
  async attachment(messageId: string, attachmentId: string): Promise<InboxAttachmentBytes> {
    await this.gate(); state.reads.attachments++;
    const at = this.msgs().find((x) => x.id === messageId)?.attachments.find((x) => x.id === attachmentId);
    if (!at) throw new InboxNotFound('gone');
    return { name: at.name, type: at.type, bytes: new Uint8Array(at.bytes) };
  }
}

/** The seams the inbox controller takes (Deps.inbox): the fake port, and the person's explicit changes applied to the fake's memory (and recorded). */
export function fakeInboxDeps(): InboxDeps {
  return {
    withPort: (async (db: Db, mailboxId: string, _o: unknown, f: (p: MailReadPort, mb: never) => Promise<unknown>) => f(new FakePort(await addressOf(db, mailboxId)), {} as never)) as unknown as InboxDeps['withPort'],
    manage: async (db: Db, mailboxId: string, messageId: string, op: ManageOp): Promise<ManageResult> => {
      if (state.down) throw new MailUnavailable('the fake provider is switched off');
      const address = await addressOf(db, mailboxId);
      const m = state.boxes.get(address)?.find((x) => x.id === messageId);
      if (!m) throw new InboxNotFound('gone');
      const name = op.kind === 'read' ? (op.read ? 'read' : 'unread') : op.kind === 'flag' ? (op.flagged ? 'flag' : 'unflag') : op.kind === 'move' ? `move:${op.folderId}` : op.kind;
      let out: ManageResult = {};
      if (op.kind === 'read') m.read = op.read;
      else if (op.kind === 'flag') m.flagged = op.flagged;
      else {
        const to = op.kind === 'archive' ? 'archive' : op.kind === 'delete' ? 'deleted' : op.folderId;
        if (op.kind === 'delete' && m.folder === 'deleted') throw new InboxUnsupported('This mail is already in Deleted Items.', 'in_trash');
        if (op.kind === 'move' && !FOLDERS.some((f) => f.id === to) && !(state.own.get(address) ?? []).some((f) => f.id === to)) throw new InboxNotFound('no such folder');
        out = { from: m.folder, to, id: m.id };
        m.folder = to;   // moving never changes the read state
      }
      state.writes.push({ address, id: messageId, op: name });
      return out;
    },
    manageFolder: async (db: Db, mailboxId: string, op: FolderOp): Promise<InboxFolder | null> => {
      if (state.down) throw new MailUnavailable('the fake provider is switched off');
      const address = await addressOf(db, mailboxId);
      const own = state.own.get(address) ?? [];
      state.own.set(address, own);
      const clash = (name: string, parentId: string | null, not?: string) => own.some((f) => f.id !== not && f.parentId === parentId && f.name.toLowerCase() === name.toLowerCase());
      if (op.kind === 'create') {
        const parentId = op.parentId ?? null;
        if (parentId && !own.some((f) => f.id === parentId)) throw new InboxNotFound('no such folder');
        if (clash(op.name, parentId)) throw new InboxUnsupported('A folder of that name is already there.', 'folder_exists');
        const f = { id: `f-${++folderSeq}`, name: op.name, parentId };
        own.push(f);
        state.writes.push({ address, id: f.id, op: 'folder_create' });
        return { id: f.id, name: f.name, kind: 'other', unread: 0, total: 0, parentId, custom: true };
      }
      if (FOLDERS.some((f) => f.id === op.folderId)) throw new InboxUnsupported('This is one of your mailbox\'s own folders.', 'default_folder');
      const f = own.find((x) => x.id === op.folderId);
      if (!f) throw new InboxNotFound('no such folder');
      if (op.kind === 'rename') {
        if (clash(op.name, f.parentId, f.id)) throw new InboxUnsupported('A folder of that name is already there.', 'folder_exists');
        f.name = op.name;
        state.writes.push({ address, id: f.id, op: 'folder_rename' });
        return { id: f.id, name: f.name, kind: 'other', unread: 0, total: 0, parentId: f.parentId, custom: true };
      }
      // like Outlook: the folder (and what is inside it) goes to Deleted Items; its mail is not lost
      const gone = new Set<string>([f.id]);
      for (let grew = true; grew;) { grew = false; for (const x of own) if (x.parentId && gone.has(x.parentId) && !gone.has(x.id)) { gone.add(x.id); grew = true; } }
      for (const m of state.boxes.get(address) ?? []) if (gone.has(m.folder)) m.folder = 'deleted';
      state.own.set(address, own.filter((x) => !gone.has(x.id)));
      state.writes.push({ address, id: f.id, op: 'folder_delete' });
      return null;
    },
  };
}

// ───────────────────────── composing: drafts, files, Send (step 3c part 3) ─────────────────────────
// The fake provider's Drafts folder is the same memory as its other folders: a draft is a message with `folder: 'drafts'`, so the Drafts list shows it live. Like Gmail and IMAP every save REPLACES the message
// (a new id), and Send CONSUMES the draft (a second send finds none: ComposeGone). A sent mail is recorded once in `state.compose.outbox` and a copy appears in Sent.

let draftSeq = 0;
const tenantCache = new Map<string, string>();
async function tenantOf(db: Db, mailboxId: string): Promise<string> {
  const hit = tenantCache.get(mailboxId);
  if (hit) return hit;
  const t = (await db.query(`SELECT tenant_id FROM mailbox_registry WHERE mailbox_id = $1`, [mailboxId])).rows[0]?.tenant_id as string | undefined;
  if (!t) throw new InboxNotFound('no such mailbox');
  tenantCache.set(mailboxId, t);
  return t;
}
const lowerAddr = (x: string) => x.trim().toLowerCase();

class FakeCompose implements ComposePort {
  readonly provider = 'imap' as const;
  constructor(readonly mailboxId: string, readonly address: string, private readonly userId: string, private readonly footer: FooterContext) {}
  private box = (): FakeMsg[] => { let b = state.boxes.get(this.address); if (!b) { b = []; state.boxes.set(this.address, b); } return b; };
  private note(op: string) { state.compose.calls.push({ address: this.address, op }); }
  private async gate(write = true) {
    if (state.down) throw new MailUnavailable('the fake provider is switched off');
    if (write && state.compose.saveDown) throw new MailUnavailable('the fake provider cannot save drafts now');
    if (state.slowMs) await new Promise((r) => setTimeout(r, state.slowMs));
  }
  private find(id: string): FakeMsg & { draft: DraftExtra } {
    const m = this.box().find((x) => x.id === id && x.folder === 'drafts' && x.draft);
    if (!m) throw new ComposeGone('no such draft');
    return m as FakeMsg & { draft: DraftExtra };
  }
  private view(m: FakeMsg & { draft: DraftExtra }): ComposeDraft {
    const d = m.draft;
    return {
      id: m.id, mailboxId: this.mailboxId, from: this.address, to: m.to.map((x) => x.address), cc: m.cc.map((x) => x.address), bcc: d.bcc, subject: m.subject, html: m.html ?? '', text: m.text,
      attachments: d.files.map((f, i) => ({ id: `a${i}`, name: f.name, type: f.type, size: f.bytes.length, inline: f.inline })),
      attachmentBytes: d.files.filter((f) => !(f.inline && f.contentId)).reduce((n, f) => n + f.bytes.length, 0),
      inReplyTo: d.inReplyTo, references: d.references, threadId: d.threadId, messageIdHeader: d.messageId,
    };
  }
  /** Writes (or replaces) the draft message: the new id is the answer (a save replaces the message, as on Gmail and IMAP). */
  private write(oldId: string | null, c: { to: string[]; cc: string[]; bcc: string[]; subject: string; html: string; text: string; inReplyTo: string | null; references: string[]; messageId: string; threadId: string | null; files: DraftFile[] }): FakeMsg & { draft: DraftExtra } {
    const box = this.box();
    if (oldId) { const i = box.findIndex((x) => x.id === oldId); if (i >= 0) box.splice(i, 1); }
    const id = `d-${++draftSeq}`;
    const m: FakeMsg & { draft: DraftExtra } = {
      id, threadId: `t-draft-${id}`, folder: 'drafts', subject: c.subject, from: a(null, this.address), to: c.to.map((x) => a(null, x)), cc: c.cc.map((x) => a(null, x)), at: new Date().toISOString(), html: c.html, text: c.text, read: true, flagged: false,
      attachments: c.files.map((f, i) => ({ id: `a${i}`, name: f.name, type: f.type, bytes: Buffer.from(f.bytes), inline: f.inline && !!f.contentId })),
      draft: { bcc: c.bcc, inReplyTo: c.inReplyTo, references: c.references, messageId: c.messageId, threadId: c.threadId, files: c.files },
    };
    box.push(m);
    return m;
  }
  private kindOf(x: StartArgs): FooterDraftKind { return x.kind === 'new' ? 'plain.new' : x.kind === 'reply' ? 'plain.reply' : x.kind === 'replyAll' ? 'plain.replyAll' : 'plain.forward'; }
  private room(files: DraftFile[], add: { bytes: Uint8Array }) {
    if (add.bytes.length > COMPOSE_LIMIT.fileBytes) throw new ComposeInvalid('too_big', 'That file is larger than 20 MB.');
    const have = files.filter((f) => !(f.inline && f.contentId)).reduce((n, f) => n + f.bytes.length, 0);
    if (have + add.bytes.length > COMPOSE_LIMIT.totalBytes) throw new ComposeInvalid('too_big', 'The files together would be larger than 25 MB.');
    if (files.length >= 20) throw new ComposeInvalid('too_many', 'Too many files.');
  }

  async start(x: StartArgs): Promise<ComposeDraft> {
    await this.gate(); this.note(`start:${x.kind}`);
    const msgId = `<fake-${++draftSeq}@e2e.test>`;
    if (x.kind === 'new') {
      const parts = await applyFooter('plain.new', this.userId, { text: x.initial?.text ?? '', html: x.initial?.html ?? '', inline: [] }, this.footer);
      return this.view(this.write(null, { to: [], cc: [], bcc: [], subject: '', html: parts.html, text: parts.text, inReplyTo: null, references: [], messageId: msgId, threadId: null,
        files: parts.inline.map((i) => ({ name: i.name, type: i.type, bytes: i.bytes, inline: true, contentId: i.contentId })) }));
    }
    const first = firstDraft(x, this.address);
    const parts = await applyFooter(this.kindOf(x), this.userId, { text: first.text, html: first.html, inline: [] }, this.footer);
    const files: DraftFile[] = [];
    if (x.kind === 'forward') {
      for (const att of x.source.message.attachments.filter((y) => !y.inline)) {
        const got = await x.source.fetchAttachment(att.id);
        this.room(files, got);
        files.push({ name: got.name, type: got.type, bytes: got.bytes, inline: false, contentId: null });
      }
    }
    for (const i of parts.inline) files.push({ name: i.name, type: i.type, bytes: i.bytes, inline: true, contentId: i.contentId });
    return this.view(this.write(null, { to: first.to, cc: first.cc, bcc: [], subject: first.subject, html: parts.html, text: parts.text, inReplyTo: first.inReplyTo, references: first.references, messageId: msgId,
      threadId: x.source.sameMailbox ? x.source.message.threadId : null, files }));
  }
  async get(id: string): Promise<ComposeDraft> { await this.gate(false); return this.view(this.find(id)); }
  async save(id: string, patch: DraftPatch): Promise<ComposeDraft> {
    await this.gate(); this.note('save');
    const m = this.find(id);
    const p = checkPatch(patch);
    return this.view(this.write(id, {
      to: p.to ?? m.to.map((x) => x.address), cc: p.cc ?? m.cc.map((x) => x.address), bcc: p.bcc ?? m.draft.bcc, subject: p.subject ?? m.subject, html: p.body?.html ?? m.html ?? '', text: p.body?.text ?? m.text,
      inReplyTo: m.draft.inReplyTo, references: m.draft.references, messageId: m.draft.messageId, threadId: m.draft.threadId, files: m.draft.files,
    }));
  }
  async addAttachment(id: string, f: { name: string; type: string; bytes: Uint8Array }): Promise<ComposeDraft> {
    await this.gate(); this.note('attach');
    const m = this.find(id);
    this.room(m.draft.files, f);
    return this.view(this.write(id, { to: m.to.map((x) => x.address), cc: m.cc.map((x) => x.address), subject: m.subject, html: m.html ?? '', text: m.text, ...m.draft, files: [...m.draft.files, { name: f.name, type: f.type, bytes: f.bytes, inline: false, contentId: null }] }));
  }
  async removeAttachment(id: string, aid: string): Promise<ComposeDraft> {
    await this.gate(); this.note('detach');
    const m = this.find(id);
    const i = /^a(\d{1,3})$/.test(aid) ? Number(aid.slice(1)) : -1;
    if (!m.draft.files[i]) throw new ComposeGone('no such file');
    return this.view(this.write(id, { to: m.to.map((x) => x.address), cc: m.cc.map((x) => x.address), subject: m.subject, html: m.html ?? '', text: m.text, ...m.draft, files: m.draft.files.filter((_f, k) => k !== i) }));
  }
  async remove(id: string): Promise<void> {
    await this.gate(); this.note('discard');
    this.find(id);
    const box = this.box();
    box.splice(box.findIndex((x) => x.id === id), 1);
  }
  /** Hands the draft to the "provider": recorded once in the outbox, the draft consumed (a second call: ComposeGone), a copy in Sent. Called only by the Send route, after a person's click. */
  async sendDraft(id: string): Promise<void> {
    await this.gate(false);
    if (state.compose.sendDown) throw new MailUnavailable('the fake provider cannot send now');
    if (state.compose.sendDelayMs) await new Promise((r) => setTimeout(r, state.compose.sendDelayMs));
    const m = this.find(id);   // no await between this and the removal below: exactly once
    const to = m.to.map((x) => lowerAddr(x.address)), cc = m.cc.map((x) => lowerAddr(x.address)), bcc = m.draft.bcc;
    if (!to.length && !cc.length && !bcc.length) throw new ComposeInvalid('no_recipient', 'Add an address to send this to.');
    const box = this.box();
    box.splice(box.findIndex((x) => x.id === id), 1);
    this.note('send');
    const rec: SentRecord = {
      id: `sent-${state.compose.outbox.length + 1}`, at: new Date().toISOString(), from: this.address, to, cc, bcc, subject: m.subject, text: m.text, html: m.html ?? '', messageId: m.draft.messageId, inReplyTo: m.draft.inReplyTo, references: m.draft.references,
      attachments: m.draft.files.map((f) => ({ name: f.name, type: f.type, size: f.bytes.length, inline: f.inline, contentId: f.contentId })),
    };
    state.compose.outbox.push(rec);
    box.push({ id: rec.id, threadId: m.draft.threadId ?? `t-${rec.id}`, folder: 'sent', subject: m.subject, from: a(null, this.address), to: m.to, cc: m.cc, at: rec.at, html: m.html, text: m.text, read: true, flagged: false, attachments: m.attachments });
  }
}

/** The seam the compose routes take (Deps.compose): the fake port for a mailbox of the fake provider. The footer is read from the database as in production; the logo from the object store. */
export function fakeComposeDeps(): ComposeDeps {
  return {
    withPort: (async (db: Db, mailboxId: string, userId: string, o: { footerObjects?: FooterContext['objects'] }, f: (p: ComposePort, mb: unknown, read: unknown) => Promise<unknown>) => {
      const tenant = await tenantOf(db, mailboxId);
      const address = await addressOf(db, mailboxId);
      const ctx: FooterContext = { run: (fn) => withTenant(db, tenant, fn), objects: o.footerObjects ?? null };
      return f(new FakeCompose(mailboxId, address, userId, ctx), { id: mailboxId, address, provider: 'imap', sendAllowed: true, sendPaused: false }, new FakePort(address));
    }) as unknown as ComposeDeps['withPort'],
  };
}

/** What the fake holds and what was asked of it, for the browser tests. Registered ONLY when E2E_FAKE_MAIL=1 and NODE_ENV is not production (app.module.ts); 404 otherwise as well. */
@Controller('__e2e/inbox')
export class E2eInboxController {
  @Public() @Get('state') get() {
    if (!fakeInboxEnabled()) throw notFound();
    const boxes: Record<string, { unread: number; messages: Array<{ id: string; subject: string; folder: string; read: boolean; flagged: boolean }> }> = {};
    for (const [address, ms] of state.boxes) boxes[address] = { unread: ms.filter((m) => m.folder === 'inbox' && !m.read).length, messages: ms.map((m) => ({ id: m.id, subject: m.subject, folder: m.folder, read: m.read, flagged: m.flagged })) };
    return { boxes, folders: Object.fromEntries(state.own), writes: state.writes, reads: state.reads, down: state.down };
  }
  @Public() @Post('reset') @HttpCode(200) reset() { if (!fakeInboxEnabled()) throw notFound(); resetFakeInbox(); return { ok: true }; }
  /**
   * A mail ARRIVES in a mailbox of the fake provider (as if it had been delivered): newest of all, unread, in the inbox. The browser test uses it for "new mail appears within a poll".
   * Optional: `read` (default false), `at` (ISO), `webLink`, `to` and `cc` (more people on the mail). Returns its id. Changes nothing else.
   */
  @Public() @Post('add') @HttpCode(200) add(@Body() b: { address?: string; id?: string; subject?: string; from?: string; fromName?: string; text?: string; read?: boolean; at?: string; webLink?: string; /** More people on To (besides the mailbox) and on Cc: for "reply all". */ to?: string[]; cc?: string[]; inReplyTo?: string; references?: string[]; threadId?: string }) {
    if (!fakeInboxEnabled()) throw notFound();
    const address = b?.address ?? 'sara@e2e.test';
    const box = state.boxes.get(address);
    if (!box) throw notFound();
    const id = b?.id ?? `m-new-${++arrivals}`;
    box.push({ id, threadId: b?.threadId ?? `t-${id}`, ...(b?.inReplyTo ? { inReplyTo: b.inReplyTo } : {}), ...(b?.references ? { references: b.references } : {}), folder: 'inbox', subject: b?.subject ?? 'A new mail', from: a(b?.fromName ?? 'New Sender', b?.from ?? 'new@sender.test'), to: [a(null, address), ...(b?.to ?? []).map((x) => a(null, x))], cc: (b?.cc ?? []).map((x) => a(null, x)), at: b?.at ?? new Date().toISOString(), text: b?.text ?? 'A new mail has arrived.', read: b?.read === true, flagged: false, attachments: [], ...(b?.webLink ? { webLink: b.webLink } : {}) });
    return { id };
  }
  /**
   * Round 5.4 (the speed check, tools/scripts/test/seed-speed.ts): many mails at once, with the folder, state and time each carries (test only; nothing else changes). `pdf` is the bytes of the one small PDF
   * that every mail with `attach: 'pdf'` holds. Returns how many were added.
   */
  @Public() @Post('bulk') @HttpCode(200) bulk(@Body() b: { address?: string; pdf?: string; mails?: Array<{ id: string; threadId?: string; folder?: string; subject: string; from: string; fromName?: string; text: string; read?: boolean; flagged?: boolean; at: string; attach?: 'pdf' }> }) {
    if (!fakeInboxEnabled()) throw notFound();
    const address = b?.address ?? 'sara@e2e.test';
    const box = state.boxes.get(address);
    if (!box) throw notFound();
    const pdf = Buffer.from(b?.pdf ?? '%PDF-1.4\n%%EOF\n');
    for (const m of b?.mails ?? []) {
      box.push({ id: m.id, threadId: m.threadId ?? `t-${m.id}`, folder: m.folder ?? 'inbox', subject: m.subject, from: a(m.fromName ?? null, m.from), to: [a(null, address)], cc: [], at: m.at, text: m.text, read: m.read === true, flagged: m.flagged === true,
        attachments: m.attach === 'pdf' ? [{ id: 'a1', name: 'document.pdf', type: 'application/pdf', bytes: pdf }] : [] });
    }
    return { added: b?.mails?.length ?? 0 };
  }
  @Public() @Post('down') @HttpCode(200) down(@Body() b: { on?: boolean }) { if (!fakeInboxEnabled()) throw notFound(); state.down = b?.on === true; return { down: state.down }; }

  /** The mail the fake provider SENT from drafts (the plain compose path), newest last, and every compose call asked of it. RFQ mail goes through the send door's own outbox (GET /__e2e/outbox). */
  @Public() @Get('outbox') outbox() { if (!fakeInboxEnabled()) throw notFound(); return { mails: state.compose.outbox, calls: state.compose.calls }; }
  /** Failure switches for composing: `send` makes Send fail like a provider that does not answer (the draft stays); `save` makes saving a draft fail; `sendDelayMs` holds a send (a double click happens inside it). */
  @Public() @Post('compose-down') @HttpCode(200) composeDown(@Body() b: { send?: boolean; save?: boolean; sendDelayMs?: number }) {
    if (!fakeInboxEnabled()) throw notFound();
    if (b?.send !== undefined) state.compose.sendDown = b.send === true;
    if (b?.save !== undefined) state.compose.saveDown = b.save === true;
    if (b?.sendDelayMs !== undefined) state.compose.sendDelayMs = Math.max(0, Math.min(5000, Number(b.sendDelayMs) || 0));
    return { send: state.compose.sendDown, save: state.compose.saveDown, sendDelayMs: state.compose.sendDelayMs };
  }
}

/**
 * A FAKE MICROSOFT SIGN-IN for the consent round trip (test only; the same switch). MICROSOFT_AUTH_URL, MICROSOFT_TOKEN_URL and MICROSOFT_API_BASE of the e2e stack point here, so "Allow MARSA to manage this mailbox"
 * runs the REAL start and callback code: start -> this consent page -> the callback records the tier from the scopes the token carries. The page offers three answers: allow all, allow reading only (a company
 * that blocks the write permission) and cancel. Nothing leaves the machine.
 */
@Controller('__e2e/ms')
export class E2eMicrosoftController {
  @Public() @Get('authorize') authorize(@Res() res: Response, @Query() q: Record<string, string>) {
    if (!fakeInboxEnabled()) throw notFound();
    const redirect = q.redirect_uri ?? '';
    const go = (extra: Record<string, string>) => { const u = new URL(redirect); for (const [k, v] of Object.entries({ state: q.state ?? '', ...extra })) u.searchParams.set(k, v); return u.toString(); };
    const code = (scope: string) => Buffer.from(JSON.stringify({ scope, who: q.login_hint ?? '' }), 'utf8').toString('base64url');
    const full = String(q.scope ?? '');
    const readOnly = full.split(' ').filter((x) => !/Mail\.ReadWrite|Mail\.Send/.test(x)).join(' ');
    const esc = (x: string) => x.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
    res.type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Fake Microsoft sign-in</title></head><body><main>
<h1>Fake Microsoft sign-in (test only)</h1>
<p>MARSA Spot asks for: <code data-testid="fake-ms-scopes">${esc(full)}</code></p>
<p><a id="allow" href="${esc(go({ code: code(full) }))}">Accept</a></p>
<p><a id="allow-read-only" href="${esc(go({ code: code(readOnly) }))}">Accept reading only</a></p>
<p><a id="cancel" href="${esc(go({ error: 'access_denied' }))}">Cancel</a></p>
</main></body></html>`);
  }
  @Public() @Post('token') @HttpCode(200) token(@Body() b: { code?: string; scope?: string }) {
    if (!fakeInboxEnabled()) throw notFound();
    let who = '', scope = String(b?.scope ?? '');
    try { const c = JSON.parse(Buffer.from(String(b?.code ?? ''), 'base64url').toString('utf8')) as { scope?: string; who?: string }; who = c.who ?? ''; scope = c.scope ?? scope; } catch { /* a refresh: the scope asked for */ }
    return { access_token: `e2e-token-${who}`, refresh_token: 'e2e-refresh', expires_in: 3600, scope, token_type: 'Bearer' };
  }
  /** The signed-in address: the one the login hint named (the access token carries it). */
  @Public() @Get('v1.0/me') me(@Headers('authorization') auth?: string) {
    if (!fakeInboxEnabled()) throw notFound();
    return { mail: String(auth ?? '').replace(/^Bearer e2e-token-/, '') };
  }
}

/**
 * What a "Make an RFQ from it" fetches again, for the browser tests: a mail of the fake mailbox by its INTAKE id (`<UIDVALIDITY>:<UID>`), built as the real fetch builds it (RFC 822 through the real parser and
 * sender check; the company's own mail server stamped the checks). Any other id is answered as before (apps/api/src/modules/rfqs/fake-mail.ts).
 */
export async function fakeInboxFetch(db: Db, mailboxId: string, providerId: string): Promise<MailItem | null> {
  const m = /^(\d+):(\d+)$/.exec(providerId);
  if (!m) return fakeMailFetch(db, mailboxId, providerId);
  const found = (state.boxes.get(await addressOf(db, mailboxId)) ?? []).find((x) => x.id === imapId(Number(m[2])));
  if (!found) return null;
  const domain = found.from.address.split('@')[1] ?? 'e2e.test';
  const raw = [
    `Authentication-Results: mx.e2e.test; spf=pass smtp.mailfrom=${domain}; dkim=pass header.d=${domain}; dmarc=pass`,
    `From: ${found.from.name ? `"${found.from.name}" ` : ''}<${found.from.address}>`, `To: ${found.to.map((t) => t.address).join(', ')}`, `Subject: ${found.subject}`, `Date: ${new Date(found.at).toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${found.id}@e2e.test>`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', Buffer.from(found.text, 'utf8').toString('base64'),
  ].join('\r\n');
  return buildMailItem({ mailboxId, provider: 'imap', providerId, raw: new Uint8Array(Buffer.from(raw, 'utf8')) });
}
