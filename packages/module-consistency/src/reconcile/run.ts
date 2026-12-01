import { withTenant, type Tx } from '@marsa/db';
import { audit, dbEntitlements, DOC_TYPE_LABEL, normaliseCommercial, type AliasResolver, type DeadlineKind, type DocType, type Requirement, type RequirementContext } from '@marsa/kernel';
import { resolveRequirements } from '@marsa/module-requirements';
import type { Deps } from '../deps.ts';
import { effectiveRules } from '../settings/settings.ts';
import { evaluateV2 } from '../extract-v2/checks.ts';
import { evaluatePlausibility } from './plausibility.ts';
import { pairingDecisions, syncPairingTasks } from '../extract-v2/pairing.ts';
import { evaluate, type Candidate, type Outcome, type Snapshot, type SnapshotDocument, type SnapshotField } from './engine.ts';

export interface ReconcileSummary {
  opened: string[];
  reopened: string[];
  resolved: string[];
  unchanged: number;
  suppressed: number;
}

/**
 * reconcile(shipmentId) — SPEC §5.4 execution loop. One transaction: the snapshot read, the
 * delta against stored findings, and the cadence cancellation for resolved findings all commit
 * together or not at all. The shipment row is locked so concurrent reconciles serialise.
 */
export async function reconcileShipment(deps: Deps, tenantId: string, shipmentId: string): Promise<ReconcileSummary> {
  return withTenant(deps.db, tenantId, async (tx) => {
    const ship = (await tx.query(`SELECT * FROM shipment WHERE id = $1 FOR UPDATE`, [shipmentId])).rows[0];
    if (!ship) throw new Error(`shipment ${shipmentId} not found`);
    const snap = await loadSnapshot(tx, deps, tenantId, ship);
    const rules = await effectiveRules(tx, deps.rules);
    const outcomes = evaluate(rules, snap);
    // Extraction v2 (company switch, default off): checks that compare like with like, and questions for a person.
    if ((await tx.query(`SELECT extraction_v2 FROM company_setting`)).rows[0]?.extraction_v2) {
      const decisions = await pairingDecisions(tx, snap.documents.find((d) => d.docType === 'packing_list')?.id);
      const tol = rules.find((r) => r.id === 'R6.gross_weight');
      const v2 = evaluateV2(snap, decisions, tol && 'tolerance' in tol && tol.tolerance?.type === 'relative' ? tol.tolerance.value : undefined);
      outcomes.push(...v2.outcomes);
      await syncPairingTasks(tx, snap.documents.filter((d) => d.docType === 'packing_list').map((d) => d.id), v2.questions);
    }
    // Plausibility (every company): a count that no document disagrees with and that still cannot be right. A warning, never a block.
    const job = (await tx.query(`SELECT container_count, container_type FROM job WHERE shipment_id = $1 ORDER BY created_at LIMIT 1`, [shipmentId])).rows[0];
    const limits = (await tx.query(`SELECT pallet_limits FROM company_setting`)).rows[0]?.pallet_limits ?? null;
    outcomes.push(...evaluatePlausibility(snap, { containerCount: job?.container_count ?? null, containerType: job?.container_type ?? null, limits }));
    return applyDelta(tx, shipmentId, ship.is_retrospective, outcomes);
  });
}

