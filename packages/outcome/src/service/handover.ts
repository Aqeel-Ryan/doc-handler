import fs from 'node:fs';
import path from 'node:path';
import type { Tx } from '@spot/db';
import { addTimeline, audit, HANDOVER_OUTSIDE, loadInsideCheck, stampFooter, assertNoPlaceholder, assertNoPlaceholderIn } from '@spot/kernel';
import { FONT_DIR, renderHtmlPdf } from '@spot/quoting/pdf';
import { storedTerms, termsText } from '@spot/quoting/quotation';
import { equipmentLine, SourcingError } from '@spot/sourcing/service';
import { csvText } from '../csv.ts';

/**
 * The two hand-over documents of a WON RFQ (round 2.3; decision 1: documents for operations and for accounts). Both are INTERNAL, headed "Internal: do not send to the customer", generated on demand from STORED
 * rows (no model, nothing stored), a PDF and a CSV from one fact list each. Nothing is booked or pushed anywhere; they are downloaded by a person who may see the RFQ.
 *   OPERATIONS  what the people who run the shipment need: reference, customer contact, shipment, cargo, parties, each confirmed partner with the booking details a person typed, and the protection record. NO MONEY at all.
 *   ACCOUNTS    what the people who invoice and pay need: the customer, the quotation (version, validity, payment terms in words), the sell price (the receivable), each partner's rate and total (the payables) and the
 *               total cost. NOT the markup, the profit or the margin (they stay with the RFQ, the manager and the Owner's reports: the owner's ruling Q7, default taken).
 * A document names the legs whose booking confirmation was sent; the others are listed as "not yet confirmed" (per confirmed leg: Q9, default taken).
 */
export const INTERNAL_HEADING = 'Internal: do not send to the customer';
export type HandoverKind = 'operations' | 'accounts';
export const HANDOVER_KINDS: readonly HandoverKind[] = ['operations', 'accounts'];
export interface HandoverFact { section: string; label: string; value: string }
export interface HandoverLeg { partnerId: string; partner: string; lane: string | null; confirmed: boolean; confirmedOn: string | null; how: string | null; bookingNumber: string | null; vesselVoyage: string | null; sailingDate: string | null; cutoffNote: string | null; protection: string }
export interface HandoverParty { role: string; name: string; country: string | null; address: string | null }
export interface HandoverPartnerRate { partnerId: string | null; /** Two-lane RFQs: which lane(s) this rate prices ("Lane 1", "Lane 2", "Lanes 1 and 2 (through rate)"); null on a one-lane RFQ. */ lane?: string | null; partner: string; currency: string; unitAmount: number; unit: string; total: number | null; carrier: string | null; transitDays: number | null; etd: string | null; validUntil: string | null; routing: string | null; coverage: string | null; notes: string | null }
export interface HandoverSheet {
  rfqId: string; reference: string; wonAt: string | null; wonHow: string | null; bookingConfirmedOn: string | null;
  customer: { name: string | null; contact: string | null; email: string | null; phone: string | null; ref: string | null };
  lanes: Array<{ seq: number; mode: string; origin: string | null; destination: string | null; equipment: string | null }>;
  cargo: { goods: string | null; weightKg: number | null; volumeCbm: number | null; incoterm: string | null; readyDate: string | null; neededBy: string | null; dangerousGoods: boolean; reefer: boolean; outOfGauge: boolean };
  option: { routing: string | null; viaPort: string | null; coverage: string | null; transitDays: number | null; complete: boolean; notPriced: string[] } | null;
  partners: HandoverPartnerRate[];
  /** The money of the accepted quotation: the cost and what the customer pays. The markup, profit and margin are NOT loaded: no hand-over document shows them. */
  money: { currency: string; cost: number; sell: number } | null;
  quotation: { version: number; validUntil: string; language: string; terms: string; sentAt: string | null; replacedEarlier: boolean; approvals: string[] } | null;
  legs: HandoverLeg[];
  parties: HandoverParty[];
  references: Array<{ label: string; value: string }>;
}

const iso = (d: unknown): string | null => (d ? new Date(d as string).toISOString() : null);
const day = (d: unknown): string | null => (d ? new Date(d as string).toISOString().slice(0, 10) : null);
const cov = (c: any): string | null => (c ? [c.text, c.from && c.to ? `${c.from} to ${c.to}` : null, c.covers_to ? `up to ${c.covers_to}` : null].filter(Boolean).join('; ') || null : null);

