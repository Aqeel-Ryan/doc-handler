import { createHash } from 'node:crypto';
import MsgReaderModule, { type FieldsData } from '@kenjiuno/msgreader';
import PostalMime, { type Address } from 'postal-mime';

/**
 * One parsed email, the same shape whatever it came from (.eml, .msg, Gmail raw). The body text is
 * kept in memory only, to look for shipment references; it is never stored.
 */
export interface ParsedMail {
  messageId: string | null;
  inReplyTo: string[];
  references: string[];
  from: string | null;
  /** The sender's display name ("Sara Al Noor"), when the header has one. */
  fromName?: string | null;
  to: string[];
  cc: string[];
  date: Date | null;
  subject: string;
  bodyText: string;
  /** The HTML part as sent, when there is one. Only the live Inbox view uses it (rendered sandboxed); every reader works from bodyText. */
  bodyHtml?: string | null;
  authenticationResults: string | null;
  /** EVERY Authentication-Results header, top (the last hop, ours) first. A sender can add their own, so which one to believe is decided by who stamped it (trustedAuthentication). */
  authenticationResultsAll?: string[];
  /** The Reply-To address, when it differs from From it is a sign of a forged or redirected sender. */
  replyTo?: string | null;
  attachments: MailAttachment[];
}

export interface MailAttachment {
  filename: string;
  mimeType: string;
  bytes: Uint8Array;
  inline: boolean;
  contentId: string | null;
}

/**
 * Address normalisation for matching people: trim, lowercase, drop the display name. Plus-tags and dots
 * are kept (sara+ops@x and s.ara@x are different addresses). null when it is not an address.
 */
export function normaliseAddress(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const angle = raw.match(/<([^<>]+)>\s*$/);
  const a = (angle ? angle[1]! : raw).trim().toLowerCase().replace(/^mailto:/, '');
  return /^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$/.test(a) ? a : null;
}

const ids = (v: string | null | undefined) => (v ? [...v.matchAll(/<[^<>\s]+>/g)].map((m) => m[0]) : []);
export const hashMessageId = (id: string) => createHash('sha256').update(id.trim().toLowerCase()).digest('hex');

function flatten(list: Address[] | undefined): string[] {
  const out: string[] = [];
  for (const a of list ?? []) {
    if (a.group) for (const m of a.group) { const n = normaliseAddress(m.address); if (n) out.push(n); }
    else { const n = normaliseAddress(a.address); if (n) out.push(n); }
  }
  return [...new Set(out)];
}

/** The largest message read, and the most parts and attachments one may have (MARSA-SEC-009). */
export const MAX_MAIL_BYTES = 40 * 1024 * 1024;
export const MAX_MAIL_PARTS = 400;
export const MAX_MAIL_ATTACHMENTS = 100;
export async function parseEml(raw: Uint8Array): Promise<ParsedMail> {
  if (raw.byteLength > MAX_MAIL_BYTES) throw new Error('mail too large');
  const m = await PostalMime.parse(raw, { attachmentEncoding: 'arraybuffer', maxPartCount: MAX_MAIL_PARTS, maxNestingDepth: 12 });
  if (m.attachments.length > MAX_MAIL_ATTACHMENTS) throw new Error('mail has too many attachments');
  const header = (k: string) => m.headers.filter((h) => h.key === k).map((h) => h.value).join('; ') || null;
  return {
    authenticationResultsAll: m.headers.filter((h) => h.key === 'authentication-results').map((h) => h.value),
    messageId: ids(m.messageId)[0] ?? (m.messageId ? `<${m.messageId.replace(/[<>]/g, '')}>` : null),
    inReplyTo: ids(m.inReplyTo),
    references: ids(m.references),
    from: flatten(m.from ? [m.from] : [])[0] ?? null,
    fromName: m.from?.name?.trim() || null,
    to: flatten(m.to),
    cc: flatten(m.cc),
    date: m.date ? new Date(m.date) : null,
    subject: m.subject ?? '',
    bodyText: m.text ?? (m.html ? m.html.replace(/<[^>]+>/g, ' ') : ''),
    bodyHtml: m.html ?? null,
    authenticationResults: header('authentication-results'),
    replyTo: flatten(m.replyTo)[0] ?? null,
    attachments: m.attachments.map((a) => ({
      filename: a.filename ?? 'attachment',
      mimeType: a.mimeType,
      bytes: a.content instanceof ArrayBuffer ? new Uint8Array(a.content) : typeof a.content === 'string' ? new TextEncoder().encode(a.content) : a.content,
      inline: a.disposition === 'inline' || (!!a.contentId && a.disposition !== 'attachment' && a.mimeType.startsWith('image/')),
      contentId: a.contentId ?? null,
    })),
  };
}

