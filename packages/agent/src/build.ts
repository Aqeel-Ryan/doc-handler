/**
 * Cards built in code from a shipment's open findings, bundled per responsible party.
 *
 * Step 2 of the prototype (surfaces first): there is no planner yet, so this deterministic builder raises the
 * cards the cockpit and the simulator show. Slice 1 keeps it as the reference the planner's proposals are
 * compared with in tests. Every fact on a card comes from stored evidence; nothing is invented (WORDING.md).
 */
import { createHash } from 'node:crypto';
import { DOC_TYPE_LABEL, FIELD_CATALOGUE, type DocType } from '@marsa/kernel';
import { requestText } from '@marsa/module-consistency';
import type { CardOption, NewCard } from './cards.ts';

export interface EvidenceItem { raw?: string | null; role?: string; docType?: string; documentId?: string; fieldId?: string }

export interface FindingRow {
  id: string;
  title: string;
  detail: string | null;
  field_path: string | null;
  owner_party_role: string;
  subject_document_id: string | null;
  subject_doc_type: string | null;
  severity: 'blocking' | 'warning' | 'info';
  deadline_at: Date | null;
  cost_qar: number | null;
  evidence: EvidenceItem[];
}

export interface ContactRow { party_role: string; name: string | null; email: string }

/** The company itself issues these: a problem on them is corrected in-house, never chased. */
const OWN_ROLE = 'forwarder';
/** Cards wait this long before they expire (a code constant, never the model's: SPEC C5). */
export const CARD_TTL_HOURS = 72;

const ROLE_LABEL: Record<string, string> = {
  shipper: 'shipper', consignee: 'consignee', carrier: 'carrier', origin_agent: 'origin agent', forwarder: 'forwarding team',
  chamber: 'chamber', cfs_operator: 'CFS operator', clearing_agent: 'clearing agent', haulier: 'haulier',
};
export const roleLabel = (r: string) => ROLE_LABEL[r] ?? r.replace(/_/g, ' ');

/** "Packing list" → "packing list" mid-sentence; "B/L" and other initialisms keep their case. */
function lowerFirst(s: string): string {
  return s.length > 1 && s[1] === s[1]!.toUpperCase() && /[A-Z/]/.test(s[1]!) ? s : s[0]!.toLowerCase() + s.slice(1);
}
export function docLabel(t: string | null | undefined, mid = true): string {
  const label = (t && DOC_TYPE_LABEL[t as DocType]) || 'document';
  return mid ? lowerFirst(label) : label;
}
type CatalogueEntry = { label?: string; type?: string };
const catalogue = FIELD_CATALOGUE as Record<string, CatalogueEntry>;
const fieldLabel = (path: string | null) => (path && catalogue[path]?.label) || 'A value';

/** The field's own unit, added only when the printed value has none (the unit is in a column heading). Never a guess. */
const UNIT: Record<string, string> = { weight_kg: 'kg', volume_cbm: 'CBM' };
function withUnit(raw: string, path: string | null): string {
  const unit = path ? UNIT[catalogue[path]?.type ?? ''] : undefined;
  return unit && !/[a-z]/i.test(raw) ? `${raw} ${unit}` : raw;
}

/** The documents a forwarder checks first, so they are the ones named. */
const NAME_FIRST = ['commercial_invoice', 'final_bill_of_lading', 'draft_bill_of_lading', 'booking_confirmation', 'packing_list'];

function capitalise(s: string): string {
  return s[0]!.toUpperCase() + s.slice(1);
}

/** "Invoice and draft B/L", or "Invoice, draft B/L and 4 others". */
export function docList(docTypes: string[]): string {
  const unique = [...new Set(docTypes)].sort((a, b) => {
    const ia = NAME_FIRST.indexOf(a); const ib = NAME_FIRST.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });
  const names = unique.map((t) => docLabel(t));
  if (names.length <= 2) return capitalise(names.join(' and '));
  return capitalise(`${names[0]}, ${names[1]} and ${names.length - 2} other${names.length - 2 === 1 ? '' : 's'}`);
}

