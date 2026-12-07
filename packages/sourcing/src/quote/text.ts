import { plainDigits } from '@spot/intake';
import { stripQuoted } from '@spot/mail';
import type { ReplyMail } from '../contracts.ts';
import { withoutListMarkers } from './charges.ts';

/** What the rules read of a reply: the subject, the partner's new words (quoted history cut) and the attachment text. */
export function rulesText(mail: ReplyMail): string {
  return withoutListMarkers(plainDigits(`${mail.subject}\n${stripQuoted(mail.body).slice(0, 8000)}${mail.attachments ? `\n${mail.attachments.slice(0, 20000)}` : ''}`)).replace(/[ \t]+/g, ' ');
}

/** The exact text the model is given, and the text its answer is checked against: one function, so both sides see the same mail. */
export function modelText(mail: ReplyMail): string {
  return `<email>\nSubject: ${mail.subject}\n\n${stripQuoted(mail.body).slice(0, 12000)}\n</email>${mail.attachments ? `\n\n<attachment>\n${mail.attachments.slice(0, 20000)}\n</attachment>` : ''}`;
}

/** The text the charge reader sees: the partner's new words and the attachments, without the subject. */
export function chargeText(mail: ReplyMail): string {
  return `${stripQuoted(mail.body)}${mail.attachments ? `\n\n${mail.attachments.slice(0, 20000)}` : ''}`;
}
