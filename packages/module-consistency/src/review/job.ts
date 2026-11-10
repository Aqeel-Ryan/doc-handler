import { createHash } from 'node:crypto';
import { withTenant, type Tx } from '@marsa/db';
import { audit, DOC_ISSUER, DOC_TYPE_LABEL, findingFingerprint, labelOfPath, type DocType } from '@marsa/kernel';
import type { Deps } from '../deps.ts';
import { setFindingState } from '../findings/state.ts';
import { correctionMessage, type ProblemFacts } from '../findings/correction.ts';
import { findingFacts, shipmentRefs } from '../findings/correction-data.ts';

/**
 * The review as a job: confirm values, decide on problems, send ONE request per responsible party, summary.
 * This file is the server side of steps 2 and 3. Sending itself is the existing flow (compose, one confirmation, Send): MARSA never sends by itself.
 */
export class JobError extends Error {}

export const WRONG_RULE = 'MANUAL.wrong_on_document';
const docLabel = (t: string | null) => (t ? DOC_TYPE_LABEL[t as DocType] ?? t : 'document');

/** "Wrong on document": the value was read correctly, the document itself is wrong, and its issuer must fix it. Becomes a problem on the document. */
export async function markWrongOnDocument(tx: Tx, documentId: string, path: string, actor: string): Promise<string> {
  const d = (await tx.query(`SELECT d.id, d.shipment_id, d.doc_type FROM document d WHERE d.id = $1`, [documentId])).rows[0];
  if (!d) throw new JobError('document not found');
  const f = (await tx.query(
    `SELECT f.id, f.value_raw, f.confidence, f.page, f.bbox FROM extracted_field f
     WHERE f.superseded_at IS NULL AND f.path = $2 AND f.document_version_id = (SELECT id FROM document_version WHERE document_id = $1 ORDER BY version_no DESC LIMIT 1)`, [documentId, path])).rows[0];
  if (!f) throw new JobError(`no value ${path} to mark`);
  const label = labelOfPath(path);
  const fingerprint = findingFingerprint({ ruleId: WRONG_RULE, fieldPaths: [path], values: [f.value_raw], subject: documentId });
  const title = `${label} on the ${docLabel(d.doc_type).toLowerCase()} is wrong`;
  const detail = `The ${docLabel(d.doc_type).toLowerCase()} says ${f.value_raw}. A person checked it and the document itself is wrong.`;
  const evidence = [{ role: 'subject', fieldId: f.id, documentId, docType: d.doc_type, path, raw: f.value_raw, confidence: f.confidence, page: f.page, bbox: f.bbox }];
  const ins = await tx.query<{ id: string }>(
    `INSERT INTO finding (tenant_id, shipment_id, rule_id, rule_version, fingerprint, severity, mode, field_path, subject_key, subject_document_id, title, detail, owner_party_role, owner_contact_role, evidence)
     VALUES (app_current_tenant(), $1, $2, '1', $3, 'blocking', 'live', $4, $5, $6, $7, $8, $9, 'docs', $10)
     ON CONFLICT (shipment_id, fingerprint) DO UPDATE SET state = CASE WHEN finding.state = 'resolved' THEN 'open' ELSE finding.state END, closed_at = CASE WHEN finding.state = 'resolved' THEN NULL ELSE finding.closed_at END
     RETURNING id`, [d.shipment_id, WRONG_RULE, fingerprint, path, `${path}:${documentId}`, documentId, title, detail, DOC_ISSUER[d.doc_type as DocType] ?? 'forwarder', JSON.stringify(evidence)]);
  await audit(tx, { actor, action: 'finding.opened', entity: 'finding', entityId: ins.rows[0]!.id, data: { rule: WRONG_RULE, subject: path, title, marked_by: actor } });
  return ins.rows[0]!.id;
}

export interface DocumentProblem {
  id: string; title: string; detail: string; severity: string; rule_id: string; owner_party_role: string; field_path: string;
  handling: 'ask' | 'internal' | null; handling_note: string | null;
}
/** Open problems on this document (it is the one that must change). */
export async function documentProblems(deps: Deps, tenantId: string, documentId: string): Promise<DocumentProblem[]> {
  return withTenant(deps.db, tenantId, async (tx) => (await tx.query(
    `SELECT id, title, detail, severity, rule_id, owner_party_role, field_path, handling, handling_note FROM finding
     WHERE subject_document_id = $1 AND state = 'open' AND mode = 'live'
     ORDER BY (severity = 'blocking') DESC, opened_at`, [documentId])).rows);
}

export type Handling = 'ask' | 'internal' | 'accept';
/** Step 2: ask for a correction, accept with a note, or "we will fix it". */
export async function setHandling(deps: Deps, tenantId: string, findingId: string, handling: Handling, note: string | null, actor: string) {
  if (handling === 'accept') {
    if (!note?.trim()) throw new JobError('Add a short note to accept this problem.');
    return setFindingState(deps, tenantId, findingId, 'accepted', actor, note.trim());
  }
  return withTenant(deps.db, tenantId, async (tx) => {
    const f = (await tx.query(`SELECT id FROM finding WHERE id = $1 AND state = 'open'`, [findingId])).rows[0];
    if (!f) throw new JobError('this problem is not open any more');
    await tx.query(`UPDATE finding SET handling = $2, handling_note = $3, handling_by = $4, handling_at = now() WHERE id = $1`, [findingId, handling, note?.trim() || null, actor]);
    await audit(tx, { actor, action: `finding.handling_${handling}`, entity: 'finding', entityId: findingId, data: { note: note?.trim() || null } });
    return { id: findingId, handling };
  });
}