/** One finding as one short line: "Gross weight on the packing list: 27,240.00 kg. Commercial invoice, draft B/L and 4 others: 27,800.00 kg." */
export function factLine(f: FindingRow): string {
  const subject = f.evidence.find((e) => e.role === 'subject');
  const others = f.evidence.filter((e) => e.role !== 'subject' && e.raw);
  const label = fieldLabel(f.field_path);
  const where = docLabel(subject?.docType ?? f.subject_doc_type);
  if (!subject?.raw || !others.length) return `${label} on the ${where} needs correcting.`;
  const counts = new Map<string, number>();
  for (const o of others) counts.set(o.raw!, (counts.get(o.raw!) ?? 0) + 1);
  const agreed = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]![0];
  const agreeing = others.filter((o) => o.raw === agreed).map((o) => o.docType ?? 'document');
  return `${label} on the ${where}: ${withUnit(subject.raw, f.field_path)}. ${docList(agreeing)}: ${withUnit(agreed, f.field_path)}.`;
}

export const contentHash = (d: { to: string; subject: string; body: string }) =>
  createHash('sha256').update(JSON.stringify([d.to, d.subject, d.body])).digest('hex');

/**
 * Cards for one shipment, one per responsible party, listing every open problem that party owns.
 * Our own documents get an in-house card; a party with a known contact gets a ready draft; one without gets
 * "No contact" (adding a contact is a person's job, never the agent's: D-41).
 */
export function cardsForShipment(input: {
  shipmentId: string; reference: string; tenantName: string; findings: FindingRow[]; contacts: ContactRow[]; now: Date;
}): NewCard[] {
  const byRole = new Map<string, FindingRow[]>();
  for (const f of input.findings) (byRole.get(f.owner_party_role) ?? byRole.set(f.owner_party_role, []).get(f.owner_party_role)!).push(f);
  const expiresAt = new Date(input.now.getTime() + CARD_TTL_HOURS * 3600_000);
  const out: NewCard[] = [];

  for (const [role, fs] of [...byRole.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const facts = fs.length === 1
      ? factLine(fs[0]!)
      : `${fs.length} problems from the ${roleLabel(role)}: ${[...new Set(fs.map((f) => lowerFirst(fieldLabel(f.field_path))))].join(', ')}.`;
    const line1 = `${input.reference} · ${facts}`;
    const evidence = {
      finding_ids: fs.map((f) => f.id),
      document_ids: [...new Set(fs.map((f) => f.subject_document_id).filter((x): x is string => !!x))],
      party_role: role,
    };
    const firstDoc = evidence.document_ids[0];

    if (role === OWN_ROLE) {
      const options: CardOption[] = [
        { id: 'open', label: 'Open document', kind: 'open', href: firstDoc ? `/review/${firstDoc}` : `/shipments/${input.shipmentId}` },
        { id: 'done', label: 'Already corrected', kind: 'record' },
      ];
      out.push({
        subjectKey: `fix:${role}`, question: `${line1}\nThe ${docLabel(fs[0]!.subject_doc_type)} is yours to correct.`,
        options, recommended: 'open', evidence, contentHash: null, expiresAt,
      });
      continue;
    }

    const contact = input.contacts.find((c) => c.party_role === role);
    if (!contact) {
      out.push({
        subjectKey: `chase:${role}`, question: `${line1}\nNo contact for the ${roleLabel(role)} on this shipment.`,
        options: [
          { id: 'add', label: 'Add contact', kind: 'open', href: `/shipments/${input.shipmentId}` },
          { id: 'call', label: 'I’ll call them', kind: 'record' },
        ],
        recommended: 'add', evidence, contentHash: null, expiresAt,
      });
      continue;
    }

    const text = requestText(input.tenantName, input.reference, contact.name, fs.map((f) => ({ title: f.title, detail: f.detail ?? '' })));
    const draft = { to: contact.email, to_name: contact.name, subject: text.subject, body: text.body };
    out.push({
      subjectKey: `chase:${role}`,
      question: `${line1}\nDraft to the ${roleLabel(role)} is ready.`,
      options: [
        { id: 'send', label: 'Send', kind: 'send' },
        { id: 'edit', label: 'Edit first', kind: 'open', href: `/messages/new?finding=${fs[0]!.id}` },
        { id: 'call', label: 'I’ll call them', kind: 'record' },
      ],
      recommended: 'send', evidence: { ...evidence, draft }, contentHash: contentHash(draft), expiresAt,
    });
  }
  return out;
}
