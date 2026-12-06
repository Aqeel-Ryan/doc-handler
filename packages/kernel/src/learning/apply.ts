import { createHash } from 'node:crypto';
import type { Tx } from '@spot/db';
import { limitingWords } from '../limiting-words.ts';
import { KIND_RULES, BLIND_ONE_IN, SUGGEST_AFTER, SUGGEST_RFQS, isWired } from './kinds.ts';
import { keyHash, normalisePhrase } from './key.ts';

/**
 * APPLYING A LEARNED ENTRY: ONE function decides, with every guard of docs/plans/LEARNING.md 3.6 (and decision 46), whether an entry may be shown to a person now. Learned entries are applied by CODE after the
 * reading and NEVER go into a model prompt (nothing in this directory imports a model client; a test scans for it). Reading only: this file never changes an entry's counts (the writer is entries.ts,
 * reachable only from recordReview); it records what the SERVER showed on an RFQ (`entry_use`), which is what makes "seen" a fact of the server and not a claim of the client.
 */
export const USER_ACTOR = /^user:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
export const userIdOf = (actor: string): string | null => USER_ACTOR.exec(actor)?.[1]?.toLowerCase() ?? null;

export type ScopeType = 'company' | 'partner' | 'customer' | 'sender' | 'mailbox';
export interface Scope { type: ScopeType; ref: string }
export type PlaceMode = 'sea' | 'air' | 'road';
/** The kind of place a lane's mode asks for (the key of a place word includes it: a port and an airport are different words). */
export const placeModeOf = (mode: string | null | undefined): PlaceMode => (mode === 'AIR' ? 'air' : mode === 'FTL' || mode === 'LTL' ? 'road' : 'sea');
/** What a review hands the learning: the words as written, what the person settled on, where the words came from, and where on the RFQ the value goes. */
export interface LearnInput {
  phrase: string; value: unknown; scope: Scope; target: string; mode?: PlaceMode;
  /** Set only by `noteAppliedEdit`: the entry a recommendation on this RFQ came from. Then the phrase and scope are the entry's own, and the entry must be of the same kind and field as the review. */
  entryId?: string;
}

export interface EntryRow {
  id: string; kind: string; field: string; ctx_type: string; ctx_ref: string; mode: string; key_hash: string; key_display: string | null; value: unknown; state: 'learning' | 'trusted' | 'revoked';
  agreements: number; agreements_unseen: number; accepted: number; corrections: number; unresolved: number; streak: number; measured_streak: number; streak_rfqs: string[]; agreed_by: string[];
  private_to: string | null; created_by: string; created_at: Date; last_review_at: Date; last_used_at: Date | null; demoted_at: Date | null; demoted_reason: string | null; revoked_by: string | null; revoked_at: Date | null;
}
export const ENTRY_COLS = `id, kind, field, ctx_type, ctx_ref, mode, key_hash, key_display, value, state, agreements, agreements_unseen, accepted, corrections, unresolved, streak, measured_streak, streak_rfqs, agreed_by, private_to, created_by, created_at, last_review_at, last_used_at, demoted_at, demoted_reason, revoked_by, revoked_at`;

/** The blind check: a hash of the entry id and the RFQ id, so it is the same every time for the same pair (a test can force it) and nobody can pick which uses are blank. */
export function isBlank(entryId: string, rfqId: string): boolean {
  const h = createHash('sha256').update(`${entryId}:${rfqId}`).digest();
  return h.readUInt32BE(0) % BLIND_ONE_IN === 0;
}

export type Refusal = 'system_actor' | 'not_learnable' | 'paused' | 'empty_phrase' | 'no_entry' | 'revoked' | 'limiting_words' | 'too_few' | 'two_person' | 'private' | 'unresolved' | 'blind' | 'same_as_read' | 'ended_on_rfq';
export interface Facts { paused: boolean; userId: string | null; coordinators: number; /** the words as read, checked for limiting words */ text: string; resolves: boolean; rfqId: string }

