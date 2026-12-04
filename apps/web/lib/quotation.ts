import { uiText } from './tr';

export interface QuotationView {
  id: string; version: number; status: 'draft' | 'sent' | 'accepted' | 'rejected' | 'expired' | 'superseded' | 'withdrawn'; currency: string;
  cost: number; marginPct: number; sell: number; profit: number; marginOfSellPct: number; exclusions: Array<{ component: 'origin' | 'destination'; code: string }>; belowMinimum: boolean; minimumWarning: string | null; validUntil: string; language: 'en' | 'ar' | 'both'; showRouting: boolean;
  optionId: string; messageId: string | null; pdfSha256: string | null; hasPdf: boolean; createdAt: string; sentAt: string | null;
}
export interface SanctionsHit { id: string; partyRole: string; partyName: string; entryName: string; listName: string; score: number; status: string }
export interface DraftView {
  id: string; kind: string; status: 'draft' | 'sending' | 'sent' | 'failed' | 'cancelled' | 'superseded'; to: string[]; cc: string[]; subject: string; body: string; language: string; recipientBasis: string; hash: string;
  attachment: { filename: string; sha256: string } | null;
  sanctions: { blocked: boolean; hits: SanctionsHit[]; warnings: string[]; notScreened: string | null };
  error: string | null; sentAt: string | null; signatureAdded: boolean;
}
export interface QuotationData {
  stage: string; status: string;
  chosen: { optionId: string; cost: number | null; currency: string; validUntil: string | null; routing: 'direct' | 'via_hub' | null; /** Two lanes: the quotes of the option in lane order (internal: partner names are for staff only). */ legs?: Array<{ quote_id: string; partner: string; lanes: number[]; transit_days: number | null; routing: 'direct' | 'via_hub' | null; via_port: string | null }>; through?: boolean; transitDays?: number | null; usable: boolean; unpriced: Array<{ component: 'origin' | 'destination'; text: string }>; acknowledgement: { by: string; at: string; components: string[] } | null } | null;
  margin: { suggestedPct: number; source: 'rule' | 'default'; note: string | null; minimumPct: number | null; mode: string; result: { cost: number; markupPct: number; sell: number; profit: number; marginOfSellPct: number } | null } | null;
  quotation: QuotationView | null; history: QuotationView[]; draft: DraftView | null; paymentTerms: boolean;
  /** Exchange-rate warnings of the chosen option: shown on this screen, never a block, never on the PDF or in the mail. */
  fxWarnings?: Array<{ code: string; text: string; from: 'compare'; params: Record<string, string>; link?: { href: string; label: string } }>;
}

/** What a quotation says is not included, by component (the PDF and the mail say the same words, in the quotation's language). */
export const EXCLUSION_WORDS: Record<string, string> = { origin: uiText('Origin charges not included'), destination: uiText('Destination charges not included') };
export const parsePct = (s: string): number | null => {
  const t = s.trim().replace(',', '.');
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(t)) return null;
  const n = Number(t);
  return n >= 0 && n < 100 ? n : null;
};
export const LANGUAGES = [
  { value: 'en', label: uiText('English') }, { value: 'ar', label: uiText('Arabic') }, { value: 'both', label: uiText('English and Arabic') },
] as const;
export const TEMPLATE_KIND_LABELS: Record<string, string> = {
  quotation: uiText('Quotation to the customer'), customer_questions: uiText('Questions for the customer'), customer_reminder: uiText('Reminder to the customer'),
  partner_request: uiText('Request to a partner'), partner_reminder: uiText('Reminder to a partner'), partner_followup: uiText('Follow-up to a partner'),
};

export interface TemplateRow {
  kind: string; language: 'en' | 'ar'; subject: string; body: string; custom: boolean; builtIn: { subject: string; body: string }; placeholders: string[]; updatedAt: string | null;
}
