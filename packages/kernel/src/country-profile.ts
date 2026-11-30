/**
 * Customs country profiles: each country's rules are DATA (a profile), not code. The engine never branches on a country; it reads the job's profile.
 *
 * A profile is a set of fields, each with a value, a source and a date. A country's template below is only where a company's version 1 starts when the Owner enables the country:
 * every value in it is marked as unconfirmed, and the Owner edits it (an edit is a new version; declarations already prepared keep theirs). A field that is not in the profile is
 * "not configured": nothing is assumed for it.
 */
export interface ProfileField { value: string | number | boolean | string[] | null; source: string; as_of: string | null }
export type ProfileFields = Record<string, ProfileField>;

/** The length of a national tariff code, from the country's profile (null: the profile does not say). */
export const tariffCodeLengthOf = (f: Record<string, { value: unknown }> | null | undefined): number | null => (typeof f?.tariff_code_length?.value === 'number' && f.tariff_code_length.value >= 6 ? (f.tariff_code_length.value as number) : null);
/** Digits only, and exactly the profile's length when it says one; with none, at least the 6 digits every national tariff shares. */
export const isTariffCode = (code: string, length: number | null): boolean => /^\d+$/.test(code) && (length == null ? code.length >= 6 : code.length === length);
export const codeWords = (length: number | null): string => (length ? `${length}-digit tariff code` : 'tariff code');
/** 690890000000 -> 6908.90.00.0000: the first four digits, two, two, then the rest (any length of 8 or more). Shorter codes are left as they are. */
export const dottedCode = (code: string): string => (/^\d{8,}$/.test(code) ? `${code.slice(0, 4)}.${code.slice(4, 6)}.${code.slice(6, 8)}${code.length > 8 ? `.${code.slice(8)}` : ''}` : code);

export const COUNTRY_NAMES: Record<string, string> = { QA: 'Qatar', AE: 'the United Arab Emirates', SA: 'Saudi Arabia', KW: 'Kuwait', BH: 'Bahrain', OM: 'Oman' };
export const countryName = (c: string) => COUNTRY_NAMES[c] ?? c;
/** How a country's customs is named to a customer ("released by UAE customs"), in English and in Arabic. Data, so the engine never has a country's name in it. */
export const COUNTRY_CUSTOMS_ADJECTIVE: Record<string, { en: string; ar: string }> = {
  QA: { en: 'Qatari', ar: 'القطرية' }, AE: { en: 'UAE', ar: 'الإماراتية' }, SA: { en: 'Saudi', ar: 'السعودية' }, OM: { en: 'Omani', ar: 'العُمانية' }, KW: { en: 'Kuwaiti', ar: 'الكويتية' }, BH: { en: 'Bahraini', ar: 'البحرينية' },
};

/** The countries MARSA has a starting template for. Any other country can still be enabled and filled in by the Owner. */
export const TEMPLATE_COUNTRIES = ['QA', 'AE', 'SA'] as const;

const NAMED = 'named in MARSA since the first customs release; not checked against the authority';
const BRIEF = 'the MARSA customs brief (Nov 2026); to be confirmed with the authority';
const CURRENCY = 'the national currency; the value of goods is declared in it';
const SOP = 'a real full-container import clearance procedure supplied to MARSA (Nov 2026); to be confirmed with the authority';

