import { isCurrencyCode, type Tx } from '@spot/db';
import { audit, canonicalCurrency } from '@spot/kernel';
import { QuotingError } from '../errors.ts';
import { TARIFF_BASES, TARIFF_EQUIPMENT, TARIFF_MODES, type TariffBasis, type TariffLine } from './price.ts';

export interface TariffInput {
  locode?: string; mode?: string; equipmentKey?: string | null; label?: string; amount?: number; currency?: string; basis?: string; validFrom?: string; validTo?: string | null; note?: string | null; active?: boolean;
}
export interface TariffLineView extends TariffLine { placeName: string | null }

const bad = (m: string): never => { throw new QuotingError('invalid', m); };
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const SELECT = `SELECT t.id, t.locode, t.mode, t.equipment_key, t.label, t.amount, trim(t.currency) AS currency, t.basis, to_char(t.valid_from, 'YYYY-MM-DD') AS valid_from, to_char(t.valid_to, 'YYYY-MM-DD') AS valid_to,
  t.note, t.created_by, t.active, u.name AS place_name FROM destination_tariff t JOIN ref_unlocode u ON u.code = t.locode`;
const view = (r: Record<string, any>): TariffLineView => ({
  id: r.id, locode: r.locode, mode: r.mode, equipmentKey: r.equipment_key, label: r.label, amount: Number(r.amount), currency: r.currency, basis: r.basis as TariffBasis,
  validFrom: r.valid_from, validTo: r.valid_to, note: r.note, createdBy: r.created_by, active: r.active, placeName: r.place_name ?? null,
});

function clean(i: TariffInput, creating: boolean): TariffInput {
  const o: TariffInput = {};
  if (i.locode !== undefined) { const v = String(i.locode).trim().toUpperCase(); if (!/^[A-Z]{2}[A-Z2-9]{3}$/.test(v)) bad('The place is a UN/LOCODE such as QAHMD.'); o.locode = v; }
  if (i.mode !== undefined) { if (!(TARIFF_MODES as readonly string[]).includes(i.mode)) bad('The mode must be FCL, LCL, AIR, FTL or LTL.'); o.mode = i.mode; }
  if (i.equipmentKey !== undefined) {
    const v = i.equipmentKey == null || i.equipmentKey === '' ? null : String(i.equipmentKey).toUpperCase().replace(/\s+/g, '').replace('HQ', 'HC');
    if (v !== null && !(TARIFF_EQUIPMENT as readonly string[]).includes(v)) bad('The container size is one of 20GP, 40GP, 40HC, 20RF, 40RF, 20OT, 40OT, 20FR, 40FR, or left empty for every size.');
    o.equipmentKey = v;
  }
  if (i.label !== undefined) { const v = String(i.label).trim(); if (!v || v.length > 120) bad('Say what the charge is (up to 120 letters).'); o.label = v; }
  if (i.amount !== undefined) { if (typeof i.amount !== 'number' || !Number.isFinite(i.amount) || i.amount <= 0 || i.amount > 1e9) bad('The amount must be more than zero.'); o.amount = Math.round(i.amount * 100) / 100; }
  if (i.currency !== undefined) { const v = canonicalCurrency(String(i.currency)); if (!/^[A-Z]{3}$/.test(v) || !isCurrencyCode(v)) bad('The currency is a 3-letter code such as USD or QAR, one of the standard currency codes.'); o.currency = v; }
  if (i.basis !== undefined) { if (!(TARIFF_BASES as readonly string[]).includes(i.basis)) bad('The basis is not one Spot knows.'); o.basis = i.basis; }
  if (i.validFrom !== undefined) { if (!DATE.test(i.validFrom) || Number.isNaN(Date.parse(i.validFrom))) bad('Give the first day as a date (YYYY-MM-DD).'); o.validFrom = i.validFrom; }
  if (i.validTo !== undefined) { const v = i.validTo == null || i.validTo === '' ? null : i.validTo; if (v !== null && (!DATE.test(v) || Number.isNaN(Date.parse(v)))) bad('Give the last day as a date (YYYY-MM-DD), or leave it empty.'); o.validTo = v; }
  if (i.note !== undefined) o.note = i.note == null || !String(i.note).trim() ? null : String(i.note).trim().slice(0, 300);
  if (i.active !== undefined) o.active = !!i.active;
  if (creating) for (const [k, m] of [['locode', 'Give the place.'], ['mode', 'Give the mode.'], ['label', 'Say what the charge is.'], ['amount', 'Give the amount.'], ['currency', 'Give the currency.'], ['basis', 'Give the basis.']] as const) if (o[k] === undefined) bad(m);
  return o;
}
async function placeOk(tx: Tx, locode: string | undefined) {
  if (locode && !(await tx.query(`SELECT 1 FROM ref_unlocode WHERE code = $1`, [locode])).rowCount) bad('That place is not in the UN/LOCODE table.');
}
const uniq = (e: { code?: string; constraint?: string }) => e.code === '23505';

