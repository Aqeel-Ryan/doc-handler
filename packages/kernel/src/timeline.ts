import type { Tx } from '@spot/db';
import { assertNoPlaceholderIn } from './placeholder.ts';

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
  assertNoPlaceholderIn('the timeline', e.data);   // name shield (decision 28): a placeholder is never stored
  await tx.query(
    `INSERT INTO timeline_event (tenant_id, rfq_id, actor, automatic, kind, data) VALUES (app_current_tenant(), $1, $2, $3, $4, $5)`,
    [e.rfqId, e.actor, e.actor.startsWith('system:'), e.kind, JSON.stringify(e.data ?? {})],
  );
}

/** Data kept on an entry that is not shown: the id of a possible duplicate (the reader may not be allowed to open that RFQ; its reference and person are on the RFQ itself). */
const HIDDEN: Record<string, string[]> = { 'rfq.possible_duplicate': ['of'] };

export async function timelineFor(tx: Tx, rfqId: string, limit = 200) {
  const rows = (await tx.query(
    `SELECT t.id, t.at, t.actor, t.automatic, t.kind, t.data, u.display_name AS actor_name
     FROM timeline_event t LEFT JOIN app_user u ON t.actor = 'user:' || u.id::text
     WHERE t.rfq_id = $1 ORDER BY t.id DESC LIMIT $2`, [rfqId, limit])).rows;
  for (const r of rows) {
    const hide = HIDDEN[r.kind];
    if (hide && r.data && typeof r.data === 'object') r.data = Object.fromEntries(Object.entries(r.data as Record<string, unknown>).filter(([k]) => !hide.includes(k)));
  }
  return rows;
}