// The package ships CommonJS with a default export; under ESM interop it may arrive wrapped.
interface MsgReaderInstance { getFileData(): FieldsData; getAttachment(a: FieldsData): { fileName: string; content: Uint8Array } }
type MsgReaderClass = new (buf: ArrayBuffer) => MsgReaderInstance;
const MsgReader: MsgReaderClass = ((MsgReaderModule as unknown as { default?: MsgReaderClass }).default ?? (MsgReaderModule as unknown as MsgReaderClass));

/** Outlook .msg. Message-ID, In-Reply-To and Authentication-Results come from the transport headers when present. */
export function parseMsg(raw: Uint8Array): ParsedMail {
  const reader = new MsgReader(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer);
  const d = reader.getFileData();
  if (d.error) throw new Error(`not a readable .msg file: ${d.error}`);
  const headers = d.headers ?? '';
  const header = (k: string) => {
    const re = new RegExp(`^${k}:[ \\t]*((?:.*)(?:\\r?\\n[ \\t].*)*)`, 'im');
    return headers.match(re)?.[1]?.replace(/\r?\n[ \t]+/g, ' ').trim() ?? null;
  };
  const recips = (type: 'to' | 'cc') => [...new Set((d.recipients ?? []).filter((r: FieldsData) => r.recipType === type)
    .map((r: FieldsData) => normaliseAddress(r.smtpAddress ?? r.email)).filter(Boolean) as string[])];
  return {
    messageId: ids(header('message-id'))[0] ?? null,
    inReplyTo: ids(header('in-reply-to')),
    references: ids(header('references')),
    from: normaliseAddress(d.senderSmtpAddress ?? d.senderEmail ?? null),
    to: recips('to'),
    cc: recips('cc'),
    date: header('date') ? new Date(header('date')!) : d.messageDeliveryTime ? new Date(d.messageDeliveryTime) : null,
    subject: d.subject ?? '',
    bodyText: d.body ?? '',
    authenticationResults: header('authentication-results'),
    authenticationResultsAll: header('authentication-results') ? [header('authentication-results')!] : [],
    replyTo: normaliseAddress(header('reply-to')?.match(/<([^>]+)>/)?.[1] ?? header('reply-to')),
    attachments: (d.attachments ?? []).filter((a: FieldsData) => !a.innerMsgContent).map((a: FieldsData) => {
      const data = reader.getAttachment(a);
      return {
        filename: data.fileName || a.fileName || 'attachment',
        mimeType: a.attachMimeTag ?? 'application/octet-stream',
        bytes: data.content,
        inline: !!(a as { attachmentHidden?: boolean }).attachmentHidden || !!(a as { pidContentId?: string }).pidContentId,
        contentId: (a as { pidContentId?: string }).pidContentId ?? null,
      };
    }),
  };
}

/**
 * Did the sender's authentication fail? Only when an Authentication-Results header exists and says so:
 * DMARC fail, or (with no DMARC verdict) SPF and DKIM both not passing with at least one fail.
 */
export function fromAuthenticationFailed(header: string | null): boolean {
  if (!header) return false;
  const h = header.toLowerCase();
  const verdict = (k: string) => h.match(new RegExp(`\\b${k}=(\\w+)`))?.[1] ?? null;
  const dmarc = verdict('dmarc');
  if (dmarc) return dmarc === 'fail';
  const spf = verdict('spf');
  const dkim = verdict('dkim');
  return (spf === 'fail' || dkim === 'fail') && spf !== 'pass' && dkim !== 'pass';
}