// ── shipment contacts ──
export interface ShipmentContact { party_role: string; name: string | null; email: string }
export async function shipmentContacts(deps: Deps, tenantId: string, shipmentId: string): Promise<ShipmentContact[]> {
  return withTenant(deps.db, tenantId, async (tx) => (await tx.query(`SELECT party_role, name, email FROM shipment_contact WHERE shipment_id = $1 ORDER BY party_role`, [shipmentId])).rows);
}
export async function saveShipmentContact(deps: Deps, tenantId: string, shipmentId: string, role: string, c: { name?: string | null; email: string }, actor: string) {
  const email = c.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+$/.test(email)) throw new JobError('That does not look like an email address.');
  return withTenant(deps.db, tenantId, async (tx) => {
    await tx.query(
      `INSERT INTO shipment_contact (tenant_id, shipment_id, party_role, name, email, updated_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5)
       ON CONFLICT (shipment_id, party_role) DO UPDATE SET name = EXCLUDED.name, email = EXCLUDED.email, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [shipmentId, role, c.name?.trim() || null, email, actor]);
    await audit(tx, { actor, action: 'shipment.contact_saved', entity: 'shipment', entityId: shipmentId, data: { role, email } });
    return { party_role: role, name: c.name?.trim() || null, email };
  });
}

// ── step 3: one request per responsible party ──
export interface RequestDraft {
  party_role: string; party_name: string | null; finding_ids: string[]; problems: Array<{ id: string; title: string; detail: string }>;
  to: string | null; to_name: string | null;
  /** People MARSA already knows for this role elsewhere (other shipments), to pick from when the shipment has none. */
  suggestions: Array<{ name: string | null; email: string }>;
  subject: string; body: string;
}

/**
 * The drafts for every problem on this document marked "ask for a correction": ONE per responsible party, listing all of them.
 * The text follows the correction-request rules (findings/correction.ts). senderName signs it; the company name when not given.
 */
export async function requestDrafts(deps: Deps, tenantId: string, documentId: string, senderName?: string | null): Promise<RequestDraft[]> {
  return withTenant(deps.db, tenantId, async (tx) => {
    const d = (await tx.query(`SELECT d.shipment_id, s.reference FROM document d JOIN shipment s ON s.id = d.shipment_id WHERE d.id = $1`, [documentId])).rows[0];
    if (!d) return [];
    const tenantName: string = (await tx.query(`SELECT name FROM tenant LIMIT 1`)).rows[0]?.name ?? '';
    const rows = (await tx.query(
      `SELECT id, title, detail, owner_party_role FROM finding WHERE shipment_id = $1 AND state = 'open' AND mode = 'live' AND handling = 'ask'
         AND (subject_document_id = $2) ORDER BY opened_at`, [d.shipment_id, documentId])).rows;
    const byRole = new Map<string, typeof rows>();
    for (const r of rows) (byRole.get(r.owner_party_role) ?? byRole.set(r.owner_party_role, []).get(r.owner_party_role)!).push(r);
    const refs = await shipmentRefs(tx, d.shipment_id);
    const out: RequestDraft[] = [];
    for (const [role, problems] of byRole) {
      const known = (await tx.query(`SELECT name, email FROM shipment_contact WHERE shipment_id = $1 AND party_role = $2`, [d.shipment_id, role])).rows[0];
      const partyName = (await tx.query(
        `SELECT f.value_raw FROM extracted_field f JOIN document_version v ON v.id = f.document_version_id JOIN document dd ON dd.id = v.document_id
         WHERE dd.shipment_id = $1 AND f.path = $2 AND f.superseded_at IS NULL ORDER BY f.confidence DESC LIMIT 1`, [d.shipment_id, `parties.${role}_name`])).rows[0]?.value_raw ?? null;
      const suggestions = known ? [] : (await tx.query(
        `SELECT DISTINCT ON (email) name, email FROM shipment_contact WHERE party_role = $1 ORDER BY email, updated_at DESC LIMIT 5`, [role])).rows;
      const text = await correctionFor(tx, { findings: problems, role, reference: d.reference, senderName: senderName || tenantName, refs, now: deps.now() });
      out.push({ party_role: role, party_name: partyName, finding_ids: problems.map((p) => p.id), problems: problems.map((p) => ({ id: p.id, title: p.title, detail: p.detail })),
        to: known?.email ?? null, to_name: known?.name ?? partyName, suggestions, ...text });
    }
    return out;
  });
}

/** One party's correction request for a set of findings: facts from the evidence, the earliest deadline code has. */
export async function correctionFor(tx: Tx, a: {
  findings: Array<{ id: string; title: string }>; role: string; reference: string; senderName: string;
  refs: { invoiceNo: string | null; bookingNo: string | null; blNo: string | null }; now: Date;
}): Promise<{ subject: string; body: string }> {
  const facts = await findingFacts(tx, a.findings.map((f) => f.id));
  const byId = new Map(facts.map((f) => [f.findingId, f]));
  const deadlines = facts.map((f) => f.deadline).filter((x): x is { at: Date; tz: string } => !!x).sort((x, y) => x.at.getTime() - y.at.getTime());
  return correctionMessage({
    recipientRole: a.role, reference: a.reference, senderName: a.senderName, refs: a.refs, now: a.now,
    deadline: deadlines.find((x) => x.at.getTime() > a.now.getTime()) ?? null,
    problems: a.findings.map((f) => byId.get(f.id)?.facts).filter((x): x is ProblemFacts => !!x),
    extra: a.findings.filter((f) => !byId.get(f.id)?.facts).map((f) => f.title),
  });
}

export const hashOf = (s: string) => createHash('sha256').update(s).digest('hex');
