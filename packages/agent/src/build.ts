/**
 * Cards built in code from a shipment's open findings, bundled per responsible party.
 *
 * There is no planner yet (prototype step 2): this deterministic builder raises the cards the
 * chat shows, and Slice 1 keeps it as the reference the planner's proposals are compared with. Every fact on
 * a card is computed in code from stored evidence; nothing is invented (WORDING.md).
 */
import { createHash } from 'node:crypto';
import type { CardImage } from '@marsa/channels';
import { DOC_FIELDS, DOC_ISSUER, DOC_TYPE_LABEL, FIELD_CATALOGUE, fieldTypeOf, type BBox, type DocType, type FieldDef } from '@marsa/kernel';
import { agreed, fieldNoun, isSensitivePath, withUnit, type HeldTriage, type ProblemFacts, type ReplacementChange, type ReplacementPreview } from '@marsa/module-consistency';
import { QUESTION_LINE_MAX, validateCard, wordingProblems, type CardOption, type NewCard } from './cards.ts';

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

// ───────────────────────── the reading-check picture (CORR5, gate G1) ─────────────────────────

/**
 * Field types a picture may show (rule 6: a picture shows on the lock screen too). An allowlist, so it fails closed: a
 * type not named here, a path the catalogue does not know, a name, a currency, an amount or bank details get none.
 */
const PICTURE_TYPES = new Set<string>([
  'weight_kg', 'volume_cbm', 'integer', 'date', 'datetime', 'reference', 'imo', 'scac', 'container_no', 'hs_code', 'unlocode', 'place', 'text',
]);
/** Documents that carry money get no picture at all: a crop's margin can catch the line beside the value, often a price. */
const MONEY_DOCS = new Set<string>(['commercial_invoice', 'forwarder_invoice', 'quotation']);
const UNSAFE_TYPES = new Set<string>(['money', 'iban', 'currency']);
const defCarriesMoney = (def: FieldDef | undefined): boolean => {
  if (!def) return false;
  if (def.kind === 'scalar') return UNSAFE_TYPES.has(def.type);
  if (typeof def.item === 'string') return UNSAFE_TYPES.has(def.item);
  return Object.values(def.item).some((x) => UNSAFE_TYPES.has(x.type));
};

/** Whether a type of document carries any money or bank field (an unknown type counts as carrying it). */
export function docCarriesMoney(docType: string | null | undefined): boolean {
  if (!docType || MONEY_DOCS.has(docType)) return true;
  const paths = DOC_FIELDS[docType as DocType] as string[] | undefined;
  if (!paths) return true;
  return paths.some((p) => p.startsWith('finance.') || p.startsWith('charges.') || defCarriesMoney((FIELD_CATALOGUE as Record<string, FieldDef>)[p]));
}

/** Whether a reading of this field on this type of document may be shown as a picture. */
export function pictureAllowed(docType: string | null | undefined, path: string): boolean {
  if (docCarriesMoney(docType) || path.startsWith('finance.')) return false;
  const type = fieldTypeOf(path);
  return !!type && PICTURE_TYPES.has(type);
}

/** What the picture port needs to crop one held value: its stored file, its page and its bbox. */
export interface CardPictureSource {
  tenantId: string;
  versionId: string; sourceKey: string; sourceVersionId: string | null; mimeType: string | null;
  fieldId: string; page: number | null; bbox: BBox;
}
/** The port to the crop (storedCrops in @marsa/platform): the stored picture, or null when there is nothing to show. */
export interface CardPictures { crop(s: CardPictureSource): Promise<CardImage | null> }

const picture = (docType: string, path: string, image: CardImage | undefined) => (image && pictureAllowed(docType, path) ? { image } : {});

/** The key of a reading card's picture in readingCards' map. */
export const pictureKey = (documentId: string, path: string) => `${documentId}:${path}`;

/**
 * "Check this reading" cards (D-43): a held value that disagrees with the other documents, or that no other document
 * carries. Not a problem card: it asks for the reading, and confirming it lets reconciliation judge it (C4).
 */
