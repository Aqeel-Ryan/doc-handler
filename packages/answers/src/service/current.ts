import type { Tx } from '@spot/db';
import type { ProposedValues } from '../read/rules.ts';
import { AnswerError } from './errors.ts';

export interface Current {
  id: string; reference: string; status: string; stage: string; assigneeId: string | null; laneId: string; mode: string | null; equipment: Record<string, unknown>;
  originText: string | null; destText: string | null; originName: string | null; destName: string | null;
  values: Record<keyof ProposedValues, string | number | null>;
}

/** The RFQ's present values for every field a customer may ask to change. */
export async function loadCurrent(tx: Tx, rfqId: string, lock = false): Promise<Current> {
  const r = (await tx.query(
    `SELECT r.id, r.reference, r.status, r.stage, r.assignee_id, r.goods, r.weight_kg::float AS weight_kg, r.volume_cbm::float AS volume_cbm, r.incoterm, r.transshipment_pref,
            to_char(r.ready_date, 'YYYY-MM-DD') AS ready_date, to_char(r.needed_by, 'YYYY-MM-DD') AS needed_by,
            l.id AS lane_id, l.mode, l.equipment, l.origin_text, l.dest_text, o.name AS o_name, d.name AS d_name
     FROM rfq r JOIN rfq_lane l ON l.rfq_id = r.id AND l.tenant_id = r.tenant_id AND l.seq = (SELECT min(seq) FROM rfq_lane WHERE rfq_id = r.id)
       LEFT JOIN ref_unlocode o ON o.code = l.origin_locode LEFT JOIN ref_unlocode d ON d.code = l.dest_locode
     WHERE r.id = $1${lock ? ' FOR UPDATE OF r' : ''}`, [rfqId])).rows[0];
  if (!r) throw new AnswerError('not_found', 'That RFQ could not be found.');
  const eq = (r.equipment ?? {}) as Record<string, unknown>;
  const n = (k: string) => (typeof eq[k] === 'number' ? (eq[k] as number) : null);
  return {
    id: r.id, reference: r.reference, status: r.status, stage: r.stage, assigneeId: r.assignee_id, laneId: r.lane_id, mode: r.mode, equipment: eq,
    originText: r.origin_text, destText: r.dest_text, originName: r.o_name, destName: r.d_name,
    values: {
      containers: r.mode === 'FCL' ? n('count') : null, trucks: r.mode === 'FTL' ? n('trucks') : null, pallets: r.mode === 'LTL' ? n('pallets') : null,
      weight_kg: r.weight_kg, volume_cbm: r.volume_cbm, goods: r.goods, incoterm: r.incoterm, ready_date: r.ready_date, needed_by: r.needed_by,
      origin: r.o_name ?? r.origin_text, destination: r.d_name ?? r.dest_text, transshipment: r.transshipment_pref === 'via_hub' ? null : r.transshipment_pref,
    },
  };
}

/** Which mode a quantity field belongs to: a field that does not fit the lane's mode is not proposed. */
export const FIELD_MODE: Partial<Record<keyof ProposedValues, string>> = { containers: 'FCL', trucks: 'FTL', pallets: 'LTL' };
export type Change = { from: string | number | null; to: string | number };
export type Changes = Partial<Record<keyof ProposedValues, Change>>;

/** {field: {from, to}} for the values that differ from the RFQ now. Only values already grounded in the mail come in. */
export function buildChanges(cur: Current, values: ProposedValues): Changes {
  const out: Changes = {};
  for (const [k, to] of Object.entries(values) as Array<[keyof ProposedValues, string | number]>) {
    if (to === undefined || to === null || to === '') continue;
    const need = FIELD_MODE[k];
    if (need && cur.mode !== need) continue;
    let from = cur.values[k] ?? null;
    if (k === 'transshipment' && from === 'acceptable' && to === 'acceptable') continue;
    if (from !== null && String(from).toLowerCase() === String(to).toLowerCase()) continue;
    if (typeof from === 'number' && typeof to === 'number' && Math.abs(from - to) < 1e-9) continue;
    if (from === undefined) from = null;
    out[k] = { from, to };
  }
  return out;
}
