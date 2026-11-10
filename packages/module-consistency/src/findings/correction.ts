/**
 * The correction request a responsible party receives: one message per party, listing every problem on the
 * documents they issued. Deterministic, no model: every value comes from stored evidence.
 *
 * Rules (owner, Nov 2026):
 *   - cite only documents the recipient issued or received (never the customs declaration or the arrival
 *     notice to a shipper);
 *   - their document numbers first, ours last ("Our ref");
 *   - no tolerance or percentage; a unit on every number; document names in lower case mid-sentence;
 *   - a deadline only when code has one (and it is still ahead).
 */
import { DOC_ISSUER, DOC_TYPE_LABEL, FIELD_CATALOGUE, type DocType } from '@marsa/kernel';

/** Documents each party receives in the normal course of a shipment (beyond those it issues: DOC_ISSUER). */
const RECEIVES: Record<string, DocType[]> = {
  shipper: ['quotation', 'booking_confirmation', 'draft_bill_of_lading', 'final_bill_of_lading'],
  consignee: ['quotation', 'commercial_invoice', 'packing_list', 'certificate_of_origin', 'final_bill_of_lading', 'arrival_notice', 'delivery_order', 'forwarder_invoice'],
  carrier: ['shipping_instruction', 'vgm_declaration'],
  origin_agent: ['booking_confirmation', 'shipping_instruction', 'commercial_invoice', 'packing_list', 'vgm_declaration'],
  clearing_agent: ['commercial_invoice', 'packing_list', 'certificate_of_origin', 'draft_bill_of_lading', 'final_bill_of_lading', 'arrival_notice', 'delivery_order'],
  cfs_operator: ['booking_confirmation', 'packing_list'],
  haulier: ['delivery_order'],
  chamber: ['commercial_invoice'],
};

export type Acquaintance = 'issued' | 'received' | null;

/** Whether a party issued or received a type of document, or never sees it. */
export function knownTo(role: string, docType: string): Acquaintance {
  if (DOC_ISSUER[docType as DocType] === role) return 'issued';
  return RECEIVES[role]?.includes(docType as DocType) ? 'received' : null;
}

/** The order documents are cited in: the ones a forwarder checks first (invoice, booking), then the recipient's own. */
const CITE_FIRST: string[] = ['commercial_invoice', 'booking_confirmation', 'final_bill_of_lading', 'draft_bill_of_lading', 'packing_list', 'shipping_instruction'];

export const docName = (t: string) => {
  const l = DOC_TYPE_LABEL[t as DocType] ?? t.replace(/_/g, ' ');
  return /^[A-Z]{2}|^[A-Z]\//.test(l) ? l : l[0]!.toLowerCase() + l.slice(1);
};

const FIELD_NOUN: Record<string, string> = {
  'cargo.package_count': 'package count',
  'cargo.gross_weight_kg': 'gross weight',
  'cargo.net_weight_kg': 'net weight',
  'cargo.volume_cbm': 'measurement',
  'parties.consignee_name': 'consignee',
  'parties.shipper_name': 'shipper',
  'parties.notify_name': 'notify party',
  'cargo.goods_description': 'goods description',
};
const catalogue = FIELD_CATALOGUE as Record<string, { label?: string; type?: string }>;
const basePath = (p: string) => p.replace(/\[\d+\]/g, '[*]');
export function fieldNoun(path: string): string {
  const label = catalogue[basePath(path)]?.label ?? catalogue[path]?.label ?? 'value';
  // "Gross weight" → "gross weight" mid-sentence; "VGM cut-off", "HS code", "B/L" keep their initialisms.
  return FIELD_NOUN[path] ?? (/^[A-Z]{2}|^[A-Z]\//.test(label) ? label : label.replace(/^./, (c) => c.toLowerCase()));
}
export const fieldType = (path: string) => catalogue[path]?.type ?? catalogue[basePath(path)]?.type;

/** The field's own unit, added only when the printed value carries none (it is in a column heading). */
const UNIT: Record<string, string> = { weight_kg: 'kg', volume_cbm: 'CBM' };
export function withUnit(raw: string, path: string): string {
  const u = UNIT[fieldType(path) ?? ''];
  return u && !/[a-z]/i.test(raw) ? `${raw} ${u}` : raw;
}
const isNumeric = (path: string) => ['weight_kg', 'volume_cbm', 'integer', 'number'].includes(fieldType(path) ?? '');

/** One problem, as facts: the odd document and what the others say. */
export interface ProblemFacts {
  fieldPath: string;
  subject: { docType: string; docNo: string | null; raw: string; num: number | null };
  others: Array<{ docType: string; raw: string; num: number | null }>;
}

/** The value most other documents agree on, and which documents carry it. */
export function agreed(p: ProblemFacts): { raw: string; num: number | null; docTypes: string[] } | null {
  if (!p.others.length) return null;
  const counts = new Map<string, number>();
  for (const o of p.others) counts.set(o.raw, (counts.get(o.raw) ?? 0) + 1);
  const raw = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]![0];
  const with_ = p.others.filter((o) => o.raw === raw);
  return { raw, num: with_[0]!.num, docTypes: [...new Set(with_.map((o) => o.docType))] };
}

/** "your commercial invoice and the booking confirmation": at most two documents the recipient knows. */
function citeOthers(role: string, docTypes: string[]): { text: string; count: number } | null {
  const known = docTypes.filter((t) => knownTo(role, t) !== null)
    .sort((a, b) => {
      const ia = CITE_FIRST.indexOf(a); const ib = CITE_FIRST.indexOf(b);
      if (ia !== ib) return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
      return (knownTo(role, a) === 'issued' ? 0 : 1) - (knownTo(role, b) === 'issued' ? 0 : 1);
    })
    .slice(0, 2);
  if (!known.length) return null;
  const named = known.map((t) => `${knownTo(role, t) === 'issued' ? 'your' : 'the'} ${docName(t)}`);
  return { text: named.join(' and '), count: known.length };
}

