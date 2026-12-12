import type { MailItem } from '../sync/item.ts';
import {
  InboxNotFound, type GetOptions, type InboxAttachmentBytes, type InboxChanges, type InboxConversation, type InboxFolder, type InboxMessage, type InboxMessageSummary, type InboxPage, type ListOptions, type MailReadPort,
} from './types.ts';

/**
 * THE SAMPLE MAILBOX (round 7.5). A sample company's mailboxes have provider 'sample': this file IS that provider. It holds a handful of made-up mails in the product's own code and answers the
 * same read port every real provider does. It opens no connection, reads no real mail, and has no write: it cannot send, move, flag or delete anything (the read port has no such method, and the
 * manage and compose doors refuse provider 'sample'). Every address ends in `.example`, which can never be a real mailbox. The ids are fixed (`sample-1` ...), so the seeded RFQs can point at them.
 * apps/api/test and packages/mail/test/sample-mail.unit.test.ts keep it true: only made-up names, only reserved example domains.
 */
export const SAMPLE_MAIL_BASE = Date.parse('2026-12-10T08:00:00Z');
const at = (hoursAgo: number) => new Date(SAMPLE_MAIL_BASE - hoursAgo * 3_600_000).toISOString();

interface SampleMail { id: string; thread: string; folder: 'inbox' | 'sent'; subject: string; from: { name: string | null; address: string }; to: Array<{ name: string | null; address: string }>; hours: number; text: string; read: boolean }
const ME = { name: 'Sample Freight (sample)', address: 'desk@sample-freight.example' };
const m = (name: string, address: string) => ({ name, address });

/** The made-up mails. Names and companies are invented; nothing here is a real person, company or address. */
export const SAMPLE_MAILS: readonly SampleMail[] = [
  { id: 'sample-1', thread: 'st-1', folder: 'inbox', subject: 'Enquiry: 2 x 40HC Ningbo to Hamad, ceramic tiles', from: m('Nadia Farouq (sample)', 'nadia@sample-tiles.example'), to: [ME], hours: 5, read: false,
    text: 'Hello,\n\nWe need a price for 2 x 40HC of ceramic tiles from Ningbo to Hamad Port, FOB Ningbo. Cargo is ready in two weeks.\n\nThanks,\nNadia\nSample Tiles Trading (made up)' },
  { id: 'sample-2', thread: 'st-2', folder: 'inbox', subject: 'Rate request: 1 x 20GP Jebel Ali to Doha', from: m('Karim Aziz (sample)', 'karim@sample-foods.example'), to: [ME], hours: 29, read: true,
    text: 'Good morning,\n\nPlease quote 1 x 20GP general cargo (packed food items) from Jebel Ali to Doha, delivery to our warehouse.\n\nKarim\nSample Foods (made up)' },
  { id: 'sample-3', thread: 'st-3', folder: 'inbox', subject: 'Re: Rates Shanghai to Hamad 40HC', from: m('Wei Rates (sample)', 'rates@sample-seaway.example'), to: [ME], hours: 20, read: true,
    text: 'Dear colleague,\n\nOur rate Shanghai to Hamad, 40HC: USD 2,350 all-in to the port, transit 24 days, valid until 31 December 2026. Destination charges are not included.\n\nWei\nSample Seaway Lines (made up)' },
  { id: 'sample-4', thread: 'st-3', folder: 'inbox', subject: 'Re: Rates Shanghai to Hamad 40HC', from: m('Omar Lines (sample)', 'pricing@sample-gulfline.example'), to: [ME], hours: 18, read: false,
    text: 'Hello,\n\nShanghai to Hamad, 1 x 40HC: USD 2,480, transit 22 days, includes destination handling. Valid to 31 December 2026.\n\nOmar\nSample Gulf Line (made up)' },
  { id: 'sample-5', thread: 'st-5', folder: 'inbox', subject: 'Re: Quotation QT-SAMPLE-0004, accepted', from: m('Layla Haddad (sample)', 'layla@sample-furniture.example'), to: [ME], hours: 52, read: true,
    text: 'Hello,\n\nThank you for the quotation. We accept it. Please go ahead and book the 40HC.\n\nLayla\nSample Furniture (made up)' },
  { id: 'sample-6', thread: 'st-6', folder: 'inbox', subject: 'Do you do shipping?', from: m('Sami (sample)', 'sami@sample-unknown.example'), to: [ME], hours: 3, read: false,
    text: 'Hi, do you ship things? We might need something moved soon. Tell me what you need from me.' },
  { id: 'sample-7', thread: 'st-7', folder: 'inbox', subject: 'Port weekly newsletter (sample)', from: m('Sample Port News', 'news@sample-port-news.example'), to: [ME], hours: 70, read: true,
    text: 'This week at the sample port: berth schedule notes. This is a made-up newsletter and is not an enquiry.' },
  { id: 'sample-8', thread: 'st-1', folder: 'sent', subject: 'Re: Enquiry: 2 x 40HC Ningbo to Hamad, ceramic tiles', from: ME, to: [m('Nadia Farouq (sample)', 'nadia@sample-tiles.example')], hours: 4, read: true,
    text: 'Dear Nadia,\n\nThank you. We are asking our partners for rates and will come back to you.\n\n(This is a made-up sent mail in a sample mailbox. Nothing was sent.)' },
];