/** The lane(s) a quote of a two-lane option prices, from the legs the comparison stored. */
function laneLabel(legs: Array<{ quote_id: string; lanes: number[] }> | undefined, quoteId: string): string | null {
  const l = (legs ?? []).find((x) => x.quote_id === quoteId);
  if (!l) return null;
  return l.lanes.length > 1 ? 'Lanes 1 and 2 (through rate)' : `Lane ${l.lanes[0]}`;
}

export async function handoverSheet(tx: Tx, rfqId: string): Promise<HandoverSheet> {
  const r = (await tx.query(
    `SELECT r.id, r.reference, r.status, r.won_at, r.booking_confirmed_at, r.goods, r.weight_kg, r.volume_cbm, r.incoterm, r.dangerous_goods, r.reefer, r.out_of_gauge, r.customer_ref, r.thread_subject,
            to_char(r.ready_date, 'YYYY-MM-DD') AS ready, to_char(r.needed_by, 'YYYY-MM-DD') AS needed, c.name AS customer, k.name AS contact, k.email AS contact_email, k.phone AS contact_phone
     FROM rfq r LEFT JOIN customer c ON c.id = r.customer_id AND c.tenant_id = r.tenant_id LEFT JOIN customer_contact k ON k.id = r.contact_id AND k.tenant_id = r.tenant_id WHERE r.id = $1`, [rfqId])).rows[0];
  if (!r) throw new SourcingError('not_found', 'That RFQ could not be found.');
  if (r.status !== 'won') throw new SourcingError('conflict', 'The hand-over documents are only for an RFQ that was won.');
  const lanes = (await tx.query(
    `SELECT l.seq, l.mode, l.equipment, coalesce(o.name, l.origin_text, l.origin_locode) AS origin, coalesce(d.name, l.dest_text, l.dest_locode) AS destination FROM rfq_lane l
       LEFT JOIN ref_unlocode o ON o.code = l.origin_locode LEFT JOIN ref_unlocode d ON d.code = l.dest_locode WHERE l.rfq_id = $1 ORDER BY l.seq`, [rfqId])).rows;
  const oc = (await tx.query(`SELECT how, recorded_at, quote_id FROM rfq_outcome WHERE rfq_id = $1 AND outcome = 'won' AND reopened_at IS NULL ORDER BY recorded_at DESC LIMIT 1`, [rfqId])).rows[0];
  const q = (await tx.query(
    `SELECT *, to_char(valid_until, 'YYYY-MM-DD') AS valid_str FROM customer_quote WHERE rfq_id = $1 AND status = 'accepted' ORDER BY version DESC LIMIT 1`, [rfqId])).rows[0]
    ?? (oc?.quote_id ? (await tx.query(`SELECT *, to_char(valid_until, 'YYYY-MM-DD') AS valid_str FROM customer_quote WHERE id = $1`, [oc.quote_id])).rows[0] : null);
  let option: HandoverSheet['option'] = null;
  let partners: HandoverPartnerRate[] = [];
  if (q) {
    const o = (await tx.query(`SELECT * FROM quote_option WHERE id = $1`, [q.option_id])).rows[0];
    if (o) {
      const reasons = (o.incomplete_reasons ?? []) as Array<{ text?: string }>;
      option = { routing: o.routing, viaPort: o.via_port, coverage: cov(o.coverage), transitDays: o.transit_days, complete: !!o.complete, notPriced: reasons.map((x) => x.text ?? '').filter(Boolean) };
      partners = (await tx.query(
        `SELECT pq.id, pq.partner_id, coalesce(p.name, 'Your rate sheet: ' || pq.sheet_name) AS name, pq.currency, pq.unit_amount, pq.unit, pq.total_amount, pq.carrier, pq.transit_days, pq.etd, pq.valid_until, pq.routing, pq.coverage, pq.notes
         FROM partner_quote pq LEFT JOIN freight_partner p ON p.id = pq.partner_id AND p.tenant_id = pq.tenant_id
         WHERE pq.id = ANY($1) ORDER BY array_position($1::uuid[], pq.id)`, [o.partner_quote_ids])).rows.map((x) => ({
        partnerId: x.partner_id ?? null, lane: laneLabel(o.components?.legs, x.id), partner: x.name, currency: String(x.currency).trim(), unitAmount: Number(x.unit_amount), unit: x.unit, total: x.total_amount == null ? null : Number(x.total_amount), carrier: x.carrier, transitDays: x.transit_days,
        etd: day(x.etd), validUntil: day(x.valid_until), routing: x.routing, coverage: cov(x.coverage), notes: x.notes }));
    }
  }
  const refs: Array<{ label: string; value: string }> = [{ label: 'RFQ', value: r.reference }];
  if (r.customer_ref) refs.push({ label: 'Customer reference', value: r.customer_ref });
  if (r.thread_subject) refs.push({ label: 'Customer mail subject', value: r.thread_subject });
  // the legs of this win, and what a person typed on each; the protection record in words
  const legRows = (await tx.query(
    `SELECT l.*, to_char(l.sailing_date, 'YYYY-MM-DD') AS sailing_str, p.name AS partner_name FROM booking_leg l JOIN freight_partner p ON p.id = l.partner_id AND p.tenant_id = l.tenant_id
      WHERE l.rfq_id = $1 AND l.cancelled_at IS NULL AND l.generation = (SELECT max(generation) FROM booking_leg WHERE rfq_id = $1) ORDER BY l.created_at, l.id`, [rfqId])).rows;
  const legs: HandoverLeg[] = [];
  for (const l of legRows) {
    const reply = (await tx.query(`SELECT received_at FROM partner_reply WHERE rfq_id = $1 AND partner_id = $2 AND purpose = 'protection' ORDER BY received_at DESC LIMIT 1`, [rfqId, l.partner_id])).rows[0];
    const doc = l.protection_document_id ? (await tx.query(`SELECT version FROM company_document WHERE id = $1`, [l.protection_document_id])).rows[0] : null;
    const protection = !(l.cases as string[]).length ? 'Not asked for (no protection case applied)'
      : l.protection_answer === 'yes' ? `Document version ${doc?.version ?? '?'} sent${reply ? `; the partner replied on ${day(reply.received_at)}` : '; no reply recorded'}`
      : l.protection_answer === 'no' ? 'Skipped by the coordinator' : 'Not answered';
    const laneIds = (l.lane_ids as string[]) ?? [];
    const laneText = laneIds.length && lanes.length > 1 ? (laneIds.length > 1 ? 'Lanes 1 and 2' : `Lane ${(await tx.query(`SELECT seq FROM rfq_lane WHERE id = $1`, [laneIds[0]])).rows[0]?.seq ?? '?'}`) : null;
    legs.push({ partnerId: l.partner_id, partner: l.partner_name, lane: laneText, confirmed: !!l.confirmed_at && !l.booking_declined_at, confirmedOn: day(l.confirmed_at), how: l.confirmed_how, bookingNumber: l.booking_number, vesselVoyage: l.vessel_voyage, sailingDate: l.sailing_str ?? null, cutoffNote: l.cutoff_note, protection });
  }
  const parties = (await tx.query(`SELECT role, name, country, address_text FROM rfq_party WHERE rfq_id = $1 ORDER BY role`, [rfqId])).rows
    .map((x) => ({ role: x.role as string, name: x.name as string, country: x.country ?? null, address: x.address_text ?? null }));
  let quotation: HandoverSheet['quotation'] = null;
  if (q) {
    const t = storedTerms(q.terms);
    const approvals = (await tx.query(
      `SELECT a.kind, a.decided_at, u.display_name FROM approval_request a LEFT JOIN app_user u ON u.tenant_id = a.tenant_id AND u.id = a.decided_by
        WHERE a.rfq_id = $1 AND a.subject_id = $2 AND a.status = 'approved' ORDER BY a.decided_at`, [rfqId, q.id])).rows.map((a) => `${a.kind === 'markup' ? 'Margin' : 'Credit terms'} approved by ${a.display_name ?? 'the manager'} on ${day(a.decided_at)}`);
    const replaced = (await tx.query(`SELECT 1 FROM customer_quote WHERE rfq_id = $1 AND replaced_by_version IS NOT NULL LIMIT 1`, [rfqId])).rowCount;
    quotation = { version: q.version, validUntil: q.valid_str, language: q.language, terms: t ? termsText(t, 'en') : 'Not stated', sentAt: iso(q.sent_at), replacedEarlier: !!replaced, approvals };
  }
  return {
    rfqId, reference: r.reference, wonAt: iso(r.won_at), wonHow: oc?.how ?? null, bookingConfirmedOn: day(r.booking_confirmed_at),
    customer: { name: r.customer, contact: r.contact, email: r.contact_email, phone: r.contact_phone, ref: r.customer_ref },
    lanes: lanes.map((l) => ({ seq: l.seq, mode: l.mode, origin: l.origin, destination: l.destination, equipment: equipmentLine(l.mode, l.equipment ?? {}) })),
    cargo: { goods: r.goods, weightKg: r.weight_kg == null ? null : Number(r.weight_kg), volumeCbm: r.volume_cbm == null ? null : Number(r.volume_cbm), incoterm: r.incoterm, readyDate: r.ready, neededBy: r.needed, dangerousGoods: r.dangerous_goods, reefer: r.reefer, outOfGauge: r.out_of_gauge },
    option, partners,
    money: q ? { currency: String(q.currency).trim(), cost: Number(q.cost_amount), sell: Number(q.sell_amount) } : null,
    quotation, legs, parties,
    references: refs,
  };
}