/** The company's destination tariff, by place and mode. Anyone signed in may read; only the Owner (tariff.manage, checked by the API) writes. */
export async function listTariff(tx: Tx): Promise<TariffLineView[]> {
  return (await tx.query(`${SELECT} ORDER BY t.locode, t.mode, t.equipment_key NULLS FIRST, lower(t.label), t.valid_from DESC`)).rows.map(view);
}

export async function createTariffLine(tx: Tx, actor: string, input: TariffInput): Promise<TariffLineView> {
  const c = clean(input, true);
  if (c.validFrom === undefined) bad('Give the first day the charge applies.');
  if (c.validTo && c.validTo < c.validFrom!) bad('The last day cannot be before the first day.');
  await placeOk(tx, c.locode);
  let id: string;
  try {
    id = (await tx.query(
      `INSERT INTO destination_tariff (tenant_id, locode, mode, equipment_key, label, amount, currency, basis, valid_from, valid_to, note, created_by, active)
       VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
      [c.locode, c.mode, c.equipmentKey ?? null, c.label, c.amount, c.currency, c.basis, c.validFrom, c.validTo ?? null, c.note ?? null, actor, c.active ?? true])).rows[0]!.id as string;
  } catch (e) { if (uniq(e as { code?: string })) bad('That charge is already in the tariff for the same place, mode, size and first day.'); throw e; }
  await audit(tx, { actor, action: 'tariff.created', entity: 'destination_tariff', entityId: id, data: { ...c } });
  return view((await tx.query(`${SELECT} WHERE t.id = $1`, [id])).rows[0]!);
}

export async function updateTariffLine(tx: Tx, actor: string, id: string, input: TariffInput): Promise<TariffLineView> {
  const c = clean(input, false);
  const cur = (await tx.query(`SELECT to_char(valid_from, 'YYYY-MM-DD') AS valid_from, to_char(valid_to, 'YYYY-MM-DD') AS valid_to FROM destination_tariff WHERE id = $1 FOR UPDATE`, [id])).rows[0];
  if (!cur) throw new QuotingError('not_found', 'That tariff line could not be found.');
  const from = c.validFrom ?? cur.valid_from, to = c.validTo !== undefined ? c.validTo : cur.valid_to;
  if (to && to < from) bad('The last day cannot be before the first day.');
  await placeOk(tx, c.locode);
  const cols: Record<string, unknown> = { locode: c.locode, mode: c.mode, equipment_key: c.equipmentKey, label: c.label, amount: c.amount, currency: c.currency, basis: c.basis, valid_from: c.validFrom, valid_to: c.validTo, note: c.note, active: c.active };
  const keys = Object.keys(cols).filter((k) => cols[k] !== undefined);
  try {
    if (keys.length) await tx.query(`UPDATE destination_tariff SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1`, [id, ...keys.map((k) => cols[k])]);
  } catch (e) { if (uniq(e as { code?: string })) bad('That charge is already in the tariff for the same place, mode, size and first day.'); throw e; }
  await audit(tx, { actor, action: 'tariff.updated', entity: 'destination_tariff', entityId: id, data: { ...c } });
  return view((await tx.query(`${SELECT} WHERE t.id = $1`, [id])).rows[0]!);
}

export async function deleteTariffLine(tx: Tx, actor: string, id: string): Promise<void> {
  const r = await tx.query(`DELETE FROM destination_tariff WHERE id = $1 RETURNING locode, mode, label`, [id]);
  if (!r.rowCount) throw new QuotingError('not_found', 'That tariff line could not be found.');
  await audit(tx, { actor, action: 'tariff.deleted', entity: 'destination_tariff', entityId: id, data: r.rows[0] });
}

/**
 * The lines that apply to a shipment ending at `locode` by `mode`: active, valid on `on` (YYYY-MM-DD, both ends inclusive), the same mode, and for FCL a line that names a size
 * applies only when it is the RFQ's size (a line with no size applies to every size). A wrong place, mode or size matches nothing.
 */
export async function tariffFor(tx: Tx, q: { locode: string | null; mode: string; equipmentKey: string | null; on: string }): Promise<TariffLine[]> {
  if (!q.locode) return [];
  const rows = (await tx.query(
    `${SELECT} WHERE t.locode = $1 AND t.mode = $2 AND t.active AND t.valid_from <= $3::date AND (t.valid_to IS NULL OR t.valid_to >= $3::date) AND (t.equipment_key IS NULL OR t.equipment_key = $4) ORDER BY lower(t.label), t.valid_from DESC`,
    [q.locode, q.mode, q.on, q.equipmentKey])).rows;
  // two lines of the same charge (same label and size) valid on the day: the one that started last wins, so a new price replaces the old one without deleting it
  const seen = new Set<string>();
  return rows.map(view).filter((l) => { const k = `${l.equipmentKey ?? ''}|${l.label.toLowerCase()}`; if (seen.has(k)) return false; seen.add(k); return true; });
}