export function readingCards(input: {
  reference: string; check: HeldTriage['check']; now: Date;
  /** Stored crops by pictureKey(documentId, path); a card gets one only when pictureAllowed says so. */
  pictures?: Map<string, CardImage>;
}): NewCard[] {
  const expiresAt = new Date(input.now.getTime() + CARD_TTL_HOURS * 3600_000);
  return input.check.map((h) => {
    const noun = fieldNoun(h.path);
    const evidence = { document_ids: [h.documentId], field_path: h.path, hold_reasons: h.reasons, doc_type: h.docType };
    // Rule 6, the same allowlist as the picture: a value that may not be shown on the lock screen is not in the text
    // either. Confirming a value nobody can see would break rule 1, so the card sends the person to the web.
    if (!pictureAllowed(h.docType, h.path)) {
      return {
        subjectKey: `read:${h.documentId}:${h.path}`,
        question: `${input.reference} · The ${noun} on the ${docLabel(h.docType)} needs a check on the web.`,
        options: [
          { id: 'open', label: 'Open document', kind: 'open', href: `/review/${h.documentId}` },
          { id: 'later', label: 'Not now', kind: 'record' },
        ],
        recommended: 'open', evidence, contentHash: null, expiresAt,
      } satisfies NewCard;
    }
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
      evidence: { ...evidence, ...picture(h.docType, h.path, input.pictures?.get(pictureKey(h.documentId, h.path))) },
      contentHash: null, expiresAt,
    };
  });
}

// ───────────────────────── corrected documents (must have 1) ─────────────────────────

/** At most this many changed values may be accepted from the chat (decided 16 Nov 2026). */
export const ACCEPT_MAX_CHANGES = 2;

const isMoney = (path: string) => fieldTypeOf(path) === 'money' || /amount|price|charge|total/i.test(path.replace(/^.*\./, ''));
/** "gross weight", "consignee", "HS codes"; an other-details entry by its own label. */
const changeNoun = (c: ReplacementChange) => (c.path.startsWith('other_details.') ? c.label.toLowerCase() : fieldNoun(c.path));
const andList = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
/** A changed value in words. Money and sensitive values are never shown (rule 6); text is quoted as printed. */
function changePhrase(c: ReplacementChange): string {
  const noun = changeNoun(c);
  if (c.after === null) return `${noun} is no longer shown`;
  if (isMoney(c.path) || isSensitivePath(c.path)) return `${noun} is changed`;
  return `${noun} is now ${c.unit ? `${c.after} ${c.unit}` : `“${c.after}”`}`;
}
/**
 * N in "matching the other N documents": stated only when it is exactly true for every changed value, that is every other
 * current document carrying the field agrees with the new value (same N for each); otherwise null and no clause.
 */
export function matchingCount(changes: ReplacementChange[]): number | null {
  const ns = changes.map((c) => (c.agreeing != null && c.carrying != null && c.agreeing > 0 && c.agreeing === c.carrying ? c.agreeing : null));
  return ns.length && ns.every((x) => x !== null && x === ns[0]) ? ns[0]! : null;
}
const otherDocs = (n: number) => (n === 1 ? 'the other document' : `the other ${n} documents`);

/**
 * The card for a corrected document, from its preview (CORR1). Checked in this order (lead, 16 Nov 2026):
 *   1. a name, an address or bank details changed        Open document · Not now (the field is named, never its value)
 *   2. more than two values changed                      Open document · Not now
 *   3. the checks still find a problem (0 to 2 changes)  Check and send · I'll call them · Open document (Add contact without one)
 *   4. nothing changed and nothing still wrong           Open document · Not now
 *   5. 1 or 2 changes, a problem closes, nothing unjudged  Accept · Open document · Not now
 *   otherwise                                             Open document · Not now (nothing claims the problem closes)
 */
