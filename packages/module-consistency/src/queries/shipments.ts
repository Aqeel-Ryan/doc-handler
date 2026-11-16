import { buildChecklist } from '../checklist.ts';
import { versionsAndProposals } from '../versions/replace.ts';
import { withTenant, type Db } from '@marsa/db';
import { DOC_FAMILIES, DOC_TYPE_LABEL, fieldLabel, normaliseCommercial, pathMatches, type DocType, type Rule } from '@marsa/kernel';
import { draftMessage } from '../findings/draft.ts';
import { shipmentRefs } from '../findings/correction-data.ts';
import { correctionFor } from '../review/job.ts';
import { requirementsFor } from '../reconcile/run.ts';
import { RETRYABLE_EXTRACTION_TASK } from '../extract/review.ts';

/** All shipments and the shipment file. Run under the tenant's RLS scope. */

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

// The shipment reference, in the order the shipment view shows it (docs/design/marsa-demo.html).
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
    const refs = await shipmentRefs(tx, shipment.id);
    for (const f of findings) {
      const owner = await ownerContact(f.owner_party_role, f.owner_contact_role);
      const approval = approvals.get(f.id);
      // A value problem is a correction request (findings/correction.ts rules); a missing document keeps its own wording.
      const text = !f.rule_id.startsWith('P1') && f.evidence?.some((e: { role?: string; raw?: string | null }) => e.role === 'subject' && e.raw)
        ? (await correctionFor(tx, { findings: [f], role: f.owner_party_role, reference: shipment.reference, senderName: tenantName, refs, now: new Date() })).body
        : draftMessage(f, {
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

    // The best value per path for the facts a workflow (a customs declaration, an invoice) is made from.
    const FACT_PATHS = ['parties.consignee_name', 'parties.consignee_cr_no', 'parties.shipper_name', 'parties.notify_name', 'refs.bl_no', 'refs.booking_no', 'refs.invoice_no', 'routing.vessel', 'routing.voyage',
      'routing.pol', 'routing.pod', 'cargo.goods_description', 'cargo.gross_weight_kg', 'cargo.net_weight_kg', 'cargo.package_count', 'cargo.package_type', 'cargo.volume_cbm', 'commercial.total_amount',
      'commercial.currency', 'commercial.incoterm', 'commercial.country_of_origin', 'cargo.hs_codes'];
    const facts = Object.fromEntries(FACT_PATHS.map((p) => [p, pick(p)])) as Record<string, string | null>;
    const containers = [...new Set(fields.filter((f) => /^cargo\.containers\[\d+\]\.number$/.test(f.path) && f.value_raw).map((f) => String(f.value_raw)))];

    const vp = await versionsAndProposals(tx, shipmentId, documents.map((d) => d.id));
    return {
      facts, containers,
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
