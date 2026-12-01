import { withTenant, type Db } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { checkEstimate } from './sanity.ts';
import { listLegs, saveLeg, setLegActual, TrackingError, type SaveResult } from './legs.ts';

/**
 * Actual and estimated times are different things.
 *   ACTUAL (departed, arrived, discharged...): a milestone. The first report is kept; a contradicting one is flagged, never written over (milestones.ts).
 *   ESTIMATE (ETD, ETA): every report is kept in eta_report. The CURRENT estimate on the leg is the newest report from the MOST TRUSTED source that has reported
 *   (a newer report from a less trusted source does not replace it). Trust order is the company's (default manual > carrier > port > ais). A change of the current
 *   ETA goes through saveLeg, so it keeps its history and fires the ETA-deviation alert. Once the actual is known, estimates are kept but no longer move the leg.
 */
export const ESTIMATE_SOURCES = ['manual', 'carrier', 'port', 'ais'] as const;
export type EstimateSource = (typeof ESTIMATE_SOURCES)[number];
export const DEFAULT_TRUST: EstimateSource[] = ['manual', 'carrier', 'port', 'ais'];
export type EstimateField = 'departure' | 'arrival';

export async function trustOrder(db: Db, tenantId: string): Promise<EstimateSource[]> {
  const r = (await withTenant(db, tenantId, (tx) => tx.query(`SELECT tracking_source_trust AS t FROM company_setting`))).rows[0]?.t as EstimateSource[] | undefined;
  return r?.length ? r : DEFAULT_TRUST;
}
export async function setTrustOrder(db: Db, tenantId: string, order: string[], actor: string): Promise<EstimateSource[]> {
  if (order.length !== ESTIMATE_SOURCES.length || !ESTIMATE_SOURCES.every((s) => order.includes(s)) || new Set(order).size !== order.length) throw new TrackingError(`Put each of ${ESTIMATE_SOURCES.join(', ')} once, most trusted first.`);
  await withTenant(db, tenantId, async (tx) => {
    await tx.query(`INSERT INTO company_setting (tenant_id, tracking_source_trust, updated_by) VALUES (app_current_tenant(), $1, $2) ON CONFLICT (tenant_id) DO UPDATE SET tracking_source_trust = EXCLUDED.tracking_source_trust, updated_at = now(), updated_by = EXCLUDED.updated_by`, [order, actor]);
    await audit(tx, { actor, action: 'settings.tracking_source_trust', entity: 'settings', entityId: null, data: { order } });
  });
  await recomputeAll(db, tenantId, actor);
  return order as EstimateSource[];
}

export interface EstimateReport { id: string; legSequence: number; field: EstimateField; at: Date; source: EstimateSource; reportedAt: Date; reportedBy: string; detail: string | null }
const rep = (r: Record<string, any>): EstimateReport => ({ id: r.id, legSequence: r.leg_sequence, field: r.field, at: r.at, source: r.source, reportedAt: r.reported_at, reportedBy: r.reported_by, detail: r.detail });

/** The current estimate among reports: the newest from the most trusted source that has reported. Pure. */
export function currentEstimate(reports: Array<Pick<EstimateReport, 'at' | 'source' | 'reportedAt'>>, trust: EstimateSource[]): { at: Date; source: EstimateSource } | null {
  for (const s of trust) {
    const mine = reports.filter((r) => r.source === s).sort((a, b) => b.reportedAt.getTime() - a.reportedAt.getTime());
    if (mine[0]) return { at: mine[0].at, source: s };
  }
  return null;
}

export async function listEstimates(db: Db, tenantId: string, shipmentId: string): Promise<EstimateReport[]> {
  return withTenant(db, tenantId, async (tx) => (await tx.query(`SELECT * FROM eta_report WHERE shipment_id = $1 ORDER BY reported_at DESC, id`, [shipmentId])).rows.map(rep));
}

export interface EstimateResult { current: { at: Date; source: EstimateSource } | null; changed: boolean; superseded: boolean; saved: SaveResult | null }

export async function reportEstimate(db: Db, tenantId: string, shipmentId: string, e: { sequence: number; field: EstimateField; at: Date; source: EstimateSource; reportedAt?: Date; detail?: string | null }, actor: string, now: Date = new Date()): Promise<EstimateResult> {
  if (!(ESTIMATE_SOURCES as readonly string[]).includes(e.source)) throw new TrackingError('Unknown source of an estimate.');
  if (!Number.isInteger(e.sequence) || e.sequence < 1) throw new TrackingError('A leg has a number, starting at 1.');
  if (Number.isNaN(e.at.getTime())) throw new TrackingError('The estimate needs a date.');
  // Sanity: not a year off; an arrival not before the departure of the same leg (the actual departure if there is one, else the current departure estimate).
  const legs = await listLegs(db, tenantId, shipmentId);
  const leg = legs.find((l) => l.sequence === e.sequence);
  const actualDep = e.sequence === 1 ? await actualFor(db, tenantId, shipmentId, 1, 'departure', legs.length || 1) : null;
  const insane = checkEstimate({ field: e.field, at: e.at, departure: actualDep ?? leg?.latestDeparture ?? null }, now);
  if (insane) throw new TrackingError(insane);
  await withTenant(db, tenantId, async (tx) => {
    if (!(await tx.query(`SELECT 1 FROM shipment WHERE id = $1`, [shipmentId])).rows[0]) throw new TrackingError('shipment not found');
    await tx.query(`INSERT INTO eta_report (tenant_id, shipment_id, leg_sequence, field, at, source, reported_at, reported_by, detail) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8)`,
      [shipmentId, e.sequence, e.field, e.at, e.source, e.reportedAt ?? now, actor, e.detail?.slice(0, 300) ?? null]);
    await audit(tx, { actor, action: 'shipment.estimate_reported', entity: 'shipment', entityId: shipmentId, data: { leg: e.sequence, field: e.field, at: e.at.toISOString(), source: e.source } });
  });
  return applyCurrent(db, tenantId, shipmentId, e.sequence, e.field, actor, now);
}

