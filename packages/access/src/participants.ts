import type { Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';

/**
 * Adds a person to a shipment (idempotent). A person added later sees the whole shipment, earlier
 * documents included; the audit entry records how many documents were already there.
 */
export async function addParticipant(tx: Tx, a: { shipmentId: string; userId: string; source: 'manual' | 'creator' | 'email' | 'mailbox'; actor: string; evidence?: Record<string, unknown>; respectRemoval?: boolean }) {
  const u = (await tx.query(`SELECT id, status FROM app_user WHERE id = $1`, [a.userId])).rows[0];
  if (!u || u.status !== 'active') return { added: false, reason: 'not_on_team' as const };
  // Automation never undoes a person's removal: anyone ever removed from this shipment is skipped.
  if (a.respectRemoval) {
    const removed = (await tx.query(`SELECT 1 FROM shipment_participant WHERE shipment_id = $1 AND user_id = $2 AND removed_at IS NOT NULL`, [a.shipmentId, a.userId])).rows[0];
    if (removed) return { added: false, reason: 'removed' as const };
  }
  const r = await tx.query(
    `INSERT INTO shipment_participant (tenant_id, shipment_id, user_id, source, added_by, evidence)
     VALUES (app_current_tenant(), $1, $2, $3, $4, $5) ON CONFLICT (shipment_id, user_id) WHERE removed_at IS NULL DO NOTHING RETURNING id`,
    [a.shipmentId, a.userId, a.source, a.actor, JSON.stringify(a.evidence ?? {})]);
  if (!r.rowCount) return { added: false, reason: 'already' as const };
  const docs = (await tx.query(`SELECT count(*)::int AS n FROM document WHERE shipment_id = $1`, [a.shipmentId])).rows[0].n;
  await audit(tx, {
    actor: a.actor, action: 'shipment.participant_added', entity: 'shipment', entityId: a.shipmentId,
    data: { user_id: a.userId, source: a.source, earlier_documents: docs, ...(a.evidence ? { evidence: a.evidence } : {}) },
  });
  return { added: true, reason: null };
}

