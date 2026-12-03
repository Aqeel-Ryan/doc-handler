import { uiText } from './tr';

/** The comparison as the API sends it (GET /rfqs/:id/compare), and the plain words for it. No React here, so it can be tested. Every English text goes through uiText(). */
/** A reason as the API sends it: `text` is already the sentence in the reader's language (written from the code and params); `link` marks the words of it that are a link. */
export interface CompareReason { code: string; component: string; text: string; params: Record<string, string>; link?: { href: string; label: string } }
export interface CompareWarning { code: string; text: string; from: 'sender' | 'compare' | 'note'; params?: Record<string, string>; link?: { href: string; label: string } }
export interface CompareCoverage { from: 'port' | 'airport' | 'door' | null; to: 'port' | 'airport' | 'door' | null; covers_to: string | null; text: string | null; limited?: boolean }
export interface ComponentResult { state: 'priced' | 'filled' | 'missing' | 'not_needed'; amount: number | null; currency: string; from: 'quote' | 'tariff' | 'covered' | null; note: string | null }
/** What an incomplete option does not price, as the coordinator acknowledges it to choose the option. */
export interface UnpricedItem { component: 'origin' | 'destination'; codes: string[]; text: string }
export interface CompareOption {
  id: string; partners: string[]; price: number | null; currency: string;
  /** The rate-sheet lines this option rests on (empty for a partner's quote): internal, the quotation never says it. */
  sheets?: Array<{ name: string; version: number; lineNo: number }>;
  components: { origin: ComponentResult; freight: ComponentResult; destination: ComponentResult; /** The exchange rates the price rests on. */ fx?: Array<{ base: string; quote: string; rate: number; as_of: string; entered_by: string | null; age_days: number; stale: boolean }> };
  complete: boolean; incompleteReasons: CompareReason[]; eligible: boolean; ineligibleReason: string | null; ineligible: Array<{ code: string; params: Record<string, string>; text: string }>;
  suggested: boolean; notSuggestedReason: string | null; notSuggested: { code: string; params: Record<string, string>; text: string } | null; rank: number | null;
  validUntil: string | null; transitDays: number | null; routing: 'direct' | 'via_hub' | null; viaPort: string | null; coverage: CompareCoverage | null; warnings: CompareWarning[]; chosen: boolean;
  unpriced: UnpricedItem[]; choosable: boolean;
  /** Choosing asks once whether the rate covers delivery to the destination, when the quote does not say where its rate stops. */
  coverageQuestion: { needed: boolean; destination: string };
}
/** The coordinator's answer to the coverage question (sent with the choice). */
export type CoverageAnswer = { answer: 'yes' } | { answer: 'no'; place: string };
/** An open second-lane review of the RFQ: the evidence is the partner's own words (or the coordinator's answer). The review's screen is built in the next round. */
export interface OpenReview { id: string; kind: 'price_stops_short' | 'customer_named_second_leg'; evidence: string | null; place: string | null; placeName: string | null; state: 'open' | 'answered' }
export interface Comparison {
  rfqId: string; runId: string | null; builtAt: string | null; currency: string; incoterm: string | null; customerRole: 'buyer' | 'seller' | null; mode: string;
  needed: { needs: string[]; pay: string[]; conditional: string[]; stated: string[]; assumption: string | null; warning: string | null; rule: string; askWhatToPrice: boolean };
  options: CompareOption[]; notes: Array<{ code: string; text: string; params?: Record<string, string> }>; chosenOptionId: string | null; acknowledgement: { by: string; at: string; components: Array<'origin' | 'destination'> } | null; newerQuotes: number; quotationSent: boolean; openReviews?: OpenReview[];
}
export interface MarginPreview {
  suggestion: { pct: number; source: 'rule' | 'default'; ruleId?: string; note?: string | null; defaultPct: number; mode: string };
  minimum: number | null; below: boolean; cost: { amount: number; currency: string } | null; price: number | null;
  /** What the suggested markup comes to on the cost: sell price, profit, and the margin of the sell price (worked out by the API). */
  result: { cost: number; markupPct: number; sell: number; profit: number; marginOfSellPct: number } | null;
}

export const COMPONENT_WORDS: Record<string, string> = { origin: uiText('origin charges'), freight: uiText('freight'), destination: uiText('destination charges') };
/** The sentence the person ticks for an unpriced component (the API sends the English in `text`; this is the same text, marked for the Arabic table). */
export const UNPRICED_WORDS: Record<string, string> = { origin: uiText('Origin charges are not priced'), destination: uiText('Destination charges are not priced') };

/** "Direct" / "Via Jebel Ali" / "Routing not stated". */
export function routingWords(o: Pick<CompareOption, 'routing' | 'viaPort'>): { text: string; vars?: Record<string, string> } {
  if (o.routing === 'direct') return { text: uiText('Direct') };
  if (o.routing === 'via_hub') return o.viaPort ? { text: uiText('Via {port}'), vars: { port: o.viaPort } } : { text: uiText('Via a hub') };
  return { text: uiText('Routing not stated') };
}
const PAIRS: Record<string, string> = { 'port|port': uiText('Port to port'), 'airport|airport': uiText('Airport to airport'), 'door|door': uiText('Door to door'), 'port|door': uiText('Port to door'), 'door|port': uiText('Door to port'), 'airport|door': uiText('Airport to door'), 'door|airport': uiText('Door to airport') };
/** "Port to port" / "Stops at X" / "Coverage not stated (taken as the lane asked)". */
export function coverageWords(c: CompareCoverage | null): { text: string; vars?: Record<string, string> } {
  if (!c) return { text: uiText('Coverage not stated (taken as the lane asked)') };
  if (c.covers_to) return { text: uiText('Stops at {place}'), vars: { place: c.covers_to } };
  if (c.from && c.to && PAIRS[`${c.from}|${c.to}`]) return { text: PAIRS[`${c.from}|${c.to}`]! };
  if (c.to === 'port') return { text: uiText('Stops at the port') };
  if (c.to === 'airport') return { text: uiText('Stops at the airport') };
  if (c.to === 'door') return { text: uiText('Stops at the door') };
  return { text: uiText('Coverage not stated (taken as the lane asked)') };
}
