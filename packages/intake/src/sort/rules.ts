import type { PortResolver } from '@spot/kernel';
import { stripQuoted } from '@spot/mail';
import { NO_REPLY, NOISE } from '../read/triage.ts';
import { OFFER_OR_BILL } from '../read/enquiry-rules.ts';
import { findRoutes, routeText } from '../read/route.ts';
import { hasArabic, plainDigits } from '../read/text.ts';

/**
 * The words and patterns the sorting rules use (English and Arabic). Pure data and pure functions: no database, no model, no clock.
 * Every rule here is cheap. Which rules OPEN THE BODY is stated in SORT_RULES (the `body` flag): the others look only at the subject, the sender, the conversation, the file names and the
 * mailbox, and the body is not even asked for (sort.ts hands it over lazily, and counts the touches in the result).
 */

/**
 * THE ARABIC WORD LISTS (the ask, the shipping words, the file words, the not-a-request words, the lane question) are AI-WRITTEN and have not been read by a native freight speaker: both RFQs the held-out
 * sets lost were Arabic, and this is where the gaps are. A native reader of these lists is on docs/LATER-ARABIC.md (top) and docs/END-CHECKLIST.md, because it changes SORTING, not only wording.
 */
/** The codes of the signs (docs/plans/INBOX.md section 4). Codes only: never text. */
/** What a partner's rate reply looks like: a money amount, or the words rates are given in. (Rules only; used for a known partner's mail that no RFQ holds.) */
export const RATE_SIGNS = /(?:USD|EUR|AED|QAR|SAR|GBP|US\$|\$|€)\s?\d[\d,.]*|\d[\d,.]*\s?(?:USD|EUR|AED|QAR|SAR|GBP)\b|\b(?:all[- ]in|per (?:container|cbm|kg|teu|feu|pallet|shipment)|valid(?:ity)? (?:until|till)|transit time|free days|ocean freight|surcharges?|rate (?:is|are))\b|دولار|درهم|ريال|يورو|صالح\s*حتى|مدة\s*العبور|أجرة\s*الشحن/i;
export const hasRateSigns = (text: string): boolean => RATE_SIGNS.test(scrubAddresses(plainDigits(text)));

export const SIGN_CODES = ['shipping_words', 'route', 'cargo_figures', 'price_ask', 'known_customer', 'known_partner', 'invoice_words', 'attachment_only', 'lane_question', 'partner_reply_unlinked'] as const;
export type SignCode = (typeof SIGN_CODES)[number];
/** Signs that count on their own. The other two (invoice or statement words, a mail that is only an attachment) count only together with one of these, or in the common mailbox. */
export const STRONG_ALONE: readonly SignCode[] = ['shipping_words', 'route', 'cargo_figures', 'price_ask', 'known_customer', 'known_partner', 'lane_question'];

/**
 * Shipping words, English and Arabic: the NOUNS of moving cargo. Narrower than the intake reader's keyword list on purpose: bare "rate", "price" and "booking" are asks, not shipping words (see ASK), and
 * the words of an ask itself ("quote", "quotation", "enquiry", "rfq", "عرض سعر") are NOT shipping words either: counting "please quote" as both an ask and a shipping word made every bare "please quote" settle
 * as an RFQ with nothing to read in it (rule change 4 against set A: docs/records/SORTER-HELDOUT.md).
 */
