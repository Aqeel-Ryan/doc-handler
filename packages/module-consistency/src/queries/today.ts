import { withTenant, type Db } from '@marsa/db';
import { dbEntitlements, findingVisible } from '@marsa/kernel';
/** Today: open problems ranked for the person to work through. Runs under the tenant's RLS scope. */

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
    const readable = await dbEntitlements(tx, () => now).readable();
    return rows
      .filter((r) => findingVisible(r.rule_id, readable))
      .map((r) => ({ ...r, rank: rankScore(r, now) }))
      .sort((a, b) => b.rank.score - a.rank.score);
  });
}
