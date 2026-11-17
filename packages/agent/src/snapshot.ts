/**
 * The status snapshot (WHATSAPP-USE-CASES, must have 3): one short message about one shipment, counts only, each with
 * where to act. Sent when a person types "MRS-4448" or "status MRS-4448", and after forwarded documents are read.
 *
 * Every number in the text is checked in code before it goes (numberProblems): it must be one of the snapshot's own
 * counts, or a value the problem line quotes from the finding's stored evidence. A money, margin or bank problem
 * names the field, never the amount (rule 6). If the check fails, the message carries no numbers at all.
 *
 * The snapshot is information, not a decision card: it is sent with no decision, so it never waits for an answer and
 * never holds back the next card (CHAT1's one-at-a-time rule).
 */
import type { OutboundMessage } from '@marsa/channels';
import { withTenant, type Db } from '@marsa/db';
import { DOC_TYPE_LABEL, DocType, labelOfPath, typeOfPath } from '@marsa/kernel';
import { agreed, findingFacts, queries } from '@marsa/module-consistency';
import { CARD_TTL_HOURS, docLabel, factLine, type FindingRow } from './build.ts';
import { OPTION_LABEL_MAX, type CardOption, type NewCard } from './cards.ts';

export interface SnapshotData {
  shipmentId: string;
  reference: string;
  /** Documents whose reading has finished (including those waiting for their type). */
  read: number;
  /** Documents still being read. */
  reading: number;
  /** Documents waiting for a person to say what they are. */
  untyped: { documentId: string; filename: string }[];
  /** Values to confirm, per document (the review queue for this shipment). */
  toConfirm: { documentId: string; docType: string | null; count: number }[];
  problems: {
    count: number;
    /** With exactly one problem: its line, mid-sentence ("packing list gross weight is 560 kg below the other 6 documents"). */
    line: string | null;
    /** The numbers that line may quote, taken from the finding's stored evidence. */
    numbers: number[];
  };
}

/** Reading done: the document has been read (and may wait for review, its type or a match). */
const READ = new Set(['review', 'applied', 'match_conflict', 'triage']);
const READING = new Set(['received', 'extracting']);

/** A field whose value never goes into chat text: prices, totals, charges, margins, bank details (rule 6). */
export function sensitiveField(path: string | null): boolean {
  if (!path) return false;
  const t = typeOfPath(path);
  return t === 'money' || t === 'iban' || /(^|\.)(finance|charges)\.|bank|iban|swift|margin|price|amount|cost/i.test(`.${path}`);
}

const NUM = /\d[\d,]*(?:\.\d+)?/g;
const toNumber = (tok: string) => Number(tok.replace(/,/g, ''));
const numbersIn = (s: string | null | undefined) => (s ? (s.match(NUM) ?? []).map(toNumber).filter(Number.isFinite) : []);

