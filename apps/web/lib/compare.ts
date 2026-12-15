import type { DestPart } from './quotation';
import { uiText } from './tr';

/** The comparison as the API sends it (GET /rfqs/:id/compare), and the plain words for it. No React here, so it can be tested. Every English text goes through uiText(). */
/** A reason as the API sends it: `text` is already the sentence in the reader's language (written from the code and params); `link` marks the words of it that are a link. */
export interface CompareReason { code: string; component: string; text: string; params: Record<string, string>; link?: { href: string; label: string } }
export interface CompareWarning { code: string; text: string; from: 'sender' | 'compare' | 'note'; params?: Record<string, string>; link?: { href: string; label: string } }
export interface CompareCoverage { from: 'port' | 'airport' | 'door' | null; to: 'port' | 'airport' | 'door' | null; covers_to: string | null; text: string | null; limited?: boolean }
export interface ComponentResult { state: 'priced' | 'filled' | 'missing' | 'not_needed'; amount: number | null; currency: string; from: 'quote' | 'tariff' | 'covered' | 'reaches' | 'included' | null; note: string | null; /** Two lanes, freight only: how much of the amount is charged where the lanes join. */ join?: number }
/** What an incomplete option does not price, as the coordinator acknowledges it to choose the option. */
export interface UnpricedItem { component: 'origin' | 'destination' | 'charges'; codes: string[]; /** In the reader's language (the API writes it). */ text: string; /** 'charges': the lines whose quantity the RFQ does not state (owner, 2026-12-08). */ charges?: Array<{ label: string; section: string }>;
  /** Round 5.0 (docs/records/DESTINATION-CHARGES.md): what exactly of the destination is not priced (the charges at a place, the delivery from a place to a place); `text` then names them, in the reader's language. */
  parts?: DestPart[];
  /** Round 5.0 (rows R, Q): the partner says nothing of the destination charges: the person says "included" or "not included" (what our tariff would add, in the company currency, when it has a line). */
  ask?: { quote: string; dest: string; tariff: string | null; currency: string | null } }
