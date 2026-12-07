// The words of the mail the company writes: a subject and a body per kind and language, with {{placeholders}}. PURE: nothing here reads a row.
// The code holds the built-in wording; the company's own is a row in email_template (templates-service.ts). A kind that goes to a PARTNER can never carry a placeholder
// that could hold the customer: the partner never learns who the customer is.
import { QuotingError } from '../errors.ts';

export const TEMPLATE_KINDS = ['quotation', 'customer_questions', 'customer_reminder', 'partner_request', 'partner_reminder', 'partner_followup'] as const;
export type TemplateKind = (typeof TEMPLATE_KINDS)[number];
export type TemplateLanguage = 'en' | 'ar';
export const TEMPLATE_LANGUAGES: TemplateLanguage[] = ['en', 'ar'];
export const PARTNER_KINDS: readonly TemplateKind[] = ['partner_request', 'partner_reminder', 'partner_followup'];
/** Every kind of message that goes to a PARTNER: the three with Owner-editable templates, and the two that follow a won RFQ (the protection document and the booking confirmation, whose words are fixed in code: round 2.3). */
export const PARTNER_MESSAGE_KINDS: readonly string[] = [...PARTNER_KINDS, 'partner_protection', 'partner_booking'];
export const isPartnerKind = (k: string): boolean => PARTNER_MESSAGE_KINDS.includes(k);

/** What could identify the customer or the person who asked: never allowed in a partner-facing template. */
export const CUSTOMER_PLACEHOLDERS = ['customer_name', 'contact', 'contact_name', 'email', 'customer_email', 'customer_ref', 'customer', 'requester'] as const;

const CUSTOMER_KIND_VARS = ['customer_name', 'reference', 'route', 'signature', 'company_name'];
const PARTNER_KIND_VARS = ['reference', 'route', 'mode', 'cargo', 'deadline', 'partner_name', 'signature', 'company_name'];
export const ALLOWED_PLACEHOLDERS: Record<TemplateKind, string[]> = {
  quotation: [...CUSTOMER_KIND_VARS, 'price', 'valid_until', 'valid_days', 'legs', 'exclusions', 'payment_terms', 'replaces'],
  customer_questions: [...CUSTOMER_KIND_VARS, 'questions', 'assumptions'],
  customer_reminder: [...CUSTOMER_KIND_VARS, 'valid_until'],
  partner_request: PARTNER_KIND_VARS,
  partner_reminder: PARTNER_KIND_VARS,
  partner_followup: [...PARTNER_KIND_VARS, 'question'],
};

const RE = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;
export const placeholdersIn = (text: string): string[] => [...new Set([...text.matchAll(RE)].map((m) => m[1]!.toLowerCase()))];

export interface TemplateText { subject: string; body: string }

/** Throws QuotingError('invalid') naming the placeholder: an unknown one for the kind, or (partner kinds) one that could carry the customer. */
export function validateTemplate(kind: string, t: TemplateText): void {
  if (!(TEMPLATE_KINDS as readonly string[]).includes(kind)) throw new QuotingError('invalid', 'That kind of email is not known.');
  const k = kind as TemplateKind;
  if (!t.subject.trim()) throw new QuotingError('invalid', 'The subject cannot be empty.');
  if (!t.body.trim()) throw new QuotingError('invalid', 'The text cannot be empty.');
  if (t.subject.length > 300) throw new QuotingError('invalid', 'The subject is too long (300 characters at most).');
  if (t.body.length > 8000) throw new QuotingError('invalid', 'The text is too long (8,000 characters at most).');
  if (/[\r\n]/.test(t.subject)) throw new QuotingError('invalid', 'The subject must be one line.');
  for (const p of placeholdersIn(`${t.subject}\n${t.body}`)) {
    if (isPartnerKind(k) && (CUSTOMER_PLACEHOLDERS as readonly string[]).includes(p)) throw new QuotingError('invalid', `{{${p}}} cannot be used in a message to a partner: a partner never sees the customer.`);
    if (!ALLOWED_PLACEHOLDERS[k].includes(p)) throw new QuotingError('invalid', `{{${p}}} is not a placeholder this email can use. You can use: ${ALLOWED_PLACEHOLDERS[k].map((x) => `{{${x}}}`).join(', ')}.`);
  }
}

export type TemplateVars = Partial<Record<string, string | number | null | undefined>>;