/** THE guard function: pure. Is this entry allowed to be shown to this person, on this RFQ, now? Returns null when yes, else the first reason. */
export function guardEntry(e: Pick<EntryRow, 'id' | 'kind' | 'state' | 'streak' | 'streak_rfqs' | 'agreed_by' | 'private_to'>, f: Facts): Refusal | null {
  if (!f.userId) return 'system_actor';
  if (!isWired(e.kind) || !KIND_RULES[e.kind]!.learnable) return 'not_learnable';
  if (f.paused) return 'paused';
  if (e.state === 'revoked') return 'revoked';
  if (limitingWords(f.text).length > 0) return 'limiting_words';
  if (e.state === 'learning' && (e.streak < SUGGEST_AFTER || new Set(e.streak_rfqs).size < SUGGEST_RFQS)) return 'too_few';
  if (KIND_RULES[e.kind]!.twoPerson && f.coordinators > 1 && new Set(e.agreed_by).size < 2) return 'two_person';
  if (e.private_to && e.private_to !== f.userId) return 'private';
  if (!f.resolves) return 'unresolved';
  if (isBlank(e.id, f.rfqId)) return 'blind';
  return null;
}

export async function isPaused(tx: Tx): Promise<boolean> { return (await tx.query(`SELECT learning_paused AS p FROM company_setting`)).rows[0]?.p === true; }
export async function trustedKinds(tx: Tx): Promise<string[]> { return ((await tx.query(`SELECT learning_trusted_kinds AS k FROM company_setting`)).rows[0]?.k as string[] | undefined) ?? []; }
/** Active people who work RFQs: a coordinator, or an Owner the Admin marked as also a coordinator. */
export async function activeCoordinators(tx: Tx): Promise<number> {
  return Number((await tx.query(`SELECT count(*) AS n FROM app_user WHERE status = 'active' AND (role = 'coordinator' OR (role = 'owner' AND also_coordinator))`)).rows[0].n);
}

export async function findEntry(tx: Tx, k: { kind: string; field: string; scope: Scope; mode?: string; hash: string }, lock = false): Promise<EntryRow | null> {
  const r = await tx.query(`SELECT ${ENTRY_COLS} FROM learned_entry WHERE kind = $1 AND field = $2 AND ctx_type = $3 AND ctx_ref = $4 AND mode = $5 AND key_hash = $6${lock ? ' FOR UPDATE' : ''}`,
    [k.kind, k.field, k.scope.type, k.scope.ref, k.mode ?? '', k.hash]);
  return (r.rows[0] as EntryRow | undefined) ?? null;
}

export interface Suggestion {
  entryId: string; kind: string; field: string; target: string; value: unknown;
  /** true: shown with the "recommended" mark. false: the Owner has switched the kind on and the entry graduated (shown without the mark, still with "from N earlier reviews"). */
  recommended: boolean;
  /** "from N earlier reviews": the agreeing reviews in the entry's streak. */
  from: number;
}
export interface SuggestionQuery {
  kind: string; field: string; scope: Scope; mode?: PlaceMode; phrase: string; rfqId: string; actor: string; target: string;
  /** The words as read, for the limiting-words guard (default: the phrase). */
  text?: string;
  /** The value as the reader gave it: a learned value equal to it adds nothing and is not shown (image words). */
  readValue?: unknown;
  /** The learned value must still resolve today (a LOCODE that exists, a customer that can be read, a partner that is switched on, a unit in the list). */
  resolves: (value: unknown) => Promise<boolean>;
  /**
   * 'peek' (default): READ-ONLY, what a screen's request builds: nothing is written (no shown record, no counter, no secret made). With no learning key or no secret yet there is simply nothing.
   * 'show': the screen reports what it displayed (POST .../suggestions/shown): the value is recorded as shown TO THIS PERSON, which is what makes their later review "of a value they saw".
   * 'accept': the person pressed the screen's own button: only a suggestion that was shown to THIS person, and whose shown value is still the entry's, comes back; nothing is recorded.
   */
  as?: 'peek' | 'show' | 'accept';
}

