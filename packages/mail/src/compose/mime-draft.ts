import PostalMime from 'postal-mime';
import { htmlToText } from '../html.ts';
import { buildRfc822, newMessageId } from '../mime.ts';
import { normaliseAddress } from '../parse.ts';
import { attachmentIdOf } from '../inbox/mime.ts';
import { MAX_MAIL_ATTACHMENTS, MAX_MAIL_PARTS } from '../parse.ts';
import { ComposeInvalid, LIMIT, type ComposeAttachment, type ComposeDraft, type SourceMail } from './types.ts';

/**
 * A draft as MIME: how Gmail and IMAP keep it (and how a Graph draft is made from a mail of another mailbox). Everything here is in memory; the bytes of a file pass through and are never written anywhere.
 */
export interface DraftFile { name: string; type: string; bytes: Uint8Array; inline: boolean; contentId: string | null }
export interface DraftContent {
  to: string[]; cc: string[]; bcc: string[]; subject: string; html: string; text: string;
  messageId: string | null; inReplyTo: string | null; references: string[]; files: DraftFile[];
}

const ids = (v: string | null | undefined) => (v ? [...v.matchAll(/<[^<>\s]+>/g)].map((m) => m[0]) : []);
const list = (xs: Array<{ address?: string; group?: Array<{ address?: string }> }> | undefined): string[] => [...new Set((xs ?? []).flatMap((a) => (a.group ? a.group : [a]).map((g) => normaliseAddress(g.address)).filter((x): x is string => !!x)))];

export async function parseDraft(raw: Uint8Array): Promise<DraftContent> {
  const m = await PostalMime.parse(raw, { attachmentEncoding: 'arraybuffer', maxPartCount: MAX_MAIL_PARTS, maxNestingDepth: 12 });
  if (m.attachments.length > MAX_MAIL_ATTACHMENTS) throw new ComposeInvalid('too_many', 'Too many files.');
  const html = m.html ?? '';
  return {
    to: list(m.to), cc: list(m.cc), bcc: list(m.bcc), subject: m.subject ?? '', html, text: m.text ?? (html ? htmlToText(html) : ''),
    messageId: ids(m.messageId)[0] ?? null, inReplyTo: ids(m.inReplyTo)[0] ?? null, references: ids(m.references),
    files: m.attachments.map((a, i) => ({
      name: a.filename ?? `attachment-${i + 1}`, type: a.mimeType || 'application/octet-stream',
      bytes: a.content instanceof ArrayBuffer ? new Uint8Array(a.content) : typeof a.content === 'string' ? new TextEncoder().encode(a.content) : a.content,
      inline: a.disposition === 'inline' || (!!a.contentId && a.disposition !== 'attachment' && a.mimeType.startsWith('image/')),
      contentId: a.contentId ? a.contentId.replace(/^<|>$/g, '').trim() : null,
    })),
  };
}

/** The MIME of a draft: text and HTML as multipart/alternative, files attached, our own Message-ID kept for the draft's life (it is how a send is recognised, and how a reply is threaded). */
export function draftMime(from: string, c: DraftContent): { bytes: Uint8Array; messageId: string } {
  return buildRfc822({
    from, to: c.to, cc: c.cc, bcc: c.bcc, bccHeader: true, subject: c.subject, body: c.text, html: c.html, messageId: c.messageId ?? newMessageId(from.split('@')[1] ?? 'marsa.mail'),
    inReplyTo: c.inReplyTo, references: c.references,
    attachments: c.files.map((f) => ({ filename: f.name, contentType: f.type, bytes: f.bytes, ...(f.inline && f.contentId ? { contentId: f.contentId } : {}) })),
  });
}

/** The draft the screen gets, from its content. Attachment ids are positions, the same ones the read port gives the same mail (inbox/mime.ts). */
export function toDraft(id: string, mailboxId: string, from: string, c: DraftContent, threadId: string | null): ComposeDraft {
  const attachments: ComposeAttachment[] = c.files.map((f, i) => ({ id: attachmentIdOf(i), name: f.name, type: f.type, size: f.bytes.length, inline: f.inline }));
  return {
    id, mailboxId, from, to: c.to, cc: c.cc, bcc: c.bcc, subject: c.subject, html: c.html, text: c.text, attachments,
    attachmentBytes: c.files.filter((f) => !(f.inline && f.contentId)).reduce((n, f) => n + f.bytes.length, 0),
    inReplyTo: c.inReplyTo, references: c.references, threadId, messageIdHeader: c.messageId,
  };
}

/** Checks the caps for a file about to be added to a draft. */
export function checkRoom(c: DraftContent, file: { bytes: Uint8Array }): void {
  if (file.bytes.length > LIMIT.fileBytes) throw new ComposeInvalid('too_big', 'That file is larger than 20 MB.');
  const have = c.files.filter((f) => !(f.inline && f.contentId)).reduce((n, f) => n + f.bytes.length, 0);
  if (have + file.bytes.length > LIMIT.totalBytes) throw new ComposeInvalid('too_big', 'The files together would be larger than 25 MB.');
  if (c.files.length >= MAX_MAIL_ATTACHMENTS) throw new ComposeInvalid('too_many', 'Too many files.');
}

/** The first MIME of a reply or forward made by hand (Gmail, IMAP, and Graph for a mail of another mailbox). A forward carries the original's files, fetched through the source (server-side where the provider can, else streamed). */
export async function buildFirstMime(a: {
  from: string; first: { to: string[]; cc: string[]; subject: string; inReplyTo: string | null; references: string[] }; parts: { text: string; html: string; inline: Array<{ contentId: string; type: string; name: string; bytes: Uint8Array }> };
  source: SourceMail | null;
}): Promise<{ bytes: Uint8Array; messageId: string; content: DraftContent }> {
  const files: DraftFile[] = [];
  if (a.source) {
    for (const att of a.source.message.attachments.filter((x) => !x.inline)) {
      const got = await a.source.fetchAttachment(att.id);
      files.push({ name: got.name, type: got.type, bytes: got.bytes, inline: false, contentId: null });
      checkRoom({ to: [], cc: [], bcc: [], subject: '', html: '', text: '', messageId: null, inReplyTo: null, references: [], files: files.slice(0, -1) }, got);
    }
  }
  for (const i of a.parts.inline) files.push({ name: i.name, type: i.type, bytes: i.bytes, inline: true, contentId: i.contentId });
  const content: DraftContent = { to: a.first.to, cc: a.first.cc, bcc: [], subject: a.first.subject, html: a.parts.html, text: a.parts.text, messageId: null, inReplyTo: a.first.inReplyTo, references: a.first.references, files };
  const built = draftMime(a.from, content);
  return { ...built, content: { ...content, messageId: built.messageId } };
}
