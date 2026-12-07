import type { Tx } from '@spot/db';
import { addTimeline } from './timeline.ts';
import { audit } from './audit.ts';

/**
 * THE REVISED QUOTATION (decision 53). After a customer's change is applied to an RFQ whose quotation was SENT, the RFQ is in "revision open" (rfq.revision_opened_at): the coordinator may compare again, choose, and make a NEW VERSION
 * of the quotation on the same RFQ. The earlier sent version is untouched and is what the customer holds until the new version is SENT through the one Send route; then it is marked replaced (customer_quote.replaced_by_version).
 * Nothing here sends anything.
 */

/**
 * True when a quotation that went out STANDS and so locks the prices, the choice and the lanes: a sent quotation while no revision is open, or an accepted one (final) whatever the state. This is the ONE test every
 * "a quotation was already sent" refusal asks (comparison, choice, rate sheets, lanes, partner questions).
 */
export async function quotationStands(tx: Tx, rfqId: string): Promise<boolean> {
  return ((await tx.query(
    `SELECT 1 FROM customer_quote q JOIN rfq r ON r.id = q.rfq_id AND r.tenant_id = q.tenant_id
      WHERE q.rfq_id = $1 AND (q.status = 'accepted' OR (q.status = 'sent' AND r.revision_opened_at IS NULL)) LIMIT 1`, [rfqId])).rowCount ?? 0) > 0;
}

/** True while a revision is open: a quotation was sent, the customer's change was applied after it, and the new version has not been sent yet. */
export async function revisionOpen(tx: Tx, rfqId: string): Promise<boolean> {
  return ((await tx.query(
    `SELECT 1 FROM rfq r WHERE r.id = $1 AND r.revision_opened_at IS NOT NULL
        AND EXISTS (SELECT 1 FROM customer_quote q WHERE q.rfq_id = r.id AND q.tenant_id = r.tenant_id AND q.status = 'sent')`, [rfqId])).rowCount ?? 0) > 0;
}

/**
 * An applied change finds a SENT quotation: the revision opens (once; a second change while it is open keeps the first time). An accepted quotation is final and a RFQ with no sent quotation has nothing to revise.
 * Returns the version the customer holds, or null when nothing was opened.
 */
export async function openRevision(tx: Tx, actor: string, rfqId: string, now: Date, why: string): Promise<number | null> {
  const q = (await tx.query(`SELECT version FROM customer_quote WHERE rfq_id = $1 AND status = 'sent' ORDER BY version DESC LIMIT 1`, [rfqId])).rows[0] as { version: number } | undefined;
  if (!q) return null;
  await tx.query(`UPDATE rfq SET revision_opened_at = coalesce(revision_opened_at, $2), updated_at = now() WHERE id = $1`, [rfqId, now]);
  await addTimeline(tx, { rfqId, actor, kind: 'quotation.revision_opened', data: { standing_version: q.version, why } });
  await audit(tx, { actor, action: 'quotation.revision_opened', entity: 'rfq', entityId: rfqId, data: { standing_version: q.version, why } });
  return q.version;
}

/** The revision is over: the new version was sent, or the RFQ closed. */
export async function closeRevision(tx: Tx, rfqId: string): Promise<void> {
  await tx.query(`UPDATE rfq SET revision_opened_at = NULL, updated_at = now() WHERE id = $1 AND revision_opened_at IS NOT NULL`, [rfqId]);
}
