import {
  compareText, DOC_ISSUER, DOC_STAGE_ANCHOR, DOC_TYPE_LABEL, fieldLabel, findingFingerprint, pathMatches,
  type CompareRule, type DeadlineKind, type DocType, type FormatRule, type NormalisedValue, type PresenceRule,
  type Requirement, type Rule, type SetCompareRule, type TextProfile, type AliasResolver,
} from '@marsa/kernel';

/**
 * The reconciliation engine (SPEC §5.4). Pure: takes a snapshot, returns per-(rule, subject)
 * outcomes. All I/O, diffing against stored findings and persistence happen in run.ts.
 *
 * Three invariants:
 *   1. Missing data is not a finding  -> 'skipped'
 *   2. Low confidence suppresses      -> 'suppressed' (logged for calibration, never shown)
 *   3. Outcomes are keyed by (rule, subject) and fingerprinted, so re-runs produce a delta
 */

export interface SnapshotField {
  id: string;
  documentId: string;
  docType: DocType;
  path: string;
  raw: string | null;
  norm: NormalisedValue | null;
  confidence: number;
  page: number | null;
  bbox: unknown;
  /** verifier id -> status */
  verifications: Record<string, 'verified' | 'failed' | 'cannot_verify'>;
  verificationDetail: Record<string, string | undefined>;
}

export interface SnapshotDocument {
  id: string;
  docType: DocType;
  versionId: string;
}

export interface Snapshot {
  shipmentId: string;
  documents: SnapshotDocument[]; // already reduced to one current document per type
  fields: SnapshotField[];
  deadlines: Partial<Record<DeadlineKind, { dueAt: Date; timezone: string }>>;
  requirements: Requirement[] | null; // null = could not be resolved
  disabledRules: Set<string>;
  aliases?: AliasResolver;
  now: Date;
}

export interface EvidenceItem {
  role: 'subject' | 'agreeing' | 'reference';
  fieldId: string;
  documentId: string;
  docType: DocType;
  path: string;
  raw: string | null;
  confidence: number;
  page: number | null;
  bbox: unknown;
}

export interface Candidate {
  ruleId: string;
  ruleVersion: string;
  severity: Rule['severity'];
  subjectKey: string;
  fingerprint: string;
  fieldPath: string;
  subjectDocumentId: string | null;
  title: string;
  detail: string;
  ownerPartyRole: string;
  ownerContactRole: string;
  deadlineAt: Date | null;
  deadlineBasis: string | null;
  costQar: number | null;
  evidence: EvidenceItem[];
  minConfidence: number;
}

export type Outcome =
  | { ruleId: string; subjectKey: string; status: 'finding'; candidate: Candidate }
  | { ruleId: string; subjectKey: string; status: 'suppressed'; fingerprint: string; minConfidence: number; reason: string; detail: Record<string, unknown> }
  | { ruleId: string; subjectKey: string; status: 'satisfied' }
  | { ruleId: string; subjectKey: string; status: 'skipped'; reason: string };

export function evaluate(rules: Rule[], snap: Snapshot): Outcome[] {
  const out: Outcome[] = [];
  for (const rule of rules) {
    if (!rule.enabled || snap.disabledRules.has(rule.id)) continue;
    switch (rule.type) {
      case 'field_compare':
      case 'tolerance_band':
      case 'strict_text':
        out.push(...evalCompare(rule, snap));
        break;
      case 'set_compare':
        out.push(...evalSetCompare(rule, snap));
        break;
      case 'format':
        out.push(...evalFormat(rule, snap));
        break;
      case 'presence':
        out.push(...evalPresence(rule, snap));
        break;
    }
  }
  return out;
}

// ───────────────────────── helpers ─────────────────────────

