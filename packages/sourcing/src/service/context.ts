import type { Tx } from '@spot/db';
import type { WorkingCalendar } from '@spot/kernel';
import type { Mode } from '../contracts.ts';
import { placeName } from './partners.ts';
import { SourcingError } from './errors.ts';
import { equipmentOf, type RfqFacts, type Zone } from './request-text.ts';

/**
 * What the sourcing services read about an RFQ: the shipment (cargo, the lane) and who is working on it. NEVER the customer or the requester: no customer table is
 * joined and no customer-facing column of the RFQ is selected here, so nothing the loader returns can leak into a partner message.
 */
export interface LaneRow { id: string; seq: number; mode: Mode; originLocode: string | null; destLocode: string | null; originText: string | null; destText: string | null; equipment: Record<string, unknown> }
export interface RfqContext {
  id: string; reference: string; stage: string; status: string; assigneeId: string | null; sourceMailboxId: string | null;
  rfqDeadline: Date | null; sourcingStartedAt: Date | null; weightKg: number | null; volumeCbm: number | null; incoterm: string | null;
  lane: LaneRow; facts: RfqFacts;
}

export async function loadRfqContext(tx: Tx, rfqId: string, laneId?: string | null, forUpdate = false): Promise<RfqContext> {
  const r = (await tx.query(
    `SELECT r.id, r.reference, r.stage, r.status, r.assignee_id, r.source_mailbox_id, r.rfq_deadline, r.sourcing_started_at, r.weight_kg, r.volume_cbm, r.goods, r.incoterm,
            to_char(r.ready_date, 'YYYY-MM-DD') AS ready_date, to_char(r.needed_by, 'YYYY-MM-DD') AS needed_by, r.transshipment_pref, r.via_hub_locode, r.dangerous_goods, r.reefer, r.out_of_gauge, r.cargo_facts,
            l.id AS lane_id, l.seq, l.mode, l.origin_locode, l.dest_locode, l.origin_text, l.dest_text, l.equipment,
            o.name AS o_name, o.name_ascii AS o_ascii, d.name AS d_name, d.name_ascii AS d_ascii, h.name AS h_name, h.name_ascii AS h_ascii
     FROM rfq r JOIN rfq_lane l ON l.rfq_id = r.id AND l.tenant_id = r.tenant_id AND ${laneId ? 'l.id = $2' : 'l.seq = (SELECT min(seq) FROM rfq_lane WHERE rfq_id = r.id)'}
       LEFT JOIN ref_unlocode o ON o.code = l.origin_locode LEFT JOIN ref_unlocode d ON d.code = l.dest_locode LEFT JOIN ref_unlocode h ON h.code = r.via_hub_locode
     WHERE r.id = $1${forUpdate ? ' FOR UPDATE OF r' : ''}`, laneId ? [rfqId, laneId] : [rfqId])).rows[0];
  if (!r) throw new SourcingError('not_found', 'That RFQ could not be found.');
  const equipment = r.equipment as Record<string, unknown>;
  const nm = (name: string | null, ascii: string | null, text: string | null, code: string | null) => (name ? placeName(name, ascii) : (text ?? code ?? ''));
  return {
    id: r.id, reference: r.reference, stage: r.stage, status: r.status, assigneeId: r.assignee_id, sourceMailboxId: r.source_mailbox_id,
    rfqDeadline: r.rfq_deadline, sourcingStartedAt: r.sourcing_started_at, weightKg: r.weight_kg, volumeCbm: r.volume_cbm, incoterm: r.incoterm,
    lane: { id: r.lane_id, seq: r.seq, mode: r.mode, originLocode: r.origin_locode, destLocode: r.dest_locode, originText: r.origin_text, destText: r.dest_text, equipment: equipmentOf(equipment) },
    facts: {
      reference: r.reference, goods: r.goods, weight_kg: r.weight_kg, volume_cbm: r.volume_cbm, incoterm: r.incoterm, ready_date: r.ready_date, needed_by: r.needed_by,
      transshipment_pref: r.transshipment_pref, dangerous_goods: r.dangerous_goods, reefer: r.reefer, out_of_gauge: r.out_of_gauge, cargo_facts: r.cargo_facts, mode: r.mode, equipment,
      origin_locode: r.origin_locode ?? '', origin_name: nm(r.o_name, r.o_ascii, r.origin_text, r.origin_locode), dest_locode: r.dest_locode ?? '', dest_name: nm(r.d_name, r.d_ascii, r.dest_text, r.dest_locode),
      via_hub_locode: r.via_hub_locode, via_hub_name: r.h_name ? placeName(r.h_name, r.h_ascii) : null,
    },
  };
}

