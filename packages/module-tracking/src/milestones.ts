import { withTenant, type Db, type Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { TrackingError } from './legs.ts';
import { checkEvent } from './sanity.ts';
import { recomputeLegTimes } from './estimates.ts';

/**
 * What happened to a shipment or one of its containers, and when. One row per fact (a kind, for the shipment or for one container): the same fact reported twice,
 * by a mail and by the port, is kept once. A second report that disagrees by more than CONFLICT_HOURS is NOT written over the first: it is reported as a conflict
 * and a person decides. A departure or an arrival also moves the leg's times, through the same history and ETA-deviation alert as a person's edit.
 */
export const MILESTONE_KINDS = ['booking_confirmed', 'gate_in', 'departed', 'transshipment', 'arrived', 'discharged', 'customs_held', 'customs_inspection', 'customs_released', 'gate_out', 'delivered', 'border_crossed'] as const;
export type MilestoneKind = (typeof MILESTONE_KINDS)[number];
export const MILESTONE_LABEL: Record<MilestoneKind, string> = {
  booking_confirmed: 'Booking confirmed', gate_in: 'Gate-in at the origin terminal', departed: 'Departed', transshipment: 'Transshipment', arrived: 'Arrived', discharged: 'Discharged',
  customs_held: 'Held by customs', customs_inspection: 'Customs inspection', customs_released: 'Released by customs', gate_out: 'Gate-out', delivered: 'Delivered', border_crossed: 'Border crossed',
};
/** The usual order on a sea shipment; used only to warn about a fact that arrives out of order, never to refuse one. */
export const SEA_ORDER: MilestoneKind[] = ['booking_confirmed', 'gate_in', 'departed', 'transshipment', 'arrived', 'discharged', 'customs_released', 'gate_out', 'delivered'];
export const CONFLICT_HOURS = 12;
export type MilestoneSource = 'manual' | 'email' | 'csv' | 'port' | 'ais' | 'sandbox';

export interface ShipmentMilestone { id: string; kind: MilestoneKind; label: string; occurredAt: Date; containerNo: string | null; source: MilestoneSource; cause: string | null; detail: string | null; recordedBy: string; recordedAt: Date }
export interface MilestoneInput { kind: MilestoneKind; occurredAt: Date; containerNo?: string | null; source: MilestoneSource; cause?: string | null; detail?: string | null }
export interface RecordResult { status: 'recorded' | 'duplicate' | 'conflict'; id: string | null; existing?: { occurredAt: Date; source: string }; warnings: string[]; alerted: number }

const row = (r: Record<string, any>): ShipmentMilestone => ({ id: r.id, kind: r.kind, label: MILESTONE_LABEL[r.kind as MilestoneKind], occurredAt: r.occurred_at, containerNo: r.container_no, source: r.source, cause: r.cause, detail: r.detail, recordedBy: r.recorded_by, recordedAt: r.recorded_at });
const clean = (s: string | null | undefined, n = 300) => { const t = (s ?? '').trim(); return t ? t.slice(0, n) : null; };

export async function listMilestones(db: Db, tenantId: string, shipmentId: string): Promise<ShipmentMilestone[]> {
  return withTenant(db, tenantId, async (tx) => (await tx.query(`SELECT * FROM shipment_milestone WHERE shipment_id = $1 ORDER BY occurred_at, recorded_at`, [shipmentId])).rows.map(row));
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
    const have = (await tx.query(`SELECT occurred_at, source FROM shipment_milestone WHERE shipment_id = $1 AND kind = $2 AND COALESCE(container_no, '') = COALESCE($3, '') FOR UPDATE`, [shipmentId, input.kind, container])).rows[0];
    if (have) {
      const gap = Math.abs(have.occurred_at.getTime() - input.occurredAt.getTime()) / 3_600_000;
      return { status: gap > CONFLICT_HOURS ? 'conflict' : 'duplicate', id: null, existing: { occurredAt: have.occurred_at, source: have.source }, warnings: [], alerted: 0 };
    }
    const id = (await tx.query(
      `INSERT INTO shipment_milestone (tenant_id, shipment_id, kind, occurred_at, container_no, source, cause, detail, recorded_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [shipmentId, input.kind, input.occurredAt, container, input.source, clean(input.cause), clean(input.detail), actor])).rows[0].id as string;
    const warnings = await orderWarnings(tx, shipmentId, input.kind, input.occurredAt);
    await audit(tx, { actor, action: 'shipment.milestone', entity: 'shipment', entityId: shipmentId, data: { kind: input.kind, at: input.occurredAt.toISOString(), container, source: input.source } });
    const alerted = await alertFor(tx, shipmentId, s.reference, input.kind, input.occurredAt, input.cause ?? null, container, now);
    return { status: 'recorded', id, warnings, alerted, reference: s.reference };
  });
  if (res.status === 'recorded') await moveLegs(db, tenantId, shipmentId, input, actor, now);
  return res;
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