export function replacementCard(input: {
  shipmentId: string; reference: string; preview: ReplacementPreview; contact: ContactRow | null; draft: Draft | null; now: Date;
  /** The party disputed or gave an unclear reply (CORR4): no Check and send while that is open. */
  paused?: boolean;
}): NewCard {
  const { preview: p, reference } = input;
  const expiresAt = new Date(input.now.getTime() + CARD_TTL_HOURS * 3600_000);
  const role = DOC_ISSUER[p.docType] ?? OWN_ROLE;
  const open: CardOption = { id: 'open', label: 'Open document', kind: 'open', href: `/review/${p.incomingDocumentId}` };
  const later: CardOption = { id: 'later', label: 'Not now', kind: 'record' };
  const base = {
    subjectKey: `replace:${p.proposalId}`, expiresAt, contentHash: null as string | null,
    evidence: {
      proposal_id: p.proposalId,
      document_ids: [p.incomingDocumentId, p.targetDocumentId],
      finding_ids: [...p.resolves, ...p.stillOpen.map((x) => x.findingId), ...p.unchecked],
      party_role: role,
    } as NewCard['evidence'],
  };
  const n = p.changes.length;

  // The party's name is left out when it makes a line too long or breaks the wording rules.
  const build = (who: string, clause = true): NewCard => {
    const toWeb = (line1: string, them = false): NewCard => ({
      ...base, question: `${reference} · ${line1}\nOpen it on the web to check ${them ? 'them' : 'it'}.`, options: [open, later], recommended: 'open',
    });
    const sensitive = p.changes.filter((c) => isSensitivePath(c.path));
    if (p.sensitive || sensitive.length) {
      const named = andList([...new Set(sensitive.map(changeNoun))].map((x) => `the ${x}`));
      return toWeb(n > sensitive.length ? `${who} changes ${n} values, including ${named}.` : `${who} changes ${named}.`, n > 1);
    }
    if (n > ACCEPT_MAX_CHANGES) return toWeb(`${who} changes ${n} values.`, true);
    if (p.stillOpen.length) {
      const s = p.stillOpen;
      const line1 = s.length > 1
        ? `${who} still leaves ${s.length} problems open: ${andList([...new Set(s.map((x) => (x.fieldPath ? fieldNoun(x.fieldPath) : 'other')))])}.`
        : s[0]!.value && s[0]!.agreed
          ? `${who} still shows ${s[0]!.value}, against ${s[0]!.agreed} on ${otherDocs(s[0]!.others)}.`
          : s[0]!.line.startsWith('still open: ')
            ? `${who} leaves a problem open: ${s[0]!.line.slice('still open: '.length).replace(/^./, (c) => c.toLowerCase())}.`
            : `${who}: ${s[0]!.line}.`;
      const call: CardOption = { id: 'call', label: 'I’ll call them', kind: 'record' };
      const evidence = { ...base.evidence, finding_ids: s.map((x) => x.findingId) };
      if (input.paused) {
        return {
          ...base, evidence, question: `${reference} · ${line1}\nMessages to the ${roleLabel(role)} are paused.`,
          options: [call, open, later], recommended: 'open',
        };
      }
      if (!input.contact || !input.draft) {
        return {
          ...base, evidence, question: `${reference} · ${line1}\nNo contact for the ${roleLabel(role)} on this shipment.`,
          options: [{ id: 'add', label: 'Add contact', kind: 'open', href: `/shipments/${input.shipmentId}` }, call, open], recommended: 'add',
        };
      }
      const draft = { to: input.contact.email, to_name: input.contact.name, subject: input.draft.subject, body: input.draft.body };
      return {
        ...base, evidence: { ...evidence, draft }, contentHash: contentHash(draft),
        question: `${reference} · ${line1}\nDraft to the ${roleLabel(role)} is ready.`,
        options: [{ id: 'send', label: 'Check and send', kind: 'send' }, call, open], recommended: 'send',
      };
    }
    if (n === 0) return toWeb(`${who} shows the same values as the current one.`);
    const changed = `${who}: ${andList(p.changes.map(changePhrase))}.`;
    if (p.resolves.length && !p.unchecked.length) {
      const n = clause ? matchingCount(p.changes) : null;
      const line1 = n ? `${who}: ${andList(p.changes.map(changePhrase))}, matching ${otherDocs(n)}.` : changed;
      return {
        ...base, evidence: { ...base.evidence, finding_ids: p.resolves },
        question: `${reference} · ${line1}\nAccepting it closes ${p.resolves.length === 1 ? 'the problem' : `${p.resolves.length} problems`}.`,
        options: [{ id: 'accept', label: 'Accept', kind: 'accept' }, open, later], recommended: 'accept',
      };
    }
    return toWeb(changed);
  };
  const doc = `Corrected ${docLabel(p.docType)}`;
  // Too long or against the wording rules: the party's name goes first, then the "matching" clause.
  const tries = [
    ...(p.partyName?.trim() ? [() => build(`${doc} from ${p.partyName!.trim()}`)] : []),
    () => build(doc),
    () => build(doc, false),
  ];
  for (const t of tries.slice(0, -1)) { const c = t(); if (!validateCard(c).length) return c; }
  return tries[tries.length - 1]!();
}

// ───────────────────────── labelled replies (CORR4) ─────────────────────────

/** SPEC §5.5's closed set (labelled in the mail sync, @marsa/mail replies.ts). */
export type ReplyLabel = 'sending_now' | 'already_sent' | 'will_send_later' | 'cannot_provide' | 'dispute' | 'out_of_office' | 'wrong_person' | 'unclear';
/** A dispute stops chasing the party and goes to a person; an unclear reply escalates (SPEC §5.5). */
export const PAUSING_LABELS: ReadonlySet<string> = new Set(['dispute', 'unclear']);

const REPLY_WORDS: Record<ReplyLabel, (doc: string) => string> = {
  sending_now: (d) => `sending the corrected ${d} now`,
  already_sent: (d) => `the corrected ${d} was already sent`,
  will_send_later: (d) => `will send the corrected ${d} later`,
  cannot_provide: (d) => `cannot provide the corrected ${d}`,
  dispute: (d) => `the problem on the ${d} is disputed`,
  out_of_office: () => 'out of the office',
  wrong_person: () => 'not the right contact for this',
  unclear: () => 'the reply is not clear',
};

