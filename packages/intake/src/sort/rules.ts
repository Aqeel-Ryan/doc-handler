import type { PortResolver } from '@spot/kernel';
import { stripQuoted } from '@spot/mail';
import { ARABIC_SHIPPING, NO_REPLY, NOISE } from '../read/triage.ts';
import { OFFER_OR_BILL } from '../read/enquiry-rules.ts';
import { findRoutes, routeText } from '../read/route.ts';
import { hasArabic } from '../read/text.ts';

/**
 * The words and patterns the sorting rules use (English and Arabic). Pure data and pure functions: no database, no model, no clock.
 * Every rule here is cheap. Which rules OPEN THE BODY is stated in SORT_RULES (the `body` flag): the others look only at the subject, the sender, the conversation, the file names and the
 * mailbox, and the body is not even asked for (sort.ts hands it over lazily, and counts the touches in the result).
 */

/** The codes of the signs (docs/plans/INBOX.md section 4). Codes only: never text. */
export const SIGN_CODES = ['shipping_words', 'route', 'cargo_figures', 'price_ask', 'known_customer', 'known_partner', 'invoice_words', 'attachment_only'] as const;
export type SignCode = (typeof SIGN_CODES)[number];
/** Signs that count on their own. The other two (invoice or statement words, a mail that is only an attachment) count only together with one of these, or in the common mailbox. */
export const STRONG_ALONE: readonly SignCode[] = ['shipping_words', 'route', 'cargo_figures', 'price_ask', 'known_customer', 'known_partner'];