export async function loadSnapshot(tx: Tx, deps: Deps, tenantId: string, ship: Record<string, any>): Promise<Snapshot> {
  // Newest document per type; only documents whose extraction has run (applied or in review). A document offered as the
  // replacement of another, and not yet answered, does not count: findings close only through the reconcile after a person
  // accepts it (D-05; DECISIONS, corrected documents). Once the proposal is decided it counts again.
  const docs = (await tx.query(
    `SELECT DISTINCT ON (d.doc_type) d.id, d.doc_type, v.id AS version_id
     FROM document d
     JOIN LATERAL (SELECT id, created_at FROM document_version WHERE document_id = d.id ORDER BY version_no DESC LIMIT 1) v ON true
     WHERE d.shipment_id = $1 AND d.doc_type IS NOT NULL AND d.status IN ('applied', 'review')
       AND NOT EXISTS (SELECT 1 FROM replacement_proposal p WHERE p.incoming_document_id = d.id AND p.state = 'proposed')
     ORDER BY d.doc_type, v.created_at DESC`, [ship.id])).rows;
  const documents: SnapshotDocument[] = docs.map((d) => ({ id: d.id, docType: d.doc_type, versionId: d.version_id }));
  const byVersion = new Map(docs.map((d) => [d.version_id, d]));

  const fieldRows = documents.length === 0 ? [] : (await tx.query(
    `SELECT f.id, f.document_version_id, f.path, f.value_raw, f.value_norm, f.confidence, f.page, f.bbox,
            COALESCE(json_object_agg(vr.verifier_id, json_build_object('s', vr.status, 'd', vr.detail))
                     FILTER (WHERE vr.verifier_id IS NOT NULL), '{}') AS ver
     FROM extracted_field f LEFT JOIN verification_result vr ON vr.extracted_field_id = f.id
     WHERE f.document_version_id = ANY($1) AND f.superseded_at IS NULL
     GROUP BY f.id`, [documents.map((d) => d.versionId)])).rows;
  const fields: SnapshotField[] = fieldRows.map((f) => {
    const d = byVersion.get(f.document_version_id)!;
    const ver = f.ver as Record<string, { s: SnapshotField['verifications'][string]; d: string | null }>;
    return {
      id: f.id, documentId: d.id, docType: d.doc_type as DocType, path: f.path, raw: f.value_raw, norm: f.value_norm,
      confidence: f.confidence, page: f.page, bbox: f.bbox,
      verifications: Object.fromEntries(Object.entries(ver).map(([k, v]) => [k, v.s])),
      verificationDetail: Object.fromEntries(Object.entries(ver).map(([k, v]) => [k, v.d ?? undefined])),
    };
  });

  const deadlines: Snapshot['deadlines'] = {};
  for (const r of (await tx.query(`SELECT kind, due_at, timezone FROM deadline WHERE shipment_id = $1`, [ship.id])).rows) {
    deadlines[r.kind as DeadlineKind] = { dueAt: r.due_at, timezone: r.timezone };
  }

  const disabledRules = new Set((await tx.query<{ rule_id: string }>(
    `SELECT rule_id FROM rule_tenant_state WHERE disabled`)).rows.map((r) => r.rule_id));

  return {
    shipmentId: ship.id, documents, fields, deadlines, disabledRules, now: deps.now(),
    requirements: await requirementsFor(tx, tenantId, ship),
    aliases: await aliasResolver(tx),
  };
}

/** Module 1 when licensed; otherwise the tenant's static lane checklist (SPEC §2 — both paths). */
export async function requirementsFor(tx: Tx, tenantId: string, ship: Record<string, any>): Promise<Requirement[] | null> {
  if (!ship.direction) return null;
  const ctx: RequirementContext = {
    tenantId, direction: ship.direction, mode: ship.mode, originCountry: ship.origin_country,
    destinationCountry: ship.destination_country, isFreeZone: ship.is_free_zone,
  };
  if (await dbEntitlements(tx).has('customs')) return resolveRequirements(tx, ctx);
  const r = await tx.query<{ doc_types: string[] }>(
    `SELECT doc_types FROM lane_checklist
     WHERE direction = $1 AND (origin_country IS NULL OR origin_country = $2)
       AND (destination_country IS NULL OR destination_country = $3) AND (mode IS NULL OR mode = $4)
     ORDER BY (origin_country IS NOT NULL)::int + (destination_country IS NOT NULL)::int + (mode IS NOT NULL)::int DESC
     LIMIT 1`, [ship.direction, ship.origin_country, ship.destination_country, ship.mode]);
  if (!r.rows[0]) return [];
  return r.rows[0].doc_types.map((t) => ({
    key: t, label: DOC_TYPE_LABEL[t as DocType] ?? t, satisfiedBy: [t as DocType],
    basis: 'tenant trade-lane checklist', source: 'lane_checklist' as const,
  }));
}

