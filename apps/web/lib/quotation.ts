import { uiText } from './tr';
import type { DraftApproval } from './approval';

export interface QuotationView {
  id: string; version: number; status: 'draft' | 'sent' | 'accepted' | 'rejected' | 'expired' | 'superseded' | 'withdrawn'; currency: string;
  cost: number; marginPct: number; sell: number; profit: number; marginOfSellPct: number; exclusions: Array<{ component: 'origin' | 'destination' | 'charges'; code: string; /** A charge whose quantity was not stated: its own name and section. */ label?: string; section?: string; /** Round 5.0: where (destination charges at `at`, or where the rate stops when `at_stop`; delivery from `from` to `to`; the lane on two lanes). */ at?: string; at_stop?: boolean; from?: string; to?: string; leg?: string }>; belowMinimum: boolean; minimumWarning: string | null; validUntil: string; language: 'en' | 'ar' | 'both'; showRouting: boolean;
  optionId: string; messageId: string | null; pdfSha256: string | null; hasPdf: boolean; createdAt: string; sentAt: string | null;
  /** Decision 53: the version that replaced this one (when it was sent), and the earlier SENT version this one replaces. */
  replacedByVersion: number | null; replacedAt: string | null; replaces: { version: number; sentAt: string } | null;
  /** Only while payment terms are switched on. */
  terms?: PaymentTerms | null; warnings?: CreditWarning[];
}
export type PaymentTerms = { kind: 'advance' | 'on_delivery' | 'credit'; days?: number };
export interface CreditWarning { code: 'credit_limit_exceeded' | 'credit_limit_no_rate'; text: string; params: Record<string, string> }
export interface SanctionsHit { id: string; partyRole: string; partyName: string; entryName: string; listName: string; score: number; status: string }
export interface DraftView {
  id: string; kind: string; status: 'draft' | 'sending' | 'sent' | 'failed' | 'cancelled' | 'superseded'; to: string[]; cc: string[]; subject: string; body: string; language: string; recipientBasis: string; hash: string;
  attachment: { filename: string; sha256: string } | null;
  sanctions: { blocked: boolean; hits: SanctionsHit[]; warnings: string[]; notScreened: string | null };
  error: string | null; sentAt: string | null; signatureAdded: boolean;
  /** Claimed ('sending') for longer than the wait: the page asks the person whether it went. */
  stuck?: boolean;
  /** A quotation waiting for a manager's approval: the Send button is replaced by a waiting line while `blocked`. */
  approval?: DraftApproval | null;
  /** Round 4.3 (decision 68): the channel is a field of the draft; both go through the one Send route. */
  channel?: 'email' | 'whatsapp';
  /** How it would go on WhatsApp, exactly as sent (only for a customer message of an RFQ that came on WhatsApp). */
  whatsapp?: WhatsAppDraftView | null;
}
export interface WhatsAppDraftView {
  chosen: boolean; body: string; template: string | null; templateWords: string | null; buttons: string[];
  window: { open: boolean; closesAt: string | null; hoursLeft: number; minutesLeft: number }; as: 'free' | 'template' | null;
  refusal: 'line_off' | 'window_closed' | 'stopped' | 'no_opt_in' | 'template_not_approved' | 'template_held' | 'templates_off' | null;
  optIn: boolean; stopped: boolean; numberLast4: string | null;
}
export interface QuotationData {
  stage: string; status: string;
  chosen: { optionId: string; cost: number | null; currency: string; validUntil: string | null; routing: 'direct' | 'via_hub' | null; /** Two lanes: the quotes of the option in lane order (internal: partner names are for staff only). */ legs?: Array<{ quote_id: string; partner: string; lanes: number[]; transit_days: number | null; routing: 'direct' | 'via_hub' | null; via_port: string | null }>; through?: boolean; transitDays?: number | null; usable: boolean; unpriced: Array<{ component: 'origin' | 'destination' | 'charges'; text: string; /** 'charges': the lines whose quantity the RFQ does not state. */ charges?: Array<{ label: string; section: string }>; /** Round 5.0: what exactly of the destination is not priced. */ parts?: DestPart[] }>; acknowledgement: { by: string; at: string; components: string[] } | null } | null;
  margin: { suggestedPct: number | null; source: 'customer_lane' | 'customer' | 'personal_default' | 'company_default' | 'none'; note: string | null; minimumPct: number | null; mode: string; result: { cost: number; markupPct: number; sell: number; profit: number; marginOfSellPct: number } | null } | null;
  quotation: QuotationView | null; history: QuotationView[]; draft: DraftView | null; paymentTerms: boolean;
  /** Decision 53: a revision is open (the customer changed the request after a quotation was sent): the version the customer holds until the new one is sent. */
  revision?: { open: boolean; standingVersion: number | null };
  /** Set only while the coordinator has a manager and Managers is on. */
  approval?: { markupPolicy: 'always'; manager: string } | null;
  /** Only while payment terms are on: what may be chosen for this customer (allowedDays: the standard list up to their days; the Owner sets the days on the customer record). */
  termsPolicy?: { standardDays: number[]; allowedDays: number[]; /** Days beyond the allowance: offered only when a manager can approve them. */ approvalDays?: number[]; customerHasTerms: boolean; /** The customer's own standing terms, shown as a fact beside the choice (never pre-selected). */ standing: { kind: 'advance' | 'on_delivery' | 'credit'; days?: number | null } | null; hasLimit: boolean } | null;
  /** Exchange-rate warnings of the chosen option: shown on this screen, never a block, never on the PDF or in the mail. */
  fxWarnings?: Array<{ code: string; text: string; from: 'compare'; params: Record<string, string>; link?: { href: string; label: string } }>;
}

