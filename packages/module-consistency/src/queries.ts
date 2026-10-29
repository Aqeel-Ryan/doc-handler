import { buildChecklist } from './checklist.ts';
import { versionsAndProposals } from './versions/replace.ts';
import { withTenant, type Db } from '@marsa/db';
import { CATALOGUE, GROUPS_V2, DOC_FAMILIES, DOC_FIELDS, DOC_TYPE_LABEL, catalogueKey, fieldLabel, isCriticalPath, labelOfPath, missingExpected, v2Label, normaliseCommercial, pathMatches, presenceOf, reviewOrder, wasAsked, type DocType, type Rule } from '@marsa/kernel';
import { draftMessage } from './findings/draft.ts';
import { requirementsFor } from './reconcile/run.ts';
import { RETRYABLE_EXTRACTION_TASK } from './extract/review.ts';

/** Read models for the three Phase 1 surfaces. All run under the tenant's RLS scope. */

const SEVERITY_WEIGHT = { blocking: 3, warning: 2, info: 1 } as const;

/**
 * Today ranking: deadline proximity × severity × estimated cost (SPEC §10). Deterministic and
 * explainable: every component is returned so the UI can show why something is at the top.
 */
export function rankScore(f: { severity: keyof typeof SEVERITY_WEIGHT; deadline_at: Date | null; cost_qar: number | null }, now: Date) {
  const hoursLeft = f.deadline_at ? (f.deadline_at.getTime() - now.getTime()) / 3600_000 : null;
  const urgency = hoursLeft === null ? 0.5 : hoursLeft <= 0 ? 100 : Math.min(72, 72 / Math.max(hoursLeft, 1));
  const severity = SEVERITY_WEIGHT[f.severity];
  const cost = 1 + Math.log10(1 + (f.cost_qar ?? 0) / 100);
  return { score: Math.round(urgency * severity * cost * 100) / 100, urgency, severity, cost, hoursLeft };
}

export async function today(db: Db, tenantId: string, now: Date) {
  return withTenant(db, tenantId, async (tx) => {
    const rows = (await tx.query(
      `SELECT f.id, f.shipment_id, s.reference AS shipment_reference, f.rule_id, f.severity, f.state, f.mode, f.title, f.detail, f.field_path, f.evidence,
              f.owner_party_role, f.deadline_at, f.deadline_basis, f.cost_qar, f.opened_at, d.doc_type AS subject_doc_type,
              (SELECT COALESCE(json_agg(json_build_object('at', a.at, 'actor', a.actor, 'action', regexp_replace(a.action, '^(finding|draft)\\.', ''),
                                                          'text', COALESCE(a.data->>'text', a.data->>'note')) ORDER BY a.at), '[]')
               FROM audit_entry a WHERE a.entity = 'finding' AND a.entity_id = f.id::text
                 AND a.action IN ('finding.commented', 'finding.accepted', 'finding.waived', 'finding.false_positive', 'finding.open')) AS activity
       FROM finding f JOIN shipment s ON s.id = f.shipment_id
       LEFT JOIN document d ON d.id = f.subject_document_id
       WHERE f.state = 'open' AND f.mode = 'live' AND NOT s.is_retrospective AND s.archived_at IS NULL
         AND (f.deadline_at IS NULL OR f.deadline_at <= $1::timestamptz + interval '72 hours')`, [now])).rows;
    return rows
      .map((r) => ({ ...r, rank: rankScore(r, now) }))
      .sort((a, b) => b.rank.score - a.rank.score);
  });
}

// Search: reference, booking and B/L numbers, and values read from documents (party names, container numbers).
const SEARCH_PATHS = ['parties.shipper_name', 'parties.consignee_name', 'parties.notify_name', 'refs.booking_no', 'refs.bl_no', 'refs.invoice_no'];