const yn = (b: boolean) => (b ? 'Yes' : 'No');
const n2 = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const adder = () => {
  const f: HandoverFact[] = [];
  return { f, add: (section: string, label: string, v: unknown) => { if (v !== null && v !== undefined && String(v) !== '') f.push({ section, label, value: String(v) }); } };
};
type Add = ReturnType<typeof adder>['add'];

function common(s: HandoverSheet, add: Add): void {
  add('Reference', 'RFQ', s.reference); add('Reference', 'Won on', s.wonAt?.slice(0, 10)); add('Reference', 'Recorded', s.wonHow); add('Reference', 'Booking confirmed on', s.bookingConfirmedOn);
  if (s.quotation) { add('Reference', 'Quotation version', s.quotation.version); if (s.quotation.replacedEarlier) add('Reference', 'Earlier versions', 'replaced'); }
  add('Customer', 'Customer', s.customer.name); add('Customer', 'Contact', s.customer.contact); add('Customer', 'Email', s.customer.email); add('Customer', 'Phone', s.customer.phone); add('Customer', 'Customer reference', s.customer.ref);
}

/** What the people who run the shipment need. NO money of any kind: not a rate, not a total, not a price. */
export function operationsFacts(s: HandoverSheet): HandoverFact[] {
  const { f, add } = adder();
  common(s, add);
  for (const l of s.lanes) { const p = s.lanes.length > 1 ? `Lane ${l.seq}` : 'Lane'; add('Shipment', `${p}: mode`, l.mode); add('Shipment', `${p}: from`, l.origin); add('Shipment', `${p}: to`, l.destination); add('Shipment', `${p}: equipment`, l.equipment); }
  add('Cargo', 'Goods', s.cargo.goods); add('Cargo', 'Weight (kg)', s.cargo.weightKg); add('Cargo', 'Volume (cbm)', s.cargo.volumeCbm); add('Cargo', 'Incoterm', s.cargo.incoterm);
  add('Cargo', 'Cargo ready', s.cargo.readyDate); add('Cargo', 'Needed by', s.cargo.neededBy);
  if (s.cargo.dangerousGoods) add('Cargo', 'Dangerous goods', yn(true)); if (s.cargo.reefer) add('Cargo', 'Reefer', yn(true)); if (s.cargo.outOfGauge) add('Cargo', 'Out of gauge', yn(true));
  if (s.option) { add('Chosen option', 'Routing', s.option.routing === 'via_hub' ? 'Via transshipment' : s.option.routing === 'direct' ? 'Direct' : null); add('Chosen option', 'Via', s.option.viaPort); add('Chosen option', 'Coverage', s.option.coverage); add('Chosen option', 'Transit days', s.option.transitDays); for (const t of s.option.notPriced) add('Chosen option', 'Not covered by the price', t); }
  for (const p of s.parties) { const k = p.role === 'notify' ? 'Notify party' : p.role[0]!.toUpperCase() + p.role.slice(1); add('Parties', k, [p.name, p.country, p.address].filter(Boolean).join(', ')); }
  s.legs.forEach((l, i) => {
    const k = `Partner ${i + 1}`;
    const rate = s.partners.find((p) => p.partnerId === l.partnerId);
    add(k, 'Partner', l.partner); add(k, 'Lane', l.lane ?? rate?.lane);
    add(k, 'Booking', l.confirmed ? `Confirmation ${l.how === 'by_hand' ? 'sent by the coordinator from their own mail' : 'sent'} on ${l.confirmedOn}` : 'Not yet confirmed');
    add(k, 'Carrier', rate?.carrier); add(k, 'Transit days', rate?.transitDays); add(k, 'Departure', rate?.etd); add(k, 'Routing', rate?.routing); add(k, 'Coverage', rate?.coverage);
    add(k, 'Booking number', l.bookingNumber); add(k, 'Vessel and voyage', l.vesselVoyage); add(k, 'Sailing date', l.sailingDate); add(k, 'Cut-off times', l.cutoffNote);
    add(k, 'Protection document', l.protection);
  });
  for (const r of s.references) if (r.label !== 'RFQ' && r.label !== 'Customer reference') add('References', r.label, r.value);
  return f;
}

