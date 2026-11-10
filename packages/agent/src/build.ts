/**
 * Cards built in code from a shipment's open findings, bundled per responsible party.
 *
 * There is no planner yet (prototype step 2): this deterministic builder raises the cards the cockpit and the
 * simulator show, and Slice 1 keeps it as the reference the planner's proposals are compared with. Every fact on
 * a card is computed in code from stored evidence; nothing is invented (WORDING.md).
 */
import { createHash } from 'node:crypto';
import { DOC_TYPE_LABEL, type DocType } from '@marsa/kernel';
import { agreed, fieldNoun, withUnit, type HeldTriage, type ProblemFacts } from '@marsa/module-consistency';
import type { CardOption, NewCard } from './cards.ts';

export interface FindingRow {
  id: string;
  title: string;
  field_path: string | null;
  owner_party_role: string;
  subject_document_id: string | null;
  subject_doc_type: string | null;
  severity: 'blocking' | 'warning' | 'info';
  deadline_at: Date | null;
  cost_qar: number | null;
  /** The values behind the problem, when it has any (findingFacts in module-consistency). */
  facts: ProblemFacts | null;
}

export interface ContactRow { party_role: string; name: string | null; email: string }
export interface Draft { subject: string; body: string }

/** The company itself issues these: a problem on them is corrected in-house, never chased. */
const OWN_ROLE = 'forwarder';
/** Cards wait this long before they are raised again (a code constant, never the model's: SPEC C5). */
export const CARD_TTL_HOURS = 72;
/** "I'll call them": the card comes back after this long if the problem is still open. */
export const CALL_BACK_HOURS = 48;

const ROLE_LABEL: Record<string, string> = {
  shipper: 'shipper', consignee: 'consignee', carrier: 'carrier', origin_agent: 'origin agent', forwarder: 'forwarding team',
  chamber: 'chamber', cfs_operator: 'CFS operator', clearing_agent: 'clearing agent', haulier: 'haulier',
};
export const roleLabel = (r: string) => ROLE_LABEL[r] ?? r.replace(/_/g, ' ');

/** "Packing list" at the start of a sentence, "packing list" mid-sentence; "B/L" and initialisms keep their case. */
export function docLabel(t: string | null | undefined, mid = true): string {
  const label = (t && DOC_TYPE_LABEL[t as DocType]) || 'document';
  if (!mid || /^[A-Z]{2}|^[A-Z]\//.test(label)) return label;
  return label[0]!.toLowerCase() + label.slice(1);
}

const NUMBER = /[\d][\d,]*(?:\.\d+)?/;
const numberPart = (raw: string) => raw.match(NUMBER)?.[0] ?? raw;
/** The unit a difference is stated in: kg, CBM, or the package type printed beside a count ("pallets"). */
function diffUnit(f: ProblemFacts, agreedRaw: string): string {
  const u = withUnit('1', f.fieldPath).replace(/^1 ?/, '');
  if (u) return u;
  const word = (agreedRaw.match(/[A-Za-z]+/g) ?? []).join(' ');
  return word.toLowerCase();
}
const fmtNumber = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 3 });
const documents = (n: number) => `${n} document${n === 1 ? '' : 's'}`;

/**
 * One problem in one line, computed in code: the odd document, the difference and the count.
 *   "Packing list gross weight is 560 kg below the other 6 documents (27,240.00 vs 27,800.00 kg)."
 *   "Certificate of origin shipper differs from the other 7 documents (Sharjah Textile Mill LLC vs Sharjah Textile Mills LLC)."
 */
export function factLine(f: FindingRow): string {
  const p = f.facts;
  if (!p) return `${f.title}.`;
  const doc = docLabel(p.subject.docType, false);
  const noun = fieldNoun(p.fieldPath);
  const a = agreed(p);
  if (!a) return `${doc} ${noun} needs correcting (${withUnit(p.subject.raw, p.fieldPath)}).`;
  const allOthers = new Set(p.others.map((o) => o.docType)).size === a.docTypes.length;
  const them = `${allOthers ? 'the other ' : ''}${documents(a.docTypes.length)}`;
  if (p.subject.num !== null && a.num !== null && p.subject.num !== a.num) {
    const diff = p.subject.num - a.num;
    const unit = diffUnit(p, a.raw);
    return `${doc} ${noun} is ${fmtNumber(Math.abs(diff))}${unit ? ` ${unit}` : ''} ${diff < 0 ? 'below' : 'above'} ${them} (${numberPart(p.subject.raw)} vs ${withUnit(a.raw, p.fieldPath)}).`;
  }
  return `${doc} ${noun} differs from ${them} (${withUnit(p.subject.raw, p.fieldPath)} vs ${withUnit(a.raw, p.fieldPath)}).`;
}

export const contentHash = (d: { to: string; subject: string; body: string }) =>
  createHash('sha256').update(JSON.stringify([d.to, d.subject, d.body])).digest('hex');

const NOT_AN_ERROR: CardOption = { id: 'dismiss', label: 'Not an error', kind: 'dismiss' };

/**
 * Cards for one shipment, one per responsible party, listing every open problem that party owns.
 * A card leaves only when reconciliation closes its problems or a person marks them not an error.
 *   our own document     Upload corrected · Open document · Not an error
 *   a party we can mail  Check and send · I'll call them · Not an error
 *   no contact on file   Add contact · I'll call them · Not an error (adding a contact is the person's job: D-41)
 */
