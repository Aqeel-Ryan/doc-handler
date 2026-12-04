import fs from 'node:fs';
import path from 'node:path';
import type { Tx } from '@spot/db';
import { addTimeline, audit } from '@spot/kernel';
import { FONT_DIR, renderHtmlPdf } from '@spot/quoting/pdf';
import { markupResult } from '@spot/quoting';
import { equipmentLine, SourcingError } from '@spot/sourcing/service';
import { csvText } from '../csv.ts';

/**
 * The hand-over sheet of a WON RFQ: everything the next team needs to book it. INTERNAL: it shows the cost and each partner's rate, so it is headed
 * "Internal: do not send to the customer" and is never attached to a mail. Nothing is booked or pushed anywhere; this only reads stored rows.
 */
export const INTERNAL_HEADING = 'Internal: do not send to the customer';
export interface HandoverFact { section: string; label: string; value: string }
export interface HandoverPartnerRate { /** Two-lane RFQs: which lane(s) this rate prices ("Lane 1", "Lane 2", "Lanes 1 and 2 (through rate)"); null on a one-lane RFQ. */ lane?: string | null; partner: string; currency: string; unitAmount: number; unit: string; total: number | null; carrier: string | null; transitDays: number | null; etd: string | null; validUntil: string | null; routing: string | null; coverage: string | null; notes: string | null }
export interface HandoverSheet {
  rfqId: string; reference: string; wonAt: string | null; wonHow: string | null;
  customer: { name: string | null; contact: string | null; email: string | null; phone: string | null; ref: string | null };
  lanes: Array<{ seq: number; mode: string; origin: string | null; destination: string | null; equipment: string | null }>;
  cargo: { goods: string | null; weightKg: number | null; volumeCbm: number | null; incoterm: string | null; readyDate: string | null; neededBy: string | null; dangerousGoods: boolean; reefer: boolean; outOfGauge: boolean };
  option: { routing: string | null; viaPort: string | null; coverage: string | null; transitDays: number | null; complete: boolean; notPriced: string[] } | null;
  partners: HandoverPartnerRate[];
  money: { currency: string; cost: number; markupPct: number; sell: number; profit: number; marginOfSellPct: number } | null;
  quotation: { version: number; validUntil: string; language: string; terms: unknown; sentAt: string | null } | null;
  references: Array<{ label: string; value: string }>;
}

const iso = (d: unknown): string | null => (d ? new Date(d as string).toISOString() : null);
const cov = (c: any): string | null => (c ? [c.text, c.from && c.to ? `${c.from} to ${c.to}` : null, c.covers_to ? `up to ${c.covers_to}` : null].filter(Boolean).join('; ') || null : null);

/** The lane(s) a quote of a two-lane option prices, from the legs the comparison stored. */
function laneLabel(legs: Array<{ quote_id: string; lanes: number[] }> | undefined, quoteId: string): string | null {
  const l = (legs ?? []).find((x) => x.quote_id === quoteId);
  if (!l) return null;
  return l.lanes.length > 1 ? 'Lanes 1 and 2 (through rate)' : `Lane ${l.lanes[0]}`;
}

