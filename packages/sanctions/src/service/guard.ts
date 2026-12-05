import type { Tx } from '@spot/db';
import { NO_LISTS_LINE, NO_REVIEWER_LINE, SanctionsError } from './errors.ts';
import { listsStatus, type ListStatusRow } from './lists.ts';
import { HIT_SELECT, hitView, MEMBER_SQL, rfqPartnerIds, screenRfq, SUBJECT_KINDS, type HitView } from './screen.ts';

/**
 * The sanctions guard. A name check against the loaded lists, not clearance.
 *  - blocked: any open hit on the RFQ's parties, or a confirmed match (which stopped the RFQ).
 *  - no lists loaded: the exact line below, and it never blocks.
 *  - stale lists: a warning on every send.
 *  - a hit whose subject kind is not one this code knows blocks (fails closed): a new kind of subject can never slip past an old guard.
 */
export interface SanctionsStatus {
  blocked: boolean; openHits: HitView[]; confirmedHits: HitView[]; noLists: boolean; staleLists: ListStatusRow[]; notScreenedLine: string | null; confirmedMatch: boolean;
  lastScreening: { at: Date; result: string } | null;
}

/** Does this hit stop a send? Open and confirmed ones do; so does ANY hit of a subject kind this code does not know, whatever its status. */
export const hitBlocks = (h: { status: string; subjectKind: string }): boolean => !SUBJECT_KINDS.includes(h.subjectKind as never) || h.status === 'open' || h.status === 'confirmed';

export async function sanctionsStatus(tx: Tx, rfqId: string, now: Date = new Date()): Promise<SanctionsStatus> {
  if (!(await tx.query(`SELECT 1 FROM rfq WHERE id = $1`, [rfqId])).rowCount) throw new SanctionsError('not_found', 'That could not be found.');
  const partners = await rfqPartnerIds(tx, rfqId);
  const rows = (await tx.query(`${HIT_SELECT} WHERE ${MEMBER_SQL} AND h.status <> 'closed' ORDER BY (h.status = 'open') DESC, h.score DESC, h.created_at`, [rfqId, partners])).rows.map(hitView);
  const blocking = rows.filter(hitBlocks);
  const lists = await listsStatus(tx, now);
  const last = (await tx.query(`SELECT screened_at, result FROM sanction_screening WHERE rfq_id = $1 OR (subject_kind = 'rfq' AND subject_id = $1) ORDER BY screened_at DESC, id DESC LIMIT 1`, [rfqId])).rows[0];
  const confirmedMatch = rows.some((h) => h.status === 'confirmed');
  return {
    blocked: blocking.length > 0, openHits: blocking.filter((h) => h.status !== 'confirmed'), confirmedHits: blocking.filter((h) => h.status === 'confirmed'), noLists: lists.noLists, staleLists: lists.staleLists,
    notScreenedLine: lists.noLists ? NO_LISTS_LINE : null, confirmedMatch, lastScreening: last ? { at: last.screened_at, result: last.result } : null,
  };
}

/** True when no active user is named a sanctions reviewer (the Owner names them). With lists loaded this is a warning for the Owner; with a match it is a line for the coordinator. */
export async function noReviewerNamed(tx: Tx): Promise<boolean> {
  return !(await tx.query(`SELECT 1 FROM app_user WHERE sanctions_reviewer AND status = 'active' LIMIT 1`)).rowCount;
}

export class SanctionsBlocked extends Error {
  constructor(readonly hits: HitView[], readonly confirmedMatch = false) {
    super(confirmedMatch ? 'A confirmed sanctions match stopped this RFQ. Nothing can be sent for it.' : `A possible sanctions match is waiting for review (${hits.length}). Nothing can be sent until it is decided.`);
    this.name = 'SanctionsBlocked';
  }
}

/** Throws SanctionsBlocked (with the hits) when the RFQ is blocked. Reads only; screen first when the RFQ may have changed (sanctionsGuard does). */
export async function assertCanSend(tx: Tx, rfqId: string, now: Date = new Date()): Promise<SanctionsStatus> {
  const s = await sanctionsStatus(tx, rfqId, now);
  if (s.blocked) throw new SanctionsBlocked([...s.openHits, ...s.confirmedHits], s.confirmedMatch);
  return s;
}

export type GuardResult = { ok: true; warnings: string[]; notScreened: string | null } | { ok: false; reason: string; hits: HitView[]; noReviewer: boolean };
const staleWarning = (l: ListStatusRow, max: number) => `The sanctions list “${l.name}” is ${l.ageDays} days old (more than the ${max} days you allow): the check may miss recent additions.`;

/**
 * The shape the quoting package calls at send time: screen the RFQ now (trigger 'send'), then answer. Never throws for a block: { ok: false, reason, hits }.
 * Warnings (stale lists) go on every send; notScreened carries the "lists not loaded" line (and is never a block).
 */
export async function sanctionsGuard(tx: Tx, a: { rfqId: string; actor?: string; now?: Date }): Promise<GuardResult> {
  const now = a.now ?? new Date();
  await screenRfq(tx, a.actor ?? 'system:sanctions', a.rfqId, 'send');
  const s = await sanctionsStatus(tx, a.rfqId, now);
  if (s.blocked) {
    const noReviewer = await noReviewerNamed(tx);
    const base = new SanctionsBlocked(s.openHits, s.confirmedMatch).message;
    return { ok: false, reason: noReviewer ? `${base} ${NO_REVIEWER_LINE}` : base, hits: [...s.openHits, ...s.confirmedHits], noReviewer };
  }
  const max = (await listsStatus(tx, now)).maxAgeDays;
  return { ok: true, warnings: s.staleLists.map((l) => staleWarning(l, max)), notScreened: s.notScreenedLine };
}
