import type { Tx } from '@spot/db';
import { missingFor, type Equipment, type Mode } from '../read/index.ts';

/**
 * What an RFQ still needs before the next step. Two gates:
 *   partner requests: a known lane (mode, both places confirmed, the mode's equipment), a customer and contact (partners never see them, but a held RFQ waits),
 *                     and no unreleased possible-duplicate hold;
 *   quotation: a customer, a confirmed customer name, and everything above.
 * Each missing thing is named so the page can say which field to fill. Nothing here changes data.
 */
export interface MissingItem { field: string; text: string }
export interface Readiness { partnerRequests: { ok: boolean; missing: MissingItem[] }; quotation: { ok: boolean; missing: MissingItem[] } }

const snake = (k: string) => k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
const equipmentOf = (e: Record<string, unknown>): Equipment => Object.fromEntries(Object.entries(e ?? {}).map(([k, v]) => [snake(k), v])) as Equipment;

export async function rfqReadiness(tx: Tx, rfqId: string): Promise<Readiness> {
  const r = (await tx.query(
    `SELECT r.customer_id, r.customer_pick_needed, r.possible_duplicate_of, r.hold_released_at, r.weight_kg, r.volume_cbm, r.goods, to_char(r.ready_date, 'YYYY-MM-DD') AS ready_date, r.incoterm,
            l.mode, l.origin_locode, l.origin_text, l.dest_locode, l.dest_text, l.equipment, c.name_confirmed
     FROM rfq r LEFT JOIN rfq_lane l ON l.rfq_id = r.id AND l.seq = 1 LEFT JOIN customer c ON c.id = r.customer_id AND c.tenant_id = r.tenant_id WHERE r.id = $1`, [rfqId])).rows[0];
  if (!r) return { partnerRequests: { ok: false, missing: [{ field: 'rfq', text: 'This RFQ could not be found.' }] }, quotation: { ok: false, missing: [] } };
  const missing: MissingItem[] = [];
  const place = (locode: string | null, text: string | null) => (locode ? { status: 'known' } : text ? { status: 'uncertain' } : { status: 'empty' });
  const origin = place(r.origin_locode, r.origin_text), dest = place(r.dest_locode, r.dest_text);
  for (const m of missingFor({ mode: r.mode as Mode | null, origin, destination: dest, equipment: equipmentOf(r.equipment), goods: r.goods, weightKg: r.weight_kg, volumeCbm: r.volume_cbm, readyDate: r.ready_date, incoterm: r.incoterm }).filter((x) => x.blocking)) {
    missing.push({ field: m.field, text: `Missing: ${m.label}.` });
  }
  if (origin.status === 'uncertain') missing.push({ field: 'origin', text: `The origin ("${r.origin_text}") is not confirmed: pick the place.` });
  if (dest.status === 'uncertain') missing.push({ field: 'destination', text: `The destination ("${r.dest_text}") is not confirmed: pick the place.` });
  if (r.customer_pick_needed) missing.push({ field: 'customer', text: r.customer_pick_needed === 'contact' ? 'Pick the customer contact.' : 'Pick the customer.' });
  if (r.possible_duplicate_of && !r.hold_released_at) missing.push({ field: 'duplicate', text: 'This may be a duplicate of an earlier RFQ: decide, then release the hold.' });
  const partnerRequests = { ok: missing.length === 0, missing };
  const q: MissingItem[] = [...missing];
  if (!r.customer_id && !q.some((m) => m.field === 'customer')) q.push({ field: 'customer', text: 'Pick the customer.' });
  if (r.customer_id && r.name_confirmed === false) q.push({ field: 'customer_name', text: 'The customer name is not confirmed: confirm it or correct it.' });
  return { partnerRequests, quotation: { ok: q.length === 0, missing: q } };
}

export class NotReady extends Error { constructor(readonly missing: MissingItem[]) { super(`Not ready: ${missing.map((m) => m.text).join(' ')}`); } }

/** The guard Round 3 calls before any partner request is written. */
export async function assertCanStartPartnerRequests(tx: Tx, rfqId: string): Promise<void> {
  const r = await rfqReadiness(tx, rfqId);
  if (!r.partnerRequests.ok) throw new NotReady(r.partnerRequests.missing);
}
/** The guard Round 4 calls before a quotation is drafted. */
export async function assertCanDraftQuotation(tx: Tx, rfqId: string): Promise<void> {
  const r = await rfqReadiness(tx, rfqId);
  if (!r.quotation.ok) throw new NotReady(r.quotation.missing);
}

/** A person releases the duplicate hold, with a note. Recorded. */
export async function releaseHold(tx: Tx, rfqId: string, actor: string, note: string): Promise<void> {
  const r = await tx.query(`UPDATE rfq SET hold_released_at = now(), hold_released_by = $2, hold_release_note = $3, held_reason = NULL, updated_at = now() WHERE id = $1 AND possible_duplicate_of IS NOT NULL AND hold_released_at IS NULL RETURNING id`, [rfqId, actor, note.slice(0, 300)]);
  if (!r.rowCount) throw new Error('There is no hold to release.');
}
