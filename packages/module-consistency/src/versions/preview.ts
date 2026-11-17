import { withTenant, type Tx } from '@marsa/db';
import { DOC_ISSUER, type CompareRule, fieldLabel, fieldTypeOf, normaliseCommercial, normaliseValue, type DocType, type FieldType, type NormalisedValue, type Rule } from '@marsa/kernel';
import type { Deps } from '../deps.ts';
import { effectiveRules } from '../settings/settings.ts';
import { compareSpec, evaluate, type Candidate, type Outcome, type Snapshot, type SnapshotField } from '../reconcile/engine.ts';
import { loadSnapshot } from '../reconcile/run.ts';
import { evaluateV2, type PairingDecisions } from '../extract-v2/checks.ts';
import { pairingDecisions } from '../extract-v2/pairing.ts';
import { ReplacementError } from './replace.ts';

/**
 * What accepting a replacement would do, before anyone accepts it (CORR1). Read-only: nothing is stored, closed or queued.
 *   changes    every value that differs between the version in the slot and the incoming one (null ↔ value counts)
 *   sensitive  a party name, an address or bank details changed: such a correction is never accepted from the chat
 *   resolves   open problems the checks would close with the new values (a dry run of the rules, not a guess)
 *   stillOpen  open problems on this document the checks still find with the new values, one line each, no money amounts (rule 6)
 *   unchecked  open problems on this document the dry run cannot judge (a person's "wrong value" mark, a check that skipped):
 *              while any is left, nothing may claim that accepting closes the problem
 */
export interface ReplacementChange {
  path: string; label: string; before: string | null; after: string | null; unit: string | null;
  /**
   * With the new value, how many of the shipment's other current documents carry this field (carrying) and agree with it
   * (agreeing), judged by the field's own rule exactly as reconcile judges it. Null when no compare rule covers the field.
   */
  agreeing?: number | null; carrying?: number | null;
}
/**
 * One problem the new values do not fix. `value` and `agreed` are what this document and the other documents show (with
 * unit), null for money (rule 6) or when the check compares no single value; `others` counts the documents that agree.
 */
export interface StillOpen { findingId: string; line: string; fieldPath: string | null; value: string | null; agreed: string | null; others: number }
export interface ReplacementPreview {
  proposalId: string; shipmentId: string; docType: DocType; partyName: string | null;
  /** The document in the slot (replaced on Accept) and the incoming one (the corrected file, opened from the card). */
  targetDocumentId: string; incomingDocumentId: string;
  changes: ReplacementChange[];
  sensitive: boolean;
  resolves: string[];
  stillOpen: StillOpen[];
  unchecked: string[];
}

/** One read value of a version: a field row, or an other_details entry (path `other_details.<label>`). */
export interface VersionValue { path: string; raw: string | null; norm: NormalisedValue | null }
export interface OtherDetailValue { label: string; value: string | null }
export interface OpenFinding { id: string; ruleId: string; subjectKey: string; subjectDocumentId: string | null; fieldPath: string | null; title: string }

// ───────────────────────── sensitive values ─────────────────────────

const BANK = /(^|[._\s])(iban|swift|bic)([._\s]|$)|account|beneficiary|bank/i;
const ADDRESS = /address/i;
const SENSITIVE_PATHS = new Set(['parties.consignee_cr_no', 'routing.place_of_delivery', 'finance.iban']);
const SENSITIVE_LABEL = /address|deliver(y|ed)? to|(^|\s)(iban|swift|bic)(\s|$)|account|beneficiary|bank/i;

/** A party name, a party or delivery address, or bank details: a change here goes to the web, never to an Accept button. */
export function isSensitivePath(path: string): boolean {
  if (path.startsWith('other_details.')) return SENSITIVE_LABEL.test(path.slice('other_details.'.length));
  const base = path.replace(/\[\d+\]/g, '');
  return SENSITIVE_PATHS.has(base) || fieldTypeOf(path) === 'party_name' || ADDRESS.test(base) || BANK.test(base);
}

const isMoneyPath = (path: string) => fieldTypeOf(path) === 'money' || /amount|price|charge|total/i.test(path.replace(/^.*\./, ''));

// ───────────────────────── changed values ─────────────────────────

