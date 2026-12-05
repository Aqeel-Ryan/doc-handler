import { Controller, Get, HttpCode, Post, Body } from '@nestjs/common';
import { withTenant, type Db } from '@spot/db';
import {
  InboxNotFound, MailUnavailable, sanitizeInboxHtml,
  type InboxAttachmentBytes, type InboxChanges, type InboxConversation, type InboxFolder, type InboxMessage, type InboxPage, type MailReadPort, type ManageOp,
} from '@spot/mail/inbox';
import { buildMailItem, type MailItem } from '@spot/mail';
import { Public } from '../../common/auth.guard.ts';
import { notFound } from '../../common/errors.ts';
import type { InboxDeps } from '../../common/deps.ts';
import { fakeMailFetch } from '../rfqs/fake-mail.ts';
import { scannedPdf, textPdf } from './fake-pdf.ts';

/**
 * THE FAKE MAIL PROVIDER FOR THE BROWSER TESTS (test only). With E2E_FAKE_MAIL=1 (and NODE_ENV not production) the inbox routes read a seeded mailbox held in this process's memory
 * instead of Microsoft, Gmail or an IMAP server: nothing is contacted, nothing is stored in the database. It behaves like a provider: reading never changes a mail's state; only the
 * explicit changes (read, unread, flag, unflag, archive) do, and each is recorded so a spec can prove WHAT was called and HOW OFTEN (GET /__e2e/inbox/state).
 * Nothing sets the switch but e2e/run.ts; the controller below is registered only by it (app.module.ts) and answers 404 otherwise as well.
 */
export const fakeInboxEnabled = (env: NodeJS.ProcessEnv = process.env): boolean => env.E2E_FAKE_MAIL === '1' && env.NODE_ENV !== 'production';

interface FakeAttachment { id: string; name: string; type: string; bytes: Buffer; inline?: boolean }
interface FakeMsg {
  id: string; threadId: string; folder: string; subject: string; from: { name: string | null; address: string }; to: Array<{ name: string | null; address: string }>; cc: Array<{ name: string | null; address: string }>;
  at: string; html?: string; text: string; read: boolean; flagged: boolean; attachments: FakeAttachment[];
  /** Microsoft 365 only (Graph's webLink): present on the mails that stand for a Microsoft mailbox's mail. */
  webLink?: string;
}
const FOLDERS: Array<{ id: string; name: string; kind: InboxFolder['kind'] }> = [
  { id: 'inbox', name: 'Inbox', kind: 'inbox' }, { id: 'sent', name: 'Sent Items', kind: 'sent' }, { id: 'drafts', name: 'Drafts', kind: 'drafts' },
  { id: 'archive', name: 'Archive', kind: 'archive' }, { id: 'junk', name: 'Junk Email', kind: 'junk' },
];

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
interface FakeState { boxes: Map<string, FakeMsg[]>; writes: Write[]; reads: { lists: number; opens: number; folders: number; attachments: number; changes: number }; down: boolean; slowMs: number }
const fresh = (): FakeState => ({ boxes: new Map([['sara@e2e.test', saraMessages()], ['omar@e2e.test', omarMessages()], ['rfq@e2e.test', commonMessages()]]), writes: [], reads: { lists: 0, opens: 0, folders: 0, attachments: 0, changes: 0 }, down: false, slowMs: 0 });
let state = fresh();
let arrivals = 0;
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