/** What the people who invoice and pay need: the receivable and the payables. No markup, profit or margin. */
export function accountsFacts(s: HandoverSheet): HandoverFact[] {
  const { f, add } = adder();
  common(s, add);
  if (s.quotation) {
    add('Quotation', 'Version', s.quotation.version); add('Quotation', 'Sent', s.quotation.sentAt?.slice(0, 10)); add('Quotation', 'Valid until', s.quotation.validUntil); add('Quotation', 'Language', s.quotation.language);
    add('Quotation', 'Payment terms', s.quotation.terms);
    for (const a of s.quotation.approvals) add('Quotation', 'Approval', a);
  }
  if (s.money) { add('Money', 'Selling price to the customer', `${s.money.currency} ${n2(s.money.sell)}`); add('Money', 'Total cost (all partners)', `${s.money.currency} ${n2(s.money.cost)}`); }
  s.partners.forEach((p, i) => {
    const k = `Partner ${i + 1}`;
    const leg = s.legs.find((l) => l.partnerId === p.partnerId);
    add(k, 'Lane', p.lane); add(k, 'Partner', p.partner); add(k, 'Booking', leg ? (leg.confirmed ? `Confirmation sent on ${leg.confirmedOn}` : 'Not yet confirmed') : null);
    add(k, 'Rate', `${p.currency} ${n2(p.unitAmount)} ${p.unit.replace(/_/g, ' ')}`); add(k, 'Total for this shipment', p.total == null ? null : `${p.currency} ${n2(p.total)}`); add(k, 'Rate valid until', p.validUntil);
  });
  return f;
}
export const handoverFacts = (kind: HandoverKind, s: HandoverSheet): HandoverFact[] => (kind === 'operations' ? operationsFacts(s) : accountsFacts(s));