export async function handoverSheet(tx: Tx, rfqId: string): Promise<HandoverSheet> {
  const r = (await tx.query(
    `SELECT r.id, r.reference, r.status, r.won_at, r.goods, r.weight_kg, r.volume_cbm, r.incoterm, r.dangerous_goods, r.reefer, r.out_of_gauge, r.customer_ref, r.thread_subject,
            to_char(r.ready_date, 'YYYY-MM-DD') AS ready, to_char(r.needed_by, 'YYYY-MM-DD') AS needed, c.name AS customer, k.name AS contact, k.email AS contact_email, k.phone AS contact_phone
     FROM rfq r LEFT JOIN customer c ON c.id = r.customer_id AND c.tenant_id = r.tenant_id LEFT JOIN customer_contact k ON k.id = r.contact_id AND k.tenant_id = r.tenant_id WHERE r.id = $1`, [rfqId])).rows[0];
  if (!r) throw new SourcingError('not_found', 'That RFQ could not be found.');
  if (r.status !== 'won') throw new SourcingError('conflict', 'The hand-over sheet is only for an RFQ that was won.');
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
        `SELECT pq.id, coalesce(p.name, 'Your rate sheet: ' || pq.sheet_name) AS name, pq.currency, pq.unit_amount, pq.unit, pq.total_amount, pq.carrier, pq.transit_days, pq.etd, pq.valid_until, pq.routing, pq.coverage, pq.notes
         FROM partner_quote pq LEFT JOIN freight_partner p ON p.id = pq.partner_id AND p.tenant_id = pq.tenant_id
         WHERE pq.id = ANY($1) ORDER BY array_position($1::uuid[], pq.id)`, [o.partner_quote_ids])).rows.map((x) => ({
        lane: laneLabel(o.components?.legs, x.id), partner: x.name, currency: String(x.currency).trim(), unitAmount: Number(x.unit_amount), unit: x.unit, total: x.total_amount == null ? null : Number(x.total_amount), carrier: x.carrier, transitDays: x.transit_days,
        etd: x.etd ? new Date(x.etd).toISOString().slice(0, 10) : null, validUntil: x.valid_until ? new Date(x.valid_until).toISOString().slice(0, 10) : null, routing: x.routing, coverage: cov(x.coverage), notes: x.notes }));
    }
  }
  const m = q ? markupResult(Number(q.cost_amount), Number(q.margin_pct)) : null;
  const refs: Array<{ label: string; value: string }> = [{ label: 'RFQ', value: r.reference }];
  if (r.customer_ref) refs.push({ label: 'Customer reference', value: r.customer_ref });
  if (r.thread_subject) refs.push({ label: 'Customer mail subject', value: r.thread_subject });
  if (q) refs.push({ label: 'Quotation', value: `version ${q.version}` });
  return {
    rfqId, reference: r.reference, wonAt: iso(r.won_at), wonHow: oc?.how ?? null,
    customer: { name: r.customer, contact: r.contact, email: r.contact_email, phone: r.contact_phone, ref: r.customer_ref },
    lanes: lanes.map((l) => ({ seq: l.seq, mode: l.mode, origin: l.origin, destination: l.destination, equipment: equipmentLine(l.mode, l.equipment ?? {}) })),
    cargo: { goods: r.goods, weightKg: r.weight_kg == null ? null : Number(r.weight_kg), volumeCbm: r.volume_cbm == null ? null : Number(r.volume_cbm), incoterm: r.incoterm, readyDate: r.ready, neededBy: r.needed, dangerousGoods: r.dangerous_goods, reefer: r.reefer, outOfGauge: r.out_of_gauge },
    option, partners,
    money: q && m ? { currency: String(q.currency).trim(), cost: Number(q.cost_amount), markupPct: Number(q.margin_pct), sell: Number(q.sell_amount), profit: m.profit, marginOfSellPct: m.marginOfSellPct } : null,
    quotation: q ? { version: q.version, validUntil: q.valid_str, language: q.language, terms: q.terms ?? null, sentAt: iso(q.sent_at) } : null,
    references: refs,
  };
}

const yn = (b: boolean) => (b ? 'Yes' : 'No');
const n2 = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** One fact per row, in reading order: what the CSV holds and the PDF lays out. */
export function handoverFacts(s: HandoverSheet): HandoverFact[] {
  const f: HandoverFact[] = [];
  const add = (section: string, label: string, v: unknown) => { if (v !== null && v !== undefined && String(v) !== '') f.push({ section, label, value: String(v) }); };
  add('Reference', 'RFQ', s.reference); add('Reference', 'Won on', s.wonAt?.slice(0, 10)); add('Reference', 'Recorded', s.wonHow);
  add('Customer', 'Customer', s.customer.name); add('Customer', 'Contact', s.customer.contact); add('Customer', 'Email', s.customer.email); add('Customer', 'Phone', s.customer.phone); add('Customer', 'Customer reference', s.customer.ref);
  for (const l of s.lanes) { const p = s.lanes.length > 1 ? `Lane ${l.seq}` : 'Lane'; add('Shipment', `${p}: mode`, l.mode); add('Shipment', `${p}: from`, l.origin); add('Shipment', `${p}: to`, l.destination); add('Shipment', `${p}: equipment`, l.equipment); }
  add('Cargo', 'Goods', s.cargo.goods); add('Cargo', 'Weight (kg)', s.cargo.weightKg); add('Cargo', 'Volume (cbm)', s.cargo.volumeCbm); add('Cargo', 'Incoterm', s.cargo.incoterm);
  add('Cargo', 'Cargo ready', s.cargo.readyDate); add('Cargo', 'Needed by', s.cargo.neededBy);
  if (s.cargo.dangerousGoods) add('Cargo', 'Dangerous goods', yn(true)); if (s.cargo.reefer) add('Cargo', 'Reefer', yn(true)); if (s.cargo.outOfGauge) add('Cargo', 'Out of gauge', yn(true));
  if (s.option) { add('Chosen option', 'Routing', s.option.routing === 'via_hub' ? 'Via transshipment' : s.option.routing === 'direct' ? 'Direct' : null); add('Chosen option', 'Via', s.option.viaPort); add('Chosen option', 'Coverage', s.option.coverage); add('Chosen option', 'Transit days', s.option.transitDays); for (const t of s.option.notPriced) add('Chosen option', 'Not priced', t); }
  s.partners.forEach((p, i) => {
    const k = `Partner ${i + 1}`;
    add(k, 'Lane', p.lane); add(k, 'Partner', p.partner); add(k, 'Rate', `${p.currency} ${n2(p.unitAmount)} ${p.unit.replace(/_/g, ' ')}`); add(k, 'Total for this shipment', p.total == null ? null : `${p.currency} ${n2(p.total)}`);
    add(k, 'Carrier', p.carrier); add(k, 'Transit days', p.transitDays); add(k, 'Departure', p.etd); add(k, 'Rate valid until', p.validUntil); add(k, 'Routing', p.routing); add(k, 'Coverage', p.coverage); add(k, 'Notes', p.notes);
  });
  if (s.money) { add('Money (internal)', 'Cost', `${s.money.currency} ${n2(s.money.cost)}`); add('Money (internal)', 'Markup on cost', `${s.money.markupPct}%`); add('Money (internal)', 'Sell price', `${s.money.currency} ${n2(s.money.sell)}`); add('Money (internal)', 'Profit', `${s.money.currency} ${n2(s.money.profit)}`); add('Money (internal)', 'Margin of the sell price', `${s.money.marginOfSellPct}%`); }
  if (s.quotation) { add('Quotation', 'Version', s.quotation.version); add('Quotation', 'Valid until', s.quotation.validUntil); add('Quotation', 'Language', s.quotation.language); add('Quotation', 'Sent', s.quotation.sentAt?.slice(0, 10)); if (s.quotation.terms) add('Quotation', 'Terms', JSON.stringify(s.quotation.terms)); }
  for (const r of s.references) if (r.label !== 'RFQ') add('References', r.label, r.value);
  return f;
}

