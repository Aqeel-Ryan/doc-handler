import { withTenant, type Db, type Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import type { TrackingProvider } from './provider.ts';

export interface LegInput {
  sequence: number; vessel?: string | null; imo?: string | null; voyage?: string | null; loadPort?: string | null; dischargePort?: string | null;
  scheduledDeparture?: Date | null; latestDeparture?: Date | null; scheduledArrival?: Date | null; latestArrival?: Date | null;
}
export interface Leg {
  id: string | null; sequence: number; vessel: string | null; imo: string | null; mmsi?: string | null; mmsiStatus?: 'confirmed' | null; mmsiSuggested?: string | null; imoSource?: 'person' | 'document' | null; voyage: string | null; loadPort: string | null; dischargePort: string | null;
  scheduledDeparture: Date | null; latestDeparture: Date | null; scheduledArrival: Date | null; latestArrival: Date | null;
  lastUpdateAt: Date | null; updateSource: string | null;
  /** From the shipment's documents, not saved yet (no dates have been entered). */
  fromDocuments: boolean;
}
export interface TimeChange { id: string; legSequence: number; field: 'departure' | 'arrival'; oldAt: Date | null; newAt: Date | null; deltaHours: number | null; source: string; changedBy: string; changedAt: Date }
export class TrackingError extends Error {}

export const DEFAULT_ALERT_HOURS = 12;
const hours = (a: Date, b: Date) => Math.round(((b.getTime() - a.getTime()) / 3_600_000) * 10) / 10;

export async function trackingSettings(db: Db, tenantId: string): Promise<{ enabled: boolean; alertHours: number }> {
  return withTenant(db, tenantId, async (tx) => {
    const r = (await tx.query(`SELECT tracking_enabled, tracking_alert_hours FROM company_setting`)).rows[0];
    return { enabled: !!r?.tracking_enabled, alertHours: r?.tracking_alert_hours ?? DEFAULT_ALERT_HOURS };
  });
}

export async function setTrackingSettings(db: Db, tenantId: string, s: { enabled?: boolean; alertHours?: number }, actor: string) {
  if (s.alertHours !== undefined && (!Number.isInteger(s.alertHours) || s.alertHours < 1 || s.alertHours > 720)) throw new TrackingError('The alert threshold is a whole number of hours between 1 and 720.');
  return withTenant(db, tenantId, async (tx) => {
    const before = (await tx.query(`SELECT tracking_enabled, tracking_alert_hours FROM company_setting`)).rows[0];
    const enabled = s.enabled ?? !!before?.tracking_enabled, alertHours = s.alertHours ?? before?.tracking_alert_hours ?? DEFAULT_ALERT_HOURS;
    await tx.query(
      `INSERT INTO company_setting (tenant_id, tracking_enabled, tracking_alert_hours, updated_by) VALUES (app_current_tenant(), $1, $2, $3)
       ON CONFLICT (tenant_id) DO UPDATE SET tracking_enabled = EXCLUDED.tracking_enabled, tracking_alert_hours = EXCLUDED.tracking_alert_hours, updated_at = now(), updated_by = EXCLUDED.updated_by`,
      [enabled, alertHours, actor]);
    await audit(tx, { actor, action: 'settings.tracking_changed', entity: 'settings', entityId: 'tracking', data: { from: { enabled: !!before?.tracking_enabled, alertHours: before?.tracking_alert_hours ?? DEFAULT_ALERT_HOURS }, to: { enabled, alertHours } } });
    return { enabled, alertHours };
  });
}

const rowToLeg = (r: Record<string, any>): Leg => ({
  id: r.id, sequence: r.sequence, vessel: r.vessel, imo: r.imo, mmsi: r.mmsi ?? null, mmsiStatus: r.mmsi_status ?? null, mmsiSuggested: r.mmsi_suggested ?? null, imoSource: r.imo_source ?? null, voyage: r.voyage, loadPort: r.load_port, dischargePort: r.discharge_port,
  scheduledDeparture: r.scheduled_departure, latestDeparture: r.latest_departure, scheduledArrival: r.scheduled_arrival, latestArrival: r.latest_arrival,
  lastUpdateAt: r.last_update_at, updateSource: r.update_source, fromDocuments: false,
});

export async function listLegs(db: Db, tenantId: string, shipmentId: string): Promise<Leg[]> {
  return withTenant(db, tenantId, async (tx) => (await tx.query(`SELECT * FROM shipment_leg WHERE shipment_id = $1 ORDER BY sequence`, [shipmentId])).rows.map(rowToLeg));
}

export async function timeHistory(db: Db, tenantId: string, shipmentId: string, limit = 50): Promise<TimeChange[]> {
  return withTenant(db, tenantId, async (tx) => (await tx.query(
    `SELECT h.id, l.sequence, h.field, h.old_at, h.new_at, h.delta_hours, h.source, h.changed_by, h.changed_at
     FROM leg_time_history h JOIN shipment_leg l ON l.id = h.leg_id WHERE h.shipment_id = $1 ORDER BY h.changed_at DESC, h.field LIMIT $2`, [shipmentId, limit])).rows
    .map((r) => ({ id: r.id, legSequence: r.sequence, field: r.field, oldAt: r.old_at, newAt: r.new_at, deltaHours: r.delta_hours === null ? null : Number(r.delta_hours), source: r.source, changedBy: r.changed_by, changedAt: r.changed_at })));
}

export interface SaveResult { legId: string; changes: Array<{ field: 'departure' | 'arrival'; oldAt: Date | null; newAt: Date | null; deltaHours: number | null }>; alerted: number }

/**
 * Saves a leg (by sequence). Any change of the latest departure or arrival is kept in the history with who and where it came from.
 * An arrival that moves by more than the company's threshold (12 hours unless changed) alerts the people on the shipment.
 */
export async function saveLeg(db: Db, tenantId: string, shipmentId: string, input: LegInput, source: string, actor: string, now: Date = new Date()): Promise<SaveResult> {
  if (!Number.isInteger(input.sequence) || input.sequence < 1) throw new TrackingError('A leg has a number, starting at 1.');
  return withTenant(db, tenantId, async (tx) => {
    const s = (await tx.query(`SELECT reference FROM shipment WHERE id = $1`, [shipmentId])).rows[0];
    if (!s) throw new TrackingError('shipment not found');
    const prev = (await tx.query(`SELECT * FROM shipment_leg WHERE shipment_id = $1 AND sequence = $2 FOR UPDATE`, [shipmentId, input.sequence])).rows[0];
    const pick = <T>(v: T | undefined, old: T) => (v === undefined ? old : v);
    const next = {
      vessel: pick(input.vessel, prev?.vessel ?? null), imo: pick(input.imo, prev?.imo ?? null), voyage: pick(input.voyage, prev?.voyage ?? null),
      load: pick(input.loadPort, prev?.load_port ?? null), disc: pick(input.dischargePort, prev?.discharge_port ?? null),
      sd: pick(input.scheduledDeparture, prev?.scheduled_departure ?? null), ld: pick(input.latestDeparture, prev?.latest_departure ?? null),
      sa: pick(input.scheduledArrival, prev?.scheduled_arrival ?? null), la: pick(input.latestArrival, prev?.latest_arrival ?? null),
    };
    // the first time entered is also the schedule
    if (!prev?.scheduled_arrival && next.la && next.sa === null) next.sa = next.la;
    if (!prev?.scheduled_departure && next.ld && next.sd === null) next.sd = next.ld;
    const row = (await tx.query(
      `INSERT INTO shipment_leg (tenant_id, shipment_id, sequence, vessel, imo, voyage, load_port, discharge_port, scheduled_departure, latest_departure, scheduled_arrival, latest_arrival, last_update_at, update_source, updated_by)
       VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
       ON CONFLICT (shipment_id, sequence) DO UPDATE SET vessel = EXCLUDED.vessel, imo = EXCLUDED.imo, voyage = EXCLUDED.voyage, load_port = EXCLUDED.load_port,
         discharge_port = EXCLUDED.discharge_port, scheduled_departure = EXCLUDED.scheduled_departure, latest_departure = EXCLUDED.latest_departure,
         scheduled_arrival = EXCLUDED.scheduled_arrival, latest_arrival = EXCLUDED.latest_arrival, last_update_at = EXCLUDED.last_update_at,
         update_source = EXCLUDED.update_source, updated_by = EXCLUDED.updated_by
       RETURNING id`,
      [shipmentId, input.sequence, next.vessel, next.imo, next.voyage, next.load, next.disc, next.sd, next.ld, next.sa, next.la, now, source, actor])).rows[0];
    const changes: SaveResult['changes'] = [];
    for (const [field, oldAt, newAt] of [['departure', prev?.latest_departure ?? null, next.ld], ['arrival', prev?.latest_arrival ?? null, next.la]] as const) {
      if ((oldAt?.getTime?.() ?? null) === (newAt?.getTime?.() ?? null)) continue;
      const deltaHours = oldAt && newAt ? hours(oldAt, newAt) : null;
      await tx.query(`INSERT INTO leg_time_history (tenant_id, shipment_id, leg_id, field, old_at, new_at, delta_hours, source, changed_by, changed_at) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [shipmentId, row.id, field, oldAt, newAt, deltaHours, source, actor, now]);
      changes.push({ field, oldAt, newAt, deltaHours });
    }
    await audit(tx, { actor, action: 'shipment.leg_saved', entity: 'shipment', entityId: shipmentId, data: { sequence: input.sequence, source, changes: changes.length } });
    const limit = (await tx.query(`SELECT tracking_alert_hours FROM company_setting`)).rows[0]?.tracking_alert_hours ?? DEFAULT_ALERT_HOURS;
    let alerted = 0;
    const moved = changes.find((c) => c.field === 'arrival' && c.deltaHours !== null && Math.abs(c.deltaHours) > limit);
    if (moved) alerted = await alertArrivalMoved(tx, shipmentId, s.reference, input.sequence, next.vessel, moved.oldAt!, moved.newAt!, moved.deltaHours!, limit, now);
    return { legId: row.id as string, changes, alerted };
  });
}

/** In-app alert (the Alerts tab) to the people on the shipment; to the Owners when nobody is assigned. */
async function alertArrivalMoved(tx: Tx, shipmentId: string, reference: string, leg: number, vessel: string | null, from: Date, to: Date, delta: number, limit: number, now: Date): Promise<number> {
  const people = (await tx.query<{ user_id: string }>(
    `SELECT DISTINCT user_id FROM shipment_participant WHERE shipment_id = $1 AND removed_at IS NULL`, [shipmentId])).rows.map((r) => r.user_id);
  const ids = people.length ? people : (await tx.query<{ id: string }>(`SELECT id FROM app_user WHERE role = 'owner' AND status = 'active'`)).rows.map((r) => r.id);
  for (const id of ids) {
    await tx.query(`INSERT INTO user_alert (tenant_id, user_id, kind, shipment_id, data, created_at) VALUES (app_current_tenant(), $1, 'arrival_moved', $2, $3, $4)`,
      [id, shipmentId, JSON.stringify({ reference, leg, vessel, from: from.toISOString(), to: to.toISOString(), delta_hours: delta, threshold_hours: limit }), now]);
  }
  return ids.length;
}

/** Asks a provider about every saved leg and saves what changed (through saveLeg: history and alerts included). Manual does nothing. */
export async function refreshShipment(db: Db, tenantId: string, shipmentId: string, provider: TrackingProvider, actor: string, now: Date = new Date()) {
  let updated = 0;
  for (const leg of await listLegs(db, tenantId, shipmentId)) {
    const u = await provider.fetch({ vessel: leg.vessel, imo: leg.imo, voyage: leg.voyage, loadPort: leg.loadPort, dischargePort: leg.dischargePort });
    if (!u) continue;
    const r = await saveLeg(db, tenantId, shipmentId, { sequence: leg.sequence, ...(u.latestDeparture !== undefined ? { latestDeparture: u.latestDeparture } : {}), ...(u.latestArrival !== undefined ? { latestArrival: u.latestArrival } : {}) }, provider.id, actor, u.at ?? now);
    if (r.changes.length) updated++;
  }
  return { updated };
}

/** Shipments whose final leg arrives between `now` and `now + hours`: for "Arrives in 3 days". */
export async function arrivingWithin(db: Db, tenantId: string, now: Date, withinHours = 72): Promise<Array<{ shipmentId: string; reference: string; arrival: Date; vessel: string | null }>> {
  return withTenant(db, tenantId, async (tx) => (await tx.query(
    `SELECT s.id AS shipment_id, s.reference, l.latest_arrival AS arrival, l.vessel
     FROM shipment s JOIN LATERAL (SELECT * FROM shipment_leg WHERE shipment_id = s.id ORDER BY sequence DESC LIMIT 1) l ON true
     WHERE s.archived_at IS NULL AND s.deleted_at IS NULL AND l.latest_arrival IS NOT NULL
       AND l.latest_arrival >= $1 AND l.latest_arrival <= $1::timestamptz + make_interval(hours => $2) ORDER BY l.latest_arrival`, [now, withinHours])).rows
    .map((r) => ({ shipmentId: r.shipment_id, reference: r.reference, arrival: r.arrival, vessel: r.vessel })));
}

/** A person types the vessel's MMSI (the AIS watcher then watches it). Nine digits; null clears it. */
export async function setLegMmsi(db: Db, tenantId: string, shipmentId: string, sequence: number, mmsi: string | null, actor: string): Promise<void> {
  if (mmsi !== null && !/^\d{9}$/.test(mmsi)) throw new TrackingError('An MMSI is 9 digits.');
  await withTenant(db, tenantId, async (tx) => {
    const r = await tx.query(`UPDATE shipment_leg SET mmsi = $3, mmsi_status = CASE WHEN $3::text IS NULL THEN NULL ELSE 'confirmed' END, mmsi_suggested = NULL, mmsi_suggested_at = NULL WHERE shipment_id = $1 AND sequence = $2`, [shipmentId, sequence, mmsi]);
    if (!r.rowCount) throw new TrackingError('Save the leg first.');
    await audit(tx, { actor, action: 'shipment.leg_mmsi', entity: 'shipment', entityId: shipmentId, data: { sequence, mmsi } });
  });
}

/** A person accepts (or rejects) the MMSI that AIS discovery suggested for this leg's vessel. Only a confirmed vessel is watched and cross-checked. */
export async function decideSuggestedMmsi(db: Db, tenantId: string, shipmentId: string, sequence: number, accept: boolean, actor: string): Promise<{ mmsi: string | null }> {
  return withTenant(db, tenantId, async (tx) => {
    const leg = (await tx.query(`SELECT mmsi_suggested FROM shipment_leg WHERE shipment_id = $1 AND sequence = $2 FOR UPDATE`, [shipmentId, sequence])).rows[0];
    if (!leg) throw new TrackingError('Save the leg first.');
    if (!leg.mmsi_suggested) throw new TrackingError('There is no suggested MMSI to decide.');
    if (accept) await tx.query(`UPDATE shipment_leg SET mmsi = mmsi_suggested, mmsi_status = 'confirmed', mmsi_suggested = NULL, mmsi_suggested_at = NULL WHERE shipment_id = $1 AND sequence = $2`, [shipmentId, sequence]);
    else await tx.query(`UPDATE shipment_leg SET mmsi_suggested = NULL, mmsi_suggested_at = NULL WHERE shipment_id = $1 AND sequence = $2`, [shipmentId, sequence]);
    await audit(tx, { actor, action: accept ? 'shipment.mmsi_confirmed' : 'shipment.mmsi_rejected', entity: 'shipment', entityId: shipmentId, data: { sequence, mmsi: leg.mmsi_suggested } });
    return { mmsi: accept ? leg.mmsi_suggested : null };
  });
}
