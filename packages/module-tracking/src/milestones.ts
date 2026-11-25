import { withTenant, type Db, type Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { TrackingError } from './legs.ts';
import { checkEvent } from './sanity.ts';
import { recomputeLegTimes } from './estimates.ts';
import { hubChangeTask, resolveEvent, unrecognisedPortTask, type EventResolution } from './transshipment.ts';

/**
 * What happened to a shipment or one of its containers, and when. One row per fact (a kind, for the shipment or for one container): the same fact reported twice,
 * by a mail and by the port, is kept once. A second report that disagrees by more than CONFLICT_HOURS is NOT written over the first: it is reported as a conflict
 * and a person decides. A departure or an arrival also moves the leg's times, through the same history and ETA-deviation alert as a person's edit.
 */
export const MILESTONE_KINDS = ['booking_confirmed', 'gate_in', 'departed', 'transshipment', 'arrived', 'discharged', 'customs_held', 'customs_inspection', 'customs_released', 'gate_out', 'delivered', 'border_crossed',
  'transshipment_discharged', 'transshipment_loaded', 'hub_departed', 'unrecognised_discharge'] as const;
export type MilestoneKind = (typeof MILESTONE_KINDS)[number];
export const MILESTONE_LABEL: Record<MilestoneKind, string> = {
  booking_confirmed: 'Booking confirmed', gate_in: 'Gate-in at the origin terminal', departed: 'Departed', transshipment: 'Transshipment', arrived: 'Arrived', discharged: 'Discharged',
  customs_held: 'Held by customs', customs_inspection: 'Customs inspection', customs_released: 'Released by customs', gate_out: 'Gate-out', delivered: 'Delivered', border_crossed: 'Border crossed',
  transshipment_discharged: 'Discharged at a transshipment port', transshipment_loaded: 'Loaded on the connecting vessel', hub_departed: 'Departed the transshipment port', unrecognised_discharge: 'Discharged at an unrecognised port',
};
/** The usual order on a sea shipment; used only to warn about a fact that arrives out of order, never to refuse one. */
export const SEA_ORDER: MilestoneKind[] = ['booking_confirmed', 'gate_in', 'departed', 'transshipment', 'arrived', 'discharged', 'customs_released', 'gate_out', 'delivered'];
export const CONFLICT_HOURS = 12;
export type MilestoneSource = 'manual' | 'email' | 'csv' | 'port' | 'ais' | 'sandbox';

export interface ShipmentMilestone { id: string; kind: MilestoneKind; label: string; occurredAt: Date; containerNo: string | null; source: MilestoneSource; cause: string | null; detail: string | null; recordedBy: string; recordedAt: Date; legId: string | null; legSequence: number | null; location: string | null; locationCode: string | null }
export interface MilestoneInput {
  kind: MilestoneKind; occurredAt: Date; containerNo?: string | null; source: MilestoneSource; cause?: string | null; detail?: string | null;
  /** Where it happened, as typed ("Jebel Ali", "AEJEA", "DXB"). It decides which leg the event belongs to, and whether a discharge is a hub or the final port. */
  location?: string | null;
  /** The leg number, when a person says which leg (otherwise worked out from the location). */
  legSequence?: number | null;
}
export interface RecordResult {
  status: 'recorded' | 'duplicate' | 'conflict'; id: string | null; existing?: { occurredAt: Date; source: string }; warnings: string[]; alerted: number;
  /** The kind that was stored: a discharge at a hub is `transshipment_discharged`, not `discharged`. */
  kind?: MilestoneKind; legSequence?: number | null; hub?: boolean;
  /** May the customer be told this fact now? Only a final-port arrival or discharge (and the other customer facts), never a hub event. */
  notifiable?: boolean;
  hubChanged?: EventResolution['hubChanged'];
  /** The place was named but is not the final port and matches no leg: recorded as it was written, never as an arrival, with a task for a person. */
  unrecognised?: boolean;
}

const row = (r: Record<string, any>): ShipmentMilestone => ({ id: r.id, kind: r.kind, label: MILESTONE_LABEL[r.kind as MilestoneKind], occurredAt: r.occurred_at, containerNo: r.container_no, source: r.source, cause: r.cause, detail: r.detail, recordedBy: r.recorded_by, recordedAt: r.recorded_at, legId: r.leg_id ?? null, legSequence: r.leg_sequence ?? null, location: r.location ?? null, locationCode: r.location_code ?? null });
const clean = (s: string | null | undefined, n = 300) => { const t = (s ?? '').trim(); return t ? t.slice(0, n) : null; };

export async function listMilestones(db: Db, tenantId: string, shipmentId: string): Promise<ShipmentMilestone[]> {
  return withTenant(db, tenantId, async (tx) => (await tx.query(`SELECT m.*, l.sequence AS leg_sequence FROM shipment_milestone m LEFT JOIN shipment_leg l ON l.id = m.leg_id WHERE m.shipment_id = $1 ORDER BY m.occurred_at, m.recorded_at`, [shipmentId])).rows.map(row));
}

export async function recordMilestone(db: Db, tenantId: string, shipmentId: string, input: MilestoneInput, actor: string, now: Date = new Date()): Promise<RecordResult> {
  if (!(MILESTONE_KINDS as readonly string[]).includes(input.kind)) throw new TrackingError('Unknown kind of milestone.');
  if (!(input.occurredAt instanceof Date) || Number.isNaN(input.occurredAt.getTime())) throw new TrackingError('The milestone needs a date.');
  const insane = checkEvent({ occurredAt: input.occurredAt, containerNo: input.containerNo }, now);
  if (insane) throw new TrackingError(insane);
  const res = await withTenant(db, tenantId, async (tx): Promise<RecordResult & { reference?: string }> => {
    const s = (await tx.query(`SELECT reference FROM shipment WHERE id = $1`, [shipmentId])).rows[0];
    if (!s) throw new TrackingError('shipment not found');
    const container = clean(input.containerNo, 20)?.toUpperCase().replace(/[\s-]/g, '') ?? null;
    // Which leg, and is it a hub or the final port? One decision (transshipment.ts), made before anything is written.
    const at = await resolveEvent(tx, shipmentId, { kind: input.kind, location: input.location, legSequence: input.legSequence, containerNo: container });
    const kind = at.kind;
    const have = (await tx.query(
      `SELECT occurred_at, source FROM shipment_milestone WHERE shipment_id = $1 AND kind = $2 AND COALESCE(container_no, '') = COALESCE($3, '') AND COALESCE(leg_id, '00000000-0000-0000-0000-000000000000'::uuid) = COALESCE($4::uuid, '00000000-0000-0000-0000-000000000000'::uuid) FOR UPDATE`,
      [shipmentId, kind, container, at.legId])).rows[0];
    if (have) {
      const gap = Math.abs(have.occurred_at.getTime() - input.occurredAt.getTime()) / 3_600_000;
      return { status: gap > CONFLICT_HOURS ? 'conflict' : 'duplicate', id: null, existing: { occurredAt: have.occurred_at, source: have.source }, warnings: [], alerted: 0, kind, legSequence: at.legSequence, hub: at.hub, notifiable: false };
    }
    const id = (await tx.query(
      `INSERT INTO shipment_milestone (tenant_id, shipment_id, kind, occurred_at, container_no, source, cause, detail, recorded_by, leg_id, location, location_code) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
      [shipmentId, kind, input.occurredAt, container, input.source, clean(input.cause), clean(input.detail), actor, at.legId, clean(input.location, 120), at.locationCode])).rows[0].id as string;
    const warnings = await orderWarnings(tx, shipmentId, kind, input.occurredAt);
    await audit(tx, { actor, action: 'shipment.milestone', entity: 'shipment', entityId: shipmentId, data: { kind, at: input.occurredAt.toISOString(), container, source: input.source, leg: at.legSequence, location: at.locationCode } });
    // The actual time goes on the leg (or the container's own leg row), beside the estimate, never over it.
    if (at.legId) await setActualOnLeg(tx, at.legId, container, kind, input.occurredAt);
    if (at.unrecognised) await unrecognisedPortTask(tx, shipmentId, s.reference, clean(input.location, 120) ?? '', now);
    if (at.hubChanged) await hubChangeTask(tx, shipmentId, s.reference, at.hubChanged.planned, at.hubChanged.actual, clean(input.location, 120), now);
    const alerted = at.hub ? 0 : await alertFor(tx, shipmentId, s.reference, kind, input.occurredAt, input.cause ?? null, container, now);
    return { status: 'recorded', id, warnings, alerted, reference: s.reference, kind, legSequence: at.legSequence, hub: at.hub, notifiable: at.notifiable, hubChanged: at.hubChanged, unrecognised: at.unrecognised };
  });
  if (res.status === 'recorded') await moveLegs(db, tenantId, shipmentId, { ...input, kind: res.kind! }, actor, now);
  return res;
}

/** The actual departure or arrival of a leg (or of one container on it): the first fact wins, as everywhere else. */
async function setActualOnLeg(tx: Tx, legId: string, container: string | null, kind: MilestoneKind, at: Date): Promise<void> {
  const col = ['departed', 'hub_departed'].includes(kind) ? 'actual_departure' : ['arrived', 'discharged', 'transshipment_discharged'].includes(kind) ? 'actual_arrival' : null;
  if (!col) return;
  if (container) {
    const r = await tx.query(`UPDATE leg_container SET ${col} = COALESCE(${col}, $3), updated_at = now() WHERE leg_id = $1 AND container_no = $2`, [legId, container, at]);
    if (r.rowCount) return;
  }
  await tx.query(`UPDATE shipment_leg SET ${col} = COALESCE(${col}, $2) WHERE id = $1`, [legId, at]);
}

/** A fact that came before the one that should precede it (arrived with no departure on record) is recorded, with a warning for the person. */
async function orderWarnings(tx: Tx, shipmentId: string, kind: MilestoneKind, at: Date): Promise<string[]> {
  const i = SEA_ORDER.indexOf(kind);
  if (i < 0) return [];
  const rows = (await tx.query(`SELECT kind, occurred_at FROM shipment_milestone WHERE shipment_id = $1`, [shipmentId])).rows as Array<{ kind: MilestoneKind; occurred_at: Date }>;
  const out: string[] = [];
  for (const r of rows) {
    const j = SEA_ORDER.indexOf(r.kind);
    if (j < 0 || r.kind === kind) continue;
    if (j < i && r.occurred_at.getTime() > at.getTime() + 3_600_000) out.push(`${MILESTONE_LABEL[kind]} is dated before ${MILESTONE_LABEL[r.kind].toLowerCase()}. Check the dates.`);
    if (j > i && r.occurred_at.getTime() < at.getTime() - 3_600_000) out.push(`${MILESTONE_LABEL[kind]} is dated after ${MILESTONE_LABEL[r.kind].toLowerCase()}. Check the dates.`);
  }
  return out;
}

/** A hold or an inspection alerts the people on the shipment at once; a release, an arrival and a delivery tell them too. Everything else is on the timeline only. */
async function alertFor(tx: Tx, shipmentId: string, reference: string, kind: MilestoneKind, at: Date, cause: string | null, container: string | null, now: Date): Promise<number> {
  const alertKind = kind === 'customs_held' || kind === 'customs_inspection' ? 'customs_hold' : ['customs_released', 'arrived', 'discharged', 'delivered'].includes(kind) ? 'milestone' : null;
  if (!alertKind) return 0;
  const people = (await tx.query<{ user_id: string }>(`SELECT DISTINCT user_id FROM shipment_participant WHERE shipment_id = $1 AND removed_at IS NULL`, [shipmentId])).rows.map((r) => r.user_id);
  const ids = people.length ? people : (await tx.query<{ id: string }>(`SELECT id FROM app_user WHERE role IN ('owner', 'manager') AND status = 'active'`)).rows.map((r) => r.id);
  for (const id of ids) {
    await tx.query(`INSERT INTO user_alert (tenant_id, user_id, kind, shipment_id, data, created_at) VALUES (app_current_tenant(), $1, $2, $3, $4, $5)`,
      [id, alertKind, shipmentId, JSON.stringify({ reference, milestone: kind, label: MILESTONE_LABEL[kind], at: at.toISOString(), container, cause }), now]);
  }
  return ids.length;
}

/** Departed moves the first leg's departure; arrived (else discharged) moves the last leg's arrival. Through saveLeg: history, source, and the ETA-deviation alert. */
async function moveLegs(db: Db, tenantId: string, shipmentId: string, m: MilestoneInput, actor: string, now: Date) {
  if (!['departed', 'arrived', 'discharged'].includes(m.kind)) return;
  await recomputeLegTimes(db, tenantId, shipmentId, actor, now).catch(() => undefined);
}

/**
 * A person removes a wrong fact (audited). The leg times are then recalculated from what remains: another actual if there is one (an arrival removed while the
 * discharge stays), else the current estimate; with neither the leg keeps its times (they stay in the history for a person to correct).
 */
export async function removeMilestone(db: Db, tenantId: string, id: string, actor: string, now: Date = new Date()): Promise<void> {
  const r = await withTenant(db, tenantId, async (tx) => {
    const row = (await tx.query(`DELETE FROM shipment_milestone WHERE id = $1 RETURNING shipment_id, kind`, [id])).rows[0];
    if (!row) throw new TrackingError('milestone not found');
    await audit(tx, { actor, action: 'shipment.milestone_removed', entity: 'shipment', entityId: row.shipment_id, data: { kind: row.kind } });
    return row as { shipment_id: string; kind: string };
  });
  if (['departed', 'arrived', 'discharged'].includes(r.kind)) await recomputeLegTimes(db, tenantId, r.shipment_id, actor, now);
}

/** What a booking's stage becomes from the newest milestone of its shipment. Only a final-port arrival, a discharge there, customs and gate-out say "arrived"; every hub event, and a discharge at a place nobody recognised, say "in transit". */
export function bookingStageFromMilestone(lastKind: string | null | undefined): 'in_transit' | 'arrived' | 'delivered' | null {
  if (lastKind === 'delivered') return 'delivered';
  if (['arrived', 'discharged', 'gate_out', 'customs_held', 'customs_inspection', 'customs_released'].includes(lastKind ?? '')) return 'arrived';
  if (['departed', 'transshipment', 'transshipment_discharged', 'transshipment_loaded', 'hub_departed', 'unrecognised_discharge', 'border_crossed'].includes(lastKind ?? '')) return 'in_transit';
  return null;
}
