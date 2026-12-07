import { plainDigits } from '@spot/intake';
import { stripQuoted } from '@spot/mail';
import type { ReplyMail } from '../contracts.ts';
import { withoutListMarkers } from './charges.ts';

/** A forwarded-message marker line, English or Arabic ("---------- Forwarded message ----------", "---------- رسالة محولة ----------"). */
const FORWARD_MARK = /^[ \t]*-{2,}[ \t]*(?:Forwarded message|رسالة محولة|الرسالة المحولة|رسالة معاد توجيهها|الرسالة المعاد توجيهها)[ \t]*-{2,}[ \t]*$/im;
const HEADER_LINE = /^\s*(?:From|Sent|To|Cc|Date|Subject|من|إلى|الى|تاريخ|التاريخ|الموضوع|أرسل|ارسل|أرسلت|نسخة|نسخه)\s*:/;

/**
 * The partner's new words. Quoted history is cut (stripQuoted), EXCEPT a forwarded offer (round 3.4): when the partner's own new words hold no figure at all ("we forward our
 * colleague's offer below") and the mail carries a forwarded message, that message is the reply and is kept (its header lines out, its own quoted history cut).
 */
export function partnerWords(body: string): string {
  const own = stripQuoted(body);
  if (/\d/.test(own)) return own;
  const m = FORWARD_MARK.exec(body);
  if (!m) return own;
  const rest = body.slice(m.index + m[0].length).replace(/\r\n?/g, '\n').split('\n');
  let i = 0;
  while (i < rest.length && (!rest[i]!.trim() || HEADER_LINE.test(rest[i]!))) i++;
  const forwarded = stripQuoted(rest.slice(i).join('\n'));
  return forwarded ? `${own}\n\n${forwarded}`.trim() : own;
}

/** The partner's own words hold no figure and the reply read is a forwarded message under them (partnerWords kept it). */
export const forwardedRead = (body: string): boolean => partnerWords(body) !== stripQuoted(body);

/** rulesText before its runs of spaces and tabs are collapsed: where the spacing itself says something (a tab between two figures is a column, never a thousands space). */
export function rulesTextRaw(mail: ReplyMail): string {
  return withoutListMarkers(plainDigits(`${mail.subject}\n${partnerWords(mail.body).slice(0, 8000)}${mail.attachments ? `\n${mail.attachments.slice(0, 20000)}` : ''}`));
}

/** What the rules read of a reply: the subject, the partner's new words (quoted history cut) and the attachment text. */
export function rulesText(mail: ReplyMail): string {
  return collapseSpaces(rulesTextRaw(mail));
}
export const collapseSpaces = (s: string): string => s.replace(/[ \t]+/g, ' ');

/** The exact text the model is given, and the text its answer is checked against: one function, so both sides see the same mail. */
export function modelText(mail: ReplyMail): string {
  return `<email>\nSubject: ${mail.subject}\n\n${partnerWords(mail.body).slice(0, 12000)}\n</email>${mail.attachments ? `\n\n<attachment>\n${mail.attachments.slice(0, 20000)}\n</attachment>` : ''}`;
}

/** The text the charge reader sees: the partner's new words and the attachments, without the subject. */
export function chargeText(mail: ReplyMail): string {
  return `${partnerWords(mail.body)}${mail.attachments ? `\n\n${mail.attachments.slice(0, 20000)}` : ''}`;
}