export const SHIPPING = /\b(?:freight|shipment|shipments|shipping|fcl|lcl|ftl|ltl|container|containers|cbm|teu|feu|airfreight|awb|pallets?|trucks?|cargo|consignment|incoterms?|haulage)\b|شحن|شحنة|حاوية|حاويات|حاويتين|حاويتان|شاحنة|شاحنات|شاحنتين|منصات|طبلية|طبليات|ميناء|بوليصة|كونتينر|جمارك|تخليص|حجز|بضاعة|بضائع|حمولة|طرد|طرود|نقل\s*(?:بري|بحري|جوي|البضائع|الشحنات|حاويات)|تصدير|استيراد|ترانزيت|ناقل(?:ة)?\s*(?:بحرية|جوية)|فاتورة\s*تجارية|مانيفست/i;
/** A file name that says what it is: an enquiry, a packing list, a bill of lading, a booking. */
export const SHIPPING_FILE = /(?:rfq|enquir|inquir|quot|packing[\s_-]?list|bill[\s_-]?of[\s_-]?lading|\bb\/?l\b|\bawb\b|booking|shipment|cargo|container)|طلب|عرض|قائمة|بوليصة|استفسار|استعلام|تسعير|تفاصيل|شحنة|الشحنة|حاوية|حجز|مواصفات/i;
/** A file name that says it IS a request (not a packing list or a bill of lading): an enquiry, an RFQ, a quote request, "طلب". */
export const REQUEST_FILE = /rfq|enquir|inquir|quot|request|طلب|استفسار|استعلام|تسعير|عرض\s*سعر/i;
/**
 * Cargo figures: container size and type, a quantity with a unit (weight, volume, pieces, pallets, trucks, containers), an incoterm. The text is read with Arabic-Indic digits turned into plain ones
 * (rule change 1 against set A), and Arabic units are named ("٢٤ طن", "٨ طبليات", "٢٠ قدم").
 */
