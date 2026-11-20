import { withTenant, type Db } from '@marsa/db';
import { audit, findingFingerprint } from '@marsa/kernel';
import type { AisMessage } from './aisstream.ts';
import { trackingSettings } from './legs.ts';

/**
 * AIS as a cross-check on ETAs, never a source of them. The vessel's own declared ETA (from its static data) and last position are kept per vessel (by IMO). When the declared
 * ETA disagrees with the ETA we hold for the shipment's last leg by more than the company's alert threshold, a problem (a finding, rule TRACKING.ais_eta_disagreement) is
 * opened on the shipment for a person to look at. Nothing on the shipment is changed: AIS never enters eta_report, so it can never become the current estimate.
 * Only a CONFIRMED vessel is compared (a person typed or confirmed its MMSI, and the reading is for that MMSI): a vessel AIS discovery merely suggested opens no problem.
 * When AIS later agrees again, the problem is closed by the system and says so. Readings older than 48 hours are not used. A shipment whose arrival is already an actual is skipped.
 */
export const AIS_RULE = 'TRACKING.ais_eta_disagreement';
const STALE_HOURS = 48;

export interface AisFacts { mmsi: string; imo: string | null; lat: number | null; lon: number | null; sogKnots: number | null; destination: string | null; etaDeclared: Date | null; name: string | null }

/** AIS writes the ETA as month/day/hour/minute with no year; 0 month, 0 day, 24 hour or 60 minute mean "not available". The year is the nearest one that is not long past. */
export function aisEta(e: { Month?: number; Day?: number; Hour?: number; Minute?: number } | null | undefined, now: Date): Date | null {
  if (!e || !e.Month || !e.Day || e.Month > 12 || e.Day > 31 || (e.Hour ?? 24) > 23 || (e.Minute ?? 60) > 59) return null;
  const make = (y: number) => new Date(Date.UTC(y, e.Month! - 1, e.Day!, e.Hour!, e.Minute!));
  let d = make(now.getUTCFullYear());
  if (d.getUTCMonth() !== e.Month - 1) return null; // 31 February
  if (d.getTime() < now.getTime() - 30 * 864e5) d = make(now.getUTCFullYear() + 1);
  return d;
}

export function parseAis(m: AisMessage, now: Date = new Date()): AisFacts | null {
  const mmsi = String(m.MetaData?.MMSI ?? m.MetaData?.MMSI_String ?? '').trim();
  if (!/^\d{9}$/.test(mmsi)) return null;
  const name = typeof m.MetaData?.ShipName === 'string' ? m.MetaData.ShipName.trim() || null : null;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  if (m.MessageType === 'ShipStaticData') {
    const s = m.Message?.ShipStaticData ?? {};
    const imo = num(s.ImoNumber) ? String(s.ImoNumber) : null;
    return { mmsi, imo: imo && imo !== '0' ? imo : null, lat: null, lon: null, sogKnots: null, destination: typeof s.Destination === 'string' ? s.Destination.trim() || null : null, etaDeclared: aisEta(s.Eta as never, now), name };
  }
  if (m.MessageType === 'PositionReport') {
    const p = m.Message?.PositionReport ?? {};
    return { mmsi, imo: null, lat: num(p.Latitude), lon: num(p.Longitude), sogKnots: num(p.Sog), destination: null, etaDeclared: null, name };
  }
  return null;
}

/** Keeps the last static data and position of a vessel. A position-only message updates the vessel whose MMSI we already know. Returns the IMO when known. */
export async function recordAis(db: Db, tenantId: string, m: AisMessage, now: Date = new Date()): Promise<string | null> {
  const f = parseAis(m, now);
  if (!f) return null;
  return withTenant(db, tenantId, async (tx) => {
    if (f.imo) {
      await tx.query(
        `INSERT INTO ais_reading (tenant_id, imo, mmsi, destination, eta_declared, seen_at) VALUES (app_current_tenant(), $1, $2, $3, $4, $5)
         ON CONFLICT (tenant_id, imo) DO UPDATE SET mmsi = EXCLUDED.mmsi, destination = COALESCE(EXCLUDED.destination, ais_reading.destination), eta_declared = EXCLUDED.eta_declared, seen_at = EXCLUDED.seen_at`,
        [f.imo, f.mmsi, f.destination, f.etaDeclared, now]);
      return f.imo;
    }
    const r = await tx.query(`UPDATE ais_reading SET lat = $2, lon = $3, sog_knots = $4, seen_at = $5 WHERE mmsi = $1 RETURNING imo`, [f.mmsi, f.lat, f.lon, f.sogKnots, now]);
    return (r.rows[0]?.imo as string | undefined) ?? null;
  });
}

export interface AisCheckResult { checked: number; opened: number; closed: number; updated: number }