const UNIT: Partial<Record<string, string>> = { weight_kg: 'kg', volume_cbm: 'cbm' };
const DECIMALS: Partial<Record<string, number>> = { weight_kg: 2, volume_cbm: 3, integer: 0 };
const squash = (s: string | null | undefined) => (s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** A value as a person reads it: weights and volumes as numbers with their unit; everything else as printed. */
export function displayValue(path: string, raw: string | null, norm: NormalisedValue | null): { text: string | null; unit: string | null } {
  const type = fieldTypeOf(path) ?? '';
  const dp = DECIMALS[type];
  if (!norm && raw && dp !== undefined) {
    const parsed = normaliseValue(type as FieldType, raw, { dateOrder: 'DMY' });
    if (parsed.ok) norm = parsed.value;
  }
  if (norm?.t === 'number' && dp !== undefined) {
    return { text: norm.v.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp }), unit: UNIT[type] ?? null };
  }
  const text = raw?.replace(/\s+/g, ' ').trim() || null;
  return { text, unit: null };
}

/** The comparison key of one value: equal keys are the same value, however it was printed. */
function valueKey(raw: string | null, norm: NormalisedValue | null): string | null {
  if (norm) {
    switch (norm.t) {
      case 'number': return `n:${norm.v}`;
      case 'text': return `t:${norm.commercial || squash(norm.v)}`;
      case 'datetime': return `d:${norm.v.date}T${norm.v.time ?? ''}`;
      default: return `${norm.t}:${squash(norm.v)}`;
    }
  }
  const s = squash(raw);
  return s ? `r:${s}` : null;
}

interface Slot { key: string | null; text: string | null; unit: string | null }

