import { createHash, randomUUID } from 'node:crypto';

/** Builds a plain-text RFC 5322 message. Pure: this file cannot send anything. */
export interface OutgoingMail { from: string; to: string[]; cc: string[]; subject: string; body: string; messageId?: string; date?: Date }

const encodeWord = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`);
const noBreak = (s: string) => s.replace(/[\r\n]+/g, ' ').trim(); // no header injection

export function newMessageId(domain = 'marsa.mail'): string {
  return `<${randomUUID()}@${domain}>`;
}

export function buildRfc822(m: OutgoingMail): { bytes: Uint8Array; messageId: string } {
  const messageId = m.messageId ?? newMessageId(m.from.split('@')[1] ?? 'marsa.mail');
  const head = [
    `From: ${noBreak(m.from)}`,
    `To: ${m.to.map(noBreak).join(', ')}`,
    ...(m.cc.length ? [`Cc: ${m.cc.map(noBreak).join(', ')}`] : []),
    `Subject: ${encodeWord(noBreak(m.subject))}`,
    `Message-ID: ${messageId}`,
    `Date: ${(m.date ?? new Date()).toUTCString()}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    'X-Mailer: MARSA (sent by a person who pressed Send)',
  ];
  const body = Buffer.from(m.body.replace(/\r?\n/g, '\r\n'), 'utf8').toString('base64').replace(/.{76}/g, '$&\r\n');
  return { bytes: new TextEncoder().encode(`${head.join('\r\n')}\r\n\r\n${body}\r\n`), messageId };
}

/** The hash of exactly what the confirm screen shows. Any edit changes it, so the confirmation resets. */
export function contentHash(c: { from: string; to: string[]; cc: string[]; subject: string; body: string; attachments: string[]; sandbox: boolean; delivered_to: string[]; delivered_subject: string }): string {
  return createHash('sha256').update(JSON.stringify([c.from, c.to, c.cc, c.subject, c.body, c.attachments, c.sandbox, c.delivered_to, c.delivered_subject])).digest('hex');
}
