import { uiText } from './tr';

/** The comparison as the API sends it (GET /rfqs/:id/compare), and the plain words for it. No React here, so it can be tested. Every English text goes through uiText(). */
export interface CompareReason { code: string; component: string; text: string; params: Record<string, string> }
export interface CompareWarning { code: string; text: string; from: 'sender' | 'compare' | 'note'; params?: Record<string, string> }
export interface CompareCoverage { from: 'port' | 'airport' | 'door' | null; to: 'port' | 'airport' | 'door' | null; covers_to: string | null; text: string | null; limited?: boolean }
export interface ComponentResult { state: 'priced' | 'filled' | 'missing' | 'not_needed'; amount: number | null; currency: string; from: 'quote' | 'tariff' | 'covered' | null; note: string | null }
/** What an incomplete option does not price, as the coordinator acknowledges it to choose the option. */
export interface UnpricedItem { component: 'origin' | 'destination'; codes: string[]; text: string }
export interface CompareOption {
  id: string; partners: string[]; price: number | null; currency: string;
  /** The rate-sheet lines this option rests on (empty for a partner's quote): internal, the quotation never says it. */
  sheets?: Array<{ name: string; version: number; lineNo: number }>;
  components: { origin: ComponentResult; freight: ComponentResult; destination: ComponentResult; /** The exchange rates the price rests on. */ fx?: Array<{ base: string; quote: string; rate: number; as_of: string; entered_by: string | null; age_days: number; stale: boolean }> };
  complete: boolean; incompleteReasons: CompareReason[]; eligible: boolean; ineligibleReason: string | null; ineligible: Array<{ code: string; params: Record<string, string> }>;
  suggested: boolean; notSuggestedReason: string | null; notSuggested: { code: string; params: Record<string, string> } | null; rank: number | null;
  validUntil: string | null; transitDays: number | null; routing: 'direct' | 'via_hub' | null; viaPort: string | null; coverage: CompareCoverage | null; warnings: CompareWarning[]; chosen: boolean;
  unpriced: UnpricedItem[]; choosable: boolean;
}
export interface Comparison {
  rfqId: string; runId: string | null; builtAt: string | null; currency: string; incoterm: string | null; customerRole: 'buyer' | 'seller' | null; mode: string;
  needed: { needs: string[]; pay: string[]; conditional: string[]; stated: string[]; assumption: string | null; warning: string | null; rule: string; askWhatToPrice: boolean };
  options: CompareOption[]; notes: Array<{ code: string; text: string; params?: Record<string, string> }>; chosenOptionId: string | null; acknowledgement: { by: string; at: string; components: Array<'origin' | 'destination'> } | null; newerQuotes: number; quotationSent: boolean;
}
export interface MarginPreview {
  suggestion: { pct: number; source: 'rule' | 'default'; ruleId?: string; note?: string | null; defaultPct: number; mode: string };
  minimum: number | null; below: boolean; cost: { amount: number; currency: string } | null; price: number | null;
  /** What the suggested markup comes to on the cost: sell price, profit, and the margin of the sell price (worked out by the API). */
  result: { cost: number; markupPct: number; sell: number; profit: number; marginOfSellPct: number } | null;
}

type Tr = (text: string, vars?: Record<string, string | number | null | undefined>) => string;

export const COMPONENT_WORDS: Record<string, string> = { origin: uiText('origin charges'), freight: uiText('freight'), destination: uiText('destination charges') };
/** The sentence the person ticks for an unpriced component (the API sends the English in `text`; this is the same text, marked for the Arabic table). */
export const UNPRICED_WORDS: Record<string, string> = { origin: uiText('Origin charges are not priced'), destination: uiText('Destination charges are not priced') };

