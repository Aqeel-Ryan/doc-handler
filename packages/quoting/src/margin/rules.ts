import { isCountryCode, type Tx } from '@spot/db';
import { audit } from '@spot/kernel';
import { QuotingError } from '../errors.ts';
import { markupResult, type MarkupResult } from './price.ts';

export const MARGIN_MODES = ['FCL', 'LCL', 'AIR', 'FTL', 'LTL'] as const;
export interface MarginRuleView { id: string; position: number; mode: string | null; originCountry: string | null; destCountry: string | null; customerId: string | null; customerName: string | null; marginPct: number; enabled: boolean; note: string | null; /** What this markup comes to on a cost of 1,000.00, so the screen can show the margin of the sell price and the profit beside it. */ example: MarkupResult }
export interface MarginRuleInput { mode?: string | null; originCountry?: string | null; destCountry?: string | null; customerId?: string | null; marginPct?: number; enabled?: boolean; note?: string | null }

const SELECT = `SELECT m.id, m.position, m.mode, trim(m.origin_country) AS origin_country, trim(m.dest_country) AS dest_country, m.customer_id, c.name AS customer_name, m.margin_pct, m.enabled, m.note
  FROM margin_rule m LEFT JOIN customer c ON c.tenant_id = m.tenant_id AND c.id = m.customer_id`;
const view = (r: Record<string, any>): MarginRuleView => ({ id: r.id, position: r.position, mode: r.mode, originCountry: r.origin_country, destCountry: r.dest_country, customerId: r.customer_id, customerName: r.customer_name, marginPct: Number(r.margin_pct), enabled: r.enabled, note: r.note, example: markupResult(EXAMPLE_COST, Number(r.margin_pct)) });
export const EXAMPLE_COST = 1000;
const bad = (m: string): never => { throw new QuotingError('invalid', m); };

function clean(i: MarginRuleInput): MarginRuleInput {
  const o: MarginRuleInput = {};
  if (i.mode !== undefined) { if (i.mode !== null && !(MARGIN_MODES as readonly string[]).includes(i.mode)) bad('The mode must be FCL, LCL, AIR, FTL or LTL, or left empty for every mode.'); o.mode = i.mode; }
  for (const k of ['originCountry', 'destCountry'] as const) {
    if (i[k] !== undefined) { const v = i[k] == null || i[k] === '' ? null : String(i[k]).trim().toUpperCase().replace(/^UK$/, 'GB'); if (v !== null && !/^[A-Z]{2}$/.test(v)) bad('A country is two letters, for example QA, or left empty for every country.'); if (v !== null && !isCountryCode(v)) bad('That is not a country code (two letters, for example QA).'); o[k] = v; }
  }
  if (i.customerId !== undefined) o.customerId = i.customerId || null;
  if (i.marginPct !== undefined) { if (typeof i.marginPct !== 'number' || !Number.isFinite(i.marginPct) || i.marginPct < 0 || i.marginPct >= 100) bad('The markup on cost must be from 0 up to (not including) 100 percent.'); o.marginPct = Math.round(i.marginPct * 100) / 100; }
  if (i.enabled !== undefined) o.enabled = !!i.enabled;
  if (i.note !== undefined) o.note = i.note == null || !String(i.note).trim() ? null : String(i.note).trim().slice(0, 300);
  return o;
}
async function customerOk(tx: Tx, id: string | null | undefined) {
  if (id && !(await tx.query(`SELECT 1 FROM customer WHERE id = $1`, [id])).rowCount) bad('That customer could not be found.');
}

/** The company's markup rules (table margin_rule) in order (first match wins). Anyone who works RFQs may read; only the Owner (margin.manage, checked by the API) writes. */
export async function listMarginRules(tx: Tx): Promise<MarginRuleView[]> { return (await tx.query(`${SELECT} ORDER BY m.position, m.created_at, m.id`)).rows.map(view); }

export async function createMarginRule(tx: Tx, actor: string, input: MarginRuleInput): Promise<MarginRuleView> {
  const c = clean(input);
  if (c.marginPct === undefined) bad('Give the markup on cost in percent.');
  await customerOk(tx, c.customerId);
  const pos = ((await tx.query(`SELECT COALESCE(max(position), 0) + 1 AS p FROM margin_rule`)).rows[0]!.p) as number;
  const id = (await tx.query(
    `INSERT INTO margin_rule (tenant_id, position, mode, origin_country, dest_country, customer_id, margin_pct, enabled, note, created_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
    [pos, c.mode ?? null, c.originCountry ?? null, c.destCountry ?? null, c.customerId ?? null, c.marginPct, c.enabled ?? true, c.note ?? null, actor])).rows[0]!.id as string;
  await audit(tx, { actor, action: 'margin_rule.created', entity: 'margin_rule', entityId: id, data: { ...c, position: pos } });
  return view((await tx.query(`${SELECT} WHERE m.id = $1`, [id])).rows[0]!);
}

export async function updateMarginRule(tx: Tx, actor: string, id: string, input: MarginRuleInput): Promise<MarginRuleView> {
  const c = clean(input);
  const cur = (await tx.query(`SELECT id FROM margin_rule WHERE id = $1 FOR UPDATE`, [id])).rows[0];
  if (!cur) throw new QuotingError('not_found', 'That markup rule could not be found.');
  await customerOk(tx, c.customerId);
  const cols: Record<string, unknown> = { mode: c.mode, origin_country: c.originCountry, dest_country: c.destCountry, customer_id: c.customerId, margin_pct: c.marginPct, enabled: c.enabled, note: c.note };
  const keys = Object.keys(cols).filter((k) => cols[k] !== undefined);
  if (keys.length) await tx.query(`UPDATE margin_rule SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1`, [id, ...keys.map((k) => cols[k])]);
  await audit(tx, { actor, action: 'margin_rule.updated', entity: 'margin_rule', entityId: id, data: { ...c } });
  return view((await tx.query(`${SELECT} WHERE m.id = $1`, [id])).rows[0]!);
}

export async function deleteMarginRule(tx: Tx, actor: string, id: string): Promise<void> {
  const r = await tx.query(`DELETE FROM margin_rule WHERE id = $1 RETURNING mode, margin_pct`, [id]);
  if (!r.rowCount) throw new QuotingError('not_found', 'That markup rule could not be found.');
  await audit(tx, { actor, action: 'margin_rule.deleted', entity: 'margin_rule', entityId: id, data: { mode: r.rows[0].mode, margin_pct: Number(r.rows[0].margin_pct) } });
}

/** Puts the rules in the order given (every rule of the company exactly once). */
export async function reorderMarginRules(tx: Tx, actor: string, ids: string[]): Promise<MarginRuleView[]> {
  const have = (await tx.query(`SELECT id FROM margin_rule FOR UPDATE`)).rows.map((r) => r.id as string);
  if (new Set(ids).size !== ids.length || ids.length !== have.length || !ids.every((i) => have.includes(i))) bad('Give every markup rule exactly once, in the order you want.');
  for (let i = 0; i < ids.length; i++) await tx.query(`UPDATE margin_rule SET position = $2 WHERE id = $1`, [ids[i], i + 1]);
  await audit(tx, { actor, action: 'margin_rule.reordered', entity: 'margin_rule', data: { order: ids } });
  return listMarginRules(tx);
}