export function cardsForShipment(input: {
  shipmentId: string; reference: string; findings: FindingRow[]; contacts: ContactRow[]; now: Date;
  /** The correction request each party would receive (correctionFor in module-consistency). */
  drafts: Map<string, Draft>;
}): NewCard[] {
  const byRole = new Map<string, FindingRow[]>();
  for (const f of input.findings) (byRole.get(f.owner_party_role) ?? byRole.set(f.owner_party_role, []).get(f.owner_party_role)!).push(f);
  const expiresAt = new Date(input.now.getTime() + CARD_TTL_HOURS * 3600_000);
  const out: NewCard[] = [];

  for (const [role, fs] of [...byRole.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const facts = fs.length === 1
      ? factLine(fs[0]!)
      : `${fs.length} problems on ${roleLabel(role)} documents: ${[...new Set(fs.map((f) => (f.field_path ? fieldNoun(f.field_path) : f.title.toLowerCase())))].join(', ')}.`;
    const line1 = `${input.reference} · ${facts}`;
    const evidence = {
      finding_ids: fs.map((f) => f.id),
      document_ids: [...new Set(fs.map((f) => f.subject_document_id).filter((x): x is string => !!x))],
      party_role: role,
    };
    const firstDoc = evidence.document_ids[0];

    if (role === OWN_ROLE) {
      out.push({
        subjectKey: `fix:${role}`, question: `${line1}\nThe ${docLabel(fs[0]!.subject_doc_type)} is yours to correct.`,
        options: [
          { id: 'upload', label: 'Upload corrected', kind: 'open', href: `/shipments/${input.shipmentId}?tab=documents` },
          { id: 'open', label: 'Open document', kind: 'open', href: firstDoc ? `/review/${firstDoc}` : `/shipments/${input.shipmentId}` },
          NOT_AN_ERROR,
        ],
        recommended: 'upload', evidence, contentHash: null, expiresAt,
      });
      continue;
    }

    const call: CardOption = { id: 'call', label: 'I’ll call them', kind: 'record' };
    const contact = input.contacts.find((c) => c.party_role === role);
    const text = input.drafts.get(role);
    if (!contact || !text) {
      out.push({
        subjectKey: `chase:${role}`, question: `${line1}\nNo contact for the ${roleLabel(role)} on this shipment.`,
        options: [{ id: 'add', label: 'Add contact', kind: 'open', href: `/shipments/${input.shipmentId}` }, call, NOT_AN_ERROR],
        recommended: 'add', evidence, contentHash: null, expiresAt,
      });
      continue;
    }
    const draft = { to: contact.email, to_name: contact.name, subject: text.subject, body: text.body };
    out.push({
      subjectKey: `chase:${role}`,
      question: `${line1}\nDraft to the ${roleLabel(role)} is ready.`,
      options: [{ id: 'send', label: 'Check and send', kind: 'send' }, call, NOT_AN_ERROR],
      recommended: 'send', evidence: { ...evidence, draft }, contentHash: contentHash(draft), expiresAt,
    });
  }
  return out;
}

/** Why a value was held, in words about the document (WORDING.md: describe the document, never the software). */
export function holdWords(reasons: string[]): string {
  const r = reasons.join(' | ');
  if (/second read disagrees/.test(r)) return 'Two readings of it differ.';
  if (/second read: not found/.test(r)) return 'A second reading did not find it on the document.';
  if (/day\/month order/.test(r)) return 'The day and month order is not clear on the document.';
  if (/not found verbatim/.test(r)) return 'The value was not found as printed.';
  if (/no (weight|volume) unit/.test(r)) return 'No unit is printed beside it.';
  return 'The reading is uncertain.';
}

/**
 * "Check this reading" cards (D-43): a held value that disagrees with the other documents, or that no other document
 * carries. Not a problem card: it asks for the reading, and confirming it lets reconciliation judge it (C4).
 */
export function readingCards(input: { reference: string; check: HeldTriage['check']; now: Date }): NewCard[] {
  const expiresAt = new Date(input.now.getTime() + CARD_TTL_HOURS * 3600_000);
  return input.check.map((h) => {
    const noun = fieldNoun(h.path);
    const value = h.raw ? `“${withUnit(h.raw, h.path)}”` : 'nothing readable';
    const agreedValue = (h.detail as { agreed?: unknown } | null)?.agreed;
    const others = h.why === 'disagrees'
      ? (typeof agreedValue === 'string' && agreedValue ? `; the other documents show “${withUnit(agreedValue, h.path)}”` : '; the other documents are not clear either')
      : '; no other document carries it';
    return {
      subjectKey: `read:${h.documentId}:${h.path}`,
      question: `${input.reference} · Check the ${docLabel(h.docType)} ${noun}: it reads ${value}${others}.\n${holdWords(h.reasons)}`,
      options: [
        { id: 'right', label: 'Reading is right', kind: 'confirm' },
        { id: 'absent', label: 'Not on document', kind: 'confirm' },
        { id: 'open', label: 'Open document', kind: 'open', href: `/review/${h.documentId}` },
      ],
      // A second reading that found nothing points at a value the document does not print.
      recommended: h.reasons.some((r) => r.startsWith('second read: not found')) ? 'absent' : 'open',
      evidence: { document_ids: [h.documentId], field_path: h.path, hold_reasons: h.reasons },
      contentHash: null, expiresAt,
    };
  });
}