/** One quote of an option on a TWO-lane RFQ, in lane order (`lanes`: the lane numbers it prices; a through quote has both). `price` is the quote's part of the option's price, in the company currency. */
export interface CompareLeg { quote_id: string; partner: string; lanes: number[]; price: number | null; currency: string; quote_total: number | null; transit_days: number | null; etd: string | null; valid_until: string | null; routing: 'direct' | 'via_hub' | null; via_port: string | null }
export interface CompareLane { seq: number; mode: string; origin: string | null; destination: string | null }
export interface CompareOption {
  /** Two lanes: the quotes the option is made of, in lane order (empty on a one-lane RFQ). */
  legs: CompareLeg[]; /** Two lanes: one quote prices both lanes. */ through: boolean;
  id: string; /** The partner quotes this option is made of. */ partnerQuoteIds: string[]; partners: string[]; price: number | null; currency: string;
  /** The rate-sheet lines this option rests on (empty for a partner's quote): internal, the quotation never says it. */
  sheets?: Array<{ name: string; version: number; lineNo: number }>;
  /** Decision 64: a partner price whose currency was assumed from a bare '$' or dirham: the currency and the word ("read from $"). */
  currencyAssumed?: Array<{ currency: string; from: string }>;
  components: { origin: ComponentResult; freight: ComponentResult; destination: ComponentResult; /** Round 5.0: what our destination tariff adds, in the company currency (null: nothing). */ dest_tariff?: number | null; /** Round 5.0: what the partner's words say of the destination charges. */ dest_words?: 'included' | 'not_included' | 'both' | null; /** The exchange rates the price rests on. */ fx?: Array<{ base: string; quote: string; rate: number; as_of: string; entered_by: string | null; age_days: number; stale: boolean }> };
  complete: boolean; incompleteReasons: CompareReason[]; eligible: boolean; ineligibleReason: string | null; ineligible: Array<{ code: string; params: Record<string, string>; text: string }>;
  suggested: boolean; notSuggestedReason: string | null; notSuggested: { code: string; params: Record<string, string>; text: string } | null; rank: number | null;
  /** A person confirmed every quote of it covers delivery to the destination (round 4.0). Absent on an older server: taken as not confirmed. */
  coverageConfirmed?: boolean;
  validUntil: string | null; transitDays: number | null; routing: 'direct' | 'via_hub' | null; viaPort: string | null; coverage: CompareCoverage | null; warnings: CompareWarning[]; chosen: boolean;
  unpriced: UnpricedItem[]; choosable: boolean;
  /** Choosing asks once, for EVERY quote of the option, whether the rate covers delivery to the destination (needed = not answered yet for these quotes). One question per quote, in lane order. */
  coverageQuestion: { needed: boolean; destination: string; questions: CoverageAsk[]; /** Answered without a new click: carried from an earlier answer on this RFQ, or matched by two independent mails. Shown tagged, with an Undo. */ auto?: CoverageAuto[] };
}
/** One question: a quote, about the destination of the lane it prices, with the coverage as read, the partner's sentence (plain text) and what the reading suggests (only a suggestion: a person's click answers). */
export interface CoverageAsk { quoteId: string; destination: string; read: CompareCoverage | null; sentence: string | null; preAnswer: 'yes' | 'no' | null; prePlace: string }
/** A coverage question that needed no person (decisions 43 and 44a). */
export interface CoverageAuto { quoteId: string; destination: string; basis: 'carried' | 'matched'; answer: 'yes' | 'no'; place: string | null; sentence: string | null; by: string | null; at: string | null }
/** The coordinator's answer to the coverage question (sent with the choice). */
export type CoverageAnswer = { answer: 'yes' } | { answer: 'no'; place: string };
/** One answer, or (two lanes, a quote each) the answers in the order of the questions. */
export const coverageBody = (a: CoverageAnswer[]): CoverageAnswer | CoverageAnswer[] | undefined => (a.length === 0 ? undefined : a.length === 1 ? a[0] : a);
/** An open second-lane review of the RFQ: the evidence is the partner's own words (or the coordinator's answer). The review's screen is built in the next round. */
export interface OpenReview { id: string; kind: 'price_stops_short' | 'customer_named_second_leg'; evidence: string | null; place: string | null; placeName: string | null; state: 'open' | 'answered' }
export interface Comparison {
  rfqId: string; runId: string | null; builtAt: string | null; currency: string; incoterm: string | null; customerRole: 'buyer' | 'seller' | null; mode: string;
  /** The RFQ's lanes in order (one or two). */
  lanes?: CompareLane[];
  needed: { needs: string[]; pay: string[]; conditional: string[]; stated: string[]; assumption: string | null; warning: string | null; rule: string; askWhatToPrice: boolean };
  options: CompareOption[]; notes: Array<{ code: string; text: string; params?: Record<string, string> }>; chosenOptionId: string | null; acknowledgement: { by: string; at: string; components: Array<'origin' | 'destination' | 'charges'> } | null; newerQuotes: number; quotationSent: boolean; /** Decision 53: a revision is open: what is chosen now becomes the next version. */ revision?: { standingVersion: number } | null; openReviews?: OpenReview[];
}
export interface MarginPreview {
  suggestion: { pct: number | null; source: 'customer_lane' | 'customer' | 'personal_default' | 'company_default' | 'none'; note?: string | null; defaultPct: number | null; mode: string };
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

/** The coverage as read, in words, for the choose dialog: "Port to port", "Stops at Jebel Ali", "The partner says the rate is limited", or "Coverage not stated (taken as the lane asked)". */
export function readWords(c: CompareCoverage | null): { text: string; vars?: Record<string, string> } {
  if (c?.limited && !c.covers_to) return { text: uiText('The partner says the rate is limited') };
  return coverageWords(c);
}

/** One line of what the quotation will state (its words as a template, filled from `vars`). */
export interface PreviewLine { text: string; vars?: Record<string, string> }
/**
 * Round 5.0 (docs/records/DESTINATION-CHARGES.md): beside a No on "Review the price", the FULL set of lines the quotation will state once the No makes the rate stop short, and what our tariff adds to the
 * cost, worked out exactly as the server's table (packages/quoting destination-case.ts) does for the rebuilt option. Pure, so it is tested against the server's outcomes.
 *   - the partner priced or said the charges (lines, a tick, "included", or a person's "Included"), or its words differ: they become the charges at the stop; the destination's own are our tariff (added to the
 *     cost) or, with no tariff line, "Destination charges not included"; the charges at the stop are stated only when the partner's words differ (C2);
 *   - otherwise (the partner said "not included", or a person answered "Not included"): our tariff is in the cost already, or the plain line; "at the stop" only when the partner SAID not included (S3, S4);
 *   - always the delivery from the place typed (or to the destination when no place is named).
 * `ours`: the Incoterm makes the destination ours (otherwise only the delivery line, as the server's row N).
 */
export function noPreview(i: { ours: boolean; from: string | null; words: 'included' | 'not_included' | 'both' | null; destTariff: number | null; destAns: 'included' | 'not_included' | null; place: string; dest: string }): { lines: PreviewLine[]; tariffAdd: number } {
  const lines: PreviewLine[] = [];
  let tariffAdd = 0;
  const delivery: PreviewLine = i.place && i.dest ? { text: uiText('Delivery from {from} to {to} not included'), vars: { from: i.place, to: i.dest } } : i.dest ? { text: uiText('Delivery to {to} not included'), vars: { to: i.dest } } : { text: uiText('Delivery to the destination not included') };
  if (!i.ours) return { lines: [delivery], tariffAdd };
  const atStop: PreviewLine = i.place ? { text: uiText('Destination charges at {at} not included'), vars: { at: i.place } } : { text: uiText('Destination charges where the rate stops not included') };
  const plain: PreviewLine = { text: uiText('Destination charges not included') };
  const byPartner = (i.from === 'quote' || i.from === 'covered' || i.from === 'included' || i.destAns === 'included') && i.words !== 'both';
  if (byPartner || i.words === 'both') {
    if (i.destTariff != null) tariffAdd = i.destTariff; else lines.push(plain);
    if (i.words === 'both') lines.push(atStop);
  } else {
    if (i.from !== 'tariff' && i.destTariff == null) lines.push(plain);   // nobody prices the destination's own charges (with a tariff line they are in the cost already)
    if (i.words === 'not_included') lines.push(atStop);
  }
  lines.push(delivery);
  return { lines, tariffAdd };
}
