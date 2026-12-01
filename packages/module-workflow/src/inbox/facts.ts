import { extractIds } from '../sales/identifiers.ts';
import { parseLooseDate } from '../sales/text.ts';
import { INTENT_LABEL, type Intent } from './intent.ts';

/**
 * What an inbound mail says about a shipment, read from its NEW text with plain rules (no model, nothing stored but the result): the numbers it
 * quotes, the vessel and voyage, and the sailing and arrival dates. Used to summarise an item, to route it, and for pre-alerts. A value that is not
 * clearly there is left out, never guessed; dates follow the same reading rules as the Sales flow (day/month in the Gulf).
 * The caller passes the fresh text (quoted history removed), so a number from an old thread is not read as this mail's.
 */
export interface ShipmentFacts {
  containers: string[]; bls: string[]; bookings: string[]; jobRefs: string[];
  vessel: string | null; voyage: string | null; etd: string | null; eta: string | null;
}

const MONTH = String.raw`(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*`;
const DATE = String.raw`(\d{4}-\d{2}-\d{2}|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}|\d{1,2}(?:st|nd|rd|th)?[\s-]+${MONTH}\.?(?:[\s,-]+\d{4})?|${MONTH}\.?\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{4})?)`;
const dateAfter = (label: string) => new RegExp(String.raw`\b(?:${label})\b\s*[:\-–]?\s*(?:[A-Za-z][A-Za-z.]*\s+){0,3}?(?:on\s+)?${DATE}`, 'i');
const VESSEL = /\b(?:[Vv]essel|[Vv]\/?[Ss][Ll]|[Mm]\/?[Vv]|MV|[Ss]hip)\s*(?:[Nn]ame)?\s*[:\-–]?\s*((?:[A-Z][A-Za-z0-9.'-]*)(?:\s+[A-Z][A-Za-z0-9.'-]*){0,3})/;
/** "on MSC AURORA FA441W": a vessel written in capitals with its voyage after it, with no label in front. */
const ON_VESSEL = /\bon\s+((?:[A-Z][A-Z0-9.'-]+)(?:\s+[A-Z][A-Z0-9.'-]+){0,3}?)\s+([A-Z]{0,3}\d{2,4}[A-Z]?)(?=[\s,.;)]|$)/;
const VOYAGE_AFTER = /\bvoy(?:age)?\.?\s*(?:no\.?|number)?\s*[:\-–]?\s*([A-Z0-9]{3,10})\b/i;
const VOYAGE_TOKEN = /\b([A-Z]{0,3}\d{2,4}[A-Z])\b/;
const NOT_VESSEL_WORD = /^(?:name|and|on|at|is|will|the|to|from|for|of|has|was|sails|sailing|departs|arrives)$/i;

const cleanVessel = (raw: string): { vessel: string; voyage: string | null } | null => {
  const words = raw.trim().split(/\s+/);
  let voyage: string | null = null;
  const keep: string[] = [];
  for (const w of words) {
    if (NOT_VESSEL_WORD.test(w)) break;
    if (keep.length >= 1 && /^[A-Z]{0,3}\d{2,4}[A-Z]$/.test(w) && /\d/.test(w)) { voyage = w; break; }
    if (/^V\.?[A-Z]{0,3}\d/i.test(w) && keep.length) { voyage = w.replace(/^V\.?/i, ''); break; }
    keep.push(w);
  }
  const vessel = keep.join(' ').replace(/[.,;]+$/, '').trim();
  return vessel.length >= 3 ? { vessel: vessel.toUpperCase(), voyage } : null;
};

export function extractFacts(text: string, today: Date): ShipmentFacts {
  const ids = extractIds(text);
  const v = VESSEL.exec(text);
  let cv = v ? cleanVessel(v[1]!) : null;
  if (!cv) { const o = ON_VESSEL.exec(text); if (o && !/^(?:ETD|ETA|BOOKING|B\/L|BL)$/.test(o[1]!)) cv = { vessel: o[1]!.toUpperCase(), voyage: o[2]! }; }
  const voyageExplicit = VOYAGE_AFTER.exec(text)?.[1]?.toUpperCase() ?? null;
  const voyageNear = cv && !voyageExplicit && !cv.voyage ? (VOYAGE_TOKEN.exec(text.slice((v?.index ?? 0) + (v?.[0].length ?? 0), (v?.index ?? 0) + (v?.[0].length ?? 0) + 24))?.[1] ?? null) : null;
  const date = (label: string) => { const m = dateAfter(label).exec(text); return m ? parseLooseDate(m[1]!, today) : null; };
  return {
    containers: ids.containers, bls: ids.bls, bookings: ids.bookings, jobRefs: ids.jobRefs,
    vessel: cv?.vessel ?? null, voyage: voyageExplicit ?? cv?.voyage ?? voyageNear,
    etd: date('ETD|sailing|departs|sails'), eta: date('ETA|arriv(?:es|al|ing)'),
  };
}

export const anyFacts = (f: ShipmentFacts) => !!(f.containers.length || f.bls.length || f.bookings.length || f.jobRefs.length || f.vessel || f.voyage || f.etd || f.eta);

const short = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

/** One line a person can read at a glance: the kind of mail and what it says. Never longer than 200 characters. */
export function summaryOf(intent: Intent, f: ShipmentFacts, subject: string): string {
  const bits: string[] = [];
  if (f.containers.length) bits.push(f.containers.length > 2 ? `${f.containers.slice(0, 2).join(', ')} +${f.containers.length - 2}` : f.containers.join(', '));
  else if (f.bls.length) bits.push(`B/L ${f.bls[0]}`);
  else if (f.bookings.length) bits.push(`booking ${f.bookings[0]}`);
  else if (f.jobRefs.length) bits.push(f.jobRefs[0]!);
  if (f.vessel) bits.push(`on ${f.vessel}${f.voyage ? ` ${f.voyage}` : ''}`);
  if (f.etd) bits.push(`sails ${short(f.etd)}`);
  if (f.eta) bits.push(`ETA ${short(f.eta)}`);
  const head = INTENT_LABEL[intent];
  const line = bits.length ? `${head}: ${bits.join(', ')}` : `${head}: ${subject.trim() || '(no subject)'}`;
  return line.length > 200 ? `${line.slice(0, 197)}…` : line;
}

/**
 * Which kind of work the mail is for: the company's department function that should look at it first. A SUGGESTION shown on the item (and
 * preselected when handing it over); the item still starts with the mailbox owner and a person decides.
 */
export const ROUTE: Record<Intent, 'sales' | 'operations' | 'manager' | null> = {
  pre_alert: 'operations', booking_confirmation: 'operations', bl_instruction: 'operations', booking_request: 'sales', rate_request: 'sales',
  status_enquiry: 'sales', complaint: 'manager', document_delivery: 'operations', internal: null, not_shipment: null,
};