/** A stored reason in the reader's language. The code and its numbers (params) come from the stored row; a code this screen does not know shows the stored English text as it is. */
export function reasonText(r: { code: string; text: string; params?: Record<string, string> }, tr: Tr, trd: (text: string) => string): string {
  const p = r.params ?? {};
  switch (r.code) {
    case 'part_missing': {
      const comp = (r as CompareReason).component;
      const words = COMPONENT_WORDS[comp];
      if (!words) return r.text;
      const first = tr('Nobody priced the {part}, and under {incoterm} it is ours to pay.', { part: trd(words), incoterm: p.incoterm ?? '' });
      if (comp === 'destination' && p.tariff === 'unpriced') return `${first} ${tr('Our tariff has a line that cannot be worked out for this shipment: {lines}.', { lines: p.lines ?? '' })}`;
      return `${first}${comp === 'destination' ? ` ${tr('No tariff line matches this port, mode and size.')}` : ''}`;
    }
    case 'no_rate': {
      const comp = (r as CompareReason).component;
      if (p.source === 'tariff') return tr('No exchange rate from {from} to {to}, so our destination tariff cannot be priced in {to}. Add the rate in Settings.', { from: p.from ?? '', to: p.to ?? '' });
      return tr('No exchange rate from {from} to {to}, so the {part} cannot be priced in {to}. Add the rate in Settings.', { from: p.from ?? '', to: p.to ?? '', part: trd(COMPONENT_WORDS[comp] ?? COMPONENT_WORDS.freight!) });
    }
    case 'freight_unpriced': return tr('The freight cannot be priced: the partner’s unit price cannot be worked out for this shipment. Check the quote.');
    case 'ask_what_to_price': return tr('Under EXW the seller has nothing of transport to pay: ask the customer what they want priced.');
    case 'stops_short':
      if (p.limited) return p.said ? tr('The partner says the rate is limited (“{said}”), so it stops short of {dest}.', { said: p.said, dest: p.dest ?? '' }) : tr('The partner says the rate is limited, so it stops short of {dest}.', { dest: p.dest ?? '' });
      if (p.stops) return tr('The rate stops at {stops}, short of {dest}.', { stops: p.stops, dest: p.dest ?? '' });
      if (p.said) return tr('The partner says delivery is not covered (“{said}”), so the rate stops short of {dest}.', { said: p.said, dest: p.dest ?? '' });
      return p.kind === 'airport' ? tr('The rate ends at the airport, and {dest} is not an airport.', { dest: p.dest ?? '' }) : tr('The rate ends at the port, and {dest} is not a port.', { dest: p.dest ?? '' });
    case 'expired': return tr('The quote expired on {date}.', { date: p.date ?? '' });
    case 'leaves_early': return tr('It leaves on {etd}, before the cargo is ready on {ready}.', { etd: p.etd ?? '', ready: p.ready ?? '' });
    case 'arrives_late': return tr('It arrives about {arrival}, after the {needed} the customer needs it by.', { arrival: p.arrival ?? '', needed: p.needed ?? '' });
    case 'via_hub_direct_only': return p.port ? tr('It goes via {port}, and the customer asked for a direct service.', { port: p.port }) : tr('It goes via a hub, and the customer asked for a direct service.');
    case 'routing_not_stated': return tr('The partner did not say whether it is direct, and the customer asked for a direct service.');
    case 'sender_warning': return r.params?.warning ? tr('Its sender warns about it (“{warning}”), so it is never the suggestion: read their mail first.', { warning: p.warning ?? '' }) : r.text;
    case 'dearer': return tr('Dearer by {currency} {amount}.', { currency: p.currency ?? '', amount: p.amount ?? '' });
    case 'longer_transit': return tr('The same price as the suggestion, with a longer or unstated transit time.');
    case 'same_as_suggestion': return tr('The same price and transit time as the suggestion.');
    case 'no_suggestion': return tr('Nothing is suggested: every option that fits carries a warning from its own sender.');
    case 'coverage_not_stated': return tr('Coverage not stated (taken as the lane asked)');
    case 'low_certainty': return tr('The price was read with low certainty: check the partner’s mail.');
    case 'fx_stale': {
      const pairs = (p.pairs ?? '').split(',').filter(Boolean);
      if (pairs.length === 1) { const [a, b] = pairs[0]!.split('>'); return tr('Exchange rate {from} to {to} is {n|day} old (limit {max}): check it.', { from: a ?? '', to: b ?? '', n: p.age_days ?? '', max: p.max_age_days ?? '' }); }
      return tr('Exchange rates {pairs} are older than the limit of {max|day}: check them.', { pairs: pairs.map((x) => x.replace('>', ' to ')).join(', '), max: p.max_age_days ?? '' });
    }
    case 'capped': return tr('Only {max} partner quotes are compared (the most recent ones); {left} older ones were left out.', { max: p.max ?? '', left: p.left ?? '' });
    case 'no_quotes': return tr('No partner has sent a price that can be compared yet.');
    default: return r.text;
  }
}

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