/** Scalars by path; a list (`cargo.containers[0].number`…) as one slot per list, compared as a set of its items. */
function slots(values: VersionValue[]): Map<string, Slot> {
  const out = new Map<string, Slot>();
  const lists = new Map<string, Map<string, VersionValue[]>>();
  for (const v of values) {
    const m = v.path.match(/^([^[]+)\[(\d+)\](.*)$/);
    if (!m) {
      const d = displayValue(v.path, v.raw, v.norm);
      out.set(v.path, { key: valueKey(v.raw, v.norm), text: d.text, unit: d.unit });
      continue;
    }
    const items = lists.get(m[1]!) ?? lists.set(m[1]!, new Map()).get(m[1]!)!;
    (items.get(m[2]!) ?? items.set(m[2]!, []).get(m[2]!)!).push(v);
  }
  for (const [base, items] of lists) {
    const rows = [...items.values()].map((parts) => {
      const sorted = [...parts].sort((a, b) => a.path.localeCompare(b.path));
      return {
        key: sorted.map((p) => valueKey(p.raw, p.norm) ?? '').join('|'),
        text: sorted.map((p) => displayValue(p.path, p.raw, p.norm).text).filter(Boolean).join(' / '),
      };
    }).filter((r) => r.key.replace(/\|/g, ''));
    if (!rows.length) continue;
    rows.sort((a, b) => a.key.localeCompare(b.key));
    out.set(base, { key: rows.map((r) => r.key).join('\u0000'), text: rows.map((r) => r.text).join(', '), unit: null });
  }
  return out;
}

const labelKey = (l: string) => l.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * The values that differ between the version in the slot and the incoming one, in catalogue order of the old version.
 * A value appearing or disappearing counts. Of the other details (display-only facts), only sensitive ones are compared:
 * a changed bank account or delivery address must be seen even when no catalogue field holds it.
 */
export function diffVersions(
  before: VersionValue[], after: VersionValue[],
  otherBefore: OtherDetailValue[] = [], otherAfter: OtherDetailValue[] = [],
): ReplacementChange[] {
  const a = slots(before), b = slots(after);
  const changes: ReplacementChange[] = [];
  for (const path of new Set([...a.keys(), ...b.keys()])) {
    const x = a.get(path), y = b.get(path);
    if ((x?.key ?? null) === (y?.key ?? null)) continue;
    changes.push({ path, label: fieldLabel(path), before: x?.text ?? null, after: y?.text ?? null, unit: y?.unit ?? x?.unit ?? null });
  }
  const od = (list: OtherDetailValue[]) => new Map(list.filter((d) => SENSITIVE_LABEL.test(d.label)).map((d) => [labelKey(d.label), d]));
  const oa = od(otherBefore), ob = od(otherAfter);
  for (const k of new Set([...oa.keys(), ...ob.keys()])) {
    const x = oa.get(k), y = ob.get(k);
    if (squash(x?.value) === squash(y?.value)) continue;
    const label = (y ?? x)!.label;
    changes.push({ path: `other_details.${label}`, label, before: x?.value?.trim() || null, after: y?.value?.trim() || null, unit: null });
  }
  return changes;
}

export const isSensitiveChange = (changes: ReplacementChange[]) => changes.some((c) => isSensitivePath(c.path));

// ───────────────────────── dry run ─────────────────────────

export interface DryRunInput {
  snapshot: Snapshot;
  rules: Rule[];
  docType: DocType;
  /** The slot the new values move into (the replaced document): findings on it are this correction's business. */
  targetDocumentId: string;
  /** The incoming version's fields; their documentId and docType are rewritten to the slot's. */
  newFields: SnapshotField[];
  openFindings: OpenFinding[];
  /** The extraction v2 checks, when the company runs them (reconcile does the same): pairing answers and the weight tolerance. */
  v2?: { decisions: PairingDecisions; tolerance?: number } | null;
}

export interface DryRunResult { resolves: string[]; stillOpen: StillOpen[]; unchecked: string[] }

/** Runs the checks on the shipment as it would be after the replacement. Pure: the same engine and v2 checks reconcile uses. */
export function dryRunReplacement(input: DryRunInput): DryRunResult {
  const { docType, targetDocumentId } = input;
  const after = afterReplacement(input.snapshot, docType, targetDocumentId, input.newFields);
  const fields = after.fields;
  const outcomes: Outcome[] = evaluate(input.rules, after);
  if (input.v2) outcomes.push(...evaluateV2(after, input.v2.decisions, input.v2.tolerance).outcomes);
  const byField = new Map(fields.map((f) => [f.id, f]));
  const outcome = new Map(outcomes.map((o) => [`${o.ruleId}\u0000${o.subjectKey}`, o]));

  const resolves: string[] = [];
  const stillOpen: StillOpen[] = [];
  const unchecked: string[] = [];
  for (const f of input.openFindings) {
    const o = outcome.get(`${f.ruleId}\u0000${f.subjectKey}`);
    if (o?.status === 'satisfied') { resolves.push(f.id); continue; }
    const mine = f.subjectDocumentId === targetDocumentId || f.subjectKey === docType || f.subjectKey.startsWith(`${docType}:`);
    if (!mine) continue;
    if (o?.status === 'finding') stillOpen.push({ findingId: f.id, ...stillFacts(o.candidate, byField) });
    else unchecked.push(f.id); // no check judged it with the new values: reconcile would leave it open
  }
  return { resolves, stillOpen, unchecked };
}

/** The shipment as it would be after the replacement: the slot holds the new version's values. Pure. */
export function afterReplacement(s: Snapshot, docType: DocType, targetDocumentId: string, newFields: SnapshotField[]): Snapshot {
  const fields = [
    ...s.fields.filter((f) => f.docType !== docType),
    ...newFields.map((f) => ({ ...f, documentId: targetDocumentId, docType })),
  ];
  const documents = [...s.documents.filter((d) => d.docType !== docType), { id: targetDocumentId, docType, versionId: `preview:${targetDocumentId}` }];
  return { ...s, documents, fields };
}

const COMPARE_TYPES = new Set(['field_compare', 'tolerance_band', 'strict_text']);

/**
 * For one changed field: the other current documents that carry it, and how many agree with the slot's new value. Each
 * other document is judged against the slot alone, by the field's own rule through the engine (same tolerance, same
 * text profile, same confidence floor as reconcile), so a count is never a looser claim than the checks make. Pure.
 */
export function agreementCount(after: Snapshot, rules: Rule[], docType: DocType, slotId: string, path: string): { agreeing: number; carrying: number } | null {
  const rule = rules.find((r) => COMPARE_TYPES.has(r.type) && r.enabled && compareSpec(r as CompareRule).field === path && compareSpec(r as CompareRule).documents.includes(docType)) as CompareRule | undefined;
  if (!rule) return null;
  const spec = compareSpec(rule);
  const carries = (id: string) => after.fields.filter((f) => f.documentId === id && f.path === path && f.norm !== null);
  const slot = after.documents.find((d) => d.id === slotId);
  if (!slot || !carries(slotId).length) return null;
  const others = after.documents.filter((d) => d.id !== slotId && spec.documents.includes(d.docType) && carries(d.id).length);
  let agreeing = 0;
  for (const d of others) {
    const pair: Snapshot = { ...after, documents: [slot, d], fields: [...carries(slotId), ...carries(d.id)], disabledRules: new Set() };
    // Agreeing means neither side is flagged: with two documents a tie can make either one the odd one out.
    const outcomes = evaluate([rule], pair);
    if (outcomes.length === 2 && outcomes.every((x) => x.status === 'satisfied')) agreeing++;
  }
  return { agreeing, carrying: others.length };
}

/** "still 27,240.00 kg against 27,800.00 kg"; for money, the field and the documents only (rule 6). */
export function stillLine(c: Pick<Candidate, 'fieldPath' | 'evidence' | 'title'>, byField: Map<string, SnapshotField>): string {
  return stillFacts(c, byField).line;
}

function stillFacts(c: Pick<Candidate, 'fieldPath' | 'evidence' | 'title'>, byField: Map<string, SnapshotField>): Omit<StillOpen, 'findingId'> {
  const subject = c.evidence.find((e) => e.role === 'subject');
  const reference = c.evidence.find((e) => e.role === 'reference');
  const others = c.evidence.filter((e) => e.role !== 'subject').length;
  const noun = lowerLabel(c.fieldPath);
  const base = { fieldPath: c.fieldPath, value: null, agreed: null, others };
  if (isMoneyPath(c.fieldPath)) return { ...base, line: `${noun} still differs from the other ${others === 1 ? 'document' : `${others} documents`}` };
  if (!subject || !reference) return { ...base, line: `still open: ${c.title}` };
  const show = (e: typeof subject) => {
    const d = displayValue(e.path, e.raw, byField.get(e.fieldId)?.norm ?? null);
    return d.text === null ? 'nothing' : d.unit ? `${d.text} ${d.unit}` : d.text;
  };
  const value = show(subject), agreed = show(reference);
  return { ...base, value, agreed, line: `still ${value} against ${agreed}` };
}

function lowerLabel(path: string): string {
  const l = fieldLabel(path);
  return /^[A-Z]{2}|^[A-Z]\//.test(l) ? l : l.replace(/^./, (ch) => ch.toLowerCase());
}

// ───────────────────────── the sender's company ─────────────────────────

/** Where the documents print each party's company name; a role without one gets no name on the card. */
const PARTY_NAME_PATH: Partial<Record<string, string>> = { shipper: 'parties.shipper_name', consignee: 'parties.consignee_name' };
/** Which document's spelling wins a tie: the transport documents first. */
const NAME_PRIORITY: DocType[] = ['final_bill_of_lading', 'draft_bill_of_lading', 'shipping_instruction', 'booking_confirmation', 'commercial_invoice'];
const NAME_MIN_CONFIDENCE = 0.95;

/**
 * The company that issues this kind of document, as the shipment's other documents print it: the name most of them
 * agree on (W.L.L = WLL), confident readings only, ties going to the B/L, then the SI, booking and invoice. `exclude`
 * holds the incoming correction: a corrected document never names its own sender (a changed name is the fraud case,
 * and it already shows as a sensitive change). A confirmed alias gives the canonical company name. Null when no
 * document prints it: never a person's or a mailbox's name.
 */
export function resolvePartyName(fields: SnapshotField[], role: string, exclude: string[], canonical: (printed: string) => string | null = () => null): string | null {
  const path = PARTY_NAME_PATH[role];
  if (!path) return null;
  const rank = (t: DocType) => { const i = NAME_PRIORITY.indexOf(t); return i === -1 ? NAME_PRIORITY.length : i; };
  const groups = new Map<string, SnapshotField[]>();
  for (const f of fields) {
    if (f.path !== path || !f.raw?.trim() || exclude.includes(f.documentId) || f.confidence < NAME_MIN_CONFIDENCE) continue;
    const key = normaliseCommercial(f.raw);
    if (key) (groups.get(key) ?? groups.set(key, []).get(key)!).push(f);
  }
  const best = [...groups.values()]
    .map((g) => ({ g, docs: new Set(g.map((f) => f.documentId)).size, top: Math.min(...g.map((f) => rank(f.docType))) }))
    .sort((a, b) => b.docs - a.docs || a.top - b.top)[0];
  if (!best) return null;
  const printed = [...best.g].sort((a, b) => rank(a.docType) - rank(b.docType))[0]!.raw!.replace(/\s+/g, ' ').trim();
  return canonical(printed)?.trim() || printed;
}

/**
 * resolvePartyName on a shipment, inside the caller's transaction: the printed name of the party with this role on the
 * shipment's current documents (the newest of each type, read; an unanswered correction does not count, as in reconcile),
 * and a confirmed alias's canonical company. The one rule every chat text uses to name a party (CORR2, CORR4).
 */
export async function shipmentPartyName(tx: Tx, shipmentId: string, role: string, exclude: string[] = []): Promise<string | null> {
  const path = PARTY_NAME_PATH[role];
  if (!path) return null;
  const rows = (await tx.query<{ id: string; document_id: string; doc_type: DocType; value_raw: string | null; confidence: number }>(
    `WITH docs AS (
       SELECT DISTINCT ON (d.doc_type) d.id, d.doc_type, v.id AS version_id
       FROM document d
       JOIN LATERAL (SELECT id, created_at FROM document_version WHERE document_id = d.id ORDER BY version_no DESC LIMIT 1) v ON true
       WHERE d.shipment_id = $1 AND d.doc_type IS NOT NULL AND d.status IN ('applied', 'review')
         AND NOT EXISTS (SELECT 1 FROM replacement_proposal p WHERE p.incoming_document_id = d.id AND p.state = 'proposed')
       ORDER BY d.doc_type, v.created_at DESC)
     SELECT f.id, docs.id AS document_id, docs.doc_type, f.value_raw, f.confidence
     FROM docs JOIN extracted_field f ON f.document_version_id = docs.version_id AND f.superseded_at IS NULL AND f.path = $2`,
    [shipmentId, path])).rows;
  const fields = rows.map((r) => ({
    id: r.id, documentId: r.document_id, docType: r.doc_type, path, raw: r.value_raw, norm: null, confidence: Number(r.confidence),
    page: null, bbox: null, verifications: {}, verificationDetail: {},
  })) as SnapshotField[];
  const canonical = new Map<string, string>();
  for (const printed of new Set(fields.filter((f) => f.raw && !exclude.includes(f.documentId)).map((f) => f.raw!))) {
    const parties = (await tx.query<{ name: string }>(
      `SELECT DISTINCT p.id, p.name FROM entity_alias a JOIN party p ON p.id = a.party_id WHERE a.normalised = $1 AND a.confirmed_at IS NOT NULL`,
      [normaliseCommercial(printed)])).rows;
    if (parties.length === 1) canonical.set(printed, parties[0]!.name);
  }
  return resolvePartyName(fields, role, exclude, (printed) => canonical.get(printed) ?? null);
}

// ───────────────────────── the read ─────────────────────────

async function versionFields(tx: Tx, documentId: string): Promise<{ versionId: string | null; fields: SnapshotField[]; other: OtherDetailValue[]; docType: DocType }> {
  const v = (await tx.query<{ id: string; other_details: unknown; doc_type: DocType }>(
    `SELECT v.id, v.other_details, d.doc_type FROM document d
     LEFT JOIN LATERAL (SELECT id, other_details FROM document_version WHERE document_id = d.id ORDER BY version_no DESC LIMIT 1) v ON true
     WHERE d.id = $1`, [documentId])).rows[0];
  if (!v?.id) return { versionId: null, fields: [], other: [], docType: v?.doc_type as DocType };
  const rows = (await tx.query(
    `SELECT f.id, f.path, f.value_raw, f.value_norm, f.confidence, f.page, f.bbox,
            COALESCE(json_object_agg(vr.verifier_id, json_build_object('s', vr.status, 'd', vr.detail))
                     FILTER (WHERE vr.verifier_id IS NOT NULL), '{}') AS ver
     FROM extracted_field f LEFT JOIN verification_result vr ON vr.extracted_field_id = f.id
     WHERE f.document_version_id = $1 AND f.superseded_at IS NULL
     GROUP BY f.id`, [v.id])).rows;
  const fields: SnapshotField[] = rows.map((f) => {
    const ver = f.ver as Record<string, { s: SnapshotField['verifications'][string]; d: string | null }>;
    return {
      id: f.id, documentId, docType: v.doc_type, path: f.path, raw: f.value_raw, norm: f.value_norm, confidence: f.confidence,
      page: f.page, bbox: f.bbox,
      verifications: Object.fromEntries(Object.entries(ver).map(([k, x]) => [k, x.s])),
      verificationDetail: Object.fromEntries(Object.entries(ver).map(([k, x]) => [k, x.d ?? undefined])),
    };
  });
  const other = Array.isArray(v.other_details)
    ? (v.other_details as Array<{ label?: unknown; value?: unknown }>).filter((d) => typeof d?.label === 'string')
      .map((d) => ({ label: d.label as string, value: typeof d.value === 'string' ? d.value : null }))
    : [];
  return { versionId: v.id, fields, other, docType: v.doc_type };
}

/** What the preview needs besides the transaction: the rule files and the clock (Deps has both). */
export interface PreviewContext { rules: Rule[]; now: () => Date }

/** The preview of one unanswered replacement proposal. Throws ReplacementError when there is nothing to preview. */
export async function previewReplacement(deps: Deps, tenantId: string, proposalId: string): Promise<ReplacementPreview> {
  return withTenant(deps.db, tenantId, (tx) => previewReplacementTx(tx, deps, tenantId, proposalId));
}

/** The same, inside the caller's transaction (the agent raises cards in one). */
export async function previewReplacementTx(tx: Tx, ctx: PreviewContext, tenantId: string, proposalId: string): Promise<ReplacementPreview> {
  const p = (await tx.query(`SELECT * FROM replacement_proposal WHERE id = $1`, [proposalId])).rows[0];
  if (!p) throw new ReplacementError('no such proposal');
  if (p.state !== 'proposed') throw new ReplacementError('this was already answered');
  const ship = (await tx.query(`SELECT * FROM shipment WHERE id = $1`, [p.shipment_id])).rows[0];
  if (!ship) throw new ReplacementError('no such shipment');
  const old = await versionFields(tx, p.target_document_id);
  const inc = await versionFields(tx, p.incoming_document_id);
  if (!inc.versionId || !inc.fields.length) throw new ReplacementError('the new document has not been read yet');
  const docType = old.docType ?? inc.docType;

  const changes = diffVersions(
    old.fields.map((f) => ({ path: f.path, raw: f.raw, norm: f.norm })),
    inc.fields.map((f) => ({ path: f.path, raw: f.raw, norm: f.norm })),
    old.other, inc.other,
  );
  const openFindings: OpenFinding[] = (await tx.query(
    `SELECT id, rule_id, subject_key, subject_document_id, field_path, title FROM finding WHERE shipment_id = $1 AND state = 'open' ORDER BY opened_at, id`,
    [p.shipment_id])).rows.map((r) => ({
    id: r.id, ruleId: r.rule_id, subjectKey: r.subject_key, subjectDocumentId: r.subject_document_id, fieldPath: r.field_path, title: r.title,
  }));
  // loadSnapshot reads only the clock from Deps.
  const snapshot = await loadSnapshot(tx, { now: ctx.now } as Pick<Deps, 'now'> as Deps, tenantId, ship);
  const rules = await effectiveRules(tx, ctx.rules);
  let v2: DryRunInput['v2'] = null;
  if ((await tx.query(`SELECT extraction_v2 FROM company_setting`)).rows[0]?.extraction_v2) {
    // Replace drops the slot's pairing answers (the lines are new), so a replaced packing list starts with none.
    const packing = docType === 'packing_list' ? undefined : snapshot.documents.find((d) => d.docType === 'packing_list')?.id;
    const tol = rules.find((r) => r.id === 'R6.gross_weight');
    v2 = { decisions: await pairingDecisions(tx, packing), tolerance: tol && 'tolerance' in tol && tol.tolerance?.type === 'relative' ? tol.tolerance.value : undefined };
  }
  const { resolves, stillOpen, unchecked } = dryRunReplacement({
    snapshot, rules, docType, targetDocumentId: p.target_document_id, newFields: inc.fields, openFindings, v2,
  });
  // How many other documents the new values match (the Accept card says so only when it is exactly true).
  const after = afterReplacement(snapshot, docType, p.target_document_id, inc.fields);
  for (const ch of changes) {
    const n = agreementCount(after, rules, docType, p.target_document_id, ch.path);
    ch.agreeing = n?.agreeing ?? null;
    ch.carrying = n?.carrying ?? null;
  }
  // The sender's company, as the other documents print it (never the corrected file itself, never a contact's name).
  const role = DOC_ISSUER[docType];
  const partyName = role ? await shipmentPartyName(tx, p.shipment_id, role, [p.incoming_document_id as string]) : null;
  return {
    proposalId, shipmentId: p.shipment_id, docType, partyName, targetDocumentId: p.target_document_id, incomingDocumentId: p.incoming_document_id,
    changes, sensitive: isSensitiveChange(changes), resolves, stillOpen, unchecked,
  };
}