/** Compares every open voyage whose last leg names a vessel (IMO) we have a fresh declared ETA for. `imo` narrows it to one vessel. */
export async function crossCheckEtas(db: Db, tenantId: string, now: Date = new Date(), imo?: string): Promise<AisCheckResult> {
  const limit = (await trackingSettings(db, tenantId)).alertHours;
  const out: AisCheckResult = { checked: 0, opened: 0, closed: 0, updated: 0 };
  await withTenant(db, tenantId, async (tx) => {
    const rows = (await tx.query(
      `SELECT l.shipment_id, l.sequence, l.vessel, l.imo, l.latest_arrival, s.reference, a.eta_declared, a.seen_at, a.destination
       FROM shipment_leg l
       JOIN shipment s ON s.id = l.shipment_id AND s.deleted_at IS NULL AND s.archived_at IS NULL
       JOIN ais_reading a ON a.imo = l.imo
       -- only a vessel a person has confirmed (its MMSI typed or confirmed on the leg, and AIS speaking for that MMSI) can open a problem
       WHERE l.latest_arrival IS NOT NULL AND l.mmsi_status = 'confirmed' AND a.mmsi = l.mmsi AND ($1::text IS NULL OR l.imo = $1)
         AND l.sequence = (SELECT max(sequence) FROM shipment_leg x WHERE x.shipment_id = l.shipment_id)
         AND NOT EXISTS (SELECT 1 FROM shipment_milestone m WHERE m.shipment_id = l.shipment_id AND m.kind IN ('arrived', 'discharged'))`, [imo ?? null])).rows;
    for (const r of rows) {
      const fresh = r.eta_declared && now.getTime() - r.seen_at.getTime() <= STALE_HOURS * 3_600_000;
      out.checked++;
      const delta = fresh ? (r.eta_declared.getTime() - r.latest_arrival.getTime()) / 3_600_000 : null;
      const open = (await tx.query(`SELECT id, detail FROM tracking_flag WHERE shipment_id = $1 AND kind = 'ais_eta_disagreement' AND status = 'open'`, [r.shipment_id])).rows[0];
      const disagree = delta !== null && Math.abs(delta) > limit;
      const detail = { leg: r.sequence, vessel: r.vessel, imo: r.imo, ours: r.latest_arrival.toISOString(), ais: r.eta_declared?.toISOString() ?? null, delta_hours: delta === null ? null : Math.round(delta * 10) / 10, seen_at: r.seen_at.toISOString(), threshold_hours: limit };
      if (disagree && !open) {
        const summary = `AIS says ${r.vessel ?? r.imo} arrives ${r.eta_declared.toISOString().slice(0, 16).replace('T', ' ')} UTC; we have ${r.latest_arrival.toISOString().slice(0, 16).replace('T', ' ')} UTC (${Math.abs(Math.round(delta!))} hours ${delta! > 0 ? 'later' : 'earlier'}).`;
        const fingerprint = findingFingerprint({ ruleId: AIS_RULE, fieldPaths: ['leg.arrival'], values: [], subject: `${r.shipment_id}:${r.sequence}` });
        const f = (await tx.query(
          `INSERT INTO finding (tenant_id, shipment_id, rule_id, rule_version, fingerprint, severity, mode, field_path, subject_key, title, detail, owner_party_role, owner_contact_role, evidence)
           VALUES (app_current_tenant(), $1, $2, '1', $3, 'warning', 'live', 'leg.arrival', $4, $5, $6, 'forwarder', 'ops', $7)
           ON CONFLICT (shipment_id, fingerprint) DO UPDATE SET state = 'open', closed_at = NULL, detail = EXCLUDED.detail, opened_at = now()
           RETURNING id`,
          [r.shipment_id, AIS_RULE, fingerprint, `leg.arrival:${r.sequence}`, 'The vessel’s own AIS arrival time disagrees with the one we hold', `${summary} Nothing was changed. Check with the carrier and update the ETA if it is right.`, JSON.stringify([])])).rows[0];
        await tx.query(`INSERT INTO tracking_flag (tenant_id, shipment_id, kind, summary, detail) VALUES (app_current_tenant(), $1, 'ais_eta_disagreement', $2, $3)`, [r.shipment_id, summary, JSON.stringify({ ...detail, finding_id: f.id })]);
        await audit(tx, { actor: 'system:ais', action: 'tracking.ais_disagreement', entity: 'shipment', entityId: r.shipment_id, data: detail });
        out.opened++;
      } else if (disagree && open) {
        await tx.query(`UPDATE tracking_flag SET detail = $2 WHERE id = $1`, [open.id, JSON.stringify({ ...detail, finding_id: open.detail?.finding_id })]);
        out.updated++;
      } else if (open && delta !== null) {
        // AIS agrees again: close the flag and its problem, and say who closed it.
        await tx.query(`UPDATE tracking_flag SET status = 'resolved', resolved_by = 'system:ais', resolved_at = $2, note = 'AIS agrees with the ETA again' WHERE id = $1`, [open.id, now]);
        if (open.detail?.finding_id) await tx.query(`UPDATE finding SET state = 'resolved', closed_at = $2, state_changed_by = 'system:ais', state_note = 'AIS agrees with the ETA again' WHERE id = $1 AND state = 'open'`, [open.detail.finding_id, now]);
        await audit(tx, { actor: 'system:ais', action: 'tracking.ais_agrees', entity: 'shipment', entityId: r.shipment_id, data: detail });
        out.closed++;
      }
    }
  });
  return out;
}
