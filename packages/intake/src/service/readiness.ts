import type { Tx } from '@spot/db';
import { recordReview } from '@spot/kernel';
import { missingFor, type Equipment, type Mode } from '../read/index.ts';
import { openCargoFlagChecks } from './cargo-check.ts';

/**
 * What an RFQ still needs before the next step. Two gates:
 *   partner requests: a known lane (mode, both places confirmed, the mode's equipment), a customer and contact (partners never see them, but a held RFQ waits),
 *                     no unreleased possible-duplicate hold, and no open dangerous-goods or temperature check (round 5.0: the two readings of the mail did not agree; a person answers it);
 *   quotation: a customer, a confirmed customer name, and everything above.
 * Each missing thing is named so the page can say which field to fill. Nothing here changes data.
 */
export interface MissingItem { field: string; text: string }
export interface Readiness { partnerRequests: { ok: boolean; missing: MissingItem[] }; quotation: { ok: boolean; missing: MissingItem[] } }

const snake = (k: string) => k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
const equipmentOf = (e: Record<string, unknown>): Equipment => Object.fromEntries(Object.entries(e ?? {}).map(([k, v]) => [snake(k), v])) as Equipment;

export async function rfqReadiness(tx: Tx, rfqId: string): Promise<Readiness> {
  const r = (await tx.query(
    `SELECT r.customer_id, r.customer_pick_needed, r.image_read_fields, r.image_confirmed_at, r.possible_duplicate_of, r.hold_released_at, r.weight_kg, r.volume_cbm, r.goods, to_char(r.ready_date, 'YYYY-MM-DD') AS ready_date, r.incoterm, r.flags, c.name_confirmed
     FROM rfq r LEFT JOIN customer c ON c.id = r.customer_id AND c.tenant_id = r.tenant_id WHERE r.id = $1`, [rfqId])).rows[0];
  if (!r) return { partnerRequests: { ok: false, missing: [{ field: 'rfq', text: 'This RFQ could not be found.' }] }, quotation: { ok: false, missing: [] } };
  const lanes = (await tx.query(`SELECT seq, mode, origin_locode, origin_text, dest_locode, dest_text, equipment FROM rfq_lane WHERE rfq_id = $1 ORDER BY seq`, [rfqId])).rows;
  if (!lanes.length) lanes.push({ seq: 1, mode: null, origin_locode: null, origin_text: null, dest_locode: null, dest_text: null, equipment: {} });
  const missing: MissingItem[] = [];
  const place = (locode: string | null, text: string | null) => (locode ? { status: 'known' } : text ? { status: 'uncertain' } : { status: 'empty' });
  // every lane needs its mode, confirmed places and equipment; with two lanes each message names its lane (lane 1 keeps the plain field names)
  const many = lanes.length > 1;
  for (const l of lanes) {
    const lead = many ? `Lane ${l.seq}: ` : '';
    const f = (field: string) => (many ? `lane${l.seq}.${field}` : field);
    const origin = place(l.origin_locode, l.origin_text), dest = place(l.dest_locode, l.dest_text);
    for (const m of missingFor({ mode: l.mode as Mode | null, origin, destination: dest, equipment: equipmentOf(l.equipment), goods: r.goods, weightKg: r.weight_kg, volumeCbm: r.volume_cbm, readyDate: r.ready_date, incoterm: r.incoterm }).filter((x) => x.blocking)) {
      missing.push({ field: f(m.field), text: `${lead}Missing: ${m.label}.` });
    }
    if (origin.status === 'uncertain') missing.push({ field: f('origin'), text: `${lead}The origin ("${l.origin_text}") is not confirmed: pick the place.` });
    if (dest.status === 'uncertain') missing.push({ field: f('destination'), text: `${lead}The destination ("${l.dest_text}") is not confirmed: pick the place.` });
  }
  for (let i = 1; i < lanes.length; i++) {
    const a = lanes[i - 1], b = lanes[i];
    if (a.dest_locode && b.origin_locode && a.dest_locode !== b.origin_locode) missing.push({ field: `lane${b.seq}.join`, text: `Lane ${a.seq} ends at ${a.dest_locode} but lane ${b.seq} starts at ${b.origin_locode}: the lanes must join.` });
  }
  if (r.customer_pick_needed) missing.push({ field: 'customer', text: r.customer_pick_needed === 'contact' ? 'Pick the customer contact.' : 'Pick the customer.' });
  if (r.possible_duplicate_of && !r.hold_released_at) missing.push({ field: 'duplicate', text: 'This may be a duplicate of an earlier RFQ: decide, then release the hold.' });
  // fields read from an image are checked by a person before any partner is asked
  if (r.image_read_fields && Object.keys(r.image_read_fields).length && !r.image_confirmed_at) missing.push({ field: 'image_unconfirmed', text: 'Fields were read from an image: confirm them before asking partners' });
  const q: MissingItem[] = [...missing];
  // round 5.0 (check cargo_flag_answered): the model and the rules did not agree on dangerous goods or a temperature: a person answers it on "Check the request" before any partner is asked.
  // The partner-request gate only (the owner's order): the quotation gate is unchanged.
  for (const c of openCargoFlagChecks(r.flags)) missing.push(c.kind === 'check_dangerous_goods'
    ? { field: 'cargo_dangerous_goods', text: 'Dangerous goods: the two readings of the mail do not agree. Answer it: dangerous goods or not.' }
    : { field: 'cargo_reefer', text: 'Temperature: the two readings of the mail do not agree. Answer it: a reefer with its temperature, or not.' });
  const partnerRequests = { ok: missing.length === 0, missing };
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
  const r = await tx.query(`UPDATE rfq SET hold_released_at = now(), hold_released_by = $2, hold_release_note = $3, held_reason = NULL, updated_at = now() WHERE id = $1 AND possible_duplicate_of IS NOT NULL AND hold_released_at IS NULL RETURNING id, customer_id`, [rfqId, actor, note.slice(0, 300)]);
  if (!r.rowCount) throw new Error('There is no hold to release.');
  // review log R17: the system held the request as a possible duplicate; the person says it is not
  await recordReview(tx, { kind: 'duplicate_hold', actor, rfqId, ctx: r.rows[0].customer_id ? { type: 'customer', id: r.rows[0].customer_id as string } : null, systemAnswer: 'possible_duplicate', personAnswer: 'not_duplicate', agreed: false });
}