/** Shipping words, English and Arabic. Narrower than the intake reader's keyword list on purpose: bare "rate", "price" and "booking" are asks, not shipping words (see ASK). */
export const SHIPPING = /\b(?:quote|quotation|quoting|enquiry|inquiry|freight|shipment|shipping|fcl|lcl|ftl|ltl|container|containers|cbm|teu|feu|airfreight|awb|pallets?|trucks?|rfq|cargo|consignment|incoterms?|haulage)\b|عرض\s*سعر|شحن|شحنة|حاوية|حاويات|شاحنة|شاحنات|منصات|ميناء|بوليصة|كونتينر|جمارك|تخليص/i;
const SHIPPING_ARABIC = ARABIC_SHIPPING;
/** A file name that says what it is: an enquiry, a packing list, a bill of lading, a booking. */
export const SHIPPING_FILE = /(?:rfq|enquir|inquir|quot|packing[\s_-]?list|bill[\s_-]?of[\s_-]?lading|\bb\/?l\b|\bawb\b|booking|shipment|cargo|container)|طلب|عرض|قائمة|بوليصة/i;
export const CARGO = /\b\d{1,3}\s*[x×*]?\s*(?:20|40|45)\s*['’]?\s*(?:gp|dc|hc|hq|ft|rf|ot)\b|\b\d[\d,.]*\s*(?:kgs?|tons?|tonnes?|cbm|m3|teu|feu)\b|\b(?:fob|cif|exw|cfr|ddp|fcl|lcl)\b|\d[\d,.]*\s*(?:كجم|كغم|طن|متر\s*مكعب)/i;
/** A request for a price: "quote", "rfq", "rate request", "how much", "price for", and the Arabic "عرض سعر", "مطلوب سعر". */
export const ASK = /\b(?:quot(?:e|es|ation|ing)|rfq|rate request|rates?\b[^.\n]{0,20}\b(?:for|from|to)|pls quote|please quote|can you ship|how much (?:to|for|would)|price for|cost (?:to|of) ship|your best rates?|need (?:a )?(?:rates?|quote))|عرض\s*سعر|مطلوب\s*سعر|نحتاج\s*سعر|نرجو\s*(?:عرض|تزويدنا)|كم\s*سعر|سعر\s*شحن/i;
/** "invoice" and "statement" words (weak). */
export const INVOICE = /\b(?:invoice|invoices|statement of account|statement|soa|remittance|payment advice|credit note)\b|فاتورة|كشف\s*حساب|إشعار\s*دائن/i;
const ONLY_ATTACHED = /^(?:(?:please\s+)?(?:find|see)\s+(?:the\s+)?attach(?:ed|ment)s?|pfa|attached|فيما\s*يلي|مرفق|تجدون\s*المرفق|انظر\s*المرفق)[\s.!،,]*$/i;
/** Mail that only says itself to be automatic, from the headers: a no-reply sender, a bulk or list header, an auto-submitted flag. Never a sign. */
export const isAutomatic = (f: { from: string | null; subject: string; listUnsubscribe?: boolean; precedenceBulk?: boolean; autoSubmitted?: boolean }): boolean =>
  !!f.listUnsubscribe || !!f.precedenceBulk || !!f.autoSubmitted || (!!f.from && NO_REPLY.test(f.from)) || NOISE.test(f.subject);
/** The body-side marker (an unsubscribe line, a newsletter footer, an auto-reply text): same words, over the first 4,000 characters. */
export const autoInBody = (body: string): boolean => NOISE.test(body.slice(0, 4000));

export const hasShipping = (text: string): boolean => SHIPPING.test(text) || SHIPPING_ARABIC.test(text);
export const hasCargo = (text: string): boolean => CARGO.test(text);
export const hasAsk = (text: string): boolean => ASK.test(text);
export const hasInvoice = (text: string): boolean => INVOICE.test(text);
export const isBillOrOffer = (text: string): boolean => OFFER_OR_BILL.test(text);
/** A text can hold a route only if it has a cue word or arrow: the place resolver is not even loaded for the rest. */
export const ROUTE_CUE = /\bfrom\b|\bex\b|\bto\b|->|→|–|إلى|الى|من\s/i;
export function hasRoute(text: string, resolver?: PortResolver): boolean {
  if (!resolver) return /\bfrom\s+\S+.{0,40}?\bto\s+\S+/i.test(text);
  try { return findRoutes(hasArabic(text) ? routeText(text) : text, resolver).length > 0; } catch { return false; }
}
/** The body says nothing but "see attached" (or nothing) once quoted history and the signature are cut. */
export const bodyIsOnlyAttachment = (body: string): boolean => {
  const t = stripQuoted(body).replace(/\s+/g, ' ').trim();
  return t.length === 0 || (t.length <= 60 && ONLY_ATTACHED.test(t));
};

/**
 * The rules, in the order they run. `body: true` = this rule OPENS THE BODY (reads the mail's text); every other rule works from the subject, the sender, the conversation, the file names
 * and the mailbox alone. The sort stops at the first rule that settles it, so a mail settled before the first `body: true` rule never has its body touched.
 */
export const SORT_RULES = [
  { id: 'own_mail', body: false, says: 'sent from this mailbox itself: ordinary' },
  { id: 'automatic_header', body: false, says: 'no-reply sender, bulk or list header, newsletter or auto-reply words in the subject: ordinary (never a sign by itself)' },
  { id: 'link_keys', body: false, says: 'the conversation, or a Message-ID it answers, is on an RFQ: rfq_linked' },
  { id: 'ref_in_subject', body: false, says: 'an RFQ reference in the subject: rfq_linked' },
  { id: 'known_sender', body: false, says: 'the sender is a known customer contact or partner: known_party' },
  { id: 'subject_words', body: false, says: 'shipping words, a route, cargo figures or a price ask in the subject: sign' },
  { id: 'file_names', body: false, says: 'a file name that says enquiry, packing list, bill of lading, booking: sign' },
  { id: 'weak_in_common_mailbox', body: false, says: 'invoice or statement words (subject or file name) in the common mailbox: sign' },
  { id: 'body_automatic', body: true, says: 'an unsubscribe line or auto-reply wording in the body: ordinary' },
  { id: 'ref_in_body', body: true, says: 'an RFQ reference in the new text of the body: rfq_linked' },
  { id: 'body_words', body: true, says: 'shipping words, a route, cargo figures or a price ask in the body: sign' },
  { id: 'body_only_attachment', body: true, says: 'the body is only "see attached" and a file came with it: counts with another sign, or in the common mailbox' },
  { id: 'body_invoice_words', body: true, says: 'invoice or statement words in the body: counts with another sign, or in the common mailbox' },
] as const;
export type SortRuleId = (typeof SORT_RULES)[number]['id'];
export const BODY_RULES: ReadonlySet<string> = new Set(SORT_RULES.filter((r) => r.body).map((r) => r.id));
