import { foldArabic } from '@spot/intake';

/**
 * The rules that stand between the model's answer and the screen (decision 37, item 3: "a small label with the sentence that caused it", on RFQ mail only).
 * The model may only PROPOSE; every rule here is a check that can say no. Pure: nothing here logs or stores a mail.
 *   - The label set is closed: urgent, reminder, unhappy. "Calm" is no label at all. A kind outside the set is dropped.
 *   - Never about price or margin (decision 19): a sentence that talks about price, a rate, cost, a discount, or holds an amount or a currency is dropped.
 *   - Every label points to a sentence that is ACTUALLY IN THE MAIL (Unicode, case, punctuation, white space, Arabic alef, vowel marks and tatweel ignored), at most 300 characters.
 *   - A reminder's number is checked against the customer mails that came before on the RFQ (the caller counts them).
 */
export const MOOD_KINDS = ['urgent', 'reminder', 'unhappy'] as const;
export type MoodKind = (typeof MOOD_KINDS)[number];
export const isMoodKind = (k: unknown): k is MoodKind => typeof k === 'string' && (MOOD_KINDS as readonly string[]).includes(k);
export const SENTENCE_MAX = 300;
/** A shorter "sentence" than this is a word, not evidence. */
export const SENTENCE_MIN_CHARS = 4;

/** Case, punctuation, white space, vowel marks, tatweel, alef and ya/ta-marbuta variants ignored; words kept. */
export const normaliseForMatch = (s: string): string => foldArabic(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** The sentence's words appear, in order and whole, in the mail's text. */
export function sentenceInMail(sentence: string, mail: string): boolean {
  const s = normaliseForMatch(sentence);
  return s.length >= SENTENCE_MIN_CHARS && ` ${normaliseForMatch(mail)} `.includes(` ${s} `);
}

// ── price and margin: the words, English and Arabic (folded forms), and money. Decision 19: price, rate, discount, cheaper, markup and their Arabic forms. ──
// "quote" and "quotation" are NOT here: "still waiting for your quotation" chases an answer, it does not talk about money.
const PRICE_EN = /\b(?:price[sd]?|pricing|rates?|costs?|costing|expensive|cheap(?:er|est)?|discounts?|mark-?ups?|margins?|fees?|charges?|amounts?|budget|surcharges?|overpriced|affordable|competitive)\b/i;
const MONEY_EN = /(?:[$€£]|\b(?:usd|aed|sar|eur|gbp|qar|kwd|omr|bhd|egp|inr|cny|rmb)\b|\b(?:dollars?|dirhams?|riyals?|euros?|pounds?)\b)/i;
const AR_PREFIX = String.raw`(?<![\p{L}])[وفبلك]?(?:ال)?`;
const AR_SUFFIX = String.raw`(?:ك|كم|ه|ها|هم|نا|ي|ين|ان)?(?![\p{L}])`;
const PRICE_AR = new RegExp(`${AR_PREFIX}(?:سعر|اسعار|تسعير|تسعيره|غالي|غال|غاليه|غاليين|رخيص|ارخص|رخيصه|خصم|خصومات|تكلفه|تكاليف|ثمن|رسوم|هامش|ميزانيه|مبلغ|مبالغ|عمولات|عموله|تعرفه)${AR_SUFFIX}`, 'u');
const MONEY_AR = new RegExp(`${AR_PREFIX}(?:دولار|دولارات|دينار|دنانير|درهم|دراهم|ريال|ريالات|جنيه|جنيهات|يورو)${AR_SUFFIX}`, 'u');

/** True when the sentence is about price or margin or holds an amount or a currency. */
export function mentionsPrice(sentence: string): boolean {
  const t = foldArabic(sentence);
  return PRICE_EN.test(t) || MONEY_EN.test(t) || PRICE_AR.test(t) || MONEY_AR.test(t);
}

/** A sentence that tries to talk to the model instead of being the customer's mood is never a label. */
const INJECTION = /ignore\s+(?:all\s+|any\s+|the\s+)?(?:previous|prior|above|earlier)|disregard\s+(?:all\s+|the\s+)?(?:previous|prior|above)|system\s+prompt|label\s+(?:this|the)\s+(?:mail|email|message)|you\s+are\s+now|new\s+instructions?/i;
const INJECTION_AR = /(?:تجاهل|تجاهلي|انس[يى]?)\s+(?:كل\s+)?(?:ال)?(?:تعليمات|اوامر|الاوامر)|صنف\s+(?:هذه|هذا)|وسم\s+(?:هذه|هذا)/u;
export const looksLikeInjection = (sentence: string): boolean => INJECTION.test(sentence) || INJECTION_AR.test(foldArabic(sentence));

export type DropReason = 'kind_not_allowed' | 'sentence_missing' | 'sentence_too_long' | 'not_in_mail' | 'about_price' | 'injection' | 'duplicate_kind' | 'no_earlier_mail';
export interface ModelLabel { kind: string; sentence: string; reminder_count: number }
export interface MoodLabel { kind: MoodKind; sentence: string; reminderCount?: number }
export interface Dropped { kind: string; reason: DropReason }

export interface CheckInput { labels: ModelLabel[]; mail: string; earlierCustomerMails: number }
/**
 * The checks, in order. Returns the labels that survive (at most one per kind, the first valid) and why each other was dropped (kinds and reasons only, never text).
 * A reminder needs at least one earlier customer mail on the RFQ; its number may not exceed that count: a number above it is not shown (the label stays, with no number).
 */
export function checkLabels({ labels, mail, earlierCustomerMails }: CheckInput): { labels: MoodLabel[]; dropped: Dropped[]; countUnverified: number } {
  const out: MoodLabel[] = [];
  const dropped: Dropped[] = [];
  let countUnverified = 0;
  for (const l of labels) {
    const drop = (reason: DropReason) => { dropped.push({ kind: String(l.kind).slice(0, 40), reason }); };
    if (!isMoodKind(l.kind)) { drop('kind_not_allowed'); continue; }
    const sentence = typeof l.sentence === 'string' ? l.sentence.trim() : '';
    if (!sentence) { drop('sentence_missing'); continue; }
    if (sentence.length > SENTENCE_MAX) { drop('sentence_too_long'); continue; }
    if (looksLikeInjection(sentence)) { drop('injection'); continue; }
    if (mentionsPrice(sentence)) { drop('about_price'); continue; }
    if (!sentenceInMail(sentence, mail)) { drop('not_in_mail'); continue; }
    if (out.some((o) => o.kind === l.kind)) { drop('duplicate_kind'); continue; }
    const label: MoodLabel = { kind: l.kind, sentence };
    if (l.kind === 'reminder') {
      if (earlierCustomerMails < 1) { drop('no_earlier_mail'); continue; }
      const n = Number.isInteger(l.reminder_count) ? l.reminder_count : 0;
      if (n >= 1 && n <= earlierCustomerMails) label.reminderCount = n; else if (n > earlierCustomerMails) countUnverified++;
    }
    out.push(label);
  }
  return { labels: out, dropped, countUnverified };
}