/** "the packing list shows a gross weight of 27,240.00 kg, while your commercial invoice and the booking confirmation show 27,800.00 kg" */
export function problemSentence(role: string, p: ProblemFacts): string {
  const noun = fieldNoun(p.fieldPath);
  const shows = isNumeric(p.fieldPath)
    ? `shows a ${noun} of ${withUnit(p.subject.raw, p.fieldPath)}`
    : `shows the ${noun} as ${withUnit(p.subject.raw, p.fieldPath)}`;
  const a = agreed(p);
  if (!a) return `the ${docName(p.subject.docType)} ${shows}`;
  const cited = citeOthers(role, a.docTypes);
  const others = cited ? `${cited.text} ${cited.count === 1 ? 'shows' : 'show'}` : 'the other shipment documents show';
  return `the ${docName(p.subject.docType)} ${shows}, while ${others} ${withUnit(a.raw, p.fieldPath)}`;
}

const DATE_FMT = (tz: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: tz });
/** "14 Oct 2026, 09:00" in the deadline's own time zone (WORDING.md: dates as 14 Oct 2026). */
export function fmtDeadline(at: Date, tz: string): string {
  const parts = Object.fromEntries(DATE_FMT(tz).formatToParts(at).map((x) => [x.type, x.value]));
  return `${parts.day} ${parts.month} ${parts.year}, ${parts.hour}:${parts.minute}`;
}

/** The time zone a finding's deadline is stated in, read from its basis ("6h before the SI cut-off (30 Aug, 10:00 Asia/Shanghai)"). */
export function deadlineZone(basis: string | null | undefined): string | null {
  const m = basis?.match(/([A-Z][A-Za-z]+\/[A-Za-z_]+(?:\/[A-Za-z_]+)?)\)\s*$/);
  return m?.[1] ?? null;
}

export interface CorrectionInput {
  recipientRole: string;
  reference: string;           // our shipment reference
  senderName: string;
  refs: { invoiceNo?: string | null; bookingNo?: string | null; blNo?: string | null };
  deadline: { at: Date; tz: string } | null;
  now: Date;
  problems: ProblemFacts[];
  /** Problems with no value evidence (a missing document, a manual problem): their titles, as written. */
  extra?: string[];
}

/** Their references the recipient will recognise, theirs first: invoice, booking, B/L. */
function refsFor(role: string, refs: CorrectionInput['refs']): string[] {
  const out: string[] = [];
  if (refs.invoiceNo && knownTo(role, 'commercial_invoice')) out.push(`invoice ${refs.invoiceNo}`);
  if (refs.bookingNo && knownTo(role, 'booking_confirmation')) out.push(`booking ${refs.bookingNo}`);
  // The B/L number only for the parties that work from the B/L (the shipper works from its invoice and booking).
  if (refs.blNo && ['consignee', 'clearing_agent', 'origin_agent', 'carrier'].includes(role)) out.push(`B/L ${refs.blNo}`);
  return out;
}

export function correctionMessage(m: CorrectionInput): { subject: string; body: string } {
  const extra = m.extra ?? [];
  if (!m.problems.length && !extra.length) throw new Error('a correction request needs at least one problem');
  const refs = refsFor(m.recipientRole, m.refs);
  const invoice = refs.find((r) => r.startsWith('invoice '));
  const total = m.problems.length + extra.length;
  const single = total === 1 && m.problems.length === 1 ? m.problems[0]! : null;
  const subject = single
    ? `${docName(single.subject.docType).replace(/^./, (c) => c.toUpperCase())}${single.subject.docNo ? ` ${single.subject.docNo}` : ''}: ${fieldNoun(single.fieldPath)} to correct${invoice ? ` (${invoice})` : ''}`
    : total === 1 ? `Correction to your documents${invoice ? ` (${invoice})` : ''}`
    : `${total} corrections to your documents${invoice ? ` (${invoice})` : ''}`;

  const lead = refs.length ? `For ${refs.join(', ')}: ` : '';
  const lines: string[] = ['Hello,', ''];
  if (single) {
    const s = problemSentence(m.recipientRole, single);
    lines.push(`${lead}${lead ? s : s[0]!.toUpperCase() + s.slice(1)}.`, '');
    const right = fieldType(single.fieldPath) === 'weight_kg' ? 'weight' : fieldNoun(single.fieldPath);
    lines.push(`Please send a corrected ${docName(single.subject.docType)}, or reply if ${withUnit(single.subject.raw, single.fieldPath)} is the right ${right}.`);
  } else {
    lines.push(total === 1 ? `${lead}${lead ? 'one' : 'One'} item on your documents needs correcting:` : `${lead}${lead ? 'there' : 'There'} are ${total} items on your documents to correct:`, '');
    for (const p of m.problems) {
      const s = problemSentence(m.recipientRole, p);
      lines.push(`- ${s[0]!.toUpperCase() + s.slice(1)}.`);
    }
    for (const t of extra) lines.push(`- ${t.replace(/\.?$/, '.')}`);
    lines.push('', total === 1 ? 'Please send a corrected document, or reply if it is right as it is.' : 'Please send corrected documents, or reply if a value shown is right.');
  }
  if (m.deadline && m.deadline.at.getTime() > m.now.getTime()) lines.push('', `We need it before ${fmtDeadline(m.deadline.at, m.deadline.tz)}.`);
  lines.push('', 'Thank you,', m.senderName, `Our ref: ${m.reference}`);
  return { subject, body: lines.join('\n') };
}
