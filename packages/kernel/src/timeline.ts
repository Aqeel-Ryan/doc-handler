import type { Tx } from '@spot/db';

/** The automation's own actor. Entries it writes say "Automatic" on screen. */
export const AUTOMATION = 'system:automation';

export interface TimelineInput {
  rfqId: string | null;
  actor: string;
  kind: string;                         // e.g. rfq.created, rfq.assigned, review.raised
  data?: Record<string, unknown>;       // never mail text
}

/** One line on the RFQ timeline. Automatic entries are those written by a system: actor. */
export async function addTimeline(tx: Tx, e: TimelineInput): Promise<void> {
  await tx.query(
    `INSERT INTO timeline_event (tenant_id, rfq_id, actor, automatic, kind, data) VALUES (app_current_tenant(), $1, $2, $3, $4, $5)`,
    [e.rfqId, e.actor, e.actor.startsWith('system:'), e.kind, JSON.stringify(e.data ?? {})],
  );
}

export async function timelineFor(tx: Tx, rfqId: string, limit = 200) {
  return (await tx.query(
    `SELECT t.id, t.at, t.actor, t.automatic, t.kind, t.data, u.display_name AS actor_name
     FROM timeline_event t LEFT JOIN app_user u ON t.actor = 'user:' || u.id::text
     WHERE t.rfq_id = $1 ORDER BY t.id DESC LIMIT $2`, [rfqId, limit])).rows;
}