export async function listShipments(db: Db, tenantId: string, opts: { archived?: boolean; q?: string | null; unassigned?: boolean } = {}) {
  const q = opts.q?.trim() ? `%${opts.q.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
  return withTenant(db, tenantId, async (tx) => (await tx.query(
    `SELECT s.id, s.reference, s.booking_no, s.bl_no, s.direction, s.mode, s.origin_country, s.destination_country, s.created_at,
            (SELECT count(*)::int FROM document d WHERE d.shipment_id = s.id) AS documents,
            (SELECT count(*)::int FROM finding f WHERE f.shipment_id = s.id AND f.state = 'open') AS open_findings,
            (SELECT min(due_at) FROM deadline dl WHERE dl.shipment_id = s.id AND dl.due_at > now()) AS next_deadline,
            (SELECT due_at FROM deadline dl WHERE dl.shipment_id = s.id AND dl.kind = 'etd') AS etd, s.archived_at,
            (SELECT count(*)::int FROM document d WHERE d.shipment_id = s.id AND d.status <> 'applied' AND d.status <> 'rejected') AS pending_documents,
            -- the customer: consignee on imports, shipper on exports
            (SELECT f.value_raw FROM extracted_field f JOIN document_version v ON v.id = f.document_version_id
               JOIN document d ON d.id = v.document_id
             WHERE d.shipment_id = s.id AND f.superseded_at IS NULL
               AND f.path = CASE WHEN s.direction = 'export' THEN 'parties.shipper_name' ELSE 'parties.consignee_name' END
             ORDER BY f.confidence DESC LIMIT 1) AS party
     FROM shipment s WHERE s.deleted_at IS NULL AND (s.archived_at IS NOT NULL) = $1
       AND ($2::text IS NULL OR s.reference ILIKE $2 OR s.booking_no ILIKE $2 OR s.bl_no ILIKE $2
            OR EXISTS (SELECT 1 FROM extracted_field f JOIN document_version v ON v.id = f.document_version_id JOIN document d ON d.id = v.document_id
                       WHERE d.shipment_id = s.id AND f.superseded_at IS NULL AND f.value_raw ILIKE $2
                         AND (f.path = ANY($3) OR f.path LIKE 'cargo.containers[%].number')))
       AND (NOT $4 OR NOT EXISTS (SELECT 1 FROM shipment_participant p WHERE p.shipment_id = s.id AND p.removed_at IS NULL))
     ORDER BY s.created_at DESC`, [opts.archived ?? false, q, SEARCH_PATHS, opts.unassigned ?? false])).rows);
}

// The shipment reference, in the order the shipment view shows it (marsa-demo.html).
const SUMMARY_FIELDS = [
  'parties.shipper_name', 'parties.consignee_name', 'cargo.goods_description', 'cargo.hs_codes[*]', 'cargo.package_count',
  'cargo.gross_weight_kg', 'cargo.volume_cbm', 'cargo.containers[*].number',
];
// Which document's value heads the reference when documents disagree or the booking is absent.
const REFERENCE_PRIORITY: DocType[] = ['booking_confirmation', 'final_bill_of_lading', 'draft_bill_of_lading', 'shipping_instruction', 'commercial_invoice'];
const CUTOFF_LABEL: Record<string, string> = {
  si_cutoff: 'SI cut-off', vgm_cutoff: 'VGM cut-off', cfs_cutoff: 'CFS cut-off', cy_cutoff: 'CY cut-off', doc_cutoff: 'Doc cut-off',
  etd: 'ETD', eta_pod: 'ETA', eta_final: 'final ETA', last_free_day: 'last free day',
};

const fmtShort = (at: Date | string, tz: string, time: boolean) => new Intl.DateTimeFormat('en-GB', {
  timeZone: tz, day: 'numeric', month: 'short', ...(time ? { hour: '2-digit', minute: '2-digit', hour12: false } : {}),
}).format(new Date(at));

export async function shipmentFile(db: Db, tenantId: string, shipmentId: string, rules: Rule[] = []) {
  return withTenant(db, tenantId, async (tx) => {
    const shipment = (await tx.query(`SELECT * FROM shipment WHERE id = $1 AND deleted_at IS NULL`, [shipmentId])).rows[0];
    if (!shipment) return null;
    const tenantName: string = (await tx.query(`SELECT name FROM tenant LIMIT 1`)).rows[0]?.name ?? '';
    const deadlines = (await tx.query(`SELECT kind, due_at, timezone, source_field_id FROM deadline WHERE shipment_id = $1 ORDER BY due_at`, [shipmentId])).rows;
    const documents = (await tx.query(
      `SELECT d.id, d.doc_type, d.doc_family, d.doc_type_source, d.doc_type_confidence, d.status, d.status_detail, d.created_at,
              v.id AS version_id, v.version_no, v.filename, v.page_count, v.content_sha256, v.created_at AS version_created_at,
              (SELECT count(*)::int FROM review_task t WHERE t.document_id = d.id AND t.state = 'open') AS open_tasks,
              EXISTS (SELECT 1 FROM review_task t WHERE t.document_id = d.id AND ${RETRYABLE_EXTRACTION_TASK}) AS can_retry_extraction
       FROM document d
       JOIN LATERAL (SELECT * FROM document_version WHERE document_id = d.id ORDER BY version_no DESC LIMIT 1) v ON true
       WHERE d.shipment_id = $1 ORDER BY v.created_at`, [shipmentId])).rows;
    const fields = (await tx.query(
      `SELECT f.id, f.document_version_id, f.path, f.value_raw, f.confidence, f.source, f.page, f.bbox,
              COALESCE(json_agg(json_build_object('verifier', vr.verifier_id, 'status', vr.status, 'detail', vr.detail))
                       FILTER (WHERE vr.id IS NOT NULL), '[]') AS verifications
       FROM extracted_field f LEFT JOIN verification_result vr ON vr.extracted_field_id = f.id
       WHERE f.superseded_at IS NULL AND f.document_version_id = ANY($1)
       GROUP BY f.id`, [documents.map((d) => d.version_id)])).rows;
    const findings = (await tx.query(
      `SELECT f.*, d.doc_type AS subject_doc_type FROM finding f LEFT JOIN document d ON d.id = f.subject_document_id
       WHERE f.shipment_id = $1 ORDER BY (f.state = 'open') DESC, f.severity, f.opened_at`, [shipmentId])).rows;
    const timeline = (await tx.query(
      `SELECT at, actor, action, entity, entity_id, data FROM audit_entry
       WHERE (entity = 'shipment' AND entity_id = $1)
          OR (entity = 'document' AND entity_id = ANY($2))
          OR (entity = 'finding' AND entity_id = ANY($3))
       ORDER BY at DESC LIMIT 200`, [shipmentId, documents.map((d) => d.id), findings.map((f) => f.id)])).rows;

    // Reference summary: reference value per key field, and each document's tick or flag.
    const docByVersion = new Map(documents.map((d) => [d.version_id, d]));
    const openFindings = findings.filter((f) => f.state === 'open');
    const summary = SUMMARY_FIELDS.map((pattern) => {
      const values = fields
        .filter((f) => pathMatches(pattern, f.path))
        .map((f) => {
          const d = docByVersion.get(f.document_version_id)!;
          const flagged = openFindings.some((x) => x.field_path === pattern && x.subject_document_id === d.id)
            || openFindings.some((x) => x.field_path === f.path && x.subject_document_id === d.id);
          return { fieldId: f.id, documentId: d.id, docType: d.doc_type as DocType, raw: f.value_raw, confidence: f.confidence, flagged };
        });
      const ok = values.filter((v) => !v.flagged);
      const reference = REFERENCE_PRIORITY.map((t) => ok.find((v) => v.docType === t)).find(Boolean) ?? ok[0] ?? null;
      return { path: pattern, label: fieldLabel(pattern), reference, values, flagged: values.some((v) => v.flagged) };
    }).filter((s) => s.values.length > 0);

    // Header strip: lane, equipment, vessel. Best value per path by document priority.
    const pick = (path: string): string | null => {
      const vs = fields.filter((f) => f.path === path && f.value_raw);
      const rank = (f: { document_version_id: string }) => {
        const i = REFERENCE_PRIORITY.indexOf(docByVersion.get(f.document_version_id)!.doc_type);
        return i === -1 ? 99 : i;
      };
      return vs.sort((a, b) => rank(a) - rank(b) || b.confidence - a.confidence)[0]?.value_raw ?? null;
    };
    const port = async (raw: string | null) => {
      if (!raw) return null;
      const compact = raw.toUpperCase().replace(/\s+/g, '');
      if (/^[A-Z]{2}[A-Z2-9]{3}$/.test(compact)) {
        const r = (await tx.query(`SELECT code, name FROM ref_unlocode WHERE code = $1`, [compact])).rows[0];
        return { name: r?.name ?? raw, code: compact };
      }
      const inParens = raw.match(/\(([A-Z]{2}\s?[A-Z2-9]{3})\)/);
      const name = raw.replace(/\s*\([^)]*\)\s*/g, ' ').split(',')[0]!.trim();
      if (inParens) return { name, code: inParens[1]!.replace(/\s/g, '') };
      const r = (await tx.query(`SELECT code FROM ref_unlocode WHERE upper(name) = upper($1) LIMIT 1`, [name])).rows[0];
      return { name, code: (r?.code as string | undefined) ?? null };
    };
    const sizeTypes = fields.filter((f) => /^cargo\.containers\[\d+\]\.size_type$/.test(f.path) && f.value_raw).map((f) => f.value_raw as string);
    const containerCount = new Set(fields.filter((f) => /^cargo\.containers\[\d+\]\.number$/.test(f.path)).map((f) => f.value_raw)).size;
    const byType = new Map<string, number>();
    for (const t of sizeTypes) byType.set(t, (byType.get(t) ?? 0) + 1);
    const etdDeadline = deadlines.find((x) => x.kind === 'etd');
    const header = {
      pol: await port(pick('routing.pol')),
      pod: await port(pick('routing.pod') ?? pick('routing.place_of_delivery')),
      vessel: pick('routing.vessel'),
      voyage: pick('routing.voyage'),
      etd: etdDeadline ? { at: etdDeadline.due_at, timezone: etdDeadline.timezone, raw: null } : { at: null, timezone: null, raw: pick('routing.etd') },
      equipment: byType.size
        ? [...byType].map(([t, n]) => `${n} × ${t}`).join(' · ')
        : containerCount ? `${containerCount} container${containerCount > 1 ? 's' : ''}` : null,
    };

    // Documents expected on this lane (module-requirements, else the tenant checklist).
    const reqs = (await requirementsFor(tx, tenantId, shipment)) ?? [];
    const expected = reqs.map((r) => ({
      key: r.key, label: r.label, basis: r.basis,
      received: documents.some((d) => (r.satisfiedBy as string[]).includes(d.doc_type)),
    }));

    // The Documents checklist: required documents (rules only) plus any a person added, with where each stands.
    const manualTypes = (await tx.query<{ doc_type: string }>(`SELECT doc_type FROM shipment_expected_document WHERE shipment_id = $1 ORDER BY added_at`, [shipmentId])).rows.map((r) => r.doc_type);
    const srcByVersion = new Map((await tx.query<{ id: string; source: string | null }>(
      `SELECT v.id, e.source FROM document_version v LEFT JOIN ingest_envelope e ON e.id = v.envelope_id WHERE v.id = ANY($1)`, [documents.map((d) => d.version_id)])).rows.map((r) => [r.id, r.source]));
    const openByDoc = new Map<string, number>();
    for (const f of findings) if (f.state === 'open' && f.mode === 'live' && f.subject_document_id) openByDoc.set(f.subject_document_id, (openByDoc.get(f.subject_document_id) ?? 0) + 1);
    const checklist = buildChecklist(
      reqs.map((r) => ({ key: r.key, label: r.label, satisfiedBy: r.satisfiedBy as readonly string[], basis: r.basis ?? null })), manualTypes,
      documents.map((d) => ({ id: d.id, doc_type: d.doc_type, status: d.status, version_no: d.version_no, source: srcByVersion.get(d.version_id) ?? null, open_tasks: d.open_tasks, open_problems: openByDoc.get(d.id) ?? 0, created_at: d.created_at })));

    // Finding enrichment: owner contact, rule cost note, draft chase message and its approval.
    const ruleById = new Map(rules.map((r) => [r.id, r]));
    const approvals = new Map((await tx.query(
      `SELECT DISTINCT ON (entity_id) entity_id, at, actor, data FROM audit_entry
       WHERE entity = 'finding' AND action IN ('draft.approved', 'draft.copied') AND entity_id = ANY($1) ORDER BY entity_id, at DESC`,
      [findings.map((f) => f.id)])).rows.map((r) => [r.entity_id, r]));
    // Same choice as the cut-off strip: the earliest upcoming cut-off, ETD/ETA only if none is left.
    const upcoming = deadlines.filter((x) => new Date(x.due_at).getTime() > Date.now());
    const nextCutoff = upcoming.find((x) => x.kind !== 'etd' && !x.kind.startsWith('eta')) ?? upcoming[0];
    const ownerContact = async (role: string, contactRole: string | null) => {
      const partyName = pick(`parties.${role}_name`);
      if (!partyName) return { party: null, name: null, role: contactRole, phone: null, email: null };
      const c = (await tx.query(
        `SELECT c.name, c.contact_role, c.phone_e164, c.email FROM entity_alias a JOIN contact c ON c.party_id = a.party_id
         WHERE a.normalised = $1 ORDER BY (c.contact_role = $2) DESC LIMIT 1`, [normaliseCommercial(partyName), contactRole ?? ''])).rows[0];
      return { party: partyName, name: c?.name ?? null, role: c?.contact_role ?? contactRole, phone: c?.phone_e164 ?? null, email: c?.email ?? null };
    };
    // Comments and verdicts per finding, oldest first (audit trail is the record).
    const activity = (await tx.query(
      `SELECT entity_id, at, actor, action, data FROM audit_entry
       WHERE entity = 'finding' AND entity_id = ANY($1)
         AND action IN ('finding.commented', 'finding.accepted', 'finding.waived', 'finding.false_positive', 'finding.open', 'draft.approved', 'draft.copied')
       ORDER BY at`, [findings.map((f) => f.id)])).rows;
    const enriched = [];
    for (const f of findings) {
      const owner = await ownerContact(f.owner_party_role, f.owner_contact_role);
      const approval = approvals.get(f.id);
      const text = draftMessage(f, {
        tenantName, reference: shipment.reference,
        pol: header.pol?.name ?? null, pod: header.pod?.name ?? null,
        etd: etdDeadline ? fmtShort(etdDeadline.due_at, etdDeadline.timezone, false) : header.etd.raw,
        contactName: owner.name,
        deadline: nextCutoff ? { label: CUTOFF_LABEL[nextCutoff.kind] ?? nextCutoff.kind, at: fmtShort(nextCutoff.due_at, nextCutoff.timezone, true) } : null,
      });
      enriched.push({
        ...f,
        owner_contact: owner,
        cost_note: ruleById.get(f.rule_id)?.cost_if_unresolved?.note ?? null,
        activity: activity.filter((a) => a.entity_id === f.id).map((a) => ({
          at: a.at, actor: a.actor, action: a.action.replace(/^(finding|draft)\./, ''), text: a.data?.text ?? a.data?.note ?? null,
        })),
        draft: {
          text: approval?.data?.text ?? text,
          to: owner.name ?? owner.party,
          // Phase 1 sends nothing; the channel line says where Phase 2 will send it.
          channel: owner.phone ? 'WhatsApp · mirrored to email' : owner.email ? 'Email' : 'No contact on file · copy and send yourself',
          approved_at: approval?.at ?? null,
          approved_by: approval?.actor ?? null,
        },
      });
    }

    const vp = await versionsAndProposals(tx, shipmentId, documents.map((d) => d.id));
    return {
      tenant: { name: tenantName }, header, expected, checklist, replacements: vp.proposals,
      shipment, deadlines, findings: enriched, timeline, summary,
      documents: documents.map((d) => ({
        ...d,
        label: d.doc_type ? DOC_TYPE_LABEL[d.doc_type as DocType] : d.doc_family ? `${DOC_FAMILIES[d.doc_family as keyof typeof DOC_FAMILIES]?.label ?? d.doc_family} (draft or final?)` : 'Unclassified',
        fields: fields.filter((f) => f.document_version_id === d.version_id),
        versions: vp.versions.filter((v) => v.document_id === d.id).map(({ document_id: _d, ...v }) => v),
      })),
    };
  });
}

export async function reviewQueue(db: Db, tenantId: string) {
  return withTenant(db, tenantId, async (tx) => (await tx.query(
    `SELECT t.id, t.kind, t.reason, t.created_at, d.id AS document_id, d.doc_type, d.status, s.id AS shipment_id, s.reference AS shipment_reference,
            v.filename
     FROM review_task t JOIN document d ON d.id = t.document_id JOIN shipment s ON s.id = d.shipment_id
     JOIN LATERAL (SELECT filename FROM document_version WHERE document_id = d.id ORDER BY version_no DESC LIMIT 1) v ON true
     WHERE t.state = 'open' AND s.archived_at IS NULL ORDER BY t.created_at`)).rows);
}

export async function documentForReview(db: Db, tenantId: string, documentId: string) {
  return withTenant(db, tenantId, async (tx) => {
    const doc = (await tx.query(
      `SELECT d.*, v.id AS version_id, v.filename, v.mime_type, v.page_count, v.stage_timings, s.reference AS shipment_reference FROM document d
       JOIN LATERAL (SELECT * FROM document_version WHERE document_id = d.id ORDER BY version_no DESC LIMIT 1) v ON true
       JOIN shipment s ON s.id = d.shipment_id WHERE d.id = $1 AND s.deleted_at IS NULL`, [documentId])).rows[0];
    if (!doc) return null;
    const fields = (await tx.query(
      `SELECT f.id, f.path, f.value_raw, f.value_type, f.confidence, f.confidence_reasons, f.source, f.page, f.bbox, f.is_critical,
              COALESCE(json_agg(json_build_object('verifier', vr.verifier_id, 'status', vr.status, 'detail', vr.detail))
                       FILTER (WHERE vr.id IS NOT NULL), '[]') AS verifications
       FROM extracted_field f LEFT JOIN verification_result vr ON vr.extracted_field_id = f.id
       WHERE f.document_version_id = $1 AND f.superseded_at IS NULL GROUP BY f.id`, [doc.version_id])).rows;
    // Undecided draft/final: the family's shared catalogue (D-25)
    const catalogueType = (doc.doc_type ?? (doc.doc_family ? DOC_FAMILIES[doc.doc_family as keyof typeof DOC_FAMILIES]?.schemaType : null)) as DocType | null;
    const order = catalogueType ? reviewOrder(catalogueType) : [];
    const idx = (p: string) => {
      const i = order.findIndex((o) => p === o || p.startsWith(`${o}[`));
      return i === -1 ? 999 : i;
    };
    fields.sort((a, b) => idx(a.path) - idx(b.path) || a.path.localeCompare(b.path, undefined, { numeric: true }));
    const tasks = (await tx.query(`SELECT id, kind, reason, created_at FROM review_task WHERE document_id = $1 AND state = 'open'`, [documentId])).rows;
    // Which extraction read this version: v2 asked every catalogue field, v1 only its own list. "Not on document" is only claimed for fields that were asked.
    const schema = (await tx.query(`SELECT e.schema_version FROM extracted_field f JOIN extraction e ON e.id = f.extraction_id WHERE f.document_version_id = $1 AND f.superseded_at IS NULL LIMIT 1`, [doc.version_id])).rows[0]?.schema_version as string | undefined;
    const version: 'v1' | 'v2' = schema?.startsWith('v2') ? 'v2' : 'v1';
    const shown = fields.filter((f) => presenceOf(catalogueType, f.path) !== 'not_on_document');
    const key = catalogueKey(catalogueType);
    const missing = key && CATALOGUE[key].reviewed && fields.length
      ? missingExpected(catalogueType, fields.map((f) => f.path)).filter((p) => wasAsked(catalogueType, p, version))
      : [];
    return {
      document: doc, fields: shown.map((f) => ({ ...f, label: labelOfPath(f.path), presence: presenceOf(catalogueType, f.path) })),
      tasks, expected: order.filter((p) => !key || presenceOf(catalogueType, p) !== 'not_on_document'),
      catalogue: { version, missing, labels: Object.fromEntries(missing.map((p) => [p, v2Label(p) ?? labelOfPath(p)])), read: fields.length > 0, groups: Object.fromEntries(Object.entries(GROUPS_V2).map(([k, g]) => [k, { label: g.label, key: g.key, fields: Object.fromEntries(Object.entries(g.fields).map(([n, f]) => [n, f.label])) }])) },
    };
  });
}

export async function fieldProvenance(db: Db, tenantId: string, fieldId: string) {
  return withTenant(db, tenantId, async (tx) => {
    const f = (await tx.query(
      `SELECT f.*, v.filename, v.version_no, v.content_sha256, d.id AS document_id, d.doc_type,
              e.provider, e.model, e.prompt_version, e.created_at AS extracted_at
       FROM extracted_field f JOIN document_version v ON v.id = f.document_version_id JOIN document d ON d.id = v.document_id
       LEFT JOIN extraction e ON e.id = f.extraction_id WHERE f.id = $1`, [fieldId])).rows[0];
    if (!f) return null;
    const verifications = (await tx.query(`SELECT verifier_id, status, detail, source, checked_at, evidence FROM verification_result WHERE extracted_field_id = $1`, [fieldId])).rows;
    const history = (await tx.query(
      `SELECT id, value_raw, confidence, source, created_at, superseded_at FROM extracted_field
       WHERE document_version_id = $1 AND path = $2 ORDER BY created_at`, [f.document_version_id, f.path])).rows;
    return { field: { ...f, label: fieldLabel(f.path) }, verifications, history };
  });
}

export async function documentFile(db: Db, tenantId: string, documentId: string) {
  return withTenant(db, tenantId, async (tx) => (await tx.query(
    `SELECT v.object_key, v.object_version_id, v.mime_type, v.filename FROM document_version v
     WHERE v.document_id = $1 ORDER BY version_no DESC LIMIT 1`, [documentId])).rows[0] ?? null);
}

// ───────────────────────── guided review ─────────────────────────

export interface ReviewValue { path: string; label: string; page: number | null; value_raw: string | null; confidence: number }
export interface ReviewItem {
  document_id: string; shipment_id: string; shipment_reference: string;
  doc_type: string | null; doc_family: string | null; document_no: string | null; filename: string; since: Date;
  tasks: Array<{ id: string; kind: string; reason: Record<string, unknown> }>;
  /** Values on the document that need a decision (below the certainty threshold). */
  values: ReviewValue[];
  /** Nothing was read from the document: the critical values to type in. */
  to_enter: Array<{ path: string; label: string }>;
  /** The closest document type, when one was recorded (type not identified). */
  closest: string | null;
}

const REVIEW_THRESHOLD = 0.95;
const LIST_PATHS = new Set(['cargo.hs_codes', 'cargo.containers', 'commercial.lines', 'charges.lines']);
const NUMBER_PATHS: Partial<Record<string, string[]>> = {
  final_bill_of_lading: ['refs.bl_no', 'refs.document_no'], draft_bill_of_lading: ['refs.bl_no', 'refs.document_no'],
  commercial_invoice: ['refs.invoice_no', 'refs.document_no'], booking_confirmation: ['refs.booking_no', 'refs.document_no'],
};

/**
 * The documents with something open for a person, one item each, in the order they have waited.
 * `scope`: one shipment, one document, or everything the caller may see. A document that has been
 * saved and has nothing left open is not an item: it never comes back.
 */
export async function reviewItems(db: Db, tenantId: string, scope: { shipmentId?: string; documentId?: string } = {}): Promise<ReviewItem[]> {
  return withTenant(db, tenantId, async (tx) => {
    const docs = (await tx.query(
      `SELECT d.id AS document_id, d.shipment_id, s.reference AS shipment_reference, d.doc_type, d.doc_family, v.id AS version_id, v.filename,
              min(t.created_at) AS since,
              json_agg(json_build_object('id', t.id, 'kind', t.kind, 'reason', t.reason) ORDER BY t.created_at) AS tasks
       FROM review_task t JOIN document d ON d.id = t.document_id JOIN shipment s ON s.id = d.shipment_id
       JOIN LATERAL (SELECT id, filename FROM document_version WHERE document_id = d.id ORDER BY version_no DESC LIMIT 1) v ON true
       WHERE t.state = 'open' AND s.archived_at IS NULL
         AND ($1::uuid IS NULL OR d.shipment_id = $1) AND ($2::uuid IS NULL OR d.id = $2)
       GROUP BY d.id, s.reference, v.id, v.filename ORDER BY min(t.created_at), d.id`, [scope.shipmentId ?? null, scope.documentId ?? null])).rows;
    if (!docs.length) return [];
    const fields = (await tx.query(
      `SELECT document_version_id, path, value_raw, confidence, page FROM extracted_field
       WHERE document_version_id = ANY($1) AND superseded_at IS NULL`, [docs.map((d) => d.version_id)])).rows;
    return docs.map((d): ReviewItem => {
      const mine = fields.filter((f) => f.document_version_id === d.version_id);
      const numberPath = (NUMBER_PATHS[d.doc_type as string] ?? ['refs.document_no']).find((p) => mine.some((f) => f.path === p && f.value_raw));
      // A value that could not be checked against a reference is raised as its own task: it is on the list even when certain.
      const forced = new Set<string>(d.tasks.flatMap((t: { kind: string; reason: { kind?: string; message?: string } }) =>
        t.kind === 'manual_verification' && t.reason?.kind === 'cannot_verify' ? [String(t.reason.message ?? '').split(': ')[0]!] : []));
      const values = mine
        .filter((f) => f.value_raw !== null && (f.confidence < REVIEW_THRESHOLD || forced.has(f.path)) && presenceOf(d.doc_type, f.path) !== 'not_on_document')
        .map((f): ReviewValue => ({ path: f.path, label: labelOfPath(f.path), page: f.page, value_raw: f.value_raw, confidence: f.confidence }));
      const order = d.doc_type ? reviewOrder(d.doc_type) : [];
      const idx = (p: string) => { const i = order.findIndex((o) => p === o || p.startsWith(`${o}[`)); return i === -1 ? 999 : i; };
      values.sort((a, b) => idx(a.path) - idx(b.path) || a.path.localeCompare(b.path, undefined, { numeric: true }));
      const needsValues = d.tasks.some((t: { kind: string }) => t.kind === 'extraction_review');
      const to_enter = needsValues && !mine.length && d.doc_type
        ? (DOC_FIELDS[d.doc_type as DocType] ?? []).filter((p) => isCriticalPath(p) && !LIST_PATHS.has(p)).map((p) => ({ path: p, label: fieldLabel(p) }))
        : [];
      const triage = d.tasks.find((t: { kind: string }) => t.kind === 'classification_triage');
      return {
        document_id: d.document_id, shipment_id: d.shipment_id, shipment_reference: d.shipment_reference,
        doc_type: d.doc_type, doc_family: d.doc_family, document_no: numberPath ? mine.find((f) => f.path === numberPath)!.value_raw : null,
        filename: d.filename, since: d.since, tasks: d.tasks, values, to_enter,
        closest: triage ? ((triage.reason?.detected as string | undefined) ?? d.doc_type ?? null) : null,
      };
    });
  });
}
