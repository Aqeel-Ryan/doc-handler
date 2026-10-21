import { DOC_TYPE_LABEL, type DocType } from '@marsa/kernel';

/**
 * Draft chase message for an open finding (docs/archive/NEXT-OCR-AND-UI.md, slice 3). Deterministic
 * template, no LLM: the text quotes only values already shown as evidence. Nothing sends itself;
 * until Phase 2 a human approves the draft and copies it.
 */

export interface DraftContext {
  tenantName: string;
  reference: string;
  pol: string | null;
  pod: string | null;
  etd: string | null; // already formatted, e.g. "18 Sep"
  contactName: string | null;
  deadline: { label: string; at: string } | null; // e.g. { label: "SI cut-off", at: "16 Sep, 10:00" }
}

interface Evidence { role: string; docType: string; raw: string | null; page: number | null }
interface FindingLike { rule_id: string; field_path: string; title: string; detail: string; evidence: Evidence[] }

const FIELD_NOUN: Record<string, string> = {
  'cargo.package_count': 'package count',
  'cargo.gross_weight_kg': 'gross weight',
  'cargo.volume_cbm': 'measurement',
  'parties.consignee_name': 'consignee name',
  'parties.shipper_name': 'shipper name',
  'cargo.hs_codes[*]': 'HS code',
  'cargo.containers[*].number': 'container number',
};

const docName = (t: string) => DOC_TYPE_LABEL[t as DocType]?.toLowerCase() ?? t.replace(/_/g, ' ');

export function draftMessage(f: FindingLike, ctx: DraftContext): string {
  const greeting = ctx.contactName ? `Hi ${ctx.contactName.split(' ')[0]}` : 'Hello';
  const lane = ctx.pol && ctx.pod ? `, ${ctx.pol} to ${ctx.pod}` : '';
  const etd = ctx.etd ? `, ETD ${ctx.etd}` : '';
  const opening = `${greeting} — ${ctx.tenantName} here on ${ctx.reference}${lane}${etd}.`;
  const by = ctx.deadline ? ` before the ${ctx.deadline.label} on ${ctx.deadline.at}` : '';

  const subject = f.evidence.find((e) => e.role === 'subject');
  const other = f.evidence.find((e) => e.role !== 'subject' && e.raw);
  if (subject?.raw && other?.raw) {
    const noun = FIELD_NOUN[f.field_path] ?? 'value';
    return `${opening}\n\nThe ${docName(other.docType)} shows ${noun} ${other.raw} but the ${docName(subject.docType)} shows ${subject.raw}. Could you confirm which is correct${by}?`;
  }
  if (f.rule_id.startsWith('P1')) {
    // P1 titles read "<Requirement> not received"
    return `${opening}\n\nWe have not yet received the ${f.title.replace(/ not received$/, '').toLowerCase()}. Could you send it${by}?`;
  }
  return `${opening}\n\n${f.detail} Could you check this${by}?`;
}