/** Does an actual exist for this leg and field? Then the estimate no longer moves the leg. */
async function actualFor(db: Db, tenantId: string, shipmentId: string, seq: number, field: EstimateField, legsCount: number): Promise<Date | null> {
  const kinds = field === 'departure' ? ['departed'] : ['arrived', 'discharged'];
  if ((field === 'departure' && seq !== 1) || (field === 'arrival' && seq !== legsCount)) return null; // milestones describe the whole journey: first departure, last arrival
  // A fact tied to another leg is not this leg's (the arrival at the sea port is not the arrival of the truck that follows it); a fact with no leg describes the whole journey.
  const rows = (await withTenant(db, tenantId, (tx) => tx.query(`SELECT kind, min(occurred_at) AS at FROM shipment_milestone WHERE shipment_id = $1 AND kind = ANY($2) AND (leg_id IS NULL OR leg_id IN (SELECT id FROM shipment_leg WHERE shipment_id = $1 AND sequence = $3)) GROUP BY kind`, [shipmentId, kinds, seq]))).rows as Array<{ kind: string; at: Date }>;
  for (const k of kinds) { const r = rows.find((x) => x.kind === k); if (r) return r.at; }
  return null;
}

async function applyCurrent(db: Db, tenantId: string, shipmentId: string, seq: number, field: EstimateField, actor: string, now: Date): Promise<EstimateResult> {
  const legs = (await listLegs(db, tenantId, shipmentId)).filter((l) => l.id);
  const trust = await trustOrder(db, tenantId);
  const reports = (await listEstimates(db, tenantId, shipmentId)).filter((r) => r.legSequence === seq && r.field === field);
  const cur = currentEstimate(reports, trust);
  if (await actualFor(db, tenantId, shipmentId, seq, field, legs.length || seq)) return { current: cur, changed: false, superseded: true, saved: null };
  if (!cur) return { current: null, changed: false, superseded: false, saved: null };
  const leg = legs.find((l) => l.sequence === seq);
  const have = field === 'departure' ? leg?.latestDeparture : leg?.latestArrival;
  if (have && have.getTime() === cur.at.getTime()) return { current: cur, changed: false, superseded: false, saved: null };
  const saved = await saveLeg(db, tenantId, shipmentId, { sequence: seq, ...(field === 'departure' ? { latestDeparture: cur.at } : { latestArrival: cur.at }) }, `estimate:${cur.source}`, actor, now);
  return { current: cur, changed: saved.changes.length > 0, superseded: false, saved };
}

/**
 * Sets the first leg's ACTUAL departure and the last leg's ACTUAL arrival from the milestones (arrived, else discharged; the earliest of its rows), in the leg's own actual columns: an actual
 * never overwrites the latest estimate. With no actual, the current estimate moves the leg's latest time, as before. Used after a milestone is recorded or removed, and after the trust order changes.
 */
export async function recomputeLegTimes(db: Db, tenantId: string, shipmentId: string, actor: string, now: Date = new Date()): Promise<SaveResult[]> {
  const legs = (await listLegs(db, tenantId, shipmentId)).filter((l) => l.id);
  if (!legs.length) return [];
  const trust = await trustOrder(db, tenantId);
  const reports = await listEstimates(db, tenantId, shipmentId);
  const out: SaveResult[] = [];
  for (const [seq, field] of [[legs[0]!.sequence, 'departure'], [legs[legs.length - 1]!.sequence, 'arrival']] as Array<[number, EstimateField]>) {
    const actual = await actualFor(db, tenantId, shipmentId, seq, field, legs[legs.length - 1]!.sequence);
    await setLegActual(db, tenantId, shipmentId, seq, field, actual, actor, now);
    if (actual) continue;
    const est = currentEstimate(reports.filter((r) => r.legSequence === seq && r.field === field), trust);
    const leg = (await listLegs(db, tenantId, shipmentId)).find((l) => l.sequence === seq)!;
    const have = field === 'departure' ? leg.latestDeparture : leg.latestArrival;
    if (!est || (have && have.getTime() === est.at.getTime())) continue;
    out.push(await saveLeg(db, tenantId, shipmentId, { sequence: seq, ...(field === 'departure' ? { latestDeparture: est.at } : { latestArrival: est.at }) }, `estimate:${est.source}`, actor, now));
  }
  return out;
}
async function recomputeAll(db: Db, tenantId: string, actor: string) {
  const ids = (await withTenant(db, tenantId, (tx) => tx.query(`SELECT DISTINCT shipment_id FROM eta_report`))).rows.map((r) => r.shipment_id as string);
  for (const id of ids) await recomputeLegTimes(db, tenantId, id, actor).catch(() => undefined);
}