export const CARGO = /\b\d{1,3}\s*[x×*]?\s*(?:20|40|45)\s*['’]?\s*(?:gp|dc|hc|hq|ft|rf|ot)\b|\b\d[\d,.]*\s*(?:kgs?|tons?|tonnes?|cbm|m3|teu|feu|pallets?|trucks?|containers?|cartons?|pcs|pieces)\b|\b\d{1,3}\s*t\b|\b(?:fob|cif|exw|cfr|ddp|fcl|lcl)\b|\d[\d,.]*\s*(?:كجم|كغم|طن|متر\s*مكعب|طبلية|طبليات|شاحنة|شاحنات|حاوية|حاويات|قدم|صندوق|صناديق|كرتون)/i;
/**
 * An ask of us: for a price or for our help to move cargo. English: "quote", "rfq", "enquiry", "rate for/from/to", "how much", "what is/would ... cost/price/rate", "price for", "your price/rate/cost", "can you
 * (help, handle, arrange, ship, move)", "who can help", "need/want/looking to ship or move", "kindly advise". Arabic: "عرض سعر", "كم السعر/التكلفة", "ما هو سعركم", "بكم", "تفيدونا بالتكلفة", "نبغى/نريد نشحن",
 * "تقدرون", "هل يمكنكم". (Rule changes 2 and 3 against set A.)
 */
export const ASK = new RegExp([
  String.raw`\b(?:quot(?:e|es|ation|ing)|rfq|enquiry|inquiry|rate request|rates?\b[^.\n]{0,20}\b(?:for|from|to)|pls quote|please quote|can you (?:ship|help|handle|arrange|move|assist|transport|offer)|how much (?:to|for|would|is|does|will)|price for|cost (?:to|of|for) ship|your (?:best )?(?:rates?|prices?|costs?)|need (?:a )?(?:rates?|quote)|who can (?:help|handle|move|ship)|(?:what|how)[^.?\n]{0,25}\b(?:cost|price|rate)s?\b|(?:need|want|looking|wish|would like|have \d+[^.\n]{0,40}) to (?:ship|move|send|transport|haul)|kindly (?:advise|revert)|please (?:advise|revert))`,
  String.raw`عرض\s*(?:ال)?(?:سعر|أسعار|اسعار)|طلب\s*(?:ال)?(?:تسعير|تسعيرة|عرض\s*(?:ال)?(?:سعر|أسعار|اسعار)|أسعار|اسعار|استفسار|استعلام)|تسعير|استفسار\s*(?:عن|بخصوص)\s*(?:ال)?(?:سعر|أسعار|شحن|نقل|تكلفة)|استعلام\s*(?:عن)?\s*(?:ال)?(?:سعر|أسعار)|(?:أفضل|احسن|أحسن|اقل|أقل)\s*(?:ال)?(?:سعر|أسعار|اسعار|تكلفة)|(?:إرسال|ارسال|تزويدنا\s*ب|إفادتنا\s*ب|افادتنا\s*ب|أرسلوا|ارسلوا)\s*(?:لنا\s*)?(?:ال)?(?:سعر|أسعار|اسعار|عرض)|(?:^|[\s،؟,.])بكم\s+(?:ال)?(?:شحن|سعر|نقل|تكلفة|تسعير|حاوية|طن)|كم\s*(?:سيكلف|ستكلف|يكلف|تكلف|تبلغ|يبلغ)|ما\s*(?:هي\s*)?(?:ال)?(?:تكلفة|تكلفه|أسعار|اسعار|اجرة|أجرة)|أسعاركم|اسعاركم|تسعيرتكم|(?:هل\s*)?(?:تستطيعون|يمكنكم|بإمكانكم)\s*(?:ال)?(?:شحن|نقل|ترتيب|تخليص|توفير)|(?:نرغب|نود|نريد|نحتاج)\s*(?:في|ب)?\s*(?:شحن|نقل|ترتيب)|لدينا\s*شحنة|يرجى\s*(?:إفادتنا|افادتنا|تزويدنا)|التكرم\s*ب(?:إفادتنا|افادتنا|تزويدنا)|مطلوب\s*سعر|نحتاج\s*سعر|نرجو\s*(?:عرض|تزويدنا|إفادتنا)|كم\s*(?:ال)?(?:سعر|تكلفة|تكلفه|أجرة|اجره)|ما\s*(?:هو|هي)?\s*سعر|سعركم|(?:تفيدونا|إفادتنا|افيدونا)\s*ب(?:ال)?(?:سعر|تكلفة|تكلفه|أسعار)|(?:نبغى|نبي|نريد|نحتاج|ابغى|أريد|نود)\s*(?:أن\s*|ان\s*)?(?:ن)?(?:شحن|نقل)|تقدرون|هل\s*(?:يمكنكم|تستطيعون|بإمكانكم)|سعر\s*شحن`,
].join('|'), 'i');
/**
 * Mail that is ABOUT cargo but is not a request: a status or arrival notice, a tracking update, a job application, a supplier's offer of its own services, a rate bulletin. English and Arabic. Used on the
 * SUBJECT: with such a subject and no ask anywhere, the mail is ordinary (rule change 5 against set A). An ask ("please quote", "how much") anywhere in the mail overrides it.
 */
export const NOT_A_REQUEST = new RegExp([
  String.raw`\b(?:status update|shipment status|tracking|track and trace|has (?:arrived|been delivered|departed|been shipped|been loaded)|delivered|delivery (?:notice|notification|confirmation|order)|arrival notice|your (?:shipment|order|booking|container|cargo|parcel|package|delivery)|application|applying for|curriculum vitae|resume|cv|vacanc(?:y|ies)|job (?:opening|application)|special offer|(?:year-end|seasonal|limited|summer|winter|promotional) offer|offer(?:s)? (?:on|for)|promotion|discount|clearance|gated (?:in|out)|discharged|loaded on board|vessel (?:arrival|departure|schedule)|our services|company profile|price list|rate sheet|rate (?:update|advisory|notice)|general rate increase|surcharge)\b`,
  String.raw`تحديث\s*حالة|حالة\s*الشحنة|تتبع|وصلت\s*شحنتكم|تم\s*(?:تحميل|تسليم|توصيل|شحن)|إشعار\s*(?:وصول|تسليم)|طلب\s*توظيف|سيرة\s*ذاتية|التقديم\s*(?:على|لوظيفة)|وظيفة|شاغر|عرض\s*خاص|عروض|خصم|تخفيضات|وصول\s*(?:ال)?شحنة|تحديث\s*:|خدماتنا|قائمة\s*أسعار|النشرة|نشرة`,
].join('|'), 'i');
/** A back-reference to an earlier shipment instead of a description ("same as before", "as last time", "نفس السابق"): with no route and no cargo figures a person must say which one (rule change 7 against set A). */
export const VAGUE_REF = /\b(?:same as (?:before|last|previous|usual|the last)|as (?:before|usual|last time)|like (?:last time|before)|the usual)\b|نفس\s*(?:السابق|الشحنة|العرض|الطلب)|كالمعتاد|مثل\s*(?:السابق|المرة\s*(?:الماضية|السابقة))/i;
/** "invoice" and "statement" words (weak). */
export const INVOICE = /\b(?:invoice|invoices|statement of account|statement|soa|remittance|payment advice|credit note)\b|فاتورة|كشف\s*حساب|إشعار\s*دائن/i;
const ONLY_ATTACHED = /^(?:(?:please\s+)?(?:find|see)\s+(?:the\s+)?attach(?:ed|ment)s?|pfa|attached|فيما\s*يلي|مرفق|تجدون\s*المرفق|انظر\s*المرفق)[\s.!،,]*$/i;
/** Mail that only says itself to be automatic, from the headers: a no-reply sender, a bulk or list header, an auto-submitted flag. Never a sign. */
export const NO_REPLY_SENDER = NO_REPLY;
export const NOISE_SUBJECT = NOISE;
/** The list headers: List-Unsubscribe, List-Id, Precedence bulk or list. Mail that carries one is ordinary, whatever the subject says (owner's answer 2, 5 Dec 2026). */
export const hasListHeader = (f: { listUnsubscribe?: boolean; listId?: boolean; precedenceBulk?: boolean }): boolean => !!f.listUnsubscribe || !!f.listId || !!f.precedenceBulk;
/**
 * Automatic mail (owner's B1, 6 Dec 2026): a list header (List-Unsubscribe, List-Id, Precedence bulk or list), Auto-Submitted other than `auto-generated` (an auto-reply), a no-reply sender, newsletter
 * words in the subject. `Auto-Submitted: auto-generated` is NO verdict by itself: a purchasing system or a ticket tool writes it on real requests, so such a mail with no list header is sorted like any other
 * (the subject first, the body only when the subject does not settle it).
 */
export const isAutomatic = (f: { from: string | null; subject: string; listUnsubscribe?: boolean; listId?: boolean; precedenceBulk?: boolean; autoSubmitted?: boolean; autoGenerated?: boolean }): boolean =>
  hasListHeader(f) || (!!f.autoSubmitted && !f.autoGenerated) || (!(f.autoSubmitted && f.autoGenerated) && !!f.from && NO_REPLY.test(f.from)) || NOISE.test(f.subject);
/** The body-side marker (an unsubscribe line, a newsletter footer, an auto-reply text): same words, over the first 4,000 characters. */
export const autoInBody = (body: string): boolean => NOISE.test(body.slice(0, 4000));

/** Words are never matched inside an email address, a domain or a web address ("freight@x.example", "www.quote-now.example"): owner's answer 5. */
const ADDRESS = /[^\s<>()"',;:]+@[^\s<>()"',;]+|\b(?:https?:\/\/|www\.)[^\s<>()"']+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:example|test|com|net|org|ae|sa|qa|om|kw|bh|co|io)\b/gi;
export const scrubAddresses = (text: string): string => text.replace(ADDRESS, ' ');
/** "Do you ship to Dar es Salaam?", "هل تخدمون خط ...؟": a question whether we serve a lane, with no cargo. A sign that never settles (owner's answer 5): a Possible RFQ. */
export const LANE_QUESTION = new RegExp([
  String.raw`\b(?:do|does|can|could|will) (?:you|your (?:company|team)|fastlane\w*) (?:also )?(?:ship|serve|cover|handle|deliver|operate|move|go|run|offer|service|have)\b[^.?\n]{0,40}\b(?:to|from|in|on|lane|route|service|services)\b|\bdo you (?:serve|cover|operate) (?:this|that|the)? ?(?:lane|route|destination)\b|\b(?:is|are) .{0,30}\b(?:lane|route|destination)s? (?:covered|served|available)\b`,
  String.raw`هل\s*(?:(?:ت|ي)(?:شحنون|خدمون|غطون|وصلون|نقلون|عملون)|لديكم|عندكم|تخدمون|تغطون)[^.؟?\n]{0,40}|هل\s*(?:يمكنكم|تقدرون|بإمكانكم)\s*(?:الشحن|النقل|التوصيل)\s*(?:إلى|الى|من)`,
].join('|'), 'i');
export const hasLaneQuestion = (text: string): boolean => LANE_QUESTION.test(scrubAddresses(text));
export const hasShipping = (text: string): boolean => SHIPPING.test(scrubAddresses(text));
export const hasCargo = (text: string): boolean => CARGO.test(plainDigits(scrubAddresses(text)));
/** "Please quote the invoice number" tells the reader to CITE something: it is not a request for a price. */
const CITE = /\b(?:quote|quoting|cite|state|mention|include)\s+(?:the |your |our |this |that )?(?:invoice|reference|ref|number|no\.|po|order|account|payment|bill)\b/gi;
export const hasAsk = (text: string): boolean => ASK.test(scrubAddresses(text).replace(CITE, ' '));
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
  { id: 'partner_reply_unlinked', body: false, says: 'a known partner writes, no RFQ holds the mail, and it answers a mail sent from our own domain: "Partner reply, not linked" (the body is not opened)' },
  { id: 'body_partner_reply', body: true, says: 'a known partner writes, no RFQ holds the mail, the body carries rate signs and asks nothing of us: "Partner reply, not linked"' },
  { id: 'sent_mail', body: false, says: 'in the Sent folder and on no RFQ we hold: ordinary (Sent mail is only ever linked to an existing RFQ, never makes an RFQ or a Possible RFQ)' },
  { id: 'own_mail', body: false, says: 'sent from this mailbox itself: ordinary' },
  { id: 'automatic_header', body: false, says: 'a list header (List-Unsubscribe, List-Id, Precedence bulk or list), Auto-Submitted other than auto-generated (an auto-reply), a no-reply sender (except on an auto-generated mail), newsletter or auto-reply words in the subject: ordinary, whatever the subject says' },
  { id: 'link_keys', body: false, says: 'the conversation, or a Message-ID it answers, is on an RFQ: rfq_linked' },
  { id: 'ref_in_subject', body: false, says: 'an RFQ reference in the subject: rfq_linked' },
  { id: 'inside_sender', body: false, says: 'a colleague writes with a request: an ask for a price, or a forward that carries a sign of a request: settled as an RFQ (the body is read only when the subject does not show it)' },
  { id: 'known_sender', body: false, says: 'the sender is a known customer contact or partner: known_party' },
  { id: 'subject_words', body: false, says: 'shipping words, a route, cargo figures or a price ask in the subject: sign' },
  { id: 'file_names', body: false, says: 'a file name that says enquiry, packing list, bill of lading, booking: sign' },
  { id: 'body_automatic', body: true, says: 'an unsubscribe line or auto-reply wording in the body: ordinary' },
  { id: 'ref_in_body', body: true, says: 'an RFQ reference in the new text of the body: rfq_linked' },
  { id: 'not_a_request', body: true, says: 'a status or arrival notice, a job application, a supplier\'s offer of services or an invoice in the SUBJECT, and no ask anywhere in the mail: ordinary' },
  { id: 'body_allot_line', body: true, says: 'in the common mailbox a colleague\'s allot line on the first line of the new text: settled as an RFQ (decision 4)' },
  { id: 'body_inside_sender', body: true, says: 'a colleague writes and the body shows the request (an ask, or a forward that carries a sign): settled as an RFQ' },
  { id: 'sign_unsettled', body: true, says: 'a sign in the subject or the sender that does not settle it, and the body showed nothing more: a Possible RFQ' },
  { id: 'body_words', body: true, says: 'shipping words, a route, cargo figures or a price ask in the body: sign' },
  { id: 'body_only_attachment', body: true, says: 'the body is only "see attached" and a file came with it: in the common mailbox a Possible RFQ (a person clicks); in a personal mailbox it counts only with another sign' },
] as const;
export type SortRuleId = (typeof SORT_RULES)[number]['id'];
export const BODY_RULES: ReadonlySet<string> = new Set(SORT_RULES.filter((r) => r.body).map((r) => r.id));
