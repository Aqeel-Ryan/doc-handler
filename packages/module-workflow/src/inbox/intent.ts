/**
 * Sorting an inbound mail into one of ten kinds, with a priority. Plain rules first, English and Arabic; a model may also sort the same mail in
 * shadow mode (shadow.ts) and its answer is only compared, never used, until the owner switches it on. Pure: no database, no network.
 * The order below is the order of precedence: the most specific kind wins, so "booking confirmation" is not read as a booking request.
 */
export const INTENTS = ['pre_alert', 'booking_confirmation', 'bl_instruction', 'booking_request', 'rate_request', 'status_enquiry', 'complaint', 'document_delivery', 'internal', 'not_shipment'] as const;
export type Intent = (typeof INTENTS)[number];
export const PRIORITIES = ['urgent', 'normal', 'low'] as const;
export type Priority = (typeof PRIORITIES)[number];

export const INTENT_LABEL: Record<Intent, string> = {
  pre_alert: 'Pre-alert', booking_confirmation: 'Booking confirmation', bl_instruction: 'B/L instruction', booking_request: 'Booking request', rate_request: 'Rate request',
  status_enquiry: 'Status enquiry', complaint: 'Complaint', document_delivery: 'Documents sent', internal: 'Internal', not_shipment: 'Not about a shipment',
};

export interface MailFacts { from: string | null; subject: string; body: string; attachmentNames?: string[]; internalDomains?: readonly string[] }
export interface Sorted { intent: Intent; priority: Priority; reasons: string[] }

const T = (re: RegExp) => (s: string) => re.test(s);
const NOT_SHIPMENT = /\b(unsubscribe|newsletter|out of office|automatic reply|auto-?reply|delivery status notification|undeliverable|webinar|invoice reminder)\b|(^|[^a-z])(mailer-daemon|postmaster)@|إلغاء الاشتراك|رد تلقائي|خارج المكتب/i;
/** A sender that does not read replies. Carriers send real booking confirmations and pre-alerts from such addresses, so this alone does not make a mail "not shipment". */
const NO_REPLY_SENDER = /(^|[^a-z])(no-?reply|donotreply)@/i;
const PRE_ALERT = T(/\b(pre-?alert|pre alert)\b|إشعار مسبق/i);
const BOOKING_CONFIRMATION = T(/\bbooking (is )?confirm(ed|ation)\b|\bconfirmed booking\b|\bconfirm(ation)? of booking\b|تأكيد (ال)?حجز/i);
const BL_INSTRUCTION = T(/\b(b\/?l|bill of lading) (instruction|instructions|draft|amendment|details)\b|\bshipping instruction(s)?\b|\bsi (instruction|draft)\b|\bdraft b\/?l\b|تعليمات (ال)?بوليصة|مسودة (ال)?بوليصة/i);
const BOOKING_REQUEST = T(/\b(please )?(book|booking request|need a booking|space (needed|request)|request(ing)? (a )?booking|book (a|the|an))\b|\bbook (this|these)\b|طلب حجز|نرغب في حجز|حجز (حاوية|شحنة)/i);
const RATE_REQUEST = T(/\b(rate|rates|quote|quotation|price|pricing|freight cost|how much|offer)\b|عرض سعر|سعر الشحن|أسعار|كم (يكلف|سعر)/i);
const STATUS_ENQUIRY = T(/\b(status|where is|whereabouts|any update|update on|eta\b|etd\b|tracking|track my|has (it|the (container|shipment|cargo)) (arrived|sailed|left)|when (will|does))\b|أين (شحنتي|الحاوية)|حالة (ال)?شحنة|متى (تصل|ستصل)/i);
const COMPLAINT = T(/\b(complaint|complain|damaged|damage|missing cargo|unacceptable|not happy|disappointed|very late|delay(ed)? again|claim|dispute|wrong charge(s)?|overcharg(ed|e))\b|شكوى|تالف|غير مقبول|متأخر جدا/i);
const URGENT = T(/\b(urgent(ly)?|asap|immediately|right away|today|cut-?off (is )?(today|tomorrow)|within the hour)\b|عاجل|فورا|اليوم/i);
const DOC_WORD = T(/\b(invoice|packing list|bill of lading|b\/l|certificate|coo\b|vgm|delivery order|customs declaration|awb|cmr|waybill|manifest|shipping instruction)\b/i);
const DOC_FILE = T(/\.(pdf|xlsx?|jpe?g|png|tiff?)$/i);
const ATTACH_PHRASE = T(/\b(attached|please find|find attached|enclosed|documents? (attached|for)|see attached)\b|مرفق|مرفقات/i);

/** Which kind of mail is this, and how soon? `reasons` says why, in words a person can read. */
export function sortMail(m: MailFacts): Sorted {
  const text = `${m.subject}\n${m.body.slice(0, 2500)}`;
  const subject = m.subject;
  const files = m.attachmentNames ?? [];
  const reasons: string[] = [];
  const done = (intent: Intent, why: string): Sorted => {
    reasons.unshift(why);
    let priority: Priority = intent === 'not_shipment' || intent === 'internal' ? 'low' : 'normal';
    if (intent !== 'not_shipment' && (URGENT(text) || intent === 'complaint')) { priority = 'urgent'; reasons.push(URGENT(text) ? 'it says it is urgent' : 'a complaint comes first'); }
    return { intent, priority, reasons };
  };
  if (NOT_SHIPMENT.test(`${m.from ?? ''}\n${text}`)) return done('not_shipment', 'looks like an automatic or marketing message');
  const domain = m.from?.split('@')[1]?.toLowerCase();
  if (domain && m.internalDomains?.some((d) => d.toLowerCase() === domain)) return done('internal', `from our own domain (${domain})`);
  if (PRE_ALERT(text)) return done('pre_alert', 'it says pre-alert');
  const asksWhere = STATUS_ENQUIRY(text) && /\?/.test(text);
  if (BOOKING_CONFIRMATION(text) && !asksWhere) return done('booking_confirmation', 'it confirms a booking');
  if (BL_INSTRUCTION(text)) return done('bl_instruction', 'it gives instructions for the bill of lading');
  if (COMPLAINT(text)) return done('complaint', 'it complains');
  if (BOOKING_REQUEST(subject) || BOOKING_REQUEST(text.slice(0, 600))) return done('booking_request', 'it asks for a booking');
  if (RATE_REQUEST(subject) || RATE_REQUEST(text.slice(0, 600))) return done('rate_request', 'it asks for a price');
  if (STATUS_ENQUIRY(subject) || (STATUS_ENQUIRY(text) && /\?/.test(text))) return done('status_enquiry', 'it asks where a shipment is');
  if (files.some((f) => DOC_FILE(f)) && (files.some((f) => DOC_WORD(f)) || ATTACH_PHRASE(text) || DOC_WORD(subject))) return done('document_delivery', 'it sends documents');
  if (files.length && ATTACH_PHRASE(text)) return done('document_delivery', 'it says documents are attached');
  return done('not_shipment', NO_REPLY_SENDER.test(m.from ?? '') ? 'an automatic message from a no-reply address, about nothing we can match' : 'nothing in it is about a shipment');
}
