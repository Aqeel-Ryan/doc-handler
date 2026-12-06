import type { Tx } from '@spot/db';
import { audit } from '../audit.ts';
import { ENTRY_COLS, findEntry, isPaused, sameValue, type EntryRow, type LearnInput } from './apply.ts';
import { graduate } from './graduation.ts';
import { keyHash, normalisePhrase } from './key.ts';
import { KIND_RULES, isWired } from './kinds.ts';

/**
 * THE ONLY WRITER OF LEARNED ENTRIES (docs/plans/LEARNING.md 3.2; decision 46). It is imported by `review-log.ts` and by nothing else (apps/api/test/learning-no-writer-path.unit.test.ts scans for it), and it is
 * called only from `recordReview`, for a REAL PERSON (`user:<uuid>`), on an RFQ, for a wired kind. So an entry cannot come from mail text, a file, a model's output, a reader, a system actor or a null user: the
 * database also refuses a row with no real `created_by` (NOT NULL, foreign key to app_user).
 * It is not exported from the package index.
 *
 * What a review does to an entry (the review's value is compared with the entry's):
 *   no entry yet            made: streak 1 (this review), state learning
 *   the same value          streak + 1, agreed by this person, this RFQ in the streak's set. If the person SAW the value as recommended and accepted it ("accepted as shown") it is counted as `accepted` and does NOT
 *                           measure accuracy; if they did not see it (the stage was not reached, the blind check, a different screen) it is an unseen agreement and measures (`measured_streak`).
 *   another value           a correction: corrections + 1, streak 0, measured streak 0, state back to learning, the new value kept as the candidate.
 *   revoked                 nothing changes: a revoked entry stays revoked.
 * Paused company, Aqeel card click, a review with no RFQ, or an actor that is not a person: nothing changes at all.
 */
export interface Prepared { acceptedAsShown: boolean; commit: (reviewLogId: number) => Promise<void> }

const SHORT_WORDS = 6;
function displayOf(kind: string, phrase: string): string | null {
  const rule = KIND_RULES[kind as keyof typeof KIND_RULES];
  const p = phrase.trim().replace(/\s+/g, ' ');
  if (!rule || rule.display === 'none') return null;
  if (rule.display === 'partner') return p.slice(0, 300) || null;
  return p.length <= 120 && p.split(' ').length <= SHORT_WORDS ? p : null;   // a short name or place only: never a customer's sentence
}

export async function prepareLearning(tx: Tx, o: { kind: string; field: string | null; learn: LearnInput; userId: string; rfqId: string | null; basis: string; via: string }): Promise<Prepared | null> {
  if (o.basis !== 'person' || o.via !== 'web' || !o.rfqId) return null;
  if (!isWired(o.kind) || !KIND_RULES[o.kind]!.learnable) return null;
  if (await isPaused(tx)) return null;
  const field = o.field ?? '';
  let entry: EntryRow | null;
  if (o.learn.entryId) {
    // a later edit of a value a recommendation put on this RFQ: the entry is the one that was applied here (same kind and field), found by its id
    entry = (await tx.query(`SELECT ${ENTRY_COLS} FROM learned_entry WHERE id = $1 AND kind = $2 AND field = $3 FOR UPDATE`, [o.learn.entryId, o.kind, field])).rows[0] as EntryRow | undefined ?? null;
    if (!entry) return null;
  } else {
    const hash = await keyHash(tx, o.learn.phrase, { create: true });   // only a review makes the company's secret
    if (!hash || !normalisePhrase(o.learn.phrase)) return null;
    entry = await findEntry(tx, { kind: o.kind, field, scope: o.learn.scope, mode: o.learn.mode ?? '', hash }, true);
    if (!entry) {
      const ref = { kind: o.kind, field, scope: o.learn.scope, mode: o.learn.mode ?? '', hash };
      const rfqId = o.rfqId;
      return { acceptedAsShown: false, commit: async (logId: number) => { await create(tx, { ...ref, userId: o.userId, rfqId, learn: o.learn, logId, display: displayOf(o.kind, o.learn.phrase) }); } };
    }
  }
  const use = (await tx.query(`SELECT status, value, shown_to FROM entry_use WHERE entry_id = $1 AND rfq_id = $2 AND target = $3`, [entry.id, o.rfqId, o.learn.target])).rows[0] as { status: string; value: unknown; shown_to: string | null } | undefined;
  // "seen": the server showed THIS person this value on this RFQ, and the review is compared with the value that was shown (not with what the entry says today)
  const shown = use?.status === 'shown' && use.shown_to === o.userId;
  const equal = sameValue(entry.value, o.learn.value);
  const accepted = !!shown && entry.state !== 'revoked' && sameValue(use!.value, o.learn.value);
  const rfqId = o.rfqId;
  const e = entry;
  return { acceptedAsShown: accepted, commit: async (logId: number) => { await update(tx, e, { userId: o.userId, rfqId, learn: o.learn, equal, accepted, logId }); } };
}

async function privateTo(tx: Tx, rfqId: string): Promise<string | null> {
  const r = (await tx.query(`SELECT m.user_id FROM rfq r JOIN mailbox m ON m.id = r.source_mailbox_id AND m.tenant_id = r.tenant_id WHERE r.id = $1 AND r.source = 'own_mailbox' AND m.kind = 'personal'`, [rfqId])).rows[0];
  return (r?.user_id as string | undefined) ?? null;
}

