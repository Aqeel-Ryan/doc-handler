import { withTenant } from '@marsa/db';
import { audit } from '@marsa/kernel';
import type { Deps } from '../deps.ts';
import { ReviewError } from './review.ts';

/**
 * Documents still waiting to be read ('received' or 'extracting') whose reading job may have been lost:
 * Redis flushed or reset while they waited, or the API stopped between saving the upload and queueing it.
 * Without this they show "being read" forever. Queueing again is safe: a job that is still waiting or
 * running for the same version is not added twice (see BullJobQueue.enqueue). Nothing about how a
 * document is read changes; this only puts the same job back in the queue.
 */
const WAITING = `d.status IN ('received', 'extracting')`;

/** How many times the sweep queues a document again before handing it to a person (READ_SWEEP_MAX_ATTEMPTS). */
export const DEFAULT_MAX_READ_ATTEMPTS = 3;

export const GAVE_UP_MESSAGE = 'MARSA tried to read this document several times without finishing. Check it by hand, or upload it again.';

/**
 * Worker sweep: every company, documents waiting longer than `olderThanMinutes`. Each one is queued again at
 * most `maxAttempts` times, at least `olderThanMinutes` apart (so a slow read still running is not counted
 * twice). Still waiting after that: it moves to "Needs a person to check" with a review item, and is audited.
 */
export async function requeueWaitingDocuments(deps: Deps, olderThanMinutes = 10, maxAttempts = DEFAULT_MAX_READ_ATTEMPTS): Promise<{ queued: number; toPerson: number }> {
  const tenants = (await deps.db.query<{ tenant_id: string }>(`SELECT tenant_id FROM tenant_directory WHERE status = 'active'`)).rows;
  let queued = 0;
  let toPerson = 0;
  for (const { tenant_id: tenantId } of tenants) {
    const due = await withTenant(deps.db, tenantId, async (tx) => {
      const rows = (await tx.query<{ document_id: string; version_id: string; requeue_count: number }>(
        `SELECT d.id AS document_id, v.id AS version_id, v.requeue_count FROM document d
         JOIN LATERAL (SELECT id, created_at, requeue_count, last_requeued_at FROM document_version
                       WHERE document_id = d.id ORDER BY version_no DESC LIMIT 1) v ON true
         WHERE ${WAITING} AND COALESCE(v.last_requeued_at, v.created_at) < now() - make_interval(mins => $1)
         FOR UPDATE OF d`, [olderThanMinutes])).rows;
      const again: string[] = [];
      for (const r of rows) {
        if (r.requeue_count >= maxAttempts) {
          const reason = { reason: 'read_not_finished', message: GAVE_UP_MESSAGE, attempts: r.requeue_count, versionId: r.version_id };
          await tx.query(`UPDATE document SET status = 'review', status_detail = $2 WHERE id = $1`, [r.document_id, GAVE_UP_MESSAGE]);
          await tx.query(
            `INSERT INTO review_task (tenant_id, document_id, kind, reason) VALUES (app_current_tenant(), $1, 'extraction_review', $2)
             ON CONFLICT (document_id, kind) WHERE state = 'open' DO UPDATE SET reason = EXCLUDED.reason`,
            [r.document_id, JSON.stringify(reason)]);
          await audit(tx, { actor: 'system:extract', action: 'document.read_gave_up', entity: 'document', entityId: r.document_id, data: reason });
          toPerson++;
        } else {
          await tx.query(`UPDATE document_version SET requeue_count = requeue_count + 1, last_requeued_at = now() WHERE id = $1`, [r.version_id]);
          again.push(r.version_id);
        }
      }
      return again;
    });
    for (const versionId of due) await deps.queue.enqueue({ type: 'extract', tenantId, documentVersionId: versionId });
    queued += due.length;
  }
  return { queued, toPerson };
}

/** A person asks for one waiting document to be read again ("Read it again" on a document stuck being read). */
export async function readAgain(deps: Deps, tenantId: string, documentId: string, actor: string): Promise<void> {
  const versionId = await withTenant(deps.db, tenantId, async (tx) => {
    const d = (await tx.query<{ version_id: string }>(
      `SELECT v.id AS version_id FROM document d
       JOIN LATERAL (SELECT id FROM document_version WHERE document_id = d.id ORDER BY version_no DESC LIMIT 1) v ON true
       WHERE d.id = $1 AND ${WAITING}`, [documentId])).rows[0];
    if (!d) throw new ReviewError('this document is not waiting to be read');
    await audit(tx, { actor, action: 'document.read_again', entity: 'document', entityId: documentId, data: { versionId: d.version_id } });
    return d.version_id;
  });
  await deps.queue.enqueue({ type: 'extract', tenantId, documentVersionId: versionId });
}
