// The person, the one visibility rule (rfqVisibleSql) and the typed refusal every tool uses.
import type { Db, Tx } from '@spot/db';
import { withTenant } from '@spot/db';
import { can } from '@spot/access';
import { canEditRfq, rfqVisibleSql, type Viewer } from '@spot/kernel';
import { REFERENCE_RE, t, UUID_RE, type Lang } from '../text.ts';

export interface AqeelUser { id: string; role: 'owner' | 'coordinator'; sanctionsReviewer?: boolean; language?: string }

/** A "no" with words for the person, in both languages. */
export class ToolRefusal extends Error { constructor(readonly en: string, readonly ar: string) { super(en); } say(l: Lang): string { return t(l, this.en, this.ar); } }

export async function viewerOf(tx: Tx, user: AqeelUser): Promise<Viewer> {
  const v = (await tx.query(`SELECT rfq_visibility FROM company_setting`)).rows[0]?.rfq_visibility ?? 'own_and_unassigned';
  return { userId: user.id, role: user.role, visibility: v };
}

/** A hidden RFQ and a missing one give the identical words. */
export const rfqNotFound = (said: string) => new ToolRefusal(`I could not find an RFQ “${said}” that you can open.`, `لم أجد طلب تسعير «${said}» يمكنك فتحه.`);

export async function loadVisibleRfq(tx: Tx, user: AqeelUser, idOrReference: string): Promise<Record<string, any>> {
  const value = idOrReference.trim();
  const byId = UUID_RE.test(value);
  const reference = value.toUpperCase().replace(/^RFQ[- ]?(\d{4})[- ]?/, 'RFQ-$1-');
  if (!byId && !REFERENCE_RE.test(reference)) throw rfqNotFound(value);
  const v = await viewerOf(tx, user);
  const r = (await tx.query(`SELECT r.* FROM rfq r WHERE ${byId ? 'r.id = $2::uuid' : 'r.reference = $2'} AND ${rfqVisibleSql(v, 1)}`, [user.id, byId ? value : reference])).rows[0];
  if (!r) throw rfqNotFound(value);
  return r;
}

export const mayEdit = (user: AqeelUser, r: Record<string, any>): boolean =>
  canEditRfq({ userId: user.id, role: user.role }, { assignee_id: r.assignee_id, created_by_id: r.created_by_id, forwarded_by_id: r.forwarded_by_id, requested_by_id: r.requested_by_id, passed_from_id: r.passed_from_id });

export function mustWork(user: AqeelUser, r: Record<string, any>): void {
  if (!can(user, 'rfq.work') || !mayEdit(user, r)) throw new ToolRefusal(`${r.reference} is not yours to change.`, `${r.reference} ليس من صلاحيتك تعديله.`);
}

export type Run = <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;
export const runIn = (db: Db, tenantId: string): Run => (fn) => withTenant(db, tenantId, fn);