const stable = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
export const sameValue = (a: unknown, b: unknown): boolean => stable(typeof a === 'string' ? a.trim().toLowerCase() : a) === stable(typeof b === 'string' ? b.trim().toLowerCase() : b);

/**
 * What may be shown now for this words/field/context on this RFQ, or null. An entry already corrected or undone on this RFQ is never shown there again.
 * The same guards for every mode; only 'show' writes (and counts a value that no longer resolves).
 */
export async function suggestionFor(tx: Tx, q: SuggestionQuery): Promise<Suggestion | null> {
  const userId = userIdOf(q.actor);
  const as = q.as ?? 'peek';
  if (!userId || !isWired(q.kind) || !KIND_RULES[q.kind]!.learnable) return null;
  if (await isPaused(tx)) return null;
  if (!normalisePhrase(q.phrase)) return null;
  const hash = await keyHash(tx, q.phrase);   // never makes the secret
  if (!hash) return null;
  const e = await findEntry(tx, { kind: q.kind, field: q.field, scope: q.scope, mode: q.mode, hash });
  if (!e) return null;
  const use = (await tx.query(`SELECT status, value, shown_to FROM entry_use WHERE entry_id = $1 AND rfq_id = $2 AND target = $3`, [e.id, q.rfqId, q.target])).rows[0] as { status: string; value: unknown; shown_to: string | null } | undefined;
  if (use && (use.status === 'corrected' || use.status === 'undone')) return null;
  // the value is looked at only when the cheap guards pass (a lookup per entry)
  const cheap = guardEntry(e, { paused: false, userId, coordinators: await activeCoordinators(tx), text: q.text ?? q.phrase, resolves: true, rfqId: q.rfqId });
  if (cheap) return null;
  const trusted = e.state === 'trusted';
  const out: Suggestion = { entryId: e.id, kind: e.kind, field: e.field, target: q.target, value: e.value, recommended: !trusted, from: e.streak };
  if (as === 'accept') {
    // what the person was shown (the value in the record, not the entry's value of today) must still be what the entry says
    if (!use || use.status !== 'shown' || use.shown_to !== userId || !sameValue(use.value, e.value)) return null;
    return out;
  }
  if (!(await q.resolves(e.value))) { if (as === 'show') await tx.query(`UPDATE learned_entry SET unresolved = unresolved + 1 WHERE id = $1`, [e.id]); return null; }
  if (q.readValue !== undefined && sameValue(q.readValue, e.value)) return null;
  if (as === 'show') {
    await tx.query(
      `INSERT INTO entry_use (tenant_id, entry_id, rfq_id, target, value, status, recommended, from_count, shown_to) VALUES (app_current_tenant(), $1, $2, $3, $4, 'shown', $5, $6, $7)
       ON CONFLICT (tenant_id, entry_id, rfq_id, target) DO UPDATE SET value = EXCLUDED.value, recommended = EXCLUDED.recommended, from_count = EXCLUDED.from_count, shown_to = EXCLUDED.shown_to, shown_at = now() WHERE entry_use.status = 'shown'`,
      [e.id, q.rfqId, q.target, JSON.stringify(e.value), !trusted, e.streak, userId]);
  }
  return out;
}

/** What the server recorded as shown on this RFQ to this person and has not yet been accepted, corrected or undone. */
export async function shownCount(tx: Tx, rfqId: string, userId: string, except: readonly string[] = []): Promise<number> {
  return Number((await tx.query(`SELECT count(*) AS n FROM entry_use WHERE rfq_id = $1 AND shown_to = $2 AND status = 'shown' AND NOT (target = ANY($3::text[]))`, [rfqId, userId, [...except]])).rows[0].n);
}