const summary = (m: FakeMsg) => ({ id: m.id, threadId: m.threadId, folderId: m.folder, subject: m.subject, from: m.from, preview: m.text.replace(/\s+/g, ' ').slice(0, 160), receivedAt: m.at, hasAttachments: m.attachments.some((x) => !x.inline), read: m.read, flagged: m.flagged, ...(m.webLink ? { webLink: m.webLink } : {}) });
function full(m: FakeMsg, showImages: boolean): InboxMessage {
  const san = m.html !== undefined ? sanitizeInboxHtml(m.html, { showImages }) : null;
  return {
    ...summary(m), to: m.to, cc: m.cc, messageIdHeader: `<${m.id}@e2e.test>`, html: san ? san.html : null, text: m.text,
    remoteImagesBlocked: san ? san.remoteBlocked : 0, imagesShown: showImages && !!san,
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
    return FOLDERS.map((f) => { const inF = this.msgs().filter((m) => m.folder === f.id); return { ...f, unread: inF.filter((m) => !m.read).length, total: inF.length }; });
  }
  async list(folderId: string, o: { cursor?: string | null; limit?: number; q?: string | null } = {}): Promise<InboxPage> {
    await this.gate(); state.reads.lists++;
    const q = o.q?.toLowerCase().trim();
    const all = this.msgs().filter((m) => m.folder === folderId && (!q || `${m.subject} ${m.from.name ?? ''} ${m.from.address} ${m.text}`.toLowerCase().includes(q))).sort((x, y) => y.at.localeCompare(x.at));
    const start = Number(o.cursor ?? 0) || 0, size = o.limit ?? 25;
    return { items: all.slice(start, start + size).map(summary), nextCursor: start + size < all.length ? String(start + size) : null };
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
    manage: async (db: Db, mailboxId: string, messageId: string, op: ManageOp) => {
      if (state.down) throw new MailUnavailable('the fake provider is switched off');
      const address = await addressOf(db, mailboxId);
      const m = state.boxes.get(address)?.find((x) => x.id === messageId);
      if (!m) throw new InboxNotFound('gone');
      if (op.kind === 'read') m.read = op.read; else if (op.kind === 'flag') m.flagged = op.flagged; else m.folder = 'archive';
      state.writes.push({ address, id: messageId, op: op.kind === 'read' ? (op.read ? 'read' : 'unread') : op.kind === 'flag' ? (op.flagged ? 'flag' : 'unflag') : 'archive' });
    },
  };
}

/** What the fake holds and what was asked of it, for the browser tests. Registered ONLY when E2E_FAKE_MAIL=1 and NODE_ENV is not production (app.module.ts); 404 otherwise as well. */
@Controller('__e2e/inbox')
export class E2eInboxController {
  @Public() @Get('state') get() {
    if (!fakeInboxEnabled()) throw notFound();
    const boxes: Record<string, { unread: number; messages: Array<{ id: string; subject: string; folder: string; read: boolean; flagged: boolean }> }> = {};
    for (const [address, ms] of state.boxes) boxes[address] = { unread: ms.filter((m) => m.folder === 'inbox' && !m.read).length, messages: ms.map((m) => ({ id: m.id, subject: m.subject, folder: m.folder, read: m.read, flagged: m.flagged })) };
    return { boxes, writes: state.writes, reads: state.reads, down: state.down };
  }
  @Public() @Post('reset') @HttpCode(200) reset() { if (!fakeInboxEnabled()) throw notFound(); resetFakeInbox(); return { ok: true }; }
  /**
   * A mail ARRIVES in a mailbox of the fake provider (as if it had been delivered): newest of all, unread, in the inbox. The browser test uses it for "new mail appears within a poll".
   * Optional: `read` (default false), `at` (ISO), `webLink`. Returns its id. Changes nothing else.
   */
  @Public() @Post('add') @HttpCode(200) add(@Body() b: { address?: string; id?: string; subject?: string; from?: string; fromName?: string; text?: string; read?: boolean; at?: string; webLink?: string }) {
    if (!fakeInboxEnabled()) throw notFound();
    const address = b?.address ?? 'sara@e2e.test';
    const box = state.boxes.get(address);
    if (!box) throw notFound();
    const id = b?.id ?? `m-new-${++arrivals}`;
    box.push({ id, threadId: `t-${id}`, folder: 'inbox', subject: b?.subject ?? 'A new mail', from: a(b?.fromName ?? 'New Sender', b?.from ?? 'new@sender.test'), to: [a(null, address)], cc: [], at: b?.at ?? new Date().toISOString(), text: b?.text ?? 'A new mail has arrived.', read: b?.read === true, flagged: false, attachments: [], ...(b?.webLink ? { webLink: b.webLink } : {}) });
    return { id };
  }
  @Public() @Post('down') @HttpCode(200) down(@Body() b: { on?: boolean }) { if (!fakeInboxEnabled()) throw notFound(); state.down = b?.on === true; return { down: state.down }; }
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
