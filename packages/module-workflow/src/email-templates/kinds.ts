import type { Declared } from '@marsa/kernel';

/**
 * The email types that can be templated, each with its fixed list of merge fields and its SYSTEM DEFAULT, shipped here as versioned data in English and Arabic. The default is what a person sees in the
 * editor and what "Reset to default" puts back; the code that drafts the email still holds the same wording as its own fallback, and email-templates.unit.test.ts fails if the two ever differ.
 * A merge field is written {{name}} and is plain text substitution: nothing in a template is ever run, and a field's value is something the drafting code already holds about the job.
 */
export interface Field { name: string; label: string; required: boolean; sample: string; sampleAr?: string }
export interface EmailMsg { subject: string; body: string }
export interface KindDef {
  key: string; label: string; module: Declared; version: number; fields: Field[];
  defaults: { en: EmailMsg; ar: EmailMsg };
}

const COMMON: Field[] = [
  { name: 'customer_name', label: 'Customer name', required: false, sample: 'Argus Trading', sampleAr: 'شركة أرغوس للتجارة' },
  { name: 'job_number', label: 'Job number', required: true, sample: 'J-26-00777' },
  { name: 'job_reference_line', label: 'Job number with booking and B/L numbers', required: true, sample: 'J-26-00777, booking BKG-SYN-77, B/L SWB-SYN-3001', sampleAr: 'J-26-00777، الحجز BKG-SYN-77، بوليصة الشحن SWB-SYN-3001' },
  { name: 'bl_number', label: 'Bill of lading number', required: false, sample: 'SWB-SYN-3001' },
  { name: 'booking_number', label: 'Booking number', required: false, sample: 'BKG-SYN-77' },
  { name: 'container_numbers', label: 'Container numbers', required: false, sample: 'MSKU1234565, TGHU3456786' },
  { name: 'eta', label: 'ETA', required: false, sample: '2026-12-05' },
  { name: 'port_of_discharge', label: 'Port of discharge', required: false, sample: 'Hamad Port' },
  { name: 'sender_name', label: 'Sender name', required: false, sample: 'Sara Khan' },
  { name: 'sender_role', label: 'Sender role', required: false, sample: 'Documentation' },
  { name: 'company_name', label: 'Company name', required: true, sample: 'Demo Forwarder W.L.L' },
];
const pick = (...n: string[]) => COMMON.filter((f) => n.includes(f.name));
const DOCS: Field = { name: 'requested_documents', label: 'Requested documents (one per line)', required: true, sample: '  - Commercial invoice\n  - Packing list', sampleAr: '  - الفاتورة التجارية\n  - قائمة التعبئة' };

export const EMAIL_KINDS: Record<string, KindDef> = {
  document_request: {
    key: 'document_request', label: 'Request for documents', module: 'ops_docs', version: 1,
    fields: [...pick('customer_name', 'job_number', 'job_reference_line', 'bl_number', 'booking_number', 'container_numbers', 'eta', 'port_of_discharge', 'sender_name', 'sender_role', 'company_name'), DOCS],
    defaults: {
      en: { subject: '[{{job_number}}] Documents needed', body: 'Dear {{customer_name}},\n\nTo go ahead with {{job_reference_line}} we need these documents:\n\n{{requested_documents}}\n\nPlease reply to this email with them attached.\n\nBest regards,\n{{company_name}}' },
      ar: { subject: '[{{job_number}}] Documents needed', body: 'السيد/السيدة {{customer_name}}،\n\nلمتابعة {{job_reference_line}} نحتاج إلى المستندات التالية:\n\n{{requested_documents}}\n\nنرجو الرد على هذه الرسالة مع إرفاقها.\n\nمع أطيب التحيات،\n{{company_name}}' },
    },
  },
  document_followup: {
    key: 'document_followup', label: 'Reminder for documents still missing', module: 'ops_docs', version: 1,
    fields: [...pick('customer_name', 'job_number', 'job_reference_line', 'bl_number', 'booking_number', 'container_numbers', 'eta', 'port_of_discharge', 'sender_name', 'sender_role', 'company_name'), DOCS],
    defaults: {
      en: { subject: '[{{job_number}}] Documents still needed', body: 'Dear {{customer_name}},\n\nWe are still waiting for these documents for {{job_reference_line}}:\n\n{{requested_documents}}\n\nPlease reply to this email with them attached.\nIf you have already sent them, please ignore this note.\n\nBest regards,\n{{company_name}}' },
      ar: { subject: '[{{job_number}}] Documents still needed', body: 'السيد/السيدة {{customer_name}}،\n\nما زلنا بانتظار المستندات التالية الخاصة بـ {{job_reference_line}}:\n\n{{requested_documents}}\n\nنرجو الرد على هذه الرسالة مع إرفاقها.\nوإن كنتم قد أرسلتموها بالفعل فنرجو تجاهل هذه الرسالة.\n\nمع أطيب التحيات،\n{{company_name}}' },
    },
  },
  handover_intro: {
    key: 'handover_intro', label: 'Introduction of the next department to the customer', module: 'core', version: 1,
    fields: [...pick('customer_name', 'job_number', 'sender_name', 'sender_role', 'company_name'),
      { name: 'handed_to', label: 'Person who takes over (may be empty)', required: false, sample: 'Omar Haddad', sampleAr: 'عمر حداد' },
      { name: 'team_name', label: 'Team that takes over', required: false, sample: 'Operations', sampleAr: 'العمليات' },
      { name: 'handover_line', label: 'The sentence saying who takes over (names the person when there is one)', required: true, sample: 'From now on Omar Haddad of our Operations team will look after your shipment J-26-00777.', sampleAr: 'من الآن سيتولى عمر حداد من فريق العمليات لدينا متابعة شحنتكم J-26-00777.' }],
    defaults: {
      en: { subject: '[{{job_number}}] Your shipment', body: 'Dear {{customer_name}},\n\n{{handover_line}}\nThey are copied on this email and will continue the conversation on this thread.\n\nBest regards,\n{{company_name}}' },
      ar: { subject: '[{{job_number}}] Your shipment', body: 'السيد/السيدة {{customer_name}}،\n\n{{handover_line}}\nوهو في نسخة من هذه الرسالة وسيتابع المراسلة في هذا الخيط.\n\nمع أطيب التحيات،\n{{company_name}}' },
    },
  },
};
export const EMAIL_KIND_KEYS = Object.keys(EMAIL_KINDS);
