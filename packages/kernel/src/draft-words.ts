/**
 * Small pure rules for the mail the product DRAFTS for a customer (decision 37 item 6: templates in the customer's language, greeting them by name, no model-written prose).
 * Used by every draft writer (the questions draft, the quotation cover, the reminders), so they cannot disagree.
 */
export type DraftLanguage = 'en' | 'ar' | 'both';

/** How many earlier RFQs of a customer must show a habit before it is used (decision 37 item 5: "only when at least 3 earlier RFQs support it"). */
export const HABIT_MIN_RFQS = 3;

const looksLikeAddress = (s: string) => /@|https?:|www\./i.test(s);

/**
 * The name a customer is greeted by: the contact's own name when there is one, else the company's. A name that is really an address or a web link (the contact was saved under their
 * email), has no letters, or is very long is never used; with nothing usable the greeting has no name ('' : the caller writes "Hello,").
 */
export function greetingName(contact: string | null | undefined, company: string | null | undefined): string {
  for (const n of [contact, company]) {
    const t = (n ?? '').replace(/\s+/g, ' ').trim();
    if (t && t.length <= 80 && /\p{L}/u.test(t) && !looksLikeAddress(t)) return t;
  }
  return '';
}

/**
 * The language of a draft for a customer. In order: what a person recorded on the customer (Arabic or both); the language the customer's earlier RFQs show (a habit, only with at least
 * HABIT_MIN_RFQS of them, worked out by the caller); the language of this customer's mail (Arabic script); otherwise English, the safe default (the ask-once question 8 comes in step 3d).
 */
export function pickDraftLanguage(o: { customerLanguage: string | null | undefined; habit: DraftLanguage | null; mailIsArabic: boolean | null; /** The person's ask-once choice 8: the language when nothing at all says which (no customer language, no habit, no mail text). */ whenUnknown?: DraftLanguage }): DraftLanguage {
  if (o.customerLanguage === 'ar' || o.customerLanguage === 'both') return o.customerLanguage;
  if (o.habit) return o.habit;
  if (o.mailIsArabic) return 'ar';
  if (o.mailIsArabic === null) return o.whenUnknown ?? 'en';
  return 'en';
}