/** "Ningbo Hardware", or "The shipper" when there is no name or the name breaks the wording rules. */
function partyWho(name: string | null | undefined, role: string | null | undefined): string {
  const n = name?.trim();
  if (n && n.length <= 60 && !wordingProblems(n, { allowFirstPerson: true }).length) return n;
  return role ? `The ${roleLabel(role)}` : 'The other party';
}

/**
 * The one-line notice to the case owner's chat when a party replies (must have 1): reference first, no buttons, no
 * amounts, words fixed in code per label (nothing the reply says is repeated). A pausing label says so.
 *   "MRS-4448 · Ningbo Hardware replied: will send the corrected packing list later."
 */
export function replyNotice(input: { reference: string; partyName: string | null; partyRole: string | null; docType: string | null; label: ReplyLabel | string }): string {
  const words = REPLY_WORDS[input.label as ReplyLabel] ?? REPLY_WORDS.unclear;
  const tail = PAUSING_LABELS.has(input.label) || !REPLY_WORDS[input.label as ReplyLabel] ? ' Messages to them are paused.' : '';
  const line = (who: string) => `${input.reference} · ${who} replied: ${words(docLabel(input.docType))}.${tail}`;
  const named = line(partyWho(input.partyName, input.partyRole));
  return named.length <= QUESTION_LINE_MAX && !wordingProblems(named).length ? named : line(partyWho(null, input.partyRole));
}

export interface LabelledReply { outboundId: string; partyRole: string | null; label: string; at: Date }
type LatestDecision = { status: string; chosen_option: string | null; chosen_at: Date | null } | undefined;

/**
 * Cards for disputed or unclear replies, and the parties whose chasing is paused. The newest pausing reply per party
 * counts. While its card is open (or expired, or withdrawn) the party is paused: no Check and send for it. "Chase again"
 * lifts the pause; "I'll call them" keeps it for CALL_BACK_HOURS. A party with no open problem gets neither.
 *   Open mail · I'll call them · Chase again
 */
export function replyCards(input: {
  shipmentId: string; reference: string; replies: LabelledReply[]; findings: FindingRow[];
  /** Each party's company as the documents print it (shipmentPartyName); never a contact's or mailbox's name. */
  partyNames: Map<string, string | null>;
  latest: Map<string, LatestDecision>; now: Date;
}): { cards: NewCard[]; paused: Set<string> } {
  const expiresAt = new Date(input.now.getTime() + CARD_TTL_HOURS * 3600_000);
  const newest = new Map<string, LabelledReply>();
  for (const r of input.replies) {
    if (!r.partyRole || !PAUSING_LABELS.has(r.label)) continue;
    const had = newest.get(r.partyRole);
    if (!had || had.at.getTime() <= r.at.getTime()) newest.set(r.partyRole, r);
  }
  const cards: NewCard[] = [];
  const paused = new Set<string>();
  for (const [role, r] of [...newest.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const mine = input.findings.filter((f) => f.owner_party_role === role);
    if (!mine.length) continue;
    const subjectKey = `reply:${r.outboundId}`;
    const last = input.latest.get(subjectKey);
    if (last?.status === 'chosen') {
      if (last.chosen_option === 'call' && last.chosen_at && new Date(last.chosen_at).getTime() + CALL_BACK_HOURS * 3600_000 > input.now.getTime()) paused.add(role);
      continue; // answered: "Chase again" lifts the pause; a call keeps it for a while
    }
    paused.add(role);
    const build = (who: string): NewCard => {
      const doc = docLabel(mine[0]!.subject_doc_type);
      const line1 = r.label === 'dispute'
        ? `${input.reference} · ${who} disputes the problem on the ${doc}.`
        : `${input.reference} · The reply from ${who === `The ${roleLabel(role)}` ? `the ${roleLabel(role)}` : who} is not clear.`;
      return {
        subjectKey, question: `${line1}\nMessages to the ${roleLabel(role)} are paused until this is answered.`,
        options: [
          { id: 'open', label: 'Open mail', kind: 'open', href: `/shipments/${input.shipmentId}` },
          { id: 'call', label: 'I’ll call them', kind: 'record' },
          { id: 'resume', label: 'Chase again', kind: 'record' },
        ],
        recommended: 'open', contentHash: null, expiresAt,
        evidence: { finding_ids: mine.map((f) => f.id), party_role: role, outbound_id: r.outboundId, reply_label: r.label },
      };
    };
    const named = build(partyWho(input.partyNames.get(role), role));
    cards.push(validateCard(named).length ? build(partyWho(null, role)) : named);
  }
  return { cards, paused };
}
