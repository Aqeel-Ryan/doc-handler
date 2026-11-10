import type { Tx } from '@marsa/db';
import { deadlineZone, fieldType, type ProblemFacts } from './correction.ts';

interface Ev { role?: string; raw?: string | null; docType?: string; documentId?: string; fieldId?: string }

export interface FindingFacts {
  findingId: string;
  facts: ProblemFacts | null;   // null when the finding has no value evidence (a missing document, a manual problem)
  deadline: { at: Date; tz: string } | null;
}

const num = (norm: unknown): number | null => {
  const v = (norm as { t?: string; v?: unknown } | null)?.v;
  return typeof v === 'number' ? v : null;
};

/** The facts behind each finding: the odd document's value and number, and what the other documents say, with normalised numbers. */
export async function findingFacts(tx: Tx, findingIds: string[]): Promise<FindingFacts[]> {
  if (!findingIds.length) return [];
  const rows = (await tx.query(
    `SELECT f.id, f.field_path, f.evidence, f.deadline_at, f.deadline_basis, f.subject_document_id, d.doc_type AS subject_doc_type
     FROM finding f LEFT JOIN document d ON d.id = f.subject_document_id WHERE f.id = ANY($1)`, [findingIds])).rows;
  const fieldIds = [...new Set(rows.flatMap((r) => (r.evidence as Ev[]).map((e) => e.fieldId).filter((x): x is string => !!x)))];
  const norms = new Map<string, number | null>(fieldIds.length
    ? (await tx.query(`SELECT id, value_norm FROM extracted_field WHERE id = ANY($1)`, [fieldIds])).rows.map((r) => [r.id, num(r.value_norm)])
    : []);
  const docIds = [...new Set(rows.flatMap((r) => [r.subject_document_id, ...(r.evidence as Ev[]).map((e) => e.documentId)]).filter((x): x is string => !!x))];
  const docNos = new Map<string, string>(docIds.length ? (await tx.query(
    `SELECT DISTINCT ON (d.id) d.id, f.value_raw FROM document d
     JOIN document_version v ON v.document_id = d.id
     JOIN extracted_field f ON f.document_version_id = v.id AND f.path = 'refs.document_no' AND f.superseded_at IS NULL
     WHERE d.id = ANY($1) ORDER BY d.id, v.version_no DESC, f.confidence DESC`, [docIds])).rows.map((r) => [r.id, r.value_raw]) : []);

  // Money printed without a currency takes the document's own currency (a unit on every number).
  const currency = new Map<string, string>(docIds.length ? (await tx.query(
    `SELECT DISTINCT ON (d.id) d.id, f.value_raw FROM document d
     JOIN document_version v ON v.document_id = d.id
     JOIN extracted_field f ON f.document_version_id = v.id AND f.path = 'commercial.currency' AND f.superseded_at IS NULL
     WHERE d.id = ANY($1) ORDER BY d.id, v.version_no DESC, f.confidence DESC`, [docIds])).rows.map((r) => [r.id, r.value_raw]) : []);
  const money = (raw: string, path: string, docId: string | undefined) =>
    fieldType(path) === 'money' && !/[a-z]/i.test(raw) && docId && currency.get(docId) ? `${raw} ${currency.get(docId)}` : raw;

  return rows.map((r) => {
    const ev = r.evidence as Ev[];
    const subject = ev.find((e) => e.role === 'subject');
    const others = ev.filter((e) => e.role !== 'subject' && e.raw);
    const tz = deadlineZone(r.deadline_basis) ?? 'Asia/Qatar';
    const deadline = r.deadline_at ? { at: new Date(r.deadline_at), tz } : null;
    if (!subject?.raw || !r.field_path) return { findingId: r.id, facts: null, deadline };
    // A format problem (bad check digit, bad HS format): every document shows the same value, so there is no
    // "this one vs the others" to state; the finding's own title says it.
    if (others.length && others.every((o) => o.raw === subject.raw)) return { findingId: r.id, facts: null, deadline };
    const subjectDoc = subject.documentId ?? r.subject_document_id;
    return {
      findingId: r.id,
      deadline,
      facts: {
        fieldPath: r.field_path,
        subject: {
          docType: subject.docType ?? r.subject_doc_type, docNo: subjectDoc ? docNos.get(subjectDoc) ?? null : null,
          raw: money(subject.raw, r.field_path, subjectDoc ?? undefined), num: subject.fieldId ? norms.get(subject.fieldId) ?? null : null,
        },
        others: others.map((o) => ({ docType: o.docType ?? 'document', raw: money(o.raw!, r.field_path, o.documentId), num: o.fieldId ? norms.get(o.fieldId) ?? null : null })),
      },
    };
  });
}

/** The shipment's references a party may recognise: invoice, booking and B/L numbers, from the shipment or its documents. */
export async function shipmentRefs(tx: Tx, shipmentId: string): Promise<{ invoiceNo: string | null; bookingNo: string | null; blNo: string | null }> {
  const s = (await tx.query(`SELECT booking_no, bl_no FROM shipment WHERE id = $1`, [shipmentId])).rows[0] ?? {};
  const pick = async (path: string, prefer: string[]) => (await tx.query(
    `SELECT f.value_raw FROM extracted_field f JOIN document_version v ON v.id = f.document_version_id JOIN document d ON d.id = v.document_id
     WHERE d.shipment_id = $1 AND f.path = $2 AND f.superseded_at IS NULL
     ORDER BY array_position($3::text[], d.doc_type), f.confidence DESC LIMIT 1`, [shipmentId, path, prefer])).rows[0]?.value_raw ?? null;
  return {
    invoiceNo: await pick('refs.invoice_no', ['commercial_invoice', 'packing_list']),
    bookingNo: s.booking_no ?? await pick('refs.booking_no', ['booking_confirmation', 'shipping_instruction']),
    blNo: s.bl_no ?? await pick('refs.bl_no', ['final_bill_of_lading', 'draft_bill_of_lading']),
  };
}
