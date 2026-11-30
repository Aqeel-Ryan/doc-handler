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
  /** The languages the code writes this email in. A partner, a haulier or a supplier is only ever written to in English today, so those types have no Arabic template. */
  languages: Array<'en' | 'ar'>;
  defaults: { en: EmailMsg; ar?: EmailMsg };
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
    key: 'document_request', languages: ['en', 'ar'], label: 'Request for documents', module: 'ops_docs', version: 1,
    fields: [...pick('customer_name', 'job_number', 'job_reference_line', 'bl_number', 'booking_number', 'container_numbers', 'eta', 'port_of_discharge', 'sender_name', 'sender_role', 'company_name'), DOCS],
    defaults: {
      en: { subject: '[{{job_number}}] Documents needed', body: 'Dear {{customer_name}},\n\nTo go ahead with {{job_reference_line}} we need these documents:\n\n{{requested_documents}}\n\nPlease reply to this email with them attached.\n\nBest regards,\n{{company_name}}' },
      ar: { subject: '[{{job_number}}] Documents needed', body: 'السيد/السيدة {{customer_name}}،\n\nلمتابعة {{job_reference_line}} نحتاج إلى المستندات التالية:\n\n{{requested_documents}}\n\nنرجو الرد على هذه الرسالة مع إرفاقها.\n\nمع أطيب التحيات،\n{{company_name}}' },
    },
  },
  document_followup: {
    key: 'document_followup', languages: ['en', 'ar'], label: 'Reminder for documents still missing', module: 'ops_docs', version: 1,
    fields: [...pick('customer_name', 'job_number', 'job_reference_line', 'bl_number', 'booking_number', 'container_numbers', 'eta', 'port_of_discharge', 'sender_name', 'sender_role', 'company_name'), DOCS],
    defaults: {
      en: { subject: '[{{job_number}}] Documents still needed', body: 'Dear {{customer_name}},\n\nWe are still waiting for these documents for {{job_reference_line}}:\n\n{{requested_documents}}\n\nPlease reply to this email with them attached.\nIf you have already sent them, please ignore this note.\n\nBest regards,\n{{company_name}}' },
      ar: { subject: '[{{job_number}}] Documents still needed', body: 'السيد/السيدة {{customer_name}}،\n\nما زلنا بانتظار المستندات التالية الخاصة بـ {{job_reference_line}}:\n\n{{requested_documents}}\n\nنرجو الرد على هذه الرسالة مع إرفاقها.\nوإن كنتم قد أرسلتموها بالفعل فنرجو تجاهل هذه الرسالة.\n\nمع أطيب التحيات،\n{{company_name}}' },
    },
  },
  handover_intro: {
    key: 'handover_intro', languages: ['en', 'ar'], label: 'Introduction of the next department to the customer', module: 'core', version: 1,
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

const pickC = (...n: string[]) => COMMON.filter((f) => n.includes(f.name));
const SENDER = pickC('sender_name', 'sender_role');
const F = (name: string, label: string, required: boolean, sample: string, sampleAr?: string): Field => ({ name, label, required, sample, ...(sampleAr ? { sampleAr } : {}) });

/** The status update a customer reads (where the job stands, and the latest milestone when there is one). The customs status notice has its own template with the same fields and, to begin with, the same words. */
const STATUS_FIELDS: Field[] = [
  ...pickC('customer_name', 'job_number', 'bl_number', 'booking_number', 'container_numbers', 'eta', 'port_of_discharge'),
  F('route', 'Route (origin to destination)', false, 'KRPUS, KR → Hamad, QA', 'KRPUS, KR ← Hamad, QA'),
  F('latest_update', 'The latest milestone, as a line (empty when the update is not about one)', false, 'Latest: Arrived at the port of discharge on 2026-12-05.', 'آخر مستجد: وصلت بتاريخ 2026-12-05.'),
  F('status_line', 'Where it stands, in a sentence', true, 'Your cargo has arrived at the port of discharge.', 'وصلت بضاعتكم إلى ميناء التفريغ.'),
  F('journey_lines', 'What we hold about the journey (vessel, dates; empty when nothing is held)', false, 'What we hold about the journey:\n- MV Example 12E, Busan to Hamad: arrived 5 December 2026', 'ما لدينا عن الرحلة:\n- MV Example 12E، من Busan إلى Hamad: وصلت 5 ديسمبر 2026'),
  ...SENDER, pickC('company_name')[0]!,
];
const STATUS_DEFAULTS = {
  en: { subject: '[{{job_number}}] Update on your shipment', body: 'Dear {{customer_name}},\n\nThank you for your message about {{job_number}} ({{route}}).\n\n{{latest_update}}\n\nWhere it stands: {{status_line}}\n\n{{journey_lines}}\n\nWe will write again at the next step. If you need anything sooner, just reply to this email.\n\nBest regards,\n{{company_name}}' },
  ar: { subject: '[{{job_number}}] تحديث بشأن شحنتكم', body: 'السيد/السيدة {{customer_name}}،\n\nشكراً لرسالتكم بشأن {{job_number}} ({{route}}).\n\n{{latest_update}}\n\nالوضع الآن: {{status_line}}\n\n{{journey_lines}}\n\nسنكتب إليكم مرة أخرى عند الخطوة التالية. وإن احتجتم إلى شيء قبل ذلك فيكفي أن تردّوا على هذه الرسالة.\n\nمع أطيب التحيات،\n{{company_name}}' },
};

Object.assign(EMAIL_KINDS, {
  status_update: { key: 'status_update', languages: ['en', 'ar'], label: 'Status update to the customer', module: 'core', version: 1, fields: STATUS_FIELDS, defaults: STATUS_DEFAULTS },
  customs_status: { key: 'customs_status', languages: ['en', 'ar'], label: 'Customs status notice to the customer', module: 'customs', version: 1, fields: STATUS_FIELDS, defaults: STATUS_DEFAULTS },
  chase: {
    key: 'chase', languages: ['en', 'ar'], label: 'Chaser for a message nobody answered', module: 'core', version: 1,
    fields: [...pickC('customer_name', 'job_number'), ...SENDER, pickC('company_name')[0]!,
      F('recipient_name', 'Who the reminder is to: the customer’s name, or on a reminder to a partner the partner’s name (never the customer’s)', false, 'Argus Trading', 'شركة أرغوس للتجارة'),
      F('partner_name', 'Partner name, on a reminder to a freight partner (empty on a reminder to a customer)', false, 'Gulf Freight Partners'),
      F('reply_subject', 'Subject of the message being chased, as a reply', true, 'Re: [J-26-00777] Our quotation', 'رد: [J-26-00777] Our quotation'),
      F('original_subject', 'Subject of the message being chased', false, '[J-26-00777] Our quotation'),
      F('what_we_sent', 'What was sent (our quotation, our request for documents...)', false, 'our quotation', 'عرض سعرنا'),
      F('sent_date', 'The day it was sent', false, '2026-12-01'),
      F('reminder_number', 'Which reminder this is (1, 2)', false, '1'),
      F('reminder_request', 'The request in the reminder (a gentle one first, a firmer one after)', false, 'Could you let us know when you can? If you have already replied, please ignore this note.', 'هل يمكنكم إفادتنا متى يناسبكم ذلك؟ وإن كنتم قد ردّدتم بالفعل فنرجو تجاهل هذه الرسالة.')],
    defaults: {
      en: { subject: '{{reply_subject}}', body: 'Dear {{recipient_name}},\n\nWe wrote to you on {{sent_date}} with {{what_we_sent}} about {{job_number}}, and we have not had an answer yet.\n\n{{reminder_request}}\n\nBest regards,\n{{company_name}}' },
      ar: { subject: '{{reply_subject}}', body: 'السيد/السيدة {{recipient_name}}،\n\nكتبنا إليكم بتاريخ {{sent_date}} بشأن {{what_we_sent}} المتعلق بـ {{job_number}}، ولم نتلقَّ رداً بعد.\n\n{{reminder_request}}\n\nمع أطيب التحيات،\n{{company_name}}' },
    },
  },
  partner_request: {
    key: 'partner_request', languages: ['en'], label: 'Request for a rate to a freight partner', module: 'sales', version: 1,
    fields: [...pickC('job_number'), ...SENDER, pickC('company_name')[0]!,
      F('partner_name', 'Partner name', true, 'Gulf Freight Partners'),
      F('request_title', 'Rate request, or REVISED rate request', true, 'Rate request'),
      F('route', 'Route (origin to destination)', true, 'Busan, KR → Hamad, QA'),
      F('load_suffix', 'The load, for the subject (empty when not stated)', false, ', 1 × 40HC'),
      F('revised_notice', 'The paragraph saying the details CHANGED (only on a revised request)', false, 'The details of this shipment have CHANGED. Please disregard any rate you gave on the earlier request and quote again on the details below.'),
      F('shipment_details', 'The shipment details (route, load, cargo, weight, incoterm, dates; one per line)', true, 'Route: Busan, KR → Hamad, QA\nLoad: FCL, 1 × 40HC\nCargo: Auto parts'),
      F('reply_deadline', 'The time the reply is wanted by', true, '5 Dec 2026, 14:00 (Qatar time)')],
    defaults: { en: { subject: '[{{job_number}}] {{request_title}}: {{route}}{{load_suffix}}', body: 'Dear {{partner_name}} team,\n\n{{revised_notice}}\n\nPlease send us your best rate for this shipment:\n\n{{shipment_details}}\n\nIn your reply please give: the all-in ocean freight rate and its currency, whether it is per container, per cbm or a total, the transit time, the earliest sailing date, the carrier, and how long the rate is valid.\n\nWe would be grateful for your reply by {{reply_deadline}}, so that we can include your offer. Please keep {{job_number}} in the subject line.\n\nBest regards,\n{{company_name}}' } },
  },
  truck_request: {
    key: 'truck_request', languages: ['en'], label: 'Request for a truck price to a haulier', module: 'transport', version: 1,
    fields: [...pickC('job_number'), ...SENDER, pickC('company_name')[0]!,
      F('haulier_name', 'Haulier name', true, 'Al Noor Transport'),
      F('partner_name', 'Partner name: the same as the haulier’s', false, 'Al Noor Transport'),
      F('pickup_port', 'Collect from (port, as in the subject)', false, 'Hamad Port'),
      F('delivery_area', 'Delivery area (as in the subject)', false, 'Industrial Area'),
      F('collect_from', 'Collect from', true, 'Hamad Port'),
      F('deliver_to', 'Deliver to', true, 'Warehouse 12, Industrial Area'),
      F('equipment', 'Equipment', true, 'FCL, 1 × 40HC'),
      F('cargo_summary', 'Cargo, with its weight when known', false, 'Auto parts, 12,000 kg'),
      F('delivery_wanted', 'The line “Delivery wanted: ...” (empty when no date was given)', false, 'Delivery wanted: 7 Dec 2026'),
      F('reply_deadline', 'The time the reply is wanted by', true, '5 Dec 2026, 14:00 (Qatar time)')],
    defaults: { en: { subject: '[{{job_number}}] Truck request: {{pickup_port}} to {{delivery_area}}', body: 'Dear {{haulier_name}} team,\n\nPlease quote for this delivery:\n\nCollect from: {{collect_from}}\nDeliver to: {{deliver_to}}\nEquipment: {{equipment}}\nCargo: {{cargo_summary}}\n{{delivery_wanted}}\n\nPlease give your all-in price and its currency (per truck or in total), whether waiting time and unloading are included, and the earliest you can collect.\n\nWe would be grateful for your reply by {{reply_deadline}}. Please keep {{job_number}} in the subject line.\n\nBest regards,\n{{company_name}}' } },
  },
  supplier_request: {
    key: 'supplier_request', languages: ['en'], label: 'Request to a supplier for the shipment an invoice is for', module: 'accounts', version: 1,
    fields: [...SENDER, pickC('company_name')[0]!,
      F('supplier_name', 'Supplier name', true, 'Pacific Lines Ltd'),
      F('partner_name', 'Partner name: the same as the supplier’s', false, 'Pacific Lines Ltd'),
      F('invoice_number', 'The supplier’s invoice number', true, 'INV-2291')],
    defaults: { en: { subject: 'Your invoice {{invoice_number}}: which shipment is it for?', body: 'Dear {{supplier_name}} team,\n\nWe received your invoice {{invoice_number}} but cannot tell which shipment it is for. Please send us the bill of lading number or the customs declaration number (and the container number, if you have it) it relates to, and we will match and process it.\n\nThank you.' } },
  },
} satisfies Record<string, KindDef>);
/** The types written to a freight partner, a haulier or a supplier. They have no customer_name: the customer is ours to know, not theirs. A saved template that still uses it is warned about, naming partner_name. */
export const PARTNER_FACING = ['partner_request', 'truck_request', 'supplier_request'] as const;
export const EMAIL_KIND_KEYS = Object.keys(EMAIL_KINDS);
