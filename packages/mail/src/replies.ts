import type { ParsedMail } from './parse.ts';

/** The most of a reply that is read, after the quoted history is cut. */
export const REPLY_TEXT_MAX = 4000;

/** The reply's own words: quoted history ("> ", "On ... wrote:", an "Original Message" or forwarded header block) cut off. */
export function stripQuoted(body: string): string {
  const out: string[] = [];
  for (const line of body.replace(/\r\n?/g, '\n').split('\n')) {
    if (/^\s*>/.test(line)) continue;
    if (/^\s*(On .{4,200} wrote:|-{2,}\s*Original Message\s*-{2,}|-{2,}\s*Forwarded message\s*-{2,}|From:\s.+@.+|Sent from my )/i.test(line)) break;
    out.push(line);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** The subject and the reply's own words, cut to REPLY_TEXT_MAX. */
export function replyText(mail: Pick<ParsedMail, 'subject' | 'bodyText'>): string {
  return `Subject: ${mail.subject.slice(0, 200)}\n\n${stripQuoted(mail.bodyText).slice(0, REPLY_TEXT_MAX)}`;
}