export const PROFILE_TEMPLATES: Record<string, ProfileFields> = {
  QA: {
    bloc_name: { value: 'GCC', source: BRIEF, as_of: '2026-11-28' },
    bloc_countries: { value: ['QA', 'AE', 'SA', 'KW', 'BH', 'OM'], source: BRIEF, as_of: '2026-11-28' },
    system_name: { value: 'Al Nadeeb', source: NAMED, as_of: '2026-11-27' },
    customs_currency: { value: 'QAR', source: CURRENCY, as_of: '2026-11-27' },
    duty_base: { value: 'CIF', source: BRIEF, as_of: '2026-11-27' },
    tariff_code_length: { value: 12, source: BRIEF, as_of: '2026-11-27' },
    weekend_days: { value: ['Fri', 'Sat'], source: 'the usual weekend of the country; to be confirmed', as_of: '2026-11-27' },
  },
  AE: {
    bloc_name: { value: 'GCC', source: BRIEF, as_of: '2026-11-28' },
    bloc_countries: { value: ['QA', 'AE', 'SA', 'KW', 'BH', 'OM'], source: BRIEF, as_of: '2026-11-28' },
    system_name: { value: 'varies by emirate: see the emirate profiles', source: NAMED, as_of: '2026-11-27' },
    customs_currency: { value: 'AED', source: CURRENCY, as_of: '2026-11-27' },
    duty_base: { value: 'CIF', source: BRIEF, as_of: '2026-11-27' },
    tariff_code_length: { value: 12, source: BRIEF, as_of: '2026-11-27' },
    weekend_days: { value: ['Sat', 'Sun'], source: 'the usual weekend of the country; to be confirmed', as_of: '2026-11-27' },
  },
  SA: {
    bloc_name: { value: 'GCC', source: BRIEF, as_of: '2026-11-28' },
    bloc_countries: { value: ['QA', 'AE', 'SA', 'KW', 'BH', 'OM'], source: BRIEF, as_of: '2026-11-28' },
    system_name: { value: 'FASAH', source: NAMED, as_of: '2026-11-27' },
    customs_currency: { value: 'SAR', source: CURRENCY, as_of: '2026-11-27' },
    duty_base: { value: 'CIF', source: BRIEF, as_of: '2026-11-27' },
    tariff_code_length: { value: 12, source: BRIEF, as_of: '2026-11-27' },
    weekend_days: { value: ['Fri', 'Sat'], source: 'the usual weekend of the country; to be confirmed', as_of: '2026-11-27' },
    pre_filing_deadline_hours: { value: 48, source: 'ZATCA import instructions, as stated in the MARSA customs brief; to be confirmed (the clearance procedure supplied targets 72 hours)', as_of: '2026-11-27' },
    declaration_target_hours_before_arrival: { value: 72, source: SOP, as_of: '2026-11-27' },
    manifest_hours_before_arrival_far: { value: 72, source: SOP, as_of: '2026-11-27' },
    manifest_hours_before_arrival_near: { value: 24, source: SOP, as_of: '2026-11-27' },
    document_pack_days_before_eta: { value: 5, source: SOP, as_of: '2026-11-27' },
    conformity_scheme: { value: 'SABER', source: SOP, as_of: '2026-11-28' },
    conformity_required_from: { value: '2025-10-01', source: SOP, as_of: '2026-11-27' },
    conformity_shipment_doc: { value: 'saber_shipment_certificate', source: SOP, as_of: '2026-11-28' },
    conformity_product_doc: { value: 'saber_product_certificate', source: SOP, as_of: '2026-11-28' },
    conformity_authority_pattern: { value: 'saber|pcoc|saso', source: SOP, as_of: '2026-11-28' },
    manifest_task_starts_hours_before_arrival: { value: 72, source: SOP, as_of: '2026-11-28' },
    manifest_escalation_hours_before_arrival: { value: 24, source: SOP, as_of: '2026-11-28' },
    document_escalation_days_before_eta: { value: 2, source: SOP, as_of: '2026-11-28' },
    declaration_statuses: { value: ['Draft', 'Under Inspection', 'Waiting for Collection Fees', 'Ready to Print', 'Fully Released'], source: SOP, as_of: '2026-11-27' },
    declaration_status_guide: { value: [
      'Draft | The declaration is saved in the system but not yet submitted | Complete it and submit it | Still a draft 48 hours before arrival',
      'Under Inspection | Customs is inspecting the goods or waiting for the inspection slot | Arrange the inspection and the people for it | No inspection slot within 1 working day',
      'Waiting for Collection Fees | The duties and fees must be paid | Get the payment approved and paid | Fees unpaid by the end of the day',
      'Ready to Print | The declaration is cleared and the release can be printed | Print it and pay the port charges | Port charges unpaid within 1 working day',
      'Fully Released | The goods are released | Arrange gate-out and delivery | No gate-out within 1 working day of the release',
    ], source: SOP, as_of: '2026-11-27' },
    draft_escalation_hours_before_arrival: { value: 48, source: SOP, as_of: '2026-11-27' },
    vat_number_pattern: { value: '^3[0-9]{13}3$', source: 'ZATCA VAT registration number format: 15 digits, starting and ending with 3; to be confirmed with the authority', as_of: '2026-11-29' },
    timezone: { value: 'Asia/Riyadh', source: 'the country\'s time zone', as_of: '2026-11-29' },
    status_age_rules: { value: [
      'Under Inspection | 24h | inspection_slot_recorded | declarants+owners | No inspection slot yet | Customs is inspecting or waiting for a slot and none is recorded after one working day. Arrange the inspection and the people for it.',
      'Waiting for Collection Fees | eod | duty_paid | declarants+owners | Fees still unpaid at the end of the day | The duties and fees are not paid by the end of the day. Get the payment approved and paid.',
      'Ready to Print | 24h | port_charges_paid | declarants+owners | Port charges unpaid after one working day | The release can be printed and the port charges are not paid. Pay them so the cargo can leave.',
      'Fully Released | 24h | gate_out | job+owners | No gate-out within one working day of the release | The goods are released and have not left the port. Arrange the gate-out and the delivery.',
    ], source: SOP, as_of: '2026-11-29' },
    broker_authorisation_required: { value: true, source: SOP, as_of: '2026-11-27' },
    arabic_description_required: { value: true, source: SOP, as_of: '2026-11-27' },
  },
};