export interface CompanyInfo { name: string; waitHours: number; zone: Zone }
export async function companyInfo(tx: Tx): Promise<CompanyInfo> {
  const r = (await tx.query(`SELECT c.name, s.rfq_wait_hours, s.timezone FROM company c LEFT JOIN company_setting s ON s.tenant_id = c.tenant_id`)).rows[0];
  const tz = (r?.timezone as string | undefined) ?? 'UTC';
  return { name: r?.name ?? 'Our company', waitHours: r?.rfq_wait_hours ?? 48, zone: { zone: tz, label: tz === 'UTC' ? 'UTC' : (tz.split('/').pop() ?? tz).replace(/_/g, ' ') } };
}

/** One alert for the person who has the RFQ (nobody has it: nobody is alerted; the RFQ is on the unclaimed list). Text: a reference and a short line, never an amount or an address. */
export async function alertAssignee(tx: Tx, rfqId: string, assigneeId: string | null, kind: string, text: string): Promise<boolean> {
  if (!assigneeId) return false;
  await tx.query(`INSERT INTO alert (tenant_id, user_id, kind, rfq_id, text) VALUES (app_current_tenant(), $1, $2, $3, $4)`, [assigneeId, kind, rfqId, text.slice(0, 300)]);
  return true;
}

/** The company's working calendar (working days, hours, time zone, holidays): the one the unclaimed alert counts with. Chase waits and the partner deadline count in it. */
export async function companyCalendar(tx: Tx): Promise<WorkingCalendar> {
  const s = (await tx.query(`SELECT working_days, working_start, working_end, timezone FROM company_setting`)).rows[0];
  const holidays = new Set((await tx.query(`SELECT to_char(day, 'YYYY-MM-DD') AS d FROM company_holiday`)).rows.map((r) => r.d as string));
  if (!s) return { workingDays: [0, 1, 2, 3, 4], start: '08:00', end: '17:00', timeZone: 'UTC', holidays };
  return { workingDays: s.working_days, start: String(s.working_start).slice(0, 5), end: String(s.working_end).slice(0, 5), timeZone: s.timezone, holidays };
}

/** One lane of an RFQ with its places named: what a two-lane partner request lists. Cargo facts are the RFQ's, loaded once by loadRfqContext. */
export interface LaneDetail { id: string; seq: number; mode: Mode; originLocode: string | null; destLocode: string | null; originText: string | null; destText: string | null; originName: string; destName: string; equipment: Record<string, unknown> }
/** Every lane of the RFQ in lane order (never the customer). */
export async function loadRfqLanes(tx: Tx, rfqId: string): Promise<LaneDetail[]> {
  const rows = (await tx.query(
    `SELECT l.id, l.seq, l.mode, l.origin_locode, l.dest_locode, l.origin_text, l.dest_text, l.equipment, o.name AS o_name, o.name_ascii AS o_ascii, d.name AS d_name, d.name_ascii AS d_ascii
     FROM rfq_lane l LEFT JOIN ref_unlocode o ON o.code = l.origin_locode LEFT JOIN ref_unlocode d ON d.code = l.dest_locode WHERE l.rfq_id = $1 ORDER BY l.seq`, [rfqId])).rows;
  const nm = (name: string | null, ascii: string | null, text: string | null, code: string | null) => (name ? placeName(name, ascii) : (text ?? code ?? ''));
  return rows.map((r) => ({
    id: r.id, seq: r.seq, mode: r.mode, originLocode: r.origin_locode, destLocode: r.dest_locode, originText: r.origin_text, destText: r.dest_text,
    originName: nm(r.o_name, r.o_ascii, r.origin_text, r.origin_locode), destName: nm(r.d_name, r.d_ascii, r.dest_text, r.dest_locode), equipment: equipmentOf(r.equipment as Record<string, unknown>),
  }));
}
