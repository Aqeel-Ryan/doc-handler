import type { Tx } from '@spot/db';
import { audit } from '../audit.ts';
import { activeCoordinators, ENTRY_COLS, trustedKinds, type EntryRow } from './apply.ts';
import { KIND_RULES, isWired } from './kinds.ts';

/** May this entry drop its "recommended" mark? Only when the Owner switched the kind on AND the strict count is met (counts decide, not weeks). */
export async function graduate(tx: Tx, entryId: string, actorUser: string | null): Promise<boolean> {
  const e = (await tx.query(`SELECT ${ENTRY_COLS} FROM learned_entry WHERE id = $1 FOR UPDATE`, [entryId])).rows[0] as EntryRow | undefined;
  if (!e || e.state !== 'learning' || !isWired(e.kind)) return false;
  const rule = KIND_RULES[e.kind]!;
  if (rule.threshold === null || !(await trustedKinds(tx)).includes(e.kind)) return false;
  if (e.measured_streak < rule.threshold || new Set(e.streak_rfqs).size < 2) return false;
  if (rule.twoPerson && (await activeCoordinators(tx)) > 1 && new Set(e.agreed_by).size < 2) return false;
  if (e.private_to) return false;
  await tx.query(`UPDATE learned_entry SET state = 'trusted' WHERE id = $1`, [entryId]);
  await audit(tx, { actor: actorUser ? `user:${actorUser}` : 'system:learning', action: 'learning.entry_trusted', entity: 'learned_entry', entityId: entryId, data: { kind: e.kind, measured: e.measured_streak } });
  return true;
}