/** Fills the placeholders. A value that is missing becomes empty (and a line that held only that is dropped). The built-in wording is used when no text is given. */
export function renderTemplate(kind: TemplateKind, language: TemplateLanguage, vars: TemplateVars, text?: TemplateText): TemplateText {
  const t = text ?? defaultTemplate(kind, language);
  const fill = (s: string) => s.replace(RE, (_m, name: string) => String(vars[name.toLowerCase()] ?? ''));
  const clean = (s: string) => s.split('\n').map((l) => l.replace(/[ \t]+$/g, '')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return { subject: fill(t.subject).replace(/\s+/g, ' ').trim(), body: clean(fill(t.body)) };
}

const D = (subject: string, body: string): TemplateText => ({ subject, body });
const DEFAULTS: Record<TemplateKind, Record<TemplateLanguage, TemplateText>> = {
  quotation: {
    en: D('Quotation {{reference}}: {{route}}', 'Dear {{customer_name}},\n\nThank you for your enquiry. Our quotation is attached.\n\n{{replaces}}\n\nRoute: {{route}}\nPrice: {{price}}\nValid until: {{valid_until}} ({{valid_days}})\n{{payment_terms}}\n\n{{legs}}\n\n{{exclusions}}\n\nTo go ahead, reply to this email and keep {{reference}} in the subject.\n\nKind regards,\n{{signature}}'),
    ar: D('عرض سعر {{reference}}: {{route}}', 'السيد/السيدة {{customer_name}}،\n\nشكراً لاستفساركم. عرض السعر مرفق.\n\n{{replaces}}\n\nالمسار: {{route}}\nالسعر: {{price}}\nساري حتى: {{valid_until}} ({{valid_days}})\n{{payment_terms}}\n\n{{legs}}\n\n{{exclusions}}\n\nللمتابعة يرجى الرد على هذه الرسالة مع إبقاء {{reference}} في العنوان.\n\nمع أطيب التحيات،\n{{signature}}'),
  },
  customer_questions: {
    en: D('Re: {{reference}}: a few questions', 'Dear {{customer_name}},\n\nThank you for your request {{reference}} ({{route}}). To price it we need you to confirm:\n\n{{questions}}\n\n{{assumptions}}\n\nKind regards,\n{{signature}}'),
    ar: D('رد: {{reference}}: بعض الأسئلة', 'السيد/السيدة {{customer_name}}،\n\nشكراً لطلبكم {{reference}} ({{route}}). لنتمكن من التسعير نرجو تأكيد ما يلي:\n\n{{questions}}\n\n{{assumptions}}\n\nمع أطيب التحيات،\n{{signature}}'),
  },
  customer_reminder: {
    en: D('Reminder: {{reference}} {{route}}', 'Dear {{customer_name}},\n\nA gentle reminder about {{reference}} ({{route}}). Our quotation is valid until {{valid_until}}. Please tell us if you would like to go ahead, or if anything needs to change.\n\nKind regards,\n{{signature}}'),
    ar: D('تذكير: {{reference}} {{route}}', 'السيد/السيدة {{customer_name}}،\n\nتذكير لطيف بخصوص {{reference}} ({{route}}). عرض السعر ساري حتى {{valid_until}}. نرجو إبلاغنا إن رغبتم بالمتابعة أو إن كان هناك ما يلزم تعديله.\n\nمع أطيب التحيات،\n{{signature}}'),
  },
  partner_request: {
    en: D('Rate request {{reference}}: {{route}}', 'Dear {{partner_name}},\n\nPlease quote for the shipment below.\n\nRoute: {{route}}\nService: {{mode}}\nCargo: {{cargo}}\nPlease reply by {{deadline}}.\n\nKind regards,\n{{signature}}'),
    ar: D('طلب سعر {{reference}}: {{route}}', 'السادة {{partner_name}}،\n\nنرجو تزويدنا بسعر للشحنة التالية.\n\nالمسار: {{route}}\nالخدمة: {{mode}}\nالبضاعة: {{cargo}}\nنرجو الرد قبل {{deadline}}.\n\nمع أطيب التحيات،\n{{signature}}'),
  },
  partner_reminder: {
    en: D('Reminder: rate request {{reference}}', 'Dear {{partner_name}},\n\nA reminder about our request {{reference}} ({{route}}). Please send your rate by {{deadline}}, or tell us if you cannot quote.\n\nKind regards,\n{{signature}}'),
    ar: D('تذكير: طلب سعر {{reference}}', 'السادة {{partner_name}}،\n\nتذكير بطلبنا {{reference}} ({{route}}). نرجو إرسال السعر قبل {{deadline}} أو إبلاغنا إن لم تتمكنوا من التسعير.\n\nمع أطيب التحيات،\n{{signature}}'),
  },
  partner_followup: {
    en: D('Re: rate request {{reference}}', 'Dear {{partner_name}},\n\nThank you for your reply on {{reference}} ({{route}}).\n\n{{question}}\n\nKind regards,\n{{signature}}'),
    ar: D('رد: طلب سعر {{reference}}', 'السادة {{partner_name}}،\n\nشكراً لردكم بخصوص {{reference}} ({{route}}).\n\n{{question}}\n\nمع أطيب التحيات،\n{{signature}}'),
  },
};
export const defaultTemplate = (kind: TemplateKind, language: TemplateLanguage): TemplateText => ({ ...DEFAULTS[kind][language] });

/** Sample data for the preview on the settings page: made-up names only. */
export const SAMPLE_VARS: Record<string, string> = {
  customer_name: 'Sample Trading Co.', reference: 'RFQ-2026-0042', route: 'Shanghai to Hamad Port', price: 'USD 1,450.00', valid_until: '20 Dec 2026', payment_terms: 'Payment terms: Payment within 30 days', exclusions: '', signature: 'Your name\nYour company', company_name: 'Your company',
  questions: '1. Is the cargo ready on 10 Dec?', assumptions: 'We took the Incoterm as FOB.', partner_name: 'Sample Shipping Line', mode: 'FCL', cargo: '1 x 40HC, general cargo', deadline: '12 Dec 2026', question: 'Could you confirm the transit time?',
};

/** The sentence of a REVISED quotation (decision 53): it says that it replaces the earlier one, by the day that one was sent and its version. The Arabic is AI-written and waits for native review (LATER-ARABIC.md). */
export const replacesLine = (l: TemplateLanguage, earlierVersion: number, day: string): string => (l === 'ar'
  ? `يحل عرض السعر هذا محل عرض السعر المؤرخ ${day} (الإصدار ${earlierVersion}).`
  : `This replaces our quotation of ${day} (version ${earlierVersion}).`);
/** What the subject of a revised quotation carries after its words, so the customer sees the new version at a glance. */
export const revisionSubjectSuffix = (l: TemplateLanguage, version: number): string => (l === 'ar' ? `(الإصدار ${version})` : `(version ${version})`);

export const BOTH_DIVIDER = '————————————';