/** UTF-8 with a byte order mark; one row per fact; a cell that starts with = + - @ is made safe (see csvCell). */
export const handoverCsv = (s: HandoverSheet): string => csvText([['Section', 'Fact', 'Value'], ['Notice', INTERNAL_HEADING, ''], ...handoverFacts(s).map((x) => [x.section, x.label, x.value])]);

const esc = (v: string): string => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
function fontCss(): string {
  try {
    const f = (file: string) => `url(data:font/ttf;base64,${fs.readFileSync(path.join(FONT_DIR, file)).toString('base64')}) format('truetype')`;
    const ar = 'unicode-range: U+0600-06FF, U+0750-077F, U+FB50-FDFF, U+FE70-FEFF;';
    return `@font-face{font-family:SpotSans;font-weight:400;src:${f('NotoSans-Regular.ttf')}} @font-face{font-family:SpotSans;font-weight:700;src:${f('NotoSans-Bold.ttf')}} @font-face{font-family:SpotArabic;font-weight:400;src:${f('NotoNaskhArabic-Regular.ttf')};${ar}}`;
  } catch { return ''; }
}
export function handoverHtml(s: HandoverSheet): string {
  const groups = new Map<string, HandoverFact[]>();
  for (const x of handoverFacts(s)) groups.set(x.section, [...(groups.get(x.section) ?? []), x]);
  const body = [...groups].map(([sec, rows]) => `<h2>${esc(sec)}</h2><table>${rows.map((r) => `<tr><th>${esc(r.label)}</th><td dir="auto">${esc(r.value)}</td></tr>`).join('')}</table>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>Hand-over ${esc(s.reference)}</title><style>${fontCss()}
  body{font-family:SpotSans,SpotArabic,sans-serif;font-size:11pt;color:#111;margin:0} .banner{background:#7a1f1f;color:#fff;padding:8px 12px;font-weight:700;margin-bottom:12px}
  h1{font-size:18pt;margin:0 0 4px} h2{font-size:12pt;margin:14px 0 4px;border-bottom:1px solid #999} table{width:100%;border-collapse:collapse} th{text-align:left;width:34%;font-weight:400;color:#444;padding:2px 6px;vertical-align:top} td{padding:2px 6px}
  @page{size:A4;margin:16mm}</style></head><body><div class="banner">${esc(INTERNAL_HEADING)}</div><h1>Hand-over sheet ${esc(s.reference)}</h1>${body}</body></html>`;
}
/** The sheet as a PDF through the same Chromium renderer as the quotation. */
export const handoverPdf = (s: HandoverSheet): Promise<Uint8Array> => renderHtmlPdf(handoverHtml(s));

/** Written when a person downloads the sheet: the timeline then says a hand-over was made (a later reopen mentions it). Nothing is sent or booked. */
export async function noteHandover(tx: Tx, actor: string, rfqId: string, format: 'pdf' | 'csv'): Promise<void> {
  await addTimeline(tx, { rfqId, actor, kind: 'handover.sheet', data: { format } });
  await audit(tx, { actor, action: 'handover.sheet', entity: 'rfq', entityId: rfqId, data: { format } });
}
