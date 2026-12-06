import type { Tx } from '@spot/db';
import { canReviewSanctions } from '@spot/access';
import { audit, addTimeline, recordReview } from '@spot/kernel';
import { SanctionsError } from './errors.ts';
import { getHit, rfqPartnerIds, sanctionsRecipients, type HitView } from './screen.ts';

export const HOLD_TEXT = 'A possible sanctions match was confirmed. This RFQ is stopped: nothing is sent for it. (A name check against the loaded lists, not clearance.)';

export type Decision = 'not_same' | 'confirmed';

/** May this actor decide a hit? Only a person the Owner named as a sanctions reviewer (app_user.sanctions_reviewer) who works RFQs (a coordinator, or an Owner marked also a coordinator). Not the Owner by role, not a Manager, not the Admin, not a system actor. */
export async function actorMayDecide(tx: Tx, actor: string): Promise<boolean> {
  const id = /^user:([0-9a-f-]{36})$/i.exec(actor)?.[1];
  if (!id) return false;
  const u = (await tx.query(`SELECT role, sanctions_reviewer, also_coordinator FROM app_user WHERE id = $1 AND status = 'active'`, [id])).rows[0];
  if (!u) return false;
  return canReviewSanctions({ role: u.role, sanctionsReviewer: !!u.sanctions_reviewer, alsoCoordinator: !!u.also_coordinator });
}

/** The open RFQs a hit touches: its own RFQ, a customer's open RFQs, a partner's open RFQs. */
async function rfqsOf(tx: Tx, h: HitView): Promise<Array<{ id: string; reference: string }>> {
  if (h.subjectKind === 'rfq') return (await tx.query(`SELECT id, reference FROM rfq WHERE id = $1 AND status = 'open'`, [h.subjectId])).rows;
  if (h.subjectKind === 'customer') return (await tx.query(`SELECT id, reference FROM rfq WHERE customer_id = $1 AND status = 'open'`, [h.subjectId])).rows;
  if (h.subjectKind === 'partner') {
    const open = (await tx.query(`SELECT id, reference FROM rfq WHERE status = 'open'`)).rows;
    const out: Array<{ id: string; reference: string }> = [];
    for (const r of open) if ((await rfqPartnerIds(tx, r.id)).includes(h.subjectId)) out.push(r);
    return out;
  }
  return [];
}

/**
 * Decides one open hit. A note of at least 10 characters is required (kept with the person's name).
 *  - 'not_same': the party is not the listed one. The hit is cleared and is not asked again unless the listed entry changes.
 *  - 'confirmed': the match is real. Every open RFQ it touches is STOPPED (status 'paused', held_reason set, a 'sanctions.confirmed' line on its timeline) and the named reviewers are alerted (alert kind 'sanctions'; the Owner is not).
 * Both are audited and on the timeline of the RFQs they touch.
 */
export async function decideHit(tx: Tx, actor: string, hitId: string, d: { decision: Decision; note: string }): Promise<HitView> {
  if (d.decision !== 'not_same' && d.decision !== 'confirmed') throw new SanctionsError('invalid', 'Choose “not the same party” or “confirmed match”.');
  const note = (d.note ?? '').trim();
  if (note.length < 10) throw new SanctionsError('invalid', 'Say why, in a sentence (at least 10 characters). The reason is kept with your name.');
  if (!(await actorMayDecide(tx, actor))) throw new SanctionsError('forbidden', 'You cannot decide a sanctions match. Ask the Owner.');
  const row = (await tx.query(`SELECT id, status FROM sanction_hit WHERE id = $1 FOR UPDATE`, [hitId])).rows[0];
  if (!row) throw new SanctionsError('not_found', 'That could not be found.');
  if (row.status !== 'open') throw new SanctionsError('conflict', 'This match was already decided.');
  const userId = actor.slice('user:'.length);
  await tx.query(`UPDATE sanction_hit SET status = $2, decided_by = $3, decided_at = now(), note = $4 WHERE id = $1`, [hitId, d.decision, userId, note.slice(0, 500)]);
  const hit = (await getHit(tx, hitId))!;
  const affected = await rfqsOf(tx, hit);
  const data = { hit_id: hitId, party: hit.partyName, role: hit.partyRole, list: hit.listName, entry: hit.entryName, note: note.slice(0, 200) };
  await audit(tx, { actor, action: d.decision === 'confirmed' ? 'sanctions.hit_confirmed' : 'sanctions.hit_not_same', entity: 'sanction_hit', entityId: hitId, data });
  const touched = new Set<string>(affected.map((r) => r.id));
  if (hit.rfqId) touched.add(hit.rfqId);
  for (const rfqId of touched) await addTimeline(tx, { rfqId, actor, kind: d.decision === 'confirmed' ? 'sanctions.confirmed' : 'sanctions.cleared', data: { hit_id: hitId, role: hit.partyRole } });
  if (d.decision === 'confirmed') {
    for (const r of affected) await tx.query(`UPDATE rfq SET status = 'paused', held_reason = $2, updated_at = now() WHERE id = $1 AND status = 'open'`, [r.id, HOLD_TEXT]);
    const people = await sanctionsRecipients(tx);
    for (const r of affected.length ? affected : [{ id: null as string | null, reference: '' }]) {
      for (const id of people) await tx.query(`INSERT INTO alert (tenant_id, user_id, kind, rfq_id, text) VALUES (app_current_tenant(), $1, 'sanctions', NULL, $2)`, [id, `${r.reference ? `${r.reference}: ` : ''}A sanctions match was confirmed${r.id ? ' and the RFQ is stopped' : ''}.`]);
    }
  }
  // review log R20: the screening flagged a possible match (the system's answer); the person says it is the same party or not
  await recordReview(tx, { kind: 'sanctions_decision', actor, field: hit.partyRole && /^[a-z][a-z0-9_.]{0,63}$/.test(String(hit.partyRole)) ? String(hit.partyRole) : null, rfqId: hit.rfqId ?? null, systemAnswer: 'possible_match', personAnswer: d.decision, agreed: d.decision === 'confirmed' });
  return hit;
}
