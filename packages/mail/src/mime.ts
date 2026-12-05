import { createHash, randomUUID } from 'node:crypto';

/** Builds a plain-text RFC 5322 message. Pure: this file cannot send anything. */
export interface OutgoingMail {
  from: string; to: string[]; cc: string[]; subject: string; body: string; messageId?: string; date?: Date;
  /** Answering a conversation: the Message-ID answered, and the conversation's earlier Message-IDs. */
  inReplyTo?: string | null; references?: string[];
  /** Blind copies. Never written to the headers unless `bccHeader` (Gmail's API needs the header to see them; an SMTP envelope does not). */
  bcc?: string[]; bccHeader?: boolean;
  /** An HTML version of the SAME text (src/html.ts), sent as the second part of multipart/alternative with the plain text first, so a program that cannot show HTML shows the text. */
  html?: string;
  /** Files, attached as multipart/mixed. */
  attachments?: Array<{ filename: string; contentType: string; bytes: Uint8Array; /** A picture the HTML uses as `cid:`: sent inline with this Content-ID. */ contentId?: string }>;
}

const encodeWord = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`);
const noBreak = (s: string) => s.replace(/[\r\n]+/g, ' ').trim(); // no header injection

export function newMessageId(domain = 'marsa.mail'): string {
  return `<${randomUUID()}@${domain}>`;
}

const b64 = (bytes: Uint8Array | Buffer) => Buffer.from(bytes).toString('base64').replace(/.{76}/g, '$&\r\n');
/** A header parameter value: plain when ASCII, RFC 2231 otherwise. */
const param = (name: string, value: string) => (/^[\x20-\x7e]*$/.test(value)
  ? `${name}="${value.replace(/[\\"]/g, '_')}"`
  : `${name}*=UTF-8''${encodeURIComponent(value)}`);

export function buildRfc822(m: OutgoingMail): { bytes: Uint8Array; messageId: string } {
  const messageId = m.messageId ?? newMessageId(m.from.split('@')[1] ?? 'marsa.mail');
  const files = m.attachments ?? [];
  const boundary = `=_marsa_${randomUUID()}`, alt = `=_marsa_alt_${randomUUID()}`;
  const text = b64(Buffer.from(m.body.replace(/\r?\n/g, '\r\n'), 'utf8'));
  const html = m.html === undefined ? null : b64(Buffer.from(m.html.replace(/\r?\n/g, '\r\n'), 'utf8'));
  // the body: the text alone, or the text then its HTML in multipart/alternative
  const plainPart = 'Content-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64';
  const bodyType = html ? `multipart/alternative; boundary="${alt}"` : null;
  const bodyParts = html
    ? `--${alt}\r\n${plainPart}\r\n\r\n${text}\r\n--${alt}\r\nContent-Type: text/html; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${html}\r\n--${alt}--\r\n`
    : null;
  const head = [
    `From: ${noBreak(m.from)}`,
    `To: ${m.to.map(noBreak).join(', ')}`,
    ...(m.cc.length ? [`Cc: ${m.cc.map(noBreak).join(', ')}`] : []),
    ...(m.bccHeader && m.bcc?.length ? [`Bcc: ${m.bcc.map(noBreak).join(', ')}`] : []),
    `Subject: ${encodeWord(noBreak(m.subject))}`,
    `Message-ID: ${messageId}`,
    ...(m.inReplyTo ? [`In-Reply-To: ${noBreak(m.inReplyTo)}`] : []),
    ...(m.references?.length ? [`References: ${m.references.map(noBreak).join(' ')}`] : []),
    `Date: ${(m.date ?? new Date()).toUTCString()}`,
    'MIME-Version: 1.0',
    ...(files.length
      ? [`Content-Type: multipart/mixed; boundary="${boundary}"`]
      : bodyType ? [`Content-Type: ${bodyType}`] : ['Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64']),
    'X-Mailer: MARSA (sent by a person who pressed Send)',
  ];
  if (!files.length) return { bytes: new TextEncoder().encode(`${head.join('\r\n')}\r\n\r\n${bodyParts ?? `${text}\r\n`}`), messageId };
  const parts = [
    bodyParts ? `--${boundary}\r\nContent-Type: ${bodyType}\r\n\r\n${bodyParts}` : `--${boundary}\r\n${plainPart}\r\n\r\n${text}\r\n`,
    ...files.map((f) => `--${boundary}\r\nContent-Type: ${noBreak(f.contentType)}; ${param('name', noBreak(f.filename))}\r\nContent-Disposition: ${f.contentId ? 'inline' : 'attachment'}; ${param('filename', noBreak(f.filename))}\r\n${f.contentId ? `Content-ID: <${noBreak(f.contentId).replace(/[<>]/g, '')}>\r\n` : ''}Content-Transfer-Encoding: base64\r\n\r\n${b64(f.bytes)}\r\n`),
    `--${boundary}--\r\n`,
  ];
  return { bytes: new TextEncoder().encode(`${head.join('\r\n')}\r\n\r\n${parts.join('')}`), messageId };
}

/** The hash of exactly what the confirm screen shows. Any edit changes it, so the confirmation resets. */
export function contentHash(c: { from: string; to: string[]; cc: string[]; bcc?: string[]; subject: string; body: string; attachments: string[]; delivered_to: string[]; delivered_subject: string }): string {
  return createHash('sha256').update(JSON.stringify([c.from, c.to, c.cc, c.subject, c.body, c.attachments, c.delivered_to, c.delivered_subject, c.bcc ?? []])).digest('hex');
}