/** What a quotation says is not included, by component (the PDF and the mail say the same words, in the quotation's language). */
export const EXCLUSION_WORDS: Record<string, string> = { origin: uiText('Origin charges not included'), destination: uiText('Destination charges not included') };
/** Round 5.0 (docs/records/DESTINATION-CHARGES.md): one exact part of the destination that is not priced (the server's DestPart). */
export type DestPart = { kind: 'charges'; at: string | null; stop?: true; leg?: string } | { kind: 'delivery'; from: string | null; to: string | null; leg?: string };
/** The words of an exact destination exclusion: {at}, {from}, {to} filled from `vars`; " (lane {leg})" added on a two-lane RFQ. */
const DEST_EXCLUSION = {
  at: uiText('Destination charges at {at} not included'), atLane: uiText('Destination charges at {at} not included (lane {leg})'),
  fromTo: uiText('Delivery from {from} to {to} not included'), fromToLane: uiText('Delivery from {from} to {to} not included (lane {leg})'),
  to: uiText('Delivery to {to} not included'), toLane: uiText('Delivery to {to} not included (lane {leg})'),
  bare: uiText('Delivery to the destination not included'),
  stop: uiText('Destination charges where the rate stops not included'), stopLane: uiText('Destination charges where the rate stops not included (lane {leg})'),
};
type ExLine = { key: string; component: string; text: string; label?: string; vars?: Record<string, string> };
function destLine(key: string, p: DestPart): ExLine {
  const leg = p.leg ? { leg: p.leg } : null;
  if (p.kind === 'charges' && !p.at && p.stop) return leg ? { key, component: 'destination', text: DEST_EXCLUSION.stopLane, vars: { ...leg } } : { key, component: 'destination', text: DEST_EXCLUSION.stop };
  if (p.kind === 'charges') return p.at ? { key, component: 'destination', text: leg ? DEST_EXCLUSION.atLane : DEST_EXCLUSION.at, vars: { at: p.at, ...leg } } : { key, component: 'destination', text: EXCLUSION_WORDS.destination! };
  if (p.from && p.to) return { key, component: 'destination', text: leg ? DEST_EXCLUSION.fromToLane : DEST_EXCLUSION.fromTo, vars: { from: p.from, to: p.to, ...leg } };
  if (p.to) return { key, component: 'destination', text: leg ? DEST_EXCLUSION.toLane : DEST_EXCLUSION.to, vars: { to: p.to, ...leg } };
  return { key, component: 'destination', text: DEST_EXCLUSION.bare };
}
/**
 * The lines the quotation states as not included, from its stored exclusions or from the chosen option's unpriced items: one per component (its words in `text`), and one per charge whose
 * quantity the RFQ does not state (owner, 2026-12-08: its own name in `label`; the screen says "{label} not included (its quantity was not stated)"). Round 5.0: a destination line names WHERE
 * (`text` is then a template, filled from `vars`): the charges at a place, the delivery from a place to a place, the same words as the mail and the PDF.
 */
export function exclusionLines(xs: Array<{ component: string; code?: string; label?: string; charges?: Array<{ label: string }>; parts?: DestPart[]; at?: string; at_stop?: boolean; from?: string; to?: string; leg?: string }>): ExLine[] {
  return xs.flatMap((x, i): ExLine[] => {
    if (x.component === 'charges') return (x.charges ?? (x.label != null ? [{ label: x.label }] : [])).map((c, j) => ({ key: `charges-${i}-${j}`, component: 'charges', text: '', label: c.label }));
    if (x.component === 'destination' && x.parts?.length) {
      const ordered = [...x.parts.filter((p) => p.kind === 'charges'), ...x.parts.filter((p) => p.kind === 'delivery')];
      return ordered.map((p, j) => destLine(`destination-${i}-${j}`, p));
    }
    if (x.component === 'destination' && x.code === 'delivery_not_included') return [destLine(`destination-${i}`, { kind: 'delivery', from: x.from ?? null, to: x.to ?? null, ...(x.leg ? { leg: x.leg } : {}) })];
    if (x.component === 'destination' && (x.at || x.leg || x.at_stop)) return [destLine(`destination-${i}`, { kind: 'charges', at: x.at ?? null, ...(x.at_stop ? { stop: true as const } : {}), ...(x.leg ? { leg: x.leg } : {}) })];
    return [{ key: `${x.component}-${i}`, component: x.component, text: EXCLUSION_WORDS[x.component] ?? x.component }];
  });
}
/** 2026-12-20 -> "20 Dec 2026": the same words the server writes in the validity notice (packages/quoting dayText), in both languages. */
export function dayText(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${Number(m[3])} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(m[2]) - 1]} ${m[1]}` : iso;
}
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