/** The country a port belongs to: the first two letters of its UN/LOCODE (SADMM is Saudi Arabia, QAHMD is Qatar). Null for anything that is not a LOCODE. */
export function countryOfPort(code: string | null | undefined): string | null {
  const c = (code ?? '').trim().toUpperCase().replace(/\s+/g, '');
  return /^[A-Z]{2}[A-Z0-9]{3}$/.test(c) ? c.slice(0, 2) : null;
}

/** "No rules configured for Saudi Arabia." The one sentence shown when a country is not enabled or has no profile. */
export const noRulesMessage = (country: string | null) => (country ? `No rules configured for ${countryName(country)}.` : 'No rules configured: the customs port of this job is not known, so its country cannot be derived.');

/** The profile fields the customs value and estimate read. A field that is not in the profile is not configured, and nothing is assumed for it. */
export const VALUE_FIELDS = {
  customsCurrency: 'customs_currency', importVatPercent: 'import_vat_percent', deemedInsurance: 'deemed_insurance_when_not_insured',
} as const;

export interface ProfileFieldDef { key: string; label: string; kind: 'text' | 'number' | 'list' | 'text_list'; hint: string }
/** Every field a profile can hold, so the Owner can enter one that is not there yet. A field that is empty is "not configured": nothing is assumed for it. */
export const PROFILE_CATALOGUE: ProfileFieldDef[] = [
  { key: 'system_name', label: 'National customs system', kind: 'text', hint: 'For example Al Nadeeb, FASAH, Dubai Customs / Abu Dhabi ATLP (the UAE differs by emirate).' },
  { key: 'tariff_code_length', label: 'Tariff code length', kind: 'number', hint: 'Digits of a national tariff code. Every code on a declaration, in a tariff file and in a rule is checked against it.' },
  { key: 'duty_base', label: 'Duty base', kind: 'text', hint: 'What duty is worked on, for example CIF. CIF or FOB: the duty is estimated on that value.' },
  { key: 'customs_currency', label: 'Customs currency', kind: 'text', hint: 'Three letters; values are declared in it.' },
  { key: 'import_vat_percent', label: 'Import VAT rate (%)', kind: 'number', hint: 'Entered by the Owner. No default: without it VAT is not estimated.' },
  { key: 'deemed_insurance_when_not_insured', label: 'Deemed insurance when not insured', kind: 'text', hint: 'A percentage of the goods value (a number, e.g. 1) or the rule in words. Empty: insurance must be entered.' },
  { key: 'pre_filing_deadline_hours', label: 'Pre-filing deadline (hours before arrival)', kind: 'number', hint: 'The declaration must be filed this long before the vessel arrives.' },
  { key: 'gcc_origin_rule_text', label: 'GCC origin: the conditions that apply (value added and so on)', kind: 'text', hint: 'Entered by you from the authority. Shown wherever a GCC-origin line is duty-free; MARSA adds no rule of its own.' },
  { key: 'gcc_duty_paid_rule_text', label: 'Goods already duty-paid on first entry in another GCC state: the rule', kind: 'text', hint: 'Entered by you from the authority. Without it such goods are estimated with full duty.' },
  ...['bonded_entry', 'bonded_release', 're_export', 'temporary_admission', 'free_zone_entry', 'free_zone_release'].map((k) => ({ key: `required_documents_${k}`, label: `Required documents: ${k.replace(/_/g, ' ')}`, kind: 'text_list' as const, hint: 'Your company template, separated by commas. Empty by default.' })),
  { key: 'required_documents_import', label: 'Required documents: import', kind: 'text_list', hint: 'Your company template, separated by commas. Empty by default.' },
  { key: 'required_documents_export', label: 'Required documents: export', kind: 'text_list', hint: 'Your company template, separated by commas. Empty by default.' },
  { key: 'required_documents_transit', label: 'Required documents: transit', kind: 'text_list', hint: 'Your company template, separated by commas. Empty by default.' },
  { key: 'controlled_code_prefixes', label: 'Dual-use and controlled goods: code prefixes', kind: 'text_list', hint: 'Tariff code prefixes (4 to 12 digits) of dual-use or controlled goods, separated by commas. Empty by default: nothing is flagged.' },
  { key: 'broker_authorisation_required', label: 'A broker authorisation is required to clear for a customer', kind: 'text', hint: 'Enter true where a power of attorney or licence per customer is needed.' },
  { key: 'arabic_description_required', label: 'Every goods line needs an Arabic description', kind: 'text', hint: 'Enter true where the national system needs an Arabic description per line.' },
  { key: 'estimate_tolerance_percent', label: 'How far the duty paid may be from the estimate (%)', kind: 'number', hint: 'Beyond this a problem is raised. Empty: 5.' },
  { key: 'document_pack_days_before_eta', label: 'Documents complete this many days before arrival', kind: 'number', hint: 'The follow-up chases for missing documents by this date, whichever is sooner than its usual rhythm.' },
  { key: 'declaration_target_hours_before_arrival', label: 'Target: declaration submitted this many hours before arrival', kind: 'number', hint: 'A target, not the legal deadline (that is the pre-filing deadline).' },
  { key: 'manifest_hours_before_arrival_far', label: 'The manifest exists this many hours before arrival (distant origins)', kind: 'number', hint: 'Used to warn when the declaration deadline is earlier than the manifest can exist.' },
  { key: 'manifest_hours_before_arrival_near', label: 'The manifest exists this many hours before arrival (nearby origins)', kind: 'number', hint: 'For the origins listed as nearby.' },
  { key: 'guarantee_regimes', label: 'Regimes that need a guarantee', kind: 'text_list', hint: 'For example temporary_admission, bonded_entry, transit. Empty: MARSA asks for one for those three until you set it.' },
  { key: 'reexport_alert_days', label: 'Re-export reminders (days before the date)', kind: 'text_list', hint: 'For example 30, 7, 1. Empty: 30, 7 and 1.' },
  { key: 'bloc_name', label: 'Customs bloc name', kind: 'text', hint: 'For example GCC. Used in messages about origin goods.' },
  { key: 'bloc_countries', label: 'Countries of the customs bloc', kind: 'text_list', hint: 'Two-letter codes. Goods of these origins shipped directly from them, with a certificate of origin, are duty-free when the destination is in the list. Empty: no such exemption.' },
  { key: 'conformity_scheme', label: 'Conformity scheme', kind: 'text', hint: 'The name of a certificate scheme the country requires (for example SABER). Empty: none.' },
  { key: 'conformity_required_from', label: 'Conformity certificate required from', kind: 'text', hint: 'The date from which every import needs the shipment certificate, as year-month-day.' },
  { key: 'conformity_shipment_doc', label: 'Conformity: shipment certificate document type', kind: 'text', hint: 'The document type MARSA reads it as.' },
  { key: 'conformity_product_doc', label: 'Conformity: product certificate document type', kind: 'text', hint: 'The document type MARSA reads it as.' },
  { key: 'conformity_authority_pattern', label: 'Conformity: which tariff permit authorities need the product certificate', kind: 'text', hint: 'Words separated by | matched against the permit authority of a tariff line.' },
  { key: 'manifest_task_starts_hours_before_arrival', label: 'Manifest task: daily from this many hours before arrival', kind: 'number', hint: 'Empty: no manifest task.' },
  { key: 'manifest_escalation_hours_before_arrival', label: 'Manifest task: escalate to the Owners this many hours before arrival', kind: 'number', hint: '' },
  { key: 'document_escalation_days_before_eta', label: 'Missing documents: escalate this many days before arrival', kind: 'number', hint: 'Empty: no such escalation.' },
  { key: 'vat_number_pattern', label: 'VAT number format', kind: 'text', hint: 'A pattern (regular expression) a supplier VAT number must match, for example ^3[0-9]{13}3$. Empty: not checked.' },
  { key: 'pre_filing_warning_lead_hours', label: 'Warn this many hours before the pre-filing deadline', kind: 'number', hint: 'An unfiled declaration is flagged this long before its deadline. Empty: 24.' },
  { key: 'timezone', label: 'Time zone', kind: 'text', hint: 'For example Asia/Riyadh. The end of the day and the working week are counted in it.' },
  { key: 'status_age_rules', label: 'Status-age escalation rules', kind: 'text_list', hint: 'One rule per line: status | 24h or eod | unless (inspection_slot_recorded, duty_paid, port_charges_paid, gate_out or -) | declarants+owners+job | title | what to do. No commas.' },
  { key: 'near_origin_countries', label: 'Nearby origin countries', kind: 'text_list', hint: 'Two-letter codes, separated by commas. Empty by default.' },
  { key: 'permit_authorities', label: 'Permit authorities', kind: 'text_list', hint: 'The authorities whose permits goods may need, separated by commas. A tariff line whose permit authority is not in this list is flagged.' },
  { key: 'inspection_lanes', label: 'Inspection lanes', kind: 'text_list', hint: 'Where the system uses lanes, for example green, yellow, red.' },
  { key: 'weekend_days', label: 'Working week: weekend days', kind: 'text_list', hint: 'For example Fri, Sat.' },
];