const val = (v: unknown) => JSON.stringify(v ?? null);

async function create(tx: Tx, c: { kind: string; field: string; scope: { type: string; ref: string }; mode: string; hash: string; userId: string; rfqId: string; learn: LearnInput; logId: number; display: string | null }): Promise<void> {
  const row = (await tx.query(
    `INSERT INTO learned_entry (tenant_id, kind, field, ctx_type, ctx_ref, mode, key_hash, key_display, value, agreements, streak, streak_rfqs, agreed_by, private_to, created_by)
     VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, 1, 1, $9, $10, $11, $12) RETURNING id`,
    [c.kind, c.field, c.scope.type, c.scope.ref, c.mode, c.hash, c.display, val(c.learn.value), [c.rfqId], [c.userId], await privateTo(tx, c.rfqId), c.userId])).rows[0];
  await tx.query(`INSERT INTO entry_review (tenant_id, entry_id, review_log_id, outcome, rfq_id) VALUES (app_current_tenant(), $1, $2, 'created', $3)`, [row.id, c.logId, c.rfqId]);
  await audit(tx, { actor: `user:${c.userId}`, action: 'learning.entry_created', entity: 'learned_entry', entityId: row.id as string, data: { kind: c.kind, field: c.field } });
}

const cap = <T>(a: T[], x: T, n: number): T[] => (a.includes(x) ? a : [...a, x].slice(-n));

async function update(tx: Tx, e: EntryRow, u: { userId: string; rfqId: string; learn: LearnInput; equal: boolean; accepted: boolean; logId: number }): Promise<void> {
  if (e.state === 'revoked') return;
  let outcome: 'agree' | 'agree_unseen' | 'accepted_as_shown' | 'correct';
  if (u.equal) {
    const by = cap(e.agreed_by, u.userId, 20);
    // a second person agreeing makes a private entry visible to the company
    const priv = e.private_to && e.private_to !== u.userId ? null : e.private_to;
    if (e.streak_rfqs.includes(u.rfqId)) {
      // one RFQ counts once toward "agreeing reviews": a repeat on the same RFQ is recorded and counts for nothing more
      outcome = 'agree';
      await tx.query(`UPDATE learned_entry SET agreed_by = $2, private_to = $3, last_review_at = now() WHERE id = $1`, [e.id, by, priv]);
    } else {
      outcome = u.accepted ? 'accepted_as_shown' : 'agree_unseen';
      await tx.query(
        `UPDATE learned_entry SET agreements = agreements + 1, agreements_unseen = agreements_unseen + $2, accepted = accepted + $3, streak = streak + 1, measured_streak = measured_streak + $2,
                streak_rfqs = $4, agreed_by = $5, private_to = $6, last_review_at = now(), last_used_at = CASE WHEN $3 = 1 THEN now() ELSE last_used_at END WHERE id = $1`,
        [e.id, outcome === 'agree_unseen' ? 1 : 0, outcome === 'accepted_as_shown' ? 1 : 0, cap(e.streak_rfqs, u.rfqId, 100), by, priv]);
    }
    if (u.accepted) await tx.query(`UPDATE entry_use SET status = 'accepted', ended_at = now(), ended_by = $4 WHERE entry_id = $1 AND rfq_id = $2 AND target = $3 AND status = 'shown'`, [e.id, u.rfqId, u.learn.target, u.userId]);
    else await tx.query(`UPDATE entry_use SET status = 'corrected', ended_at = now(), ended_by = $4 WHERE entry_id = $1 AND rfq_id = $2 AND target = $3 AND status = 'shown' AND shown_to = $4`, [e.id, u.rfqId, u.learn.target, u.userId]);   // the person answered something other than what was shown
    await graduate(tx, e.id, u.userId);
  } else {
    outcome = 'correct';
    const wasTrusted = e.state === 'trusted';
    await tx.query(
      `UPDATE learned_entry SET corrections = corrections + 1, streak = 0, measured_streak = 0, streak_rfqs = '{}', agreed_by = $2, state = 'learning', value = $3, last_review_at = now(),
              demoted_at = CASE WHEN state = 'trusted' THEN now() ELSE demoted_at END, demoted_reason = CASE WHEN state = 'trusted' THEN 'correction' ELSE demoted_reason END WHERE id = $1`,
      [e.id, [u.userId], val(u.learn.value)]);
    // what the person saw (or what was applied earlier on this RFQ) and then changed is a correction of that use
    await tx.query(`UPDATE entry_use SET status = 'corrected', ended_at = now(), ended_by = $4 WHERE entry_id = $1 AND rfq_id = $2 AND target = $3 AND status IN ('shown', 'accepted')`, [e.id, u.rfqId, u.learn.target, u.userId]);
    if (wasTrusted) await audit(tx, { actor: `user:${u.userId}`, action: 'learning.entry_demoted', entity: 'learned_entry', entityId: e.id, data: { kind: e.kind, reason: 'correction' } });
  }
  await tx.query(`INSERT INTO entry_review (tenant_id, entry_id, review_log_id, outcome, rfq_id) VALUES (app_current_tenant(), $1, $2, $3, $4) ON CONFLICT DO NOTHING`, [e.id, u.logId, outcome, u.rfqId]);
}
