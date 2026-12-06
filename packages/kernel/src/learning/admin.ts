import { withoutTenant, withTenant, type Db, type Tx } from '@spot/db';
import { audit } from '../audit.ts';
import { ENTRY_COLS, isPaused, trustedKinds, type EntryRow } from './apply.ts';
import { graduate } from './graduation.ts';
import { IDLE_DEMOTE_DAYS, KIND_RULES, SUGGEST_AFTER, SUGGEST_RFQS, SWITCHABLE_KINDS, WIRED_KINDS } from './kinds.ts';

/**
 * THE SETTINGS LIST, REVOKE, PAUSE, THE PER-KIND SWITCH AND THE 180-DAY JOB (docs/plans/LEARNING.md 3.5, 3.9, question 14). None of this creates an entry or changes what an entry counted.
 *   Who sees the list: the Owner (every entry) and a coordinator (every entry that is not private to another person). The Admin and the Manager never.
 *   Who may revoke: the Owner, and a coordinator who may see the entry (its source: a customer is read by every coordinator; an entry learned from a personal mailbox only by that person). Never the Admin.
 *   Pause all learning: the Owner only. Nothing is applied or suggested, no entry changes state or counts; the review log keeps recording.
 *   The per-kind switch: the Owner only, default OFF. It decides only when the "recommended" mark is dropped (state 'trusted'), by counts and not by weeks.
 */
export interface EntryView {
  id: string; kind: string; field: string; scope: string; mode: string;
  /** The words a place was written as (place entries only: a place word is not personal). Null for every other kind: the list shows the value and the hash, never the words that were read (decisions 12 and 33). */
  shown: string | null; hash: string;
  /** The value in words a person reads (a customer's name for a customer pick). */
  valueLabel: string;
  value: unknown; state: 'learning' | 'recommended' | 'trusted' | 'revoked';
  agreements: number; accepted: number; corrections: number; streak: number; measured: number; threshold: number | null;
  lastUsedAt: string | null; createdAt: string; private: boolean;
}

export const stateOf = (e: Pick<EntryRow, 'state' | 'streak' | 'streak_rfqs'>): EntryView['state'] =>
  e.state === 'learning' && e.streak >= SUGGEST_AFTER && new Set(e.streak_rfqs).size >= SUGGEST_RFQS ? 'recommended' : e.state;

const view = (e: EntryRow, label: string): EntryView => ({
  id: e.id, kind: e.kind, field: e.field, scope: e.ctx_type, mode: e.mode, shown: e.kind === 'place' ? e.key_display : null, hash: e.key_hash.slice(0, 6), valueLabel: label, value: e.value, state: stateOf(e),
  agreements: e.agreements, accepted: e.accepted, corrections: e.corrections, streak: e.streak, measured: e.measured_streak, threshold: KIND_RULES[e.kind as keyof typeof KIND_RULES]?.threshold ?? null,
  lastUsedAt: e.last_used_at ? new Date(e.last_used_at).toISOString() : null, createdAt: new Date(e.created_at).toISOString(), private: !!e.private_to,
});

export async function listEntries(tx: Tx, viewer: { userId: string; owner: boolean }): Promise<EntryView[]> {
  const rows = (await tx.query(`SELECT ${ENTRY_COLS} FROM learned_entry WHERE ($2::boolean OR private_to IS NULL OR private_to = $1) ORDER BY kind, last_review_at DESC LIMIT 500`, [viewer.userId, viewer.owner])).rows as EntryRow[];
  const ids = [...new Set(rows.filter((r) => r.kind === 'customer_pick').map((r) => (r.value as { customerId?: string } | null)?.customerId).filter((x): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x)))];
  const names = new Map(ids.length ? (await tx.query(`SELECT id, name FROM customer WHERE id = ANY($1::uuid[])`, [ids])).rows.map((r) => [r.id as string, r.name as string]) : []);
  const label = (e: EntryRow): string => {
    const v = e.value;
    if (typeof v === 'string' || typeof v === 'number') return String(v);
    const id = (v as { customerId?: string } | null)?.customerId;
    return (id && names.get(id)) || '';
  };
  return rows.map((r) => view(r, label(r)));
}

export class LearningError extends Error { constructor(readonly code: 'not_found' | 'invalid', message: string) { super(message); } }

/** Revoke: the entry stops being applied or suggested for good; the uses on RFQs are marked undone. Audited. */
export async function revokeEntry(tx: Tx, entryId: string, actor: { userId: string; owner: boolean }): Promise<void> {
  const e = (await tx.query(`SELECT ${ENTRY_COLS} FROM learned_entry WHERE id = $1 FOR UPDATE`, [entryId])).rows[0] as EntryRow | undefined;
  // an entry the person may not see is "not found" (an entry private to someone else is not theirs to revoke)
  if (!e || (!actor.owner && e.private_to && e.private_to !== actor.userId)) throw new LearningError('not_found', 'That entry could not be found.');
  if (e.state === 'revoked') return;
  await tx.query(`UPDATE learned_entry SET state = 'revoked', revoked_by = $2, revoked_at = now() WHERE id = $1`, [entryId, actor.userId]);
  await tx.query(`UPDATE entry_use SET status = 'undone', ended_at = now(), ended_by = $2 WHERE entry_id = $1 AND status IN ('shown', 'accepted')`, [entryId, actor.userId]);
  await audit(tx, { actor: `user:${actor.userId}`, action: 'learning.entry_revoked', entity: 'learned_entry', entityId: entryId, data: { kind: e.kind, field: e.field, was: e.state } });
}

