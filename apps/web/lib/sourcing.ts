import { uiText } from './tr';
import type { QuoteCoverage, SourcingQuote } from './types';

/** Plain words for the partner screens and the Partner prices section (no React, so they can be tested). Every English text goes through uiText(), so it has an Arabic entry. */

export const PARTNER_KINDS: string[] = ['agent', 'shipping_line', 'nvocc', 'airline', 'haulier', 'co_loader'];
export const KIND_WORDS: Record<string, string> = {
  agent: uiText('Agent'), shipping_line: uiText('Shipping line'), nvocc: uiText('NVOCC'), airline: uiText('Airline / GSA'), haulier: uiText('Haulier'), co_loader: uiText('Co-loader'),
};

export const UNITS: string[] = ['per_container', 'per_cbm', 'per_kg', 'per_truck', 'per_pallet', 'lump_sum'];
export const UNIT_WORDS: Record<string, string> = {
  per_container: uiText('per container'), per_cbm: uiText('per cbm'), per_kg: uiText('per kg'), per_truck: uiText('per truck'), per_pallet: uiText('per pallet'), lump_sum: uiText('for the whole shipment'),
};

export const REQUEST_KIND_WORDS: Record<string, string> = { partner_request: uiText('Request for a price'), partner_reminder: uiText('Reminder'), partner_followup: uiText('Question about the reply') };
export const MESSAGE_STATUS_WORDS: Record<string, string> = { draft: uiText('Draft'), sending: uiText('Sending'), sent: uiText('Sent'), failed: uiText('Did not go'), cancelled: uiText('Thrown away') };
export const OUTCOME_WORDS: Record<string, string> = {
  quote: uiText('A price was found'), options: uiText('Several prices: pick one'), declined: uiText('The partner said no'), question: uiText('The partner asked a question'), nothing: uiText('No price found'),
};
export const CONFIDENCE_WORDS: Record<string, string> = { certain: uiText('Sure'), likely: uiText('Probably right'), unsure: uiText('Not sure') };
export const FILE_STATUS_WORDS: Record<string, string> = {
  refused_malware: uiText('Not kept: it may harm the computer'), refused_limit: uiText('Not kept: too many or too large'), refused_type: uiText('Not kept: this kind of file is not accepted'),
  not_stored: uiText('Not kept: file storage was not available. It is still in the partner’s mail.'),
};

/** The routing of a quote as a plain word: { text, vars } for <TD>. */
export function routingText(q: Pick<SourcingQuote, 'routing' | 'via_port'>): { text: string; vars?: Record<string, string> } {
  if (q.routing === 'direct') return { text: uiText('Direct') };
  if (q.routing === 'via_hub') return q.via_port ? { text: uiText('Via {port}'), vars: { port: q.via_port } } : { text: uiText('Via a hub') };
  return { text: uiText('Not stated') };
}

const COVER_PAIRS: Record<string, string> = {
  'port|port': uiText('Port to port'), 'airport|airport': uiText('Airport to airport'), 'door|door': uiText('Door to door'), 'port|door': uiText('Port to door'),
  'door|port': uiText('Door to port'), 'airport|door': uiText('Airport to door'), 'door|airport': uiText('Door to airport'),
};
const HALF: Record<string, string> = {
  'to|port': uiText('Stops at the port'), 'to|airport': uiText('Stops at the airport'), 'to|door': uiText('Stops at the door'),
  'from|port': uiText('Starts at the port'), 'from|airport': uiText('Starts at the airport'), 'from|door': uiText('Starts at the door'),
};
/** Where the rate starts and stops, as a plain word: "Port to port", "Door to door", "Stops at <place>", or "Not stated". Nothing is guessed. */
export function coverageText(c: QuoteCoverage | null | undefined): { text: string; vars?: Record<string, string> } {
  if (!c) return { text: uiText('Not stated') };
  if (c.covers_to) return { text: uiText('Stops at {place}'), vars: { place: c.covers_to } };
  if (c.from && c.to && COVER_PAIRS[`${c.from}|${c.to}`]) return { text: COVER_PAIRS[`${c.from}|${c.to}`]! };
  if (c.to) return { text: HALF[`to|${c.to}`] ?? uiText('Not stated') };
  if (c.from) return { text: HALF[`from|${c.from}`] ?? uiText('Not stated') };
  return { text: uiText('Not stated') };
}

/** An amount with thousands separators and no more than two decimals, in Latin digits. */
export const money = (n: number): string => new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(n);
export function parseAmount(s: string): number | null {
  const n = Number(s.replace(/[,\s]/g, ''));
  return s.trim() !== '' && Number.isFinite(n) ? n : null;
}
/** The email addresses written in a box: split on spaces, commas, semicolons and new lines. */
export const splitEmails = (s: string): string[] => s.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean);
