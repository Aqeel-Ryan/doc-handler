import { htmlToText } from '../html.ts';
import { parseEml, senderCheck, type ParsedMail } from '../parse.ts';

/**
 * One mail as the reader hands it on. In memory only: nothing here is written to the database or a log by the mail package.
 * The handler decides what (if anything) is kept.
 */
export interface MailAttachmentItem {
  filename: string;
  mime: string;
  size: number;
  /** A small picture or the like shown inside the body (a signature logo). Real files, .eml and .msg included, are not inline. */
  inline: boolean;
  /** The file's bytes. Read only when asked for. */
  bytes(): Promise<Uint8Array>;
}

export interface MailItem {
  mailboxId: string;
  /** The provider's own id for the mail: pass it to fetchOriginal() to read the same mail again. */
  providerId: string;
  /** The Message-ID header, with its angle brackets. */
  messageId: string | null;
  inReplyTo: string | null;
  references: string[];
  /** Gmail thread id, Outlook conversation id; for IMAP the first reference (the root of the thread) or the mail's own Message-ID. */
  threadKey: string | null;
  from: { address: string | null; name: string | null };
  replyTo: string | null;
  to: string[];
  cc: string[];
  subject: string;
  receivedAt: Date | null;
  /** Plain text. When the mail has only HTML, that HTML converted to text. */
  text: string;
  /**
   * Every header of the mail, lower-case name to values in message order (top first). For a Microsoft mailbox the headers Graph holds
   * (internetMessageHeaders, else PidTagTransportMessageHeaders) come first, so Authentication-Results and the X-MS-Exchange-Organization-* headers are here.
   */
  rawHeaders: Record<string, string[]>;
  attachments: MailAttachmentItem[];
  /** From the existing senderCheck(): only an Authentication-Results our own mail provider stamped counts, and a Reply-To that differs from From is unverified. */
  senderCheck: { verified: boolean; note: string | null };
  /** The mail was read from the mailbox's Sent folder (set by the reader that knows the folder). */
  sent?: boolean;
}

const MAX_HEADER_BYTES = 256 * 1024;

/** The header block of a raw RFC 822 message, unfolded, lower-case names. Values are as sent (not decoded). */
export function parseRawHeaders(raw: Uint8Array): Record<string, string[]> {
  const head = Buffer.from(raw.subarray(0, Math.min(raw.length, MAX_HEADER_BYTES))).toString('latin1');
  const end = head.search(/\r?\n\r?\n/);
  const block = end === -1 ? head : head.slice(0, end);
  const out: Record<string, string[]> = {};
  for (const line of block.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const i = line.indexOf(':');
    if (i < 1) continue;
    const name = line.slice(0, i).trim().toLowerCase();
    if (!/^[\x21-\x39\x3b-\x7e]+$/.test(name)) continue;
    // header values are mostly ASCII; a UTF-8 value sent raw is read back as UTF-8
    (out[name] ??= []).push(Buffer.from(line.slice(i + 1).trim(), 'latin1').toString('utf8'));
  }
  return out;
}

/** Headers from a block of text ("Name: value" lines, folded), e.g. PidTagTransportMessageHeaders. */
export function parseHeaderText(text: string): Record<string, string[]> {
  return parseRawHeaders(Buffer.from(`${text}\r\n\r\n`, 'latin1'));
}

/** Graph's headers first (they are in message order, top first), then any header only the MIME has. */
export function mergeHeaders(first: Record<string, string[]>, second: Record<string, string[]>): Record<string, string[]> {
  const out = { ...first };
  for (const [k, v] of Object.entries(second)) if (!out[k]) out[k] = v;
  return out;
}

export interface ItemSource {
  mailboxId: string;
  provider: 'google' | 'microsoft' | 'imap';
  providerId: string;
  raw: Uint8Array;
  threadKey?: string | null;
  receivedAt?: Date | null;
  /** Headers known from the provider's own API (Microsoft), merged before the MIME's. */
  providerHeaders?: Record<string, string[]>;
}

function toItem(s: ItemSource, m: ParsedMail, mimeHeaders: Record<string, string[]>): MailItem {
  const rawHeaders = s.providerHeaders && Object.keys(s.providerHeaders).length ? mergeHeaders(s.providerHeaders, mimeHeaders) : mimeHeaders;
  const auth = rawHeaders['authentication-results'] ?? [];
  const check = senderCheck({ from: m.from, replyTo: m.replyTo ?? null, authenticationResultsAll: auth }, s.provider);
  const own = m.messageId;
  return {
    mailboxId: s.mailboxId,
    providerId: s.providerId,
    messageId: own,
    inReplyTo: m.inReplyTo[0] ?? null,
    references: m.references,
    threadKey: s.threadKey !== undefined ? s.threadKey : s.provider === 'imap' ? (m.references[0] ?? m.inReplyTo[0] ?? own) : null,
    from: { address: m.from, name: m.fromName ?? null },
    replyTo: m.replyTo ?? null,
    to: m.to,
    cc: m.cc,
    subject: m.subject,
    receivedAt: s.receivedAt ?? m.date,
    text: bodyOf(m),
    rawHeaders,
    attachments: m.attachments.map((a) => ({ filename: a.filename, mime: a.mimeType, size: a.bytes.length, inline: a.inline, bytes: async () => a.bytes })),
    senderCheck: { verified: !check.senderUnverified, note: check.senderNote },
  };
}

// With no text part, parseEml's bodyText is the HTML with tags crudely stripped (exactly this expression); read the HTML properly instead.
function bodyOf(m: ParsedMail): string {
  return m.bodyHtml && m.bodyText === m.bodyHtml.replace(/<[^>]+>/g, ' ') ? htmlToText(m.bodyHtml) : m.bodyText;
}

/** Builds the item from the mail's RFC 822 bytes. Throws when the mail is too large or too odd to read (parseEml's limits). */
export async function buildMailItem(s: ItemSource): Promise<MailItem> {
  const m = await parseEml(s.raw);
  return toItem(s, m, parseRawHeaders(s.raw));
}