async function aliasResolver(tx: Tx): Promise<AliasResolver> {
  const rows = (await tx.query<{ normalised: string; party_id: string }>(
    `SELECT normalised, party_id FROM entity_alias WHERE confirmed_at IS NOT NULL`)).rows;
  const map = new Map<string, string[]>();
  for (const r of rows) (map.get(r.normalised) ?? map.set(r.normalised, []).get(r.normalised)!).push(r.party_id);
  return { partiesFor: (n) => map.get(normaliseCommercial(n)) ?? [] };
}

async function applyDelta(tx: Tx, shipmentId: string, retrospective: boolean, outcomes: Outcome[]): Promise<ReconcileSummary> {
  const summary: ReconcileSummary = { opened: [], reopened: [], resolved: [], unchanged: 0, suppressed: 0 };
  const existing = (await tx.query(`SELECT id, rule_id, subject_key, fingerprint, state, subject_document_id, opened_at FROM finding WHERE shipment_id = $1`, [shipmentId])).rows;
  const inPlace = new Set<string>();
  /** The version number of the subject document when a newer version arrived after the problem was opened (a replacement), else null. */
  const replacedSince = async (f: { subject_document_id: string | null; opened_at: Date }) => !f.subject_document_id ? null : (await tx.query(
    `SELECT version_no FROM document_version WHERE document_id = $1 AND version_no > 1 AND created_at > $2 ORDER BY version_no DESC LIMIT 1`, [f.subject_document_id, f.opened_at])).rows[0]?.version_no as number | null ?? null;
  const byFp = new Map(existing.map((f) => [f.fingerprint, f]));
  const outcomeBySubject = new Map(outcomes.map((o) => [`${o.ruleId}\u0000${o.subjectKey}`, o]));

  // 1. close open findings whose subject now evaluates as satisfied, or whose values changed
  for (const f of existing.filter((x) => x.state === 'open')) {
    const o = outcomeBySubject.get(`${f.rule_id}\u0000${f.subject_key}`);
    const satisfied = o?.status === 'satisfied';
    const superseded = o?.status === 'finding' && o.candidate.fingerprint !== f.fingerprint;
    if (!satisfied && !superseded) continue; // skipped / suppressed / rule disabled: leave it open
    const v = await replacedSince(f);
    if (superseded && v) {
      // The document was replaced and the problem is still there with a different value: it stays open (same problem, same thread), now showing the new value.
      const c = (o as Extract<Outcome, { status: 'finding' }>).candidate;
      await tx.query(
        `UPDATE finding SET fingerprint = $2, evidence = $3, detail = $4, title = $5, field_path = $6 WHERE id = $1`,
        [f.id, c.fingerprint, JSON.stringify(c.evidence), c.detail, c.title, c.fieldPath]);
      await audit(tx, { actor: 'system:reconcile', action: 'finding.updated_by_new_version', entity: 'finding', entityId: f.id, data: { version: v } });
      inPlace.add(c.fingerprint);
      summary.unchanged++;
      continue;
    }
    const note = satisfied ? (v ? `Resolved by v${v}` : 'documents now agree') : 'superseded: the values changed';
    await tx.query(
      `UPDATE finding SET state = 'resolved', closed_at = now(), state_changed_by = 'system:reconcile', state_note = $2 WHERE id = $1`,
      [f.id, note]);
    // Same transaction: no chase may fire for a finding that no longer exists (SPEC §5.4).
    await tx.query(`UPDATE scheduled_action SET state = 'cancelled' WHERE state = 'scheduled' AND payload->>'finding_id' = $1`, [f.id]);
    await audit(tx, { actor: 'system:reconcile', action: 'finding.resolved', entity: 'finding', entityId: f.id, data: { reason: satisfied ? 'satisfied' : 'superseded', ...(v ? { by_version: v } : {}) } });
    summary.resolved.push(f.id);
  }

  // 2. insert new candidates; reopen ones the system had closed; leave human verdicts alone
  for (const o of outcomes) {
    if (o.status === 'suppressed') {
      summary.suppressed++;
      await tx.query(
        `INSERT INTO suppressed_candidate (tenant_id, shipment_id, rule_id, fingerprint, reason, min_confidence, detail)
         VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6)
         ON CONFLICT (shipment_id, fingerprint) DO UPDATE SET last_seen_at = now(), min_confidence = EXCLUDED.min_confidence`,
        [shipmentId, o.ruleId, o.fingerprint, o.reason, o.minConfidence, JSON.stringify(o.detail)]);
      continue;
    }
    if (o.status !== 'finding') continue;
    const c = o.candidate;
    if (inPlace.has(c.fingerprint)) continue;
    const prior = byFp.get(c.fingerprint);
    if (!prior) {
      const id = await insertFinding(tx, shipmentId, retrospective, c);
      summary.opened.push(id);
    } else if (prior.state === 'resolved' && summary.resolved.includes(prior.id) === false) {
      await tx.query(`UPDATE finding SET state = 'open', closed_at = NULL, state_changed_by = 'system:reconcile', state_note = 'discrepancy returned' WHERE id = $1`, [prior.id]);
      await audit(tx, { actor: 'system:reconcile', action: 'finding.reopened', entity: 'finding', entityId: prior.id });
      summary.reopened.push(prior.id);
    } else {
      // Open and the same problem: keep its evidence current as documents arrive (the list of documents that agree,
      // every document carrying a bad value). No state change, no new notice; subject and owner stay as opened.
      if (prior.state === 'open') {
        const r = await tx.query(
          `UPDATE finding SET evidence = $2, title = $3, detail = $4
           WHERE id = $1 AND (evidence IS DISTINCT FROM $2::jsonb OR title IS DISTINCT FROM $3 OR detail IS DISTINCT FROM $4)`,
          [prior.id, JSON.stringify(c.evidence), c.title, c.detail]);
        if (r.rowCount) await audit(tx, { actor: 'system:reconcile', action: 'finding.evidence_refreshed', entity: 'finding', entityId: prior.id });
      }
      summary.unchanged++; // open: do not re-notify. accepted/waived/false_positive: a human decided.
    }
  }
  await audit(tx, { actor: 'system:reconcile', action: 'shipment.reconciled', entity: 'shipment', entityId: shipmentId, data: { ...summary } });
  return summary;
}

async function insertFinding(tx: Tx, shipmentId: string, retrospective: boolean, c: Candidate): Promise<string> {
  const r = await tx.query<{ id: string }>(
    `INSERT INTO finding (tenant_id, shipment_id, rule_id, rule_version, fingerprint, severity, mode, field_path, subject_key,
       subject_document_id, title, detail, owner_party_role, owner_contact_role, deadline_at, deadline_basis, cost_qar, evidence)
     VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
     RETURNING id`,
    [shipmentId, c.ruleId, c.ruleVersion, c.fingerprint, c.severity, retrospective ? 'retrospective' : 'live', c.fieldPath,
      c.subjectKey, c.subjectDocumentId, c.title, c.detail, c.ownerPartyRole, c.ownerContactRole, c.deadlineAt,
      c.deadlineBasis, c.costQar, JSON.stringify(c.evidence)]);
  const id = r.rows[0]!.id;
  await audit(tx, { actor: 'system:reconcile', action: 'finding.opened', entity: 'finding', entityId: id, data: { rule: c.ruleId, subject: c.subjectKey, title: c.title } });
  return id;
}