export const handoverTitle = (kind: HandoverKind): string => (kind === 'operations' ? 'Hand-over for operations' : 'Hand-over for accounts');

/** UTF-8 with a byte order mark; one row per fact; a cell that starts with = + - @ is made safe (see csvCell). */
export const handoverCsv = (kind: HandoverKind, s: HandoverSheet): string => {
  const facts = handoverFacts(kind, s);
  assertNoPlaceholderIn('the hand-over CSV', facts);   // name shield (decision 28): no placeholder in a document
  return csvText([['Section', 'Fact', 'Value'], ['Notice', INTERNAL_HEADING, ''], ...facts.map((x) => [x.section, x.label, x.value])]);
};

const esc = (v: string): string => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
function fontCss(): string {
  try {
    const f = (file: string) => `url(data:font/ttf;base64,${fs.readFileSync(path.join(FONT_DIR, file)).toString('base64')}) format('truetype')`;
    const ar = 'unicode-range: U+0600-06FF, U+0750-077F, U+FB50-FDFF, U+FE70-FEFF;';
    return `@font-face{font-family:SpotSans;font-weight:400;src:${f('NotoSans-Regular.ttf')}} @font-face{font-family:SpotSans;font-weight:700;src:${f('NotoSans-Bold.ttf')}} @font-face{font-family:SpotArabic;font-weight:400;src:${f('NotoNaskhArabic-Regular.ttf')};${ar}}`;
  } catch { return ''; }
}
export function handoverHtml(kind: HandoverKind, s: HandoverSheet): string {
  const groups = new Map<string, HandoverFact[]>();
  for (const x of handoverFacts(kind, s)) groups.set(x.section, [...(groups.get(x.section) ?? []), x]);
  const body = [...groups].map(([sec, rows]) => `<h2>${esc(sec)}</h2><table>${rows.map((r) => `<tr><th>${esc(r.label)}</th><td dir="auto">${esc(r.value)}</td></tr>`).join('')}</table>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(handoverTitle(kind))} ${esc(s.reference)}</title><style>${fontCss()}
  body{font-family:SpotSans,SpotArabic,sans-serif;font-size:11pt;color:#111;margin:0} .banner{background:#7a1f1f;color:#fff;padding:8px 12px;font-weight:700;margin-bottom:12px}
  h1{font-size:18pt;margin:0 0 4px} h2{font-size:12pt;margin:14px 0 4px;border-bottom:1px solid #999} table{width:100%;border-collapse:collapse} th{text-align:left;width:34%;font-weight:400;color:#444;padding:2px 6px;vertical-align:top} td{padding:2px 6px}
  @page{size:A4;margin:16mm}</style></head><body><div class="banner">${esc(INTERNAL_HEADING)}</div><h1>${esc(handoverTitle(kind))} ${esc(s.reference)}</h1>${body}</body></html>`;
}
/** The document as a PDF through the same Chromium renderer as the quotation. */
export const handoverPdf = (kind: HandoverKind, s: HandoverSheet): Promise<Uint8Array> => renderHtmlPdf(handoverHtml(kind, s));

/** Written when a person downloads a document: the timeline then says a hand-over was made (a later reopen mentions it). Nothing is sent or booked. Audit: handover.operations / handover.accounts. */
export async function noteHandover(tx: Tx, actor: string, rfqId: string, kind: HandoverKind, format: 'pdf' | 'csv'): Promise<void> {
  await addTimeline(tx, { rfqId, actor, kind: `handover.${kind}`, data: { format } });
  await audit(tx, { actor, action: `handover.${kind}`, entity: 'rfq', entityId: rfqId, data: { format } });
}

// ───────────────────────── sending a hand-over document (decision 66) ─────────────────────────
/**
 * DECISION 66: a hand-over document can be SENT as well as downloaded. Sending is a mail MARSA PREPARES (kind 'handover'): template words only (no model, decision 37), addressed to ONE address INSIDE the company
 * (an active user of the company or an address on one of its own domains: the same check as "Ask a colleague", decision 48), with the document's PDF attached. The PDF is generated when the draft is made and kept
 * in the private file store, so the coordinator sends exactly the bytes they read (the sha256 is covered by the message hash). Once sent it stays with the RFQ; a cancelled or replaced draft's PDF is deleted
 * (owner, round 3.3: handover-files.ts). Nothing is sent here: the person reads the draft and presses Send through the ONE
 * Send route, which checks the address again (prepareSend). An address outside the company is refused when the draft is made, when it is edited, and at Send.
 */
export { HANDOVER_OUTSIDE };
export class HandoverMailError extends Error {
  constructor(readonly code: 'bad_address' | 'outside_address' | 'not_confirmed', message: string, readonly params: Record<string, string> = {}) { super(message); }
}
const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;

/** Throws HandoverMailError unless every address is a well-formed address INSIDE the company. */
export async function handoverMustBeInside(tx: Tx, addresses: string[]): Promise<void> {
  const inside = await loadInsideCheck(tx);
  for (const a of addresses) {
    if (!EMAIL.test(a)) throw new HandoverMailError('bad_address', '“{address}” is not an email address.', { address: a });
    if (!inside(a)) throw new HandoverMailError('outside_address', HANDOVER_OUTSIDE, { address: a });
  }
}

export const handoverFilename = (kind: HandoverKind, reference: string): string => `Handover-${kind}-${reference}.pdf`.replace(/[^A-Za-z0-9._ -]+/g, '_').slice(0, 120);

/** The words of the mail (English, MARSA's own template; the document itself carries the facts). */
export function handoverMessage(kind: HandoverKind, s: HandoverSheet): { subject: string; body: string } {
  const what = kind === 'operations' ? 'the operations hand-over' : 'the accounts hand-over';
  const lane = s.lanes.map((l) => [l.origin && l.destination ? `${l.origin} to ${l.destination}` : null, l.mode].filter(Boolean).join(', ')).filter(Boolean).join('; ');
  return {
    subject: `[${s.reference}] ${handoverTitle(kind)}`,
    body: [`Hello,`, `${s.reference}${lane ? ` (${lane})` : ''} was won. Attached is ${what} document.`, `${INTERNAL_HEADING}.`, 'Thank you.'].join('\n\n'),
  };
}

/**
 * Makes the DRAFT (a person's click). `pdf` is the document the caller rendered and stored (key and sha256). The RFQ must be won with at least one booking confirmation sent (the same rule as the download).
 * Writes the message, its file, the sender's footer, a timeline row and an audit row (decision 42: what MARSA prepared is on record). Sends nothing.
 */
export async function draftHandoverMail(tx: Tx, a: { actor: string; userId: string; rfqId: string; kind: HandoverKind; to: string; sheet: HandoverSheet; pdf: { key: string; sha256: string }; mailboxId?: string | null }): Promise<{ messageId: string }> {
  const to = a.to.trim().toLowerCase();
  await handoverMustBeInside(tx, [to]);
  if (!a.sheet.legs.some((l) => l.confirmed)) throw new HandoverMailError('not_confirmed', 'The hand-over documents are made once a booking confirmation has been sent for this RFQ.');
  const m = handoverMessage(a.kind, a.sheet);
  // an earlier unsent draft of the same document is replaced by this one (a sent one stays on record); its PDF is deleted once this commits (purgeCancelledHandoverFiles, then the sweep)
  await tx.query(`UPDATE rfq_message m SET status = 'cancelled', updated_at = now() FROM message_file f WHERE f.message_id = m.id AND f.tenant_id = m.tenant_id AND m.rfq_id = $1 AND m.kind = 'handover' AND f.handover_kind = $2 AND m.status = 'draft'`, [a.rfqId, a.kind]);
  const box = a.mailboxId ?? (await tx.query(`SELECT source_mailbox_id FROM rfq WHERE id = $1`, [a.rfqId])).rows[0]?.source_mailbox_id ?? null;
  assertNoPlaceholder('a draft', [m.subject, m.body]);   // name shield (decision 28)
  const id = (await tx.query(
    `INSERT INTO rfq_message (tenant_id, rfq_id, kind, status, recipient_basis, to_addrs, cc_addrs, subject, body, language, mailbox_id, created_by)
     VALUES (app_current_tenant(), $1, 'handover', 'draft', 'manual', $2, '{}', $3, $4, 'en', $5, $6) RETURNING id`,
    [a.rfqId, [to], m.subject.slice(0, 300), m.body, box, a.actor])).rows[0].id as string;
  const filename = handoverFilename(a.kind, a.sheet.reference);
  await tx.query(`INSERT INTO message_file (message_id, tenant_id, company_document_id, object_key, handover_kind, filename, sha256) VALUES ($1, app_current_tenant(), NULL, $2, $3, $4, $5)`, [id, a.pdf.key, a.kind, filename, a.pdf.sha256]);
  await stampFooter(tx, id, 'rfq.handover', a.userId);
  await addTimeline(tx, { rfqId: a.rfqId, actor: a.actor, kind: 'handover.mail_drafted', data: { kind: a.kind, message_id: id } });
  await audit(tx, { actor: a.actor, action: `handover.${a.kind}.drafted`, entity: 'rfq_message', entityId: id, data: { rfq: a.rfqId, kind: a.kind, sha256: a.pdf.sha256 } });
  return { messageId: id };
}

/** The hand-over mails of an RFQ (the newest of each kind that is not cancelled), for the card: which kind, the draft's id, its status and recipient. Reads only. */
export async function handoverMails(tx: Tx, rfqId: string): Promise<Array<{ kind: HandoverKind; messageId: string; status: string; to: string[]; sentAt: Date | null }>> {
  const rows = (await tx.query(
    `SELECT DISTINCT ON (f.handover_kind) f.handover_kind, m.id, m.status, m.to_addrs, m.sent_at FROM rfq_message m JOIN message_file f ON f.message_id = m.id AND f.tenant_id = m.tenant_id
      WHERE m.rfq_id = $1 AND m.kind = 'handover' AND m.status <> 'cancelled' ORDER BY f.handover_kind, m.created_at DESC`, [rfqId])).rows;
  return rows.map((r) => ({ kind: r.handover_kind as HandoverKind, messageId: r.id, status: r.status, to: r.to_addrs, sentAt: r.sent_at ?? null }));
}