const addr = (a: { name: string | null; address: string }) => ({ name: a.name, address: a.address });
const summary = (x: SampleMail): InboxMessageSummary => ({
  id: x.id, threadId: x.thread, folderId: x.folder, subject: x.subject, from: addr(x.from), preview: x.text.replace(/\s+/g, ' ').slice(0, 160), receivedAt: at(x.hours), hasAttachments: false, read: x.read, flagged: false, size: x.text.length,
});
const full = (x: SampleMail): InboxMessage => ({
  ...summary(x), to: x.to.map(addr), cc: [], messageIdHeader: `<${x.id}@sample.example>`, inReplyTo: null, references: [], html: null, text: x.text, remoteImagesBlocked: 0, imagesShown: false, attachments: [],
});

/** One sample mail as the RFQ pane's "fetch again" reads it (the shape every provider's fetchOriginal gives). */
export function sampleMailItem(mailboxId: string, providerId: string): MailItem | null {
  const x = SAMPLE_MAILS.find((s) => s.id === providerId);
  if (!x) return null;
  return {
    mailboxId, providerId: x.id, messageId: `<${x.id}@sample.example>`, inReplyTo: null, references: [], threadKey: x.thread, from: { address: x.from.address, name: x.from.name }, replyTo: null,
    to: x.to.map((t) => t.address), cc: [], subject: x.subject, receivedAt: new Date(at(x.hours)), text: x.text, rawHeaders: {}, attachments: [], senderCheck: { verified: true, note: null }, sent: x.folder === 'sent',
  };
}

const FOLDERS = [{ id: 'inbox', name: 'Inbox', kind: 'inbox' as const }, { id: 'sent', name: 'Sent Items', kind: 'sent' as const }];

/** The read port over the made-up mails. Every method is a read of the in-code list; nothing is contacted. */
export class SamplePort implements MailReadPort {
  readonly provider = 'sample' as const;
  async folders(): Promise<InboxFolder[]> {
    return FOLDERS.map((f) => { const inF = SAMPLE_MAILS.filter((x) => x.folder === f.id); return { ...f, unread: inF.filter((x) => !x.read).length, total: inF.length, parentId: null, custom: false }; });
  }
  async list(folderId: string, o: ListOptions = {}): Promise<InboxPage> {
    const q = o.q?.toLowerCase().trim();
    const all = SAMPLE_MAILS.filter((x) => (o.scope === 'all' || x.folder === folderId) && (!q || `${x.subject} ${x.from.name ?? ''} ${x.from.address} ${x.text}`.toLowerCase().includes(q)) && (o.filter !== 'unread' || !x.read))
      .sort((a, b) => a.hours - b.hours).map(summary);
    const start = Number(o.cursor ?? 0) || 0, size = o.limit ?? 25;
    return { items: all.slice(start, start + size), nextCursor: start + size < all.length ? String(start + size) : null, sortedBy: 'server', scope: o.scope === 'all' ? 'all' : 'folder' };
  }
  async message(id: string, _o: GetOptions = {}): Promise<InboxMessage> {
    const x = SAMPLE_MAILS.find((s) => s.id === id);
    if (!x) throw new InboxNotFound('gone');
    return full(x);
  }
  async conversation(threadId: string, _o: GetOptions = {}): Promise<InboxConversation> {
    const ms = SAMPLE_MAILS.filter((s) => s.thread === threadId).sort((a, b) => b.hours - a.hours);
    if (!ms.length) throw new InboxNotFound('gone');
    return { id: threadId, messages: ms.map(full), truncated: false };
  }
  async attachment(_messageId: string, _attachmentId: string): Promise<InboxAttachmentBytes> { throw new InboxNotFound('gone'); }
  async findByMessageId(header: string): Promise<string | null> { return SAMPLE_MAILS.find((s) => `<${s.id}@sample.example>` === header)?.id ?? null; }
  async changes(folderId: string, token: string | null): Promise<InboxChanges> {
    const inF = SAMPLE_MAILS.filter((s) => s.folder === folderId);
    return { token: token ?? 'sample', newCount: 0, newest: [], unread: inF.filter((s) => !s.read).length };
  }
}
