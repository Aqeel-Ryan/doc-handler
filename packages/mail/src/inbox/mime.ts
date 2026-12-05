import PostalMime from 'postal-mime';
import { htmlToText } from '../html.ts';
import { MAX_MAIL_ATTACHMENTS, MAX_MAIL_PARTS } from '../parse.ts';
import { sanitizeInboxHtml } from './sanitize.ts';
import { InboxTooLarge, LIMITS, type GetOptions, type InboxAddress, type InboxAttachmentBytes, type InboxAttachmentInfo, type InboxMessage, type InboxMessageSummary } from './types.ts';

/** A mail's MIME, read for the inbox: bodies, addresses with their names, attachments with bytes. In memory only. */
export interface ParsedForInbox {
  subject: string;
  from: InboxAddress | null;
  to: InboxAddress[];
  cc: InboxAddress[];
  date: Date | null;
  messageId: string | null;
  inReplyTo: string | null;
  references: string[];
  html: string | null;
  text: string;
  attachments: Array<{ name: string; type: string; bytes: Uint8Array; inline: boolean; contentId: string | null }>;
}

const ids = (v: string | null | undefined) => (v ? [...v.matchAll(/<[^<>\s]+>/g)].map((m) => m[0]) : []);
const OK_ADDRESS = /^[^@\s<>"]+@[^@\s<>"]+$/;

function people(list: Array<{ name?: string; address?: string; group?: unknown[] }> | undefined): InboxAddress[] {
  const out: InboxAddress[] = [];
  const add = (a: { name?: string; address?: string }) => {
    const address = (a.address ?? '').trim().toLowerCase();
    if (OK_ADDRESS.test(address)) out.push({ name: a.name?.trim() || null, address });
  };
  for (const a of list ?? []) {
    if (Array.isArray(a.group)) for (const g of a.group as Array<{ name?: string; address?: string }>) add(g); else add(a);
  }
  return out;
}

export async function parseForInbox(raw: Uint8Array): Promise<ParsedForInbox> {
  if (raw.byteLength > LIMITS.messageBytes) throw new InboxTooLarge('mail too large');
  const m = await PostalMime.parse(raw, { attachmentEncoding: 'arraybuffer', maxPartCount: MAX_MAIL_PARTS, maxNestingDepth: 12 });
  if (m.attachments.length > MAX_MAIL_ATTACHMENTS) throw new InboxTooLarge('mail has too many attachments');
  const html = m.html ? m.html.slice(0, LIMITS.htmlChars) : null;
  return {
    subject: m.subject ?? '',
    from: people(m.from ? [m.from] : [])[0] ?? null,
    to: people(m.to), cc: people(m.cc),
    date: m.date ? new Date(m.date) : null,
    messageId: ids(m.messageId)[0] ?? (m.messageId ? `<${m.messageId.replace(/[<>]/g, '')}>` : null),
    inReplyTo: ids(m.inReplyTo)[0] ?? null,
    references: ids(m.references),
    html,
    text: m.text ?? (html ? htmlToText(html) : ''),
    attachments: m.attachments.map((a, i) => ({
      name: a.filename ?? `attachment-${i + 1}`,
      type: a.mimeType || 'application/octet-stream',
      bytes: a.content instanceof ArrayBuffer ? new Uint8Array(a.content) : typeof a.content === 'string' ? new TextEncoder().encode(a.content) : a.content,
      inline: a.disposition === 'inline' || (!!a.contentId && a.disposition !== 'attachment' && a.mimeType.startsWith('image/')),
      contentId: a.contentId ? a.contentId.replace(/^<|>$/g, '').trim().toLowerCase() : null,
    })),
  };
}

/** One attachment's id: its position in the mail. The same mail read again gives the same ids. */
export const attachmentIdOf = (i: number) => `a${i}`;
export function attachmentIndex(id: string): number | null {
  const m = /^a(\d{1,3})$/.exec(id);
  return m ? Number(m[1]) : null;
}

