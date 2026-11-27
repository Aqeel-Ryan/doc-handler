/**
 * Customs country profiles: each country's rules are DATA (a profile), not code. The engine never branches on a country; it reads the job's profile.
 *
 * A profile is a set of fields, each with a value, a source and a date. A country's template below is only where a company's version 1 starts when the Owner enables the country:
 * every value in it is marked as unconfirmed, and the Owner edits it (an edit is a new version; declarations already prepared keep theirs). A field that is not in the profile is
 * "not configured": nothing is assumed for it.
 */
export interface ProfileField { value: string | number | boolean | string[] | null; source: string; as_of: string | null }
export type ProfileFields = Record<string, ProfileField>;

export const COUNTRY_NAMES: Record<string, string> = { QA: 'Qatar', AE: 'the United Arab Emirates', SA: 'Saudi Arabia', KW: 'Kuwait', BH: 'Bahrain', OM: 'Oman' };
export const countryName = (c: string) => COUNTRY_NAMES[c] ?? c;

/** The countries MARSA has a starting template for. Any other country can still be enabled and filled in by the Owner. */
export const TEMPLATE_COUNTRIES = ['QA', 'AE', 'SA'] as const;

const NAMED = 'named in MARSA since the first customs release; not checked against the authority';
const CURRENCY = 'the national currency; the value of goods is declared in it';
const SOP = 'a real full-container import clearance procedure supplied to MARSA (Nov 2026); to be confirmed with the authority';

export const PROFILE_TEMPLATES: Record<string, ProfileFields> = {
  QA: {
    system_name: { value: 'Al Nadeeb', source: NAMED, as_of: '2026-11-27' },
    customs_currency: { value: 'QAR', source: CURRENCY, as_of: '2026-11-27' },
  },
  AE: {
    system_name: { value: 'Dubai Customs', source: NAMED, as_of: '2026-11-27' },
    customs_currency: { value: 'AED', source: CURRENCY, as_of: '2026-11-27' },
  },
  SA: {
    system_name: { value: 'FASAH', source: NAMED, as_of: '2026-11-27' },
    customs_currency: { value: 'SAR', source: CURRENCY, as_of: '2026-11-27' },
    declaration_target_hours_before_arrival: { value: 72, source: SOP, as_of: '2026-11-27' },
    manifest_hours_before_arrival_far: { value: 72, source: SOP, as_of: '2026-11-27' },
    manifest_hours_before_arrival_near: { value: 24, source: SOP, as_of: '2026-11-27' },
    document_pack_days_before_eta: { value: 5, source: SOP, as_of: '2026-11-27' },
    saber_shipment_certificate_required_from: { value: '2025-10-01', source: SOP, as_of: '2026-11-27' },
    declaration_statuses: { value: ['Draft', 'Under Inspection', 'Waiting for Collection Fees', 'Ready to Print', 'Fully Released'], source: SOP, as_of: '2026-11-27' },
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
  customsCurrency: 'customs_currency', importVatPercent: 'import_vat_percent', insurancePercentOfGoods: 'insurance_percent_of_goods',
} as const;
