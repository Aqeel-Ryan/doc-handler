import type { Tx } from '@spot/db';
import { audit } from '@spot/kernel';
import { QuotingError } from '../errors.ts';

/**
 * A coordinator's OWN margin memory (decision 77): the personal default and the margin remembered per customer and lane. Every function takes the signed-in person's id and works only on that
 * person's rows: there is no way to name another person. The audit entries carry no figure (a margin is price-bearing and is read by nobody but its owner and, per quotation, their manager).
 */
export interface CustomerMarginView {
  id: string; mode: string; originLocode: string; originName: string | null; destLocode: string; destName: string | null; marginPct: number; setHow: 'quoted' | 'edited'; updatedAt: string;
}

const bad = (m: string): never => { throw new QuotingError('invalid', m); };
/** 0 up to (not including) 100, two decimals. */
export function cleanMargin(v: unknown): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v >= 100) bad('Give a margin on cost from 0 up to (not including) 100 percent.');
  return Math.round((v as number) * 100) / 100;
}

export async function getPersonalDefaultMargin(tx: Tx, userId: string): Promise<number | null> {
  const v = (await tx.query(`SELECT default_margin_pct FROM app_user WHERE id = $1`, [userId])).rows[0]?.default_margin_pct;
  return v == null ? null : Number(v);
}

/** Sets (or clears, with null) the person's own default margin. */
export async function setPersonalDefaultMargin(tx: Tx, userId: string, pct: unknown): Promise<number | null> {
  const v = pct === null ? null : cleanMargin(pct);
  const r = await tx.query(`UPDATE app_user SET default_margin_pct = $2 WHERE id = $1`, [userId, v]);
  if (!r.rowCount) throw new QuotingError('not_found', 'That person could not be found.');
  await audit(tx, { actor: `user:${userId}`, action: 'margin.default_set', entity: 'app_user', entityId: userId, data: { cleared: v === null } });
  return v;
}

const SELECT = `SELECT m.id, m.mode, m.origin_locode, o.name AS origin_name, m.dest_locode, d.name AS dest_name, m.margin_pct, m.set_how, m.updated_at
  FROM customer_margin m LEFT JOIN ref_unlocode o ON o.code = m.origin_locode LEFT JOIN ref_unlocode d ON d.code = m.dest_locode`;
const view = (r: Record<string, any>): CustomerMarginView => ({
  id: r.id, mode: r.mode, originLocode: r.origin_locode ?? '', originName: r.origin_name ?? null, destLocode: r.dest_locode ?? '', destName: r.dest_name ?? null,
  marginPct: Number(r.margin_pct), setHow: r.set_how, updatedAt: new Date(r.updated_at).toISOString(),
});

/** The person's remembered margins for one customer, newest first. Another person's rows are never returned. */
export async function listCustomerMargins(tx: Tx, userId: string, customerId: string): Promise<CustomerMarginView[]> {
  return (await tx.query(`${SELECT} WHERE m.customer_id = $1 AND m.user_id = $2 ORDER BY m.updated_at DESC, m.id`, [customerId, userId])).rows.map(view);
}

/** The person types a remembered margin by hand (set_how 'edited'). Only the person's own row can be edited. */
export async function editCustomerMargin(tx: Tx, userId: string, customerId: string, id: string, pct: unknown): Promise<CustomerMarginView> {
  const v = cleanMargin(pct);
  const r = await tx.query(`UPDATE customer_margin SET margin_pct = $4, set_how = 'edited', updated_at = now() WHERE id = $1 AND customer_id = $2 AND user_id = $3 RETURNING id`, [id, customerId, userId, v]);
  if (!r.rowCount) throw new QuotingError('not_found', 'That remembered margin could not be found.');
  await audit(tx, { actor: `user:${userId}`, action: 'margin.customer_edited', entity: 'customer_margin', entityId: id, data: { customer_id: customerId } });
  return view((await tx.query(`${SELECT} WHERE m.id = $1`, [id])).rows[0]!);
}

/** The person removes one of their remembered margins (the next suggestion then falls to the next source). */
export async function removeCustomerMargin(tx: Tx, userId: string, customerId: string, id: string): Promise<void> {
  const r = await tx.query(`DELETE FROM customer_margin WHERE id = $1 AND customer_id = $2 AND user_id = $3 RETURNING id`, [id, customerId, userId]);
  if (!r.rowCount) throw new QuotingError('not_found', 'That remembered margin could not be found.');
  await audit(tx, { actor: `user:${userId}`, action: 'margin.customer_removed', entity: 'customer_margin', entityId: id, data: { customer_id: customerId } });
}