/** Servers whose Authentication-Results we believe, per mailbox provider (the authserv-id the provider stamps). More from TRUSTED_AUTH_SERVERS (comma separated; "*.example.com" allowed). */
const TRUSTED_BY_PROVIDER: Record<string, string[]> = {
  google: ['mx.google.com'],
  microsoft: ['*.protection.outlook.com', '*.outlook.com', 'mx.microsoft.com'],
};
const matchesServer = (id: string, pattern: string) => (pattern.startsWith('*.') ? id.endsWith(pattern.slice(1)) : id === pattern);

/**
 * Did the mail pass authentication, according to the one header OUR mail provider stamped? Anyone can add an Authentication-Results header of their
 * own saying "dmarc=pass", so a header counts only when its authserv-id (the server name before the first ";") is one of the provider's. A mail with
 * no such header is UNVERIFIED, not passed: there is nothing to believe. (Exchange Online sometimes stamps no server name: for a Microsoft mailbox
 * the topmost header, which our own provider added last, is accepted in that form.) Returns why when not verified.
 */
export function trustedAuthentication(headers: string[] | undefined, provider: string, extraTrusted = (process.env.TRUSTED_AUTH_SERVERS ?? '')): { verified: boolean; note: string | null } {
  const trusted = [...(TRUSTED_BY_PROVIDER[provider] ?? []), ...extraTrusted.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)];
  const all = headers ?? [];
  const ours = all.map((h, i) => {
    const head = h.split(';')[0]!.trim().toLowerCase();
    const id = /^[a-z0-9.-]+(?:\s+\d+)?$/.test(head) && !head.includes('=') ? head.split(/\s+/)[0]! : null;
    return { h, i, id };
  }).find((x) => (x.id ? trusted.some((p) => matchesServer(x.id!, p)) : provider === 'microsoft' && x.i === 0));
  if (!ours) return { verified: false, note: all.length ? 'its authentication results were not stamped by our mail provider' : 'it carries no authentication result from our mail provider' };
  const low = ours.h.toLowerCase();
  const verdict = (k: string) => low.match(new RegExp(`\\b${k}=(\\w+)`))?.[1] ?? null;
  const [dmarc, spf, dkim, compauth] = [verdict('dmarc'), verdict('spf'), verdict('dkim'), verdict('compauth')];
  if (dmarc === 'fail' || compauth === 'fail') return { verified: false, note: 'its DMARC check failed' };
  if (dmarc === 'pass' || compauth === 'pass') return { verified: true, note: null };
  if ((spf === 'fail' || dkim === 'fail') && spf !== 'pass' && dkim !== 'pass') return { verified: false, note: 'its SPF / DKIM check failed' };
  if (spf === 'pass' || dkim === 'pass') return { verified: true, note: null };
  return { verified: false, note: `its authentication did not pass (${[spf && `spf=${spf}`, dkim && `dkim=${dkim}`, dmarc && `dmarc=${dmarc}`].filter(Boolean).join(', ') || 'no verdict'})` };
}

export async function parseMailFile(filename: string, raw: Uint8Array): Promise<ParsedMail> {
  // .msg files are OLE compound documents (D0 CF 11 E0).
  if (/\.msg$/i.test(filename) || (raw[0] === 0xd0 && raw[1] === 0xcf && raw[2] === 0x11 && raw[3] === 0xe0)) return parseMsg(raw);
  return parseEml(raw);
}

/**
 * Is the sender who they say they are? Only the Authentication-Results our OWN mail provider stamped count (a sender can write their own header),
 * a mail with none is unverified, and so is one whose Reply-To points to another address (the usual sign of a spoofed or redirected mail).
 */
export function senderCheck(mail: Pick<ParsedMail, 'from' | 'replyTo' | 'authenticationResultsAll'>, provider = 'imap', extraTrusted?: string): { senderUnverified: boolean; senderNote: string | null } {
  const auth = trustedAuthentication(mail.authenticationResultsAll, provider, extraTrusted);
  if (!auth.verified) return { senderUnverified: true, senderNote: auth.note };
  const [f, r] = [mail.from?.toLowerCase(), mail.replyTo?.toLowerCase()];
  if (f && r && f !== r) return { senderUnverified: true, senderNote: `its Reply-To (${r}) is a different address from the sender (${f})` };
  return { senderUnverified: false, senderNote: null };
}
