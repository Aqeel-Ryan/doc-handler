import type { Tx } from '@spot/db';
import { recordReview, type ReviewKind } from '../review-log.ts';
import { sameValue } from './apply.ts';

/**
 * Editing a value that a recommendation put on an RFQ, later (on the RFQ itself, not on the screen that showed it), is a CORRECTION for every wired kind (decision 46): the entry goes back to learning with its
 * streak at 0. Called by the service that changes the field, with what the person set it to. It does nothing unless the server really applied a recommendation to this target on this RFQ (an accepted
 * `entry_use`) and the new value is another one. The review is written by recordReview (which is the only thing that changes an entry), pointing at the entry that was applied.
 */
export async function noteAppliedEdit(tx: Tx, o: { actor: string; rfqId: string; target: string; value: unknown }): Promise<boolean> {
  const use = (await tx.query(
    `SELECT u.value, e.id, e.kind, e.field FROM entry_use u JOIN learned_entry e ON e.id = u.entry_id AND e.tenant_id = u.tenant_id WHERE u.rfq_id = $1 AND u.target = $2 AND u.status = 'accepted'`, [o.rfqId, o.target])).rows[0] as { value: unknown; id: string; kind: ReviewKind; field: string } | undefined;
  if (!use || sameValue(use.value, o.value)) return false;
  return recordReview(tx, { kind: use.kind, actor: o.actor, field: use.field || null, rfqId: o.rfqId, systemAnswer: use.value, personAnswer: o.value, learn: { entryId: use.id, phrase: '', scope: { type: 'company', ref: '' }, value: o.value, target: o.target } });
}