/** Countries whose customs differ by region (the UAE by emirate): each region has its own profile that overlays the country's. */
export const REGIONS: Record<string, Record<string, string>> = { AE: { dubai: 'Dubai', abu_dhabi: 'Abu Dhabi', sharjah: 'Sharjah', fujairah: 'Fujairah', ras_al_khaimah: 'Ras Al Khaimah' } };
export const REGION_TEMPLATES: Record<string, Record<string, ProfileFields>> = {
  AE: {
    dubai: { system_name: { value: 'Dubai Customs', source: NAMED, as_of: '2026-11-27' } },
    abu_dhabi: { system_name: { value: 'Abu Dhabi ATLP', source: NAMED, as_of: '2026-11-27' } },
  },
};
/** The region a port belongs to, by UN/LOCODE (Jebel Ali is in Dubai, Khalifa Port in Abu Dhabi). This table is a starting point to confirm: a person can set the region by hand with a reason. */
export const PORT_REGIONS: Record<string, string> = {
  AEJEA: 'dubai', AEDXB: 'dubai', AEAUH: 'abu_dhabi', AEKHL: 'abu_dhabi', AESHJ: 'sharjah', AEKLF: 'fujairah', AEFJR: 'fujairah', AERKT: 'ras_al_khaimah',
};
export const regionOfPort = (code: string | null | undefined): { country: string; region: string } | null => {
  const c = (code ?? '').trim().toUpperCase().replace(/\s+/g, '');
  const r = PORT_REGIONS[c];
  return r ? { country: c.slice(0, 2), region: r } : null;
};