export interface LearningSettings { paused: boolean; kinds: Array<{ kind: string; wired: boolean; threshold: number | null; trusted: boolean; switchable: boolean; entries: number }> }
export async function learningSettings(tx: Tx): Promise<LearningSettings> {
  const on = await trustedKinds(tx);
  const counts = new Map((await tx.query(`SELECT kind, count(*)::int AS n FROM learned_entry WHERE state <> 'revoked' GROUP BY kind`)).rows.map((r) => [r.kind as string, r.n as number]));
  return { paused: await isPaused(tx), kinds: WIRED_KINDS.map((kind) => ({ kind, wired: true, threshold: KIND_RULES[kind].threshold, trusted: on.includes(kind), switchable: SWITCHABLE_KINDS.includes(kind), entries: counts.get(kind) ?? 0 })) };
}

export async function setPaused(tx: Tx, actor: { userId: string }, paused: boolean): Promise<void> {
  const was = await isPaused(tx);
  await tx.query(`UPDATE company_setting SET learning_paused = $1`, [paused]);
  if (was !== paused) await audit(tx, { actor: `user:${actor.userId}`, action: paused ? 'learning.paused' : 'learning.resumed', entity: 'company_setting', data: {} });
}

/** The Owner's per-kind switch. On: entries that already meet the strict count graduate now. Off: trusted entries of the kind go back to learning (and show the mark again). */
export async function setKindTrusted(tx: Tx, actor: { userId: string }, kind: string, on: boolean): Promise<void> {
  if (!(SWITCHABLE_KINDS as string[]).includes(kind)) throw new LearningError('invalid', 'That kind of review cannot be switched on.');
  if (await isPaused(tx)) throw new LearningError('invalid', 'Learning is paused. Resume it before changing a kind.');   // a paused company changes no entry
  const cur = await trustedKinds(tx);
  if (cur.includes(kind) === on) return;
  await tx.query(`UPDATE company_setting SET learning_trusted_kinds = $1`, [on ? [...cur, kind] : cur.filter((k) => k !== kind)]);
  let changed = 0;
  if (on) { for (const r of (await tx.query(`SELECT id FROM learned_entry WHERE kind = $1 AND state = 'learning'`, [kind])).rows) if (await graduate(tx, r.id as string, actor.userId)) changed++; }
  else changed = (await tx.query(`UPDATE learned_entry SET state = 'learning', demoted_at = now(), demoted_reason = 'switched_off' WHERE kind = $1 AND state = 'trusted'`, [kind])).rowCount ?? 0;
  await audit(tx, { actor: `user:${actor.userId}`, action: 'learning.kind_switched', entity: 'company_setting', data: { kind, on, entries_changed: changed } });
}

/**
 * The daily job (no mail is read): an entry nobody used or reviewed for 180 days goes back to learning with its streak reset, so a stale entry is not suggested. A paused company changes nothing.
 * Run per company inside withTenant; `demoteIdleAll` walks the companies.
 */
export async function demoteIdle(tx: Tx, now: Date): Promise<number> {
  if (await isPaused(tx)) return 0;
  const rows = (await tx.query(
    `UPDATE learned_entry SET state = 'learning', streak = 0, measured_streak = 0, streak_rfqs = '{}', demoted_at = $1, demoted_reason = 'idle_180'
      WHERE state <> 'revoked' AND (state = 'trusted' OR streak > 0) AND coalesce(last_used_at, last_review_at) < $1::timestamptz - make_interval(days => $2) RETURNING id, kind`, [now, IDLE_DEMOTE_DAYS])).rows;
  for (const r of rows) await audit(tx, { actor: 'system:learning', action: 'learning.entry_demoted', entity: 'learned_entry', entityId: r.id as string, data: { kind: r.kind, reason: 'idle_180' } });
  return rows.length;
}
export async function demoteIdleAll(db: Db, now = new Date()): Promise<number> {
  const tenants = await withoutTenant(db, async (tx) => (await tx.query(`SELECT tenant_id FROM company_directory`)).rows.map((r) => r.tenant_id as string));
  let n = 0;
  for (const id of tenants) {
    try { n += await withTenant(db, id, (tx) => demoteIdle(tx, now)); } catch (e) { console.error(`[worker] learning idle pass for a company failed: ${e instanceof Error ? e.message : 'failed'}`); }
  }
  return n;
}