const fmtDue = (d: Date, tz: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: tz, day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(d);

const KIND_LABEL: Record<DeadlineKind, string> = {
  si_cutoff: 'SI cut-off', cfs_cutoff: 'CFS cut-off', vgm_cutoff: 'VGM cut-off', cy_cutoff: 'CY cut-off',
  doc_cutoff: 'documentation cut-off', etd: 'ETD', eta_pod: 'ETA at port of discharge', eta_final: 'ETA at final destination',
  last_free_day: 'last free day',
};

function ownership(rule: Rule, subject: DocType | null, snap: Snapshot) {
  const party = rule.owner.party_role === 'subject_document_issuer'
    ? (subject ? DOC_ISSUER[subject] : 'forwarder')
    : rule.owner.party_role;
  const kind: DeadlineKind | null = rule.deadline.anchor === 'subject_document_stage'
    ? (subject ? DOC_STAGE_ANCHOR[subject] : null)
    : rule.deadline.anchor;
  const anchor = kind ? snap.deadlines[kind] : undefined;
  let deadlineAt: Date | null = null;
  let deadlineBasis: string | null = null;
  if (kind && anchor) {
    deadlineAt = new Date(anchor.dueAt.getTime() - rule.deadline.lead_hours * 3600_000);
    deadlineBasis = `${rule.deadline.lead_hours}h before the ${KIND_LABEL[kind]} (${fmtDue(anchor.dueAt, anchor.timezone)} ${anchor.timezone})`;
  } else if (kind) {
    deadlineBasis = `${KIND_LABEL[kind]} not yet known`;
  }
  return {
    ownerPartyRole: party,
    ownerContactRole: rule.owner.contact_role,
    deadlineAt,
    deadlineBasis,
    costQar: rule.cost_if_unresolved?.amount_qar ?? null,
  };
}

function evidenceOf(f: SnapshotField, role: EvidenceItem['role']): EvidenceItem {
  return { role, fieldId: f.id, documentId: f.documentId, docType: f.docType, path: f.path, raw: f.raw, confidence: f.confidence, page: f.page, bbox: f.bbox };
}

function fieldsFor(snap: Snapshot, docType: DocType, pattern: string): SnapshotField[] {
  return snap.fields.filter((f) => f.docType === docType && pathMatches(pattern, f.path) && f.norm !== null);
}

function present(snap: Snapshot, docType: DocType): boolean {
  return snap.documents.some((d) => d.docType === docType);
}

function excluded(f: SnapshotField, verifiers: string[]): boolean {
  return verifiers.some((v) => f.verifications[v] === 'failed');
}

/** Picks the agreed value: greatest support, then reference priority, then document order. */
function pickCenter<T extends { docType: DocType }>(
  entries: T[],
  agree: (a: T, b: T) => boolean,
  priority: DocType[],
  confident: (e: T) => boolean,
): { center: T; tie: boolean } {
  const rank = (d: DocType) => {
    const i = priority.indexOf(d);
    return i === -1 ? priority.length : i;
  };
  const scored = entries.map((c) => ({
    c,
    support: entries.filter((e) => confident(e) && agree(c, e)).length,
    rank: rank(c.docType),
  }));
  scored.sort((a, b) => b.support - a.support || a.rank - b.rank);
  const best = scored[0]!;
  const runnerUp = scored.find((s) => !agree(s.c, best.c));
  return { center: best.c, tie: !!runnerUp && runnerUp.support === best.support && runnerUp.rank === best.rank };
}

/** "HS code 12345 on Commercial invoice has 5 digits; expected 4, 6, 8 or 12" (the verifier's detail names the counts). */
function hsFormatWords(f: SnapshotField, doc: string, detail: string): { title: string; detail: string } {
  const code = f.raw ?? '';
  const m = detail.match(/^(\d+) digits; \w+ accepts ([\d/]+)$/);
  const where = `${doc}${f.page ? `, page ${f.page}` : ''}`;
  if (m) {
    const expected = m[2]!.split('/');
    const list = expected.length > 1 ? `${expected.slice(0, -1).join(', ')} or ${expected[expected.length - 1]}` : expected[0]!;
    return { title: `HS code ${code} on ${doc} has ${m[1]} digits; expected ${list}`, detail: `${where}: the code is printed as ${code}.` };
  }
  return { title: `HS code ${code} on ${doc} is not valid`, detail: `${where}: ${detail}.` };
}

function display(f: SnapshotField): string {
  return f.raw ?? '∅';
}

// ───────────────────────── field_compare / tolerance_band / strict_text ─────────────────────────

export function compareSpec(rule: CompareRule): { field: string; documents: DocType[]; priority: DocType[] } {
  const c = rule.compare;
  if ('left' in c) {
    if (c.left.field !== c.right.field) throw new Error(`${rule.id}: pairwise compare across different field paths is not supported`);
    return { field: c.left.field, documents: [c.left.document, c.right.document], priority: [c.left.document] };
  }
  return { field: c.field, documents: c.documents, priority: c.reference_priority };
}

function scalarKey(n: NormalisedValue): string | number {
  switch (n.t) {
    case 'number': return n.v;
    case 'date': return n.v;
    case 'datetime': return `${n.v.date}T${n.v.time ?? ''}`;
    case 'code': return n.v;
    case 'text': return n.v;
  }
}

function makeAgree(rule: CompareRule, snap: Snapshot) {
  const profile = rule.normalise;
  const tol = rule.tolerance;
  return (a: SnapshotField, b: SnapshotField): { equal: boolean; confidence: number; note?: string } => {
    const na = a.norm!;
    const nb = b.norm!;
    if (profile === 'numeric') {
      if (na.t !== 'number' || nb.t !== 'number') return { equal: false, confidence: 0, note: 'non-numeric value' };
      const diff = Math.abs(na.v - nb.v);
      if (!tol) return { equal: diff === 0, confidence: 1 };
      const allowed = tol.type === 'absolute' ? tol.value : tol.value * Math.max(Math.abs(na.v), Math.abs(nb.v));
      return { equal: diff <= allowed + 1e-9, confidence: 1 };
    }
    if (profile === 'date') return { equal: scalarKey(na) === scalarKey(nb), confidence: 1 };
    const ta = a.raw ?? '';
    const tb = b.raw ?? '';
    const r = compareText(profile as TextProfile, ta, tb, { descriptiveThreshold: rule.descriptive_threshold, aliases: snap.aliases });
    return { equal: r.equal, confidence: r.confidence, note: r.note };
  };
}

function evalCompare(rule: CompareRule, snap: Snapshot): Outcome[] {
  const spec = compareSpec(rule);
  const minConf = rule.confidence.min_field_confidence;
  const agreeFn = makeAgree(rule, snap);

  const entries: SnapshotField[] = [];
  for (const dt of spec.documents) {
    if (!present(snap, dt)) continue;
    const fs = fieldsFor(snap, dt, spec.field).filter((f) => !excluded(f, rule.exclude_values_failing));
    if (fs[0]) entries.push(fs[0]);
  }
  const participating = spec.documents.filter((d) => present(snap, d));
  if (entries.length < 2) {
    return participating.map((d) => ({ ruleId: rule.id, subjectKey: d, status: 'skipped' as const, reason: 'fewer than two documents carry this field' }));
  }

  const confident = (e: SnapshotField) => e.confidence >= minConf;
  const { center, tie } = pickCenter(entries, (a, b) => agreeFn(a, b).equal, spec.priority, confident);
  const agreeing = entries.filter((e) => agreeFn(center, e).equal);
  const bestRef = agreeing.filter(confident).sort((a, b) => b.confidence - a.confidence)[0];

  const out: Outcome[] = [];
  for (const dt of participating) {
    const e = entries.find((x) => x.docType === dt);
    if (!e) {
      out.push({ ruleId: rule.id, subjectKey: dt, status: 'skipped', reason: 'field absent on this document' });
      continue;
    }
    const verdict = agreeFn(center, e);
    if (verdict.equal) {
      out.push({ ruleId: rule.id, subjectKey: dt, status: 'satisfied' });
      continue;
    }
    const fingerprint = findingFingerprint({
      ruleId: rule.id, fieldPaths: [spec.field], subject: dt,
      values: [String(scalarKey(e.norm!)), String(scalarKey(center.norm!))],
    });
    const minConfidence = Math.min(e.confidence, bestRef?.confidence ?? 0, verdict.confidence);
    if (!bestRef || minConfidence < minConf) {
      out.push({
        ruleId: rule.id, subjectKey: dt, status: 'suppressed', fingerprint, minConfidence,
        reason: !bestRef ? 'no confident agreed value' : 'below confidence threshold',
        detail: { subject: display(e), agreed: display(center), note: verdict.note },
      });
      continue;
    }
    const label = fieldLabel(spec.field);
    const others = agreeing.map((a) => DOC_TYPE_LABEL[a.docType]).join(', ');
    const deviation = rule.normalise === 'numeric' && e.norm!.t === 'number' && center.norm!.t === 'number' && center.norm!.v !== 0
      ? ` (${(((e.norm!.v - center.norm!.v) / center.norm!.v) * 100).toFixed(1)}%${rule.tolerance ? `, tolerance ${describeTolerance(rule.tolerance)}` : ''})`
      : '';
    out.push({
      ruleId: rule.id, subjectKey: dt, status: 'finding',
      candidate: {
        ruleId: rule.id, ruleVersion: rule.version, severity: rule.severity, subjectKey: dt, fingerprint,
        fieldPath: spec.field, subjectDocumentId: e.documentId,
        title: tie
          ? `${label}: ${DOC_TYPE_LABEL[dt]} and ${DOC_TYPE_LABEL[center.docType]} disagree`
          : `${label} on the ${DOC_TYPE_LABEL[dt]} does not match`,
        detail: `${DOC_TYPE_LABEL[dt]} shows ${display(e)} against ${display(center)} on the ${others}${deviation}.`,
        ...ownership(rule, dt, snap),
        evidence: [evidenceOf(e, 'subject'), ...agreeing.map((a) => evidenceOf(a, a === center ? 'reference' : 'agreeing'))],
        minConfidence,
      },
    });
  }
  return out;
}

function describeTolerance(t: NonNullable<CompareRule['tolerance']>): string {
  return t.type === 'relative' ? `${+(t.value * 100).toFixed(3)}%` : `±${t.value}`;
}

// ───────────────────────── set_compare ─────────────────────────

function setKey(rule: SetCompareRule, f: SnapshotField): string {
  const n = f.norm!;
  const v = String(scalarKey(n));
  if (rule.normalise === 'hs_prefix') return v.replace(/\D/g, '').slice(0, 6);
  if (rule.normalise === 'commercial' && n.t === 'text') return n.commercial;
  return v.toUpperCase().replace(/[\s.\-/]/g, '');
}

function evalSetCompare(rule: SetCompareRule, snap: Snapshot): Outcome[] {
  const minConf = rule.confidence.min_field_confidence;
  type Entry = { docType: DocType; fields: SnapshotField[]; key: string; values: string[]; conf: number };
  const entries: Entry[] = [];
  const participating = rule.compare.documents.filter((d) => present(snap, d));
  for (const dt of participating) {
    const fs = fieldsFor(snap, dt, rule.compare.field).filter((f) => !excluded(f, rule.exclude_values_failing));
    if (fs.length === 0) continue;
    const values = [...new Set(fs.map((f) => setKey(rule, f)))].sort();
    entries.push({ docType: dt, fields: fs, key: values.join('|'), values, conf: Math.min(...fs.map((f) => f.confidence)) });
  }
  if (entries.length < 2) {
    return participating.map((d) => ({ ruleId: rule.id, subjectKey: d, status: 'skipped' as const, reason: 'fewer than two documents carry this field' }));
  }
  const confident = (e: Entry) => e.conf >= minConf;
  const { center, tie } = pickCenter(entries, (a, b) => a.key === b.key, rule.compare.reference_priority, confident);
  const agreeing = entries.filter((e) => e.key === center.key);
  const bestRef = agreeing.filter(confident).sort((a, b) => b.conf - a.conf)[0];
  const label = fieldLabel(rule.compare.field);

  return participating.map((dt): Outcome => {
    const e = entries.find((x) => x.docType === dt);
    if (!e) return { ruleId: rule.id, subjectKey: dt, status: 'skipped', reason: 'field absent on this document' };
    if (e.key === center.key) return { ruleId: rule.id, subjectKey: dt, status: 'satisfied' };
    const fingerprint = findingFingerprint({ ruleId: rule.id, fieldPaths: [rule.compare.field], subject: dt, values: [e.key, center.key] });
    const minConfidence = Math.min(e.conf, bestRef?.conf ?? 0);
    if (!bestRef || minConfidence < minConf) {
      return { ruleId: rule.id, subjectKey: dt, status: 'suppressed', fingerprint, minConfidence, reason: !bestRef ? 'no confident agreed value' : 'below confidence threshold', detail: { subject: e.values, agreed: center.values } };
    }
    const shown = (x: Entry) => [...new Set(x.fields.map((f) => f.raw))].join(', ');
    return {
      ruleId: rule.id, subjectKey: dt, status: 'finding',
      candidate: {
        ruleId: rule.id, ruleVersion: rule.version, severity: rule.severity, subjectKey: dt, fingerprint,
        fieldPath: rule.compare.field, subjectDocumentId: e.fields[0]!.documentId,
        title: tie ? `${label}: ${DOC_TYPE_LABEL[dt]} and ${DOC_TYPE_LABEL[center.docType]} disagree` : `${label} on the ${DOC_TYPE_LABEL[dt]} does not match`,
        detail: `${DOC_TYPE_LABEL[dt]} shows ${shown(e)} against ${shown(center)} on the ${agreeing.map((a) => DOC_TYPE_LABEL[a.docType]).join(', ')}.`,
        ...ownership(rule, dt, snap),
        evidence: [
          ...e.fields.map((f) => evidenceOf(f, 'subject')),
          ...agreeing.flatMap((a) => a.fields.slice(0, 1).map((f) => evidenceOf(f, a === center ? 'reference' : 'agreeing'))),
        ],
        minConfidence,
      },
    };
  });
}

// ───────────────────────── format ─────────────────────────

/**
 * Format rules (R7 container check digit, R9 HS format). One root cause, one finding: a bad value carried on several
 * documents is one finding per field slot (e.g. the first container), not one per document. It sits on the first
 * document in the rule's issuing order that carries it (that document's issuer owns it), its evidence lists every
 * document with the bad value, and it resolves when the slot verifies on every document that carries it (D-05).
 * Low-confidence values are still suppressed per document (C4).
 */
function evalFormat(rule: FormatRule, snap: Snapshot): Outcome[] {
  const minConf = rule.confidence.min_field_confidence;
  const out: Outcome[] = [];
  const slots = new Map<string, Array<{ dt: DocType; f: SnapshotField; status: string }>>();
  for (const dt of rule.documents) {
    if (!present(snap, dt)) continue;
    for (const f of fieldsFor(snap, dt, rule.field)) {
      const subjectKey = `${dt}:${f.path}`;
      const status = f.verifications[rule.verifier];
      if (status === undefined || status === 'cannot_verify') {
        out.push({ ruleId: rule.id, subjectKey, status: 'skipped', reason: `verifier ${rule.verifier}: ${status ?? 'not run'}` });
        continue;
      }
      if (status === 'verified') {
        out.push({ ruleId: rule.id, subjectKey, status: 'satisfied' });
      } else if (f.confidence < minConf) {
        const fingerprint = findingFingerprint({ ruleId: rule.id, fieldPaths: [rule.field], subject: dt, values: [String(scalarKey(f.norm!))] });
        out.push({ ruleId: rule.id, subjectKey, status: 'suppressed', fingerprint, minConfidence: f.confidence, reason: 'below confidence threshold', detail: { value: f.raw } });
        continue;
      }
      (slots.get(f.path) ?? slots.set(f.path, []).get(f.path)!).push({ dt, f, status });
    }
  }
  for (const [slot, entries] of slots) {
    const subjectKey = `slot:${slot}`;
    const failing = entries.filter((e) => e.status !== 'verified');
    if (!failing.length) {
      out.push({ ruleId: rule.id, subjectKey, status: 'satisfied' });
      continue;
    }
    const origin = failing[0]!; // rule.documents is in issuing order
    const values = [...new Set(failing.map((e) => String(scalarKey(e.f.norm!))))].sort();
    const fingerprint = findingFingerprint({ ruleId: rule.id, fieldPaths: [rule.field], subject: subjectKey, values });
    const detail = origin.f.verificationDetail[rule.verifier] ?? 'failed validation';
    const docs = [...new Set(failing.map((e) => DOC_TYPE_LABEL[e.dt]))];
    const where = docs.length === 1 ? `the ${docs[0]}` : docs.length === 2 ? `the ${docs[0]} and the ${docs[1]}` : `${docs.length} documents (${docs.slice(0, 2).join(', ')} and ${docs.length - 2} more)`;
    const words = rule.verifier === 'hs_format' ? hsFormatWords(origin.f, DOC_TYPE_LABEL[origin.dt], detail) : {
      // A document can list several containers: name the one at fault, or two findings read as one repeated.
      title: rule.verifier === 'iso6346' ? `Container ${display(origin.f)} is invalid on ${where}` : `${fieldLabel(origin.f.path)} ${display(origin.f)} is invalid on ${where}`,
      detail: `${display(origin.f)}: ${detail}. It appears on ${where}.`,
    };
    out.push({
      ruleId: rule.id, subjectKey, status: 'finding',
      candidate: {
        ruleId: rule.id, ruleVersion: rule.version, severity: rule.severity, subjectKey, fingerprint,
        fieldPath: origin.f.path, subjectDocumentId: origin.f.documentId,
        ...words,
        ...ownership(rule, origin.dt, snap),
        evidence: failing.map((e, i) => evidenceOf(e.f, i === 0 ? 'subject' : 'reference')),
        minConfidence: Math.min(...failing.map((e) => e.f.confidence)),
      },
    });
  }
  return out;
}

// ───────────────────────── presence ─────────────────────────

function evalPresence(rule: PresenceRule, snap: Snapshot): Outcome[] {
  if (snap.requirements === null) return [{ ruleId: rule.id, subjectKey: '*', status: 'skipped', reason: 'requirements could not be resolved' }];
  return snap.requirements.map((req): Outcome => {
    if (req.satisfiedBy.some((d) => present(snap, d))) return { ruleId: rule.id, subjectKey: req.key, status: 'satisfied' };
    const due = rule.due[req.key];
    if (!due) return { ruleId: rule.id, subjectKey: req.key, status: 'skipped', reason: 'no due milestone configured for this requirement' };
    const anchor = snap.deadlines[due.anchor];
    if (!anchor) return { ruleId: rule.id, subjectKey: req.key, status: 'skipped', reason: `${KIND_LABEL[due.anchor]} not yet known` };
    const raiseFrom = anchor.dueAt.getTime() - due.lead_hours * 3600_000;
    if (snap.now.getTime() < raiseFrom) return { ruleId: rule.id, subjectKey: req.key, status: 'skipped', reason: 'not yet due' };
    const fingerprint = findingFingerprint({ ruleId: rule.id, fieldPaths: ['document'], subject: req.key, values: [] });
    const own = ownership({ ...rule, deadline: { anchor: due.anchor, lead_hours: 0 } }, req.satisfiedBy[0] ?? null, snap);
    return {
      ruleId: rule.id, subjectKey: req.key, status: 'finding',
      candidate: {
        ruleId: rule.id, ruleVersion: rule.version, severity: rule.severity, subjectKey: req.key, fingerprint,
        fieldPath: 'document', subjectDocumentId: null,
        title: `${req.label} not received`,
        detail: `${req.label} is required (${req.basis}) and has not been received; due by the ${KIND_LABEL[due.anchor]}.`,
        ...own,
        evidence: [],
        minConfidence: 1,
      },
    };
  });
}
