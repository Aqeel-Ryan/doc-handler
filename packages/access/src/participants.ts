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


export async function isParticipant(tx: Tx, shipmentId: string, userId: string | null | undefined): Promise<boolean> {
  if (!userId) return false;
  return !!(await tx.query(`SELECT 1 FROM shipment_participant WHERE shipment_id = $1 AND user_id = $2 AND removed_at IS NULL`, [shipmentId, userId])).rows[0];
}

/** The people on a shipment, oldest first. */
export async function listParticipants(tx: Tx, shipmentId: string) {
  return (await tx.query(
    `SELECT p.user_id, u.display_name, u.email, u.role, p.source, p.added_by, p.added_at, p.evidence
     FROM shipment_participant p JOIN app_user u ON u.id = p.user_id
     WHERE p.shipment_id = $1 AND p.removed_at IS NULL ORDER BY p.added_at`, [shipmentId])).rows;
}

/** Active team members not (or no longer) on the shipment: who "Add person" can offer. */
export async function teamNotOnShipment(tx: Tx, shipmentId: string) {
  return (await tx.query(
    `SELECT id, display_name, email, role FROM app_user WHERE status = 'active'
       AND id NOT IN (SELECT user_id FROM shipment_participant WHERE shipment_id = $1 AND removed_at IS NULL) ORDER BY display_name`, [shipmentId])).rows;
}

/** Takes a person off a shipment. False when they were not on it. */
export async function removeParticipant(tx: Tx, shipmentId: string, userId: string, actor: string): Promise<boolean> {
  const r = await tx.query(
    `UPDATE shipment_participant SET removed_at = now(), removed_by = $3 WHERE shipment_id = $1 AND user_id = $2 AND removed_at IS NULL RETURNING source`,
    [shipmentId, userId, actor]);
  if (!r.rowCount) return false;
  await audit(tx, { actor, action: 'shipment.participant_removed', entity: 'shipment', entityId: shipmentId, data: { user_id: userId, source: r.rows[0].source } });
  return true;
}
