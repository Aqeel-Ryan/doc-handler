// The words of the two mails that follow a WON RFQ, to the chosen partner (decision 16): the partner protection document message and the booking confirmation. PURE: no row is read here.
// A partner never sees the customer. The protection message carries the company name, the partner and our RFQ reference ONLY (no route, cargo, price or party). The booking confirmation is the one
// message that names the shipper and consignee (decision 16): their details come from the RFQ's parties a person already confirmed (decisions 43 and 44), rendered by `partiesBlock` below. It carries the
// PARTNER'S OWN rate and words and nothing of ours (no cost, markup, profit or selling price: decision 19). English first (decision 52): a partner's own language is not used for these two kinds yet.
import { equipmentLine, type Composed, type Place } from './request-text.ts';
import type { Mode } from '../contracts.ts';

export type PartyRole = 'shipper' | 'consignee' | 'notify';
export interface PartyLine { role: PartyRole; name: string; country: string | null; address: string | null }
/** with_contact: the name, the country and the address note the person typed; name_only: the name and nothing else (ask-once choice 2). */
export type PartyDetail = 'with_contact' | 'name_only';
const LABEL: Record<PartyRole, string> = { shipper: 'Shipper', consignee: 'Consignee', notify: 'Notify party' };
const ORDER: PartyRole[] = ['shipper', 'consignee', 'notify'];
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

/** One party as a line of the block, exactly as the text carries it. */
export function partyLine(p: PartyLine, detail: PartyDetail): string {
  const more = detail === 'with_contact' ? [p.country ? oneLine(p.country) : null, p.address ? oneLine(p.address) : null].filter(Boolean) : [];
  return `${LABEL[p.role]}: ${oneLine(p.name)}${more.length ? `, ${more.join(', ')}` : ''}`;
}
/** The parties block: one line per party, shipper first. Empty when there are none. */
export const partiesBlock = (parties: PartyLine[], detail: PartyDetail): string[] =>
  ORDER.flatMap((r) => parties.filter((p) => p.role === r && p.name.trim()).map((p) => partyLine(p, detail)));
/**
 * The body with the PARTY NAMES of the Spot-rendered block taken out, for the no-customer check ONLY (decision 16; round 2.3 review B1). It removes nothing but the name inside a line Spot itself rendered from a
 * person-checked party, and only the FIRST occurrence of each rendered line (a line retyped elsewhere is not removed, so it is still checked). The rest of the line (country, address note) stays and is checked.
 */
export function withoutPartyNames(text: string, parties: PartyLine[]): string {
  const pool = parties.filter((p) => p.name.trim()).flatMap((p) => [partyLine(p, 'with_contact'), partyLine(p, 'name_only')].map((line) => ({ key: `${p.role}|${line}`, role: p.role, line, name: oneLine(p.name) })));
  const used = new Set<string>();
  return text.split('\n').map((l) => {
    const hit = pool.find((x) => x.line === l.trimEnd() && !used.has(x.key));
    if (!hit) return l;
    for (const x of pool) if (x.role === hit.role) used.add(x.key);   // both renderings of THIS role's line count as one use (the same name in another role is its own line)
    return l.replace(hit.name, ' ');
  }).join('\n');
}

/** The protection document message: the company, the partner and our reference only. */
export function partnerProtectionMessage(i: { reference: string; partner: { name: string }; company: string; documentName: string }): Composed {
  return {
    subject: `[${i.reference}] Partner protection document`,
    body: [
      `Dear ${i.partner.name} team,`, '',
      `Before we place a booking with you, please read the attached document (${i.documentName}), sign it and send it back to us.`, '',
      `Our reference: ${i.reference}`, '',
      'Thank you.', '',
      'Best regards,', i.company,
    ].join('\n'),
  };
}

export interface BookingLane { mode: Mode; origin: Place; destination: Place; equipment: Record<string, unknown> }
export interface BookingInput {
  reference: string; partner: { name: string }; company: string;
  lanes: BookingLane[];
  /** The partner's OWN quote: their figures and their words (no figure of ours). */
  quote: { currency: string; unitAmount: number; unit: string; carrier: string | null; etd: string | null; receivedOn: string | null; theirSubject: string | null };
  cargo: { goods: string | null; weightKg: number | null; volumeCbm: number | null; incoterm: string | null; readyDate: string | null; dangerousGoods: boolean; reefer: boolean; outOfGauge: boolean };
  parties: PartyLine[]; detail: PartyDetail;
}
const n2 = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const place = (p: Place) => (p.locode ? `${p.name} (${p.locode})` : p.name);

/** The booking confirmation to the partner: a draft a person reads and sends. */
export function partnerBookingMessage(i: BookingInput): Composed {
  const route = i.lanes.map((l) => `${place(l.origin)} > ${place(l.destination)}`).join('; ');
  const rate = `${i.quote.currency} ${n2(i.quote.unitAmount)} ${i.quote.unit.replace(/_/g, ' ')}`;
  const lines: string[] = [
    `Dear ${i.partner.name} team,`, '',
    `Thank you for your quote${i.quote.receivedOn ? ` of ${i.quote.receivedOn}` : ''}. Our customer has accepted. Please book the shipment below at ${rate}${i.quote.carrier ? ` with ${i.quote.carrier}` : ''}${i.quote.etd ? `, sailing from ${i.quote.etd}` : ''}.`,
  ];
  if (i.quote.theirSubject) lines.push('', `Your quote: ${oneLine(i.quote.theirSubject).slice(0, 120)}`);
  lines.push('', `Our reference: ${i.reference}`);
  i.lanes.forEach((l, n) => {
    const p = i.lanes.length > 1 ? `Lane ${n + 1}` : 'Route';
    lines.push(`${p}: ${place(l.origin)} > ${place(l.destination)} (${l.mode})`);
    const eq = equipmentLine(l.mode, l.equipment);
    if (eq) lines.push(`Load${i.lanes.length > 1 ? ` (lane ${n + 1})` : ''}: ${eq}`);
  });
  if (i.cargo.goods) lines.push(`Cargo: ${oneLine(i.cargo.goods)}`);
  const wv = [i.cargo.weightKg ? `${i.cargo.weightKg.toLocaleString('en-US', { maximumFractionDigits: 3 })} kg` : null, i.cargo.volumeCbm ? `${i.cargo.volumeCbm.toLocaleString('en-US', { maximumFractionDigits: 3 })} cbm` : null].filter(Boolean);
  if (wv.length) lines.push(`Weight / volume: ${wv.join(' / ')}`);
  if (i.cargo.incoterm) lines.push(`Incoterm: ${i.cargo.incoterm}`);
  if (i.cargo.readyDate) lines.push(`Cargo ready: ${i.cargo.readyDate}`);
  const special = [i.cargo.dangerousGoods ? 'dangerous goods' : null, i.cargo.reefer ? 'reefer' : null, i.cargo.outOfGauge ? 'out of gauge' : null].filter(Boolean);
  if (special.length) lines.push(`Special cargo: ${special.join(', ')}`);
  const block = partiesBlock(i.parties, i.detail);
  if (block.length) lines.push('', ...block);
  lines.push('', 'Please confirm the booking and send us the booking number, the vessel and sailing date, the cut-off times, and the documents you need from the shipper.', '', 'Best regards,', i.company);
  return { subject: `[${i.reference}] Booking request: ${route}`, body: lines.join('\n') };
}