const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/gif', 'image/webp']);

/** Inline pictures that the HTML points at with cid:, as small data: images (limits.ts: each and all together). */
export function cidMap(p: Pick<ParsedForInbox, 'attachments'>, html: string | null): Map<string, string> {
  const out = new Map<string, string>();
  if (!html) return out;
  let total = 0;
  for (const a of p.attachments) {
    if (!a.contentId || !IMAGE_TYPES.has(a.type.toLowerCase()) || a.bytes.length > LIMITS.inlineImageBytes || total + a.bytes.length > LIMITS.inlineTotalBytes) continue;
    if (!html.toLowerCase().includes(`cid:${a.contentId}`) && !html.toLowerCase().includes(`cid:<${a.contentId}>`)) continue;
    total += a.bytes.length;
    out.set(a.contentId, `data:${a.type.toLowerCase().replace('jpg', 'jpeg')};base64,${Buffer.from(a.bytes).toString('base64')}`);
  }
  return out;
}

export function attachmentList(p: ParsedForInbox, shownInline: ReadonlySet<string>): InboxAttachmentInfo[] {
  return p.attachments.map((a, i) => ({ id: attachmentIdOf(i), name: a.name, type: a.type, size: a.bytes.length, inline: a.inline && (!a.contentId || shownInline.has(a.contentId)) }));
}

/** The full message for the reading pane, from the parsed MIME and what the provider says about it. */
export function composeMessage(base: InboxMessageSummary, p: ParsedForInbox, o: GetOptions = {}): InboxMessage {
  const cid = cidMap(p, p.html);
  const clean = p.html ? sanitizeInboxHtml(p.html, { cid, showImages: !!o.showImages }) : null;
  return {
    ...base,
    subject: base.subject || p.subject,
    from: base.from ?? p.from,
    to: p.to, cc: p.cc,
    messageIdHeader: p.messageId,
    inReplyTo: p.inReplyTo, references: p.references,
    html: clean?.html ?? null,
    text: p.text,
    remoteImagesBlocked: clean?.remoteBlocked ?? 0,
    imagesShown: !!o.showImages,
    attachments: attachmentList(p, new Set(cid.keys())),
    hasAttachments: base.hasAttachments || p.attachments.some((a) => !a.inline),
  };
}

export function pickAttachment(p: ParsedForInbox, id: string): InboxAttachmentBytes | null {
  const i = attachmentIndex(id);
  const a = i === null ? undefined : p.attachments[i];
  if (!a) return null;
  if (a.bytes.length > LIMITS.attachmentBytes) throw new InboxTooLarge('attachment too large');
  return { name: a.name, type: a.type, bytes: a.bytes };
}

/** One short line of a body: whitespace folded, quoted lines and link noise left out, cut at the limit. */
export function previewOf(text: string): string {
  const lines = text.replace(/\r/g, '').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('>'));
  const s = lines.join(' ').replace(/\s+/g, ' ').trim();
  return s.length > LIMITS.previewChars ? `${s.slice(0, LIMITS.previewChars - 1).trimEnd()}…` : s;
}

/** The preview from only the first bytes of a mail (the headers and a partial body), as IMAP gives them. Never throws: a bad cut gives an empty line. */
export async function previewFromPartial(headerBlock: Uint8Array, partialBody: Uint8Array): Promise<string> {
  try {
    const head = Buffer.from(headerBlock).toString('latin1').replace(/\r?\n\r?\n?$/, '');
    const bytes = Buffer.concat([Buffer.from(head, 'latin1'), Buffer.from('\r\n\r\n'), Buffer.from(partialBody)]);
    const m = await PostalMime.parse(bytes, { maxPartCount: 40, maxNestingDepth: 6 });
    return previewOf(m.text ?? (m.html ? htmlToText(m.html) : ''));
  } catch { return ''; }
}
