import type { ParsedMail } from './parse.ts';

/** The most of a reply that is read, after the quoted history is cut. */
export const REPLY_TEXT_MAX = 4000;

// Arabic reply markers (the mood reader reported the gap). Direction marks, vowel marks and tatweel are folded away first, so "الرسالة الأصلية" is found however it is typed.
const FOLD = /‎|‏|[‪-‮]|[⁦-⁩]|[ً-ٟ]|ٰ|ـ/g;
const AR_HEADER = /^\s*(?:من|إلى|الى|تاريخ|التاريخ|الموضوع|أرسل|ارسل|أرسلت|تم الإرسال|تم الارسال|نسخة|نسخه)\s*:\s*\S/;
const AR_STRONG = /^\s*(?:أرسل|ارسل|أرسلت|تم الإرسال|تم الارسال|تاريخ|التاريخ|الموضوع|نسخة|نسخه)\s*:\s*\S/;   // "من:" and "إلى:" alone are also how a person writes a route
const AR_FROM = /^\s*من\s*:\s*\S/;
/** "-----الرسالة الأصلية-----" and the Arabic forms of "Forwarded message". */
const AR_ORIGINAL = /^\s*-{2,}\s*(?:الرسالة الأصلية|رسالة أصلية|الرسالة المحولة|رسالة محولة|الرسالة المعاد توجيهها|رسالة معاد توجيهها)\s*-{2,}/;
/** "في الاثنين، 5 أكتوبر 2026 في 10:30، محمد <m@x.test> كتب:" (the name, the address and the date format vary). */
const AR_WROTE = /^\s*في\s.{4,240}?\s(?:كتب|كتبت|كتبوا)\s*:?\s*$/;
const AR_SENT_FROM = /^\s*(?:تم الإرسال من|تم الارسال من|أرسلت من|مرسل من)\s/;

/** The reply's own words: quoted history ("> ", "On ... wrote:", "في ... كتب:", an "Original Message" or forwarded header block, in English or Arabic) cut off. */
export function stripQuoted(body: string): string {
  const out: string[] = [];
  const lines = body.replace(/\r\n?/g, '\n').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (/^\s*>/.test(line)) continue;
    if (/^\s*(On .{4,200} wrote:|-{2,}\s*Original Message\s*-{2,}|-{2,}\s*Forwarded message\s*-{2,}|From:\s.+@.+|Sent from my )/i.test(line)) break;
    const f = line.replace(FOLD, '');
    if (AR_ORIGINAL.test(f) || AR_WROTE.test(f) || AR_SENT_FROM.test(f)) break;
    // an Arabic header block: "من: ..." with an address or with one more header line close below, or two header lines in a row ("تاريخ:" then "إلى:")
    const strongBelow = (n: number) => lines.slice(i + 1, i + 1 + n).some((l) => AR_STRONG.test(l.replace(FOLD, '')));
    if (AR_FROM.test(f) && (/[<@]/.test(f) || strongBelow(5))) break;
    if (AR_STRONG.test(f) && AR_HEADER.test((lines[i + 1] ?? '').replace(FOLD, ''))) break;
    out.push(line);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** The subject and the reply's own words, cut to REPLY_TEXT_MAX. */
export function replyText(mail: Pick<ParsedMail, 'subject' | 'bodyText'>): string {
  return `Subject: ${mail.subject.slice(0, 200)}\n\n${stripQuoted(mail.bodyText).slice(0, REPLY_TEXT_MAX)}`;
}