/** Mid-sentence case: "packing list …", but "B/L …" and "IBAN …" keep theirs. */
const mid = (s: string) => (/^[A-Z]{2}|^[A-Z]\//.test(s) ? s : s[0]!.toLowerCase() + s.slice(1));

/**
 * One problem as the snapshot names it, with the numbers it may quote. Pure.
 *   facts known      the card's fact line without the bracketed values: "packing list gross weight is 560 kg below the other 6 documents"
 *   money or bank    the field and the document only: "invoice total on the commercial invoice does not match"
 *   no facts         the finding's title; its numbers are not evidence, so a number in it fails the guard
 */
export function problemLine(f: FindingRow): { line: string; numbers: number[] } {
  if (sensitiveField(f.field_path ?? f.facts?.fieldPath ?? null)) {
    const path = (f.field_path ?? f.facts!.fieldPath)!;
    return { line: `${mid(labelOfPath(path))} on the ${docLabel(f.subject_doc_type ?? f.facts?.subject.docType)} does not match`, numbers: [] };
  }
  const p = f.facts;
  if (!p) return { line: mid(f.title.replace(/\.\s*$/, '')), numbers: [] };
  const line = mid(factLine(f).replace(/\s*\([^()]*\)\.?$/, '').replace(/\.\s*$/, ''));
  const a = agreed(p);
  const numbers = [
    ...numbersIn(p.subject.raw), ...p.others.flatMap((o) => numbersIn(o.raw)),
    ...(p.subject.num !== null ? [p.subject.num] : []),
    ...(a ? [a.docTypes.length, ...(a.num !== null ? [a.num] : [])] : []),
    ...(a && a.num !== null && p.subject.num !== null ? [Math.abs(p.subject.num - a.num)] : []),
  ];
  return { line, numbers: [...new Set(numbers.map((n) => Math.round(n * 1000) / 1000))] };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The snapshot's text, counts only. Pure. Untyped filenames are quoted as stored (“scan_0042.jpg”). */
export function snapshotText(d: SnapshotData): string {
  const parts: string[] = [];
  if (!d.read && !d.reading) parts.push('No documents yet.');
  if (d.read) parts.push(`${plural(d.read, 'document')} read.`);
  if (d.reading) parts.push(`${d.reading} still being read.`);
  if (d.untyped.length === 1) parts.push(`1 needs its type: “${d.untyped[0]!.filename}”.`);
  else if (d.untyped.length > 1 && d.untyped.length <= 3) parts.push(`${d.untyped.length} need their type: ${d.untyped.map((u) => `“${u.filename}”`).join(', ')}.`);
  else if (d.untyped.length > 3) parts.push(`${d.untyped.length} need their type.`);
  const values = d.toConfirm.reduce((n, x) => n + x.count, 0);
  if (values && d.toConfirm.length === 1) parts.push(`${plural(values, 'value')} to confirm on the ${docLabel(d.toConfirm[0]!.docType)}.`);
  else if (values) parts.push(`${plural(values, 'value')} to confirm on ${d.toConfirm.length} documents.`);
  if (d.problems.count === 1) parts.push(`1 problem: ${d.problems.line ?? 'open the shipment to see it'}.`);
  else if (d.problems.count > 1) parts.push(`${d.problems.count} problems. Their cards follow one at a time.`);
  else if (!d.reading && (d.read || d.untyped.length)) parts.push('No problems.');
  return `${d.reference} · ${parts.join(' ')}`;
}

/**
 * The number guard: every number in the text must exist in the snapshot data, as one of its counts or as a value
 * the problem line quotes from stored evidence. Only the shipment reference and the exact stored filenames are
 * taken out first. Empty means the text may be sent. Pure.
 */
export function numberProblems(text: string, d: SnapshotData): string[] {
  let rest = text.split(d.reference).join(' ');
  for (const u of d.untyped) rest = rest.split(u.filename).join(' ');
  const values = d.toConfirm.reduce((n, x) => n + x.count, 0);
  const allowed = new Set([
    d.read, d.reading, d.untyped.length, values, d.toConfirm.length, ...d.toConfirm.map((x) => x.count), d.problems.count,
    ...(d.problems.count === 1 ? d.problems.numbers : []),
  ].map((n) => Math.round(n * 1000) / 1000));
  return (rest.match(NUM) ?? []).filter((tok) => !allowed.has(Math.round(toNumber(tok) * 1000) / 1000)).map((tok) => `${tok} is not in the shipment record`);
}

/** Snapshot reply buttons: snap:<shipment id>:open | review. A tap answers with a link to the signed-in page. */
export const SNAP_ID = /^snap:([0-9a-f-]{36}):(open|review)$/;
export const snapButtonId = (shipmentId: string, page: 'open' | 'review') => `snap:${shipmentId}:${page}`;
export const snapPath = (shipmentId: string, page: 'open' | 'review') => (page === 'review' ? `/review?shipment=${shipmentId}` : `/shipments/${shipmentId}`);

/** The snapshot as a message: the text if it passes the guard, else a line with no numbers. Open shipment · Confirm values. */
export function snapshotMessage(d: SnapshotData): OutboundMessage {
  const text = snapshotText(d);
  const values = d.toConfirm.reduce((n, x) => n + x.count, 0);
  const open = { id: snapButtonId(d.shipmentId, 'open'), title: 'Open shipment' };
  if (numberProblems(text, d).length) return { type: 'card', text: `${d.reference} · Open the shipment for its status.`, buttons: [open] };
  return { type: 'card', text, buttons: values ? [open, { id: snapButtonId(d.shipmentId, 'review'), title: 'Confirm values' }] : [open] };
}

/** The link a snapshot button answers with. */
export function snapLink(reference: string, shipmentId: string, page: 'open' | 'review', webOrigin: string): OutboundMessage {
  const url = `${webOrigin.replace(/\/$/, '')}${snapPath(shipmentId, page)}`;
  return page === 'review'
    ? { type: 'link', text: `${reference} · Confirm the values on the web.`, label: 'Confirm values', url }
    : { type: 'link', text: `${reference} · The shipment on the web.`, label: 'Open shipment', url };
}

/**
 * The snapshot's data for one shipment, under the caller's viewer (row-level security hides a shipment the person may
 * not see: null, the same as no such shipment).
 */
export async function snapshotData(db: Db, tenantId: string, shipmentId: string): Promise<SnapshotData | null> {
  const base = await withTenant(db, tenantId, async (tx) => {
    const ship = (await tx.query(`SELECT id, reference FROM shipment WHERE id = $1 AND deleted_at IS NULL`, [shipmentId])).rows[0];
    if (!ship) return null;
    const docs = (await tx.query(
      `SELECT d.id, d.status, v.filename,
              EXISTS (SELECT 1 FROM review_task t WHERE t.document_id = d.id AND t.state = 'open' AND t.kind = 'classification_triage') AS untyped
       FROM document d JOIN LATERAL (SELECT filename FROM document_version WHERE document_id = d.id ORDER BY version_no DESC LIMIT 1) v ON true
       WHERE d.shipment_id = $1 ORDER BY d.created_at, d.id`, [shipmentId])).rows as { id: string; status: string; filename: string; untyped: boolean }[];
    const rows = (await tx.query(
      `SELECT f.id, f.title, f.field_path, f.owner_party_role, f.subject_document_id, d.doc_type AS subject_doc_type,
              f.severity, f.deadline_at, f.cost_qar::float AS cost_qar
       FROM finding f LEFT JOIN document d ON d.id = f.subject_document_id
       WHERE f.shipment_id = $1 AND f.state = 'open' AND f.mode = 'live' ORDER BY f.opened_at, f.id`, [shipmentId])).rows;
    const facts = rows.length === 1 ? new Map((await findingFacts(tx, [rows[0].id])).map((x) => [x.findingId, x.facts])) : new Map();
    const findings: FindingRow[] = rows.map((r) => ({ ...r, facts: facts.get(r.id) ?? null }));
    return { ship, docs, findings };
  });
  if (!base) return null;
  const untypedIds = new Set(base.docs.filter((x) => x.untyped).map((x) => x.id));
  const review = await queries.reviewItems(db, tenantId, { shipmentId });
  const one = base.findings.length === 1 ? problemLine(base.findings[0]!) : null;
  return {
    shipmentId: base.ship.id, reference: base.ship.reference,
    read: base.docs.filter((x) => READ.has(x.status)).length,
    reading: base.docs.filter((x) => READING.has(x.status)).length,
    untyped: base.docs.filter((x) => x.untyped).map((x) => ({ documentId: x.id, filename: x.filename })),
    toConfirm: review.filter((r) => !untypedIds.has(r.document_id)).map((r) => ({ documentId: r.document_id, docType: r.doc_type, count: r.values.length + r.to_enter.length }))
      .filter((x) => x.count > 0),
    problems: { count: base.findings.length, line: one?.line ?? null, numbers: one?.numbers ?? [] },
  };
}

/** A typed "MRS-4448" or "status MRS-4448" (any case): the reference asked about, else null. */
export function statusRequest(text: string): string | null {
  return /^\s*(?:status\s+)?([a-z]{2,6}-\d{1,8})\s*$/i.exec(text)?.[1]?.toUpperCase() ?? null;
}

/** The reply for a reference that does not exist or that the person may not see: the same, so nobody learns which. */
export const noShipment = (reference: string) => `${reference}: no shipment with this reference.`;

// ───────────────────────── the document-type question (CHAT4) ─────────────────────────

/** A document waiting for a person to say what it is (an open classification_triage task). */
export interface UntypedDocument {
  documentId: string;
  /** The latest version's filename. */
  filename: string;
  /** The open classification_triage task's reason, as stored (candidates / candidate / detected / declared). */
  reason: Record<string, unknown>;
  /** Who forwarded it on WhatsApp (chat_intake → person_channel.user_id); null when it was not a forward. */
  forwarderUserId: string | null;
}

/** Offered when the reading names fewer than two types: the commonest documents in a shipment file. */
const COMMON_TYPES: DocType[] = ['packing_list', 'commercial_invoice', 'final_bill_of_lading'];
/** WhatsApp reply buttons hold 20 characters. */
const SHORT_LABEL: Partial<Record<DocType, string>> = { certificate_of_origin: 'Origin certificate' };

/** A type's button label, at most 20 characters. */
export function typeLabel(t: DocType): string {
  const l = SHORT_LABEL[t] ?? DOC_TYPE_LABEL[t];
  return l.length <= OPTION_LABEL_MAX ? l : `${l.slice(0, OPTION_LABEL_MAX - 1)}…`;
}

const asType = (v: unknown): DocType | null => (DocType.safeParse(v).success ? (v as DocType) : null);

/**
 * The 2 likeliest types for a document, from what reading recorded: the ranked candidates (likeliest first), then the
 * single candidate, then the type its title reads as, then the type it was uploaded as; topped up from the commonest
 * documents. Pure.
 */
export function likelyTypes(reason: Record<string, unknown>): DocType[] {
  const ranked = Array.isArray(reason.candidates)
    ? [...(reason.candidates as { docType?: unknown; confidence?: unknown }[])]
      .sort((a, b) => (Number(b.confidence) || 0) - (Number(a.confidence) || 0)).map((c) => asType(c.docType))
    : [];
  const out: DocType[] = [];
  for (const t of [...ranked, asType(reason.candidate), asType(reason.detected), asType(reason.declared), ...COMMON_TYPES]) {
    if (t && !out.includes(t)) out.push(t);
    if (out.length === 2) break;
  }
  return out;
}

export const TYPE_SUBJECT = 'type:';
const FILENAME_MAX = 80;
const shortName = (f: string) => (f.length <= FILENAME_MAX ? f : `${f.slice(0, FILENAME_MAX - 1)}…`);

/**
 * One card per document waiting for its type: "MRS-4448 · Which document is “scan_0042.jpg”?", the 2 likeliest types
 * plus Other (which opens the document on the web). A forwarded document's card goes to the person who forwarded it
 * (cockpit checks they can still see the shipment; else the case owner). Pure.
 */
export function typeCards(input: { reference: string; documents: UntypedDocument[]; now: Date }): NewCard[] {
  const expiresAt = new Date(input.now.getTime() + CARD_TTL_HOURS * 3_600_000);
  return input.documents.map((d): NewCard => {
    const types = likelyTypes(d.reason);
    const options: CardOption[] = [
      ...types.map((t): CardOption => ({ id: `t_${t}`, label: typeLabel(t), kind: 'set_type', doc_type: t })),
      { id: 'other', label: 'Other', kind: 'open', href: `/review/${d.documentId}` },
    ];
    return {
      subjectKey: `${TYPE_SUBJECT}${d.documentId}`,
      question: `${input.reference} · Which document is “${shortName(d.filename)}”?`,
      options, recommended: options[0]!.id,
      evidence: { document_ids: [d.documentId] },
      contentHash: null, expiresAt, assigneeUserId: d.forwarderUserId,
    };
  });
}

/** The filename a type card asks about, read back from its question. */
export const typeCardFilename = (question: string) => /“([^”]+)”/.exec(question)?.[1] ?? 'this document';

/** After a type is picked: "MRS-4448: “scan_0042.jpg” is the packing list. Reading it again." */
export const typeSetReply = (reference: string, filename: string, docType: string) =>
  `${reference}: “${filename}” is the ${docLabel(docType)}. Reading it again.`;

/** Other: the document on the web, to say what it is there. */
export function typeOtherLink(reference: string, filename: string, documentId: string, webOrigin: string): OutboundMessage {
  return { type: 'link', text: `${reference} · Say what “${filename}” is on the web.`, label: 'Open document', url: `${webOrigin.replace(/\/$/, '')}/review/${documentId}` };
}
