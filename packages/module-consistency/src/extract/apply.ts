import { DateTime } from 'luxon';
import type { Tx } from '@marsa/db';
import { audit, normaliseNumericText, samePortCode, type DeadlineKind, type DocType, type LayoutDoc, type LocalDateTime, type NormalisedValue, type ReferenceData } from '@marsa/kernel';

/**
 * Applies confident extracted values to the shipment: deadlines (the clock everything hangs
 * off — SPEC C5 says code owns it) and shipment context. Only fields at or above the auto-apply
 * threshold are used; anything less waits for human review.
 */

const APPLY_MIN = 0.95;

export interface AppliedField {
  id: string;
  path: string;
  raw: string | null;
  norm: NormalisedValue | null;
  confidence: number;
}

interface DeadlineSource {
  kind: DeadlineKind;
  path: string;
  zone: 'cutoff' | 'pol' | 'pod' | 'final';
  endOfDay: boolean;
}

const DEADLINE_SOURCES: Partial<Record<DocType, DeadlineSource[]>> = {
  booking_confirmation: [
    { kind: 'si_cutoff', path: 'cutoffs.si', zone: 'cutoff', endOfDay: false },
    { kind: 'vgm_cutoff', path: 'cutoffs.vgm', zone: 'cutoff', endOfDay: false },
    // cargo cut-off is the CFS cut-off for LCL and the CY cut-off for FCL; resolved below
    { kind: 'cfs_cutoff', path: 'cutoffs.cargo', zone: 'cutoff', endOfDay: false },
    { kind: 'etd', path: 'routing.etd', zone: 'pol', endOfDay: false },
    { kind: 'eta_pod', path: 'routing.eta_pod', zone: 'pod', endOfDay: false },
  ],
  arrival_notice: [
    { kind: 'eta_final', path: 'routing.eta_final', zone: 'final', endOfDay: false },
    { kind: 'last_free_day', path: 'routing.last_free_day', zone: 'final', endOfDay: true },
  ],
};

export function resolveCutoffZone(fields: Map<string, AppliedField>, ref: ReferenceData): { zone: string; basis: string } | null {
  const note = fields.get('cutoffs.timezone_note');
  if (note?.raw && note.confidence >= APPLY_MIN) {
    for (const seg of note.raw.split(/[—–\-:,;()]/)) {
      const cleaned = seg.replace(/\b(LOCAL\s+TIME|LOCAL|CUT-?\s?OFF\s+TIMES?|TIMES?|LT|HRS?)\b/gi, ' ').trim();
      if (!cleaned) continue;
      const place = ref.placeByName(cleaned);
      if (place?.timezone) return { zone: place.timezone, basis: `stated on document: "${note.raw}"` };
    }
  }
  const pol = fields.get('routing.pol');
  if (pol?.raw && pol.confidence >= APPLY_MIN) {
    const place = ref.placeByName(pol.raw);
    if (place?.timezone) return { zone: place.timezone, basis: `port of loading ${place.code}` };
  }
  return null;
}

function placeZone(fields: Map<string, AppliedField>, path: string, ref: ReferenceData): string | null {
  const f = fields.get(path);
  if (!f?.raw || f.confidence < APPLY_MIN) return null;
  return ref.placeByName(f.raw)?.timezone ?? null;
}

function toInstant(n: NormalisedValue, zone: string, endOfDay: boolean): Date | null {
  let date: string;
  let time: string | null;
  if (n.t === 'date') { date = n.v; time = null; }
  else if (n.t === 'datetime') { date = (n.v as LocalDateTime).date; time = (n.v as LocalDateTime).time; }
  else return null;
  const dt = DateTime.fromISO(`${date}T${time ?? (endOfDay ? '23:59' : '00:00')}`, { zone });
  return dt.isValid ? dt.toJSDate() : null;
}

export interface ApplyIssue {
  kind: 'deadline_timezone_unknown' | 'match_conflict';
  detail: string;
}

export async function applyToShipment(
  tx: Tx,
  ref: ReferenceData,
  args: { shipmentId: string; docType: DocType; documentId: string; fields: AppliedField[]; layout: LayoutDoc | null },
): Promise<ApplyIssue[]> {
  const issues: ApplyIssue[] = [];
  const fields = new Map(args.fields.map((f) => [f.path, f]));
  const ship = (await tx.query(`SELECT * FROM shipment WHERE id = $1 FOR UPDATE`, [args.shipmentId])).rows[0];

  // ── MATCH: does this document belong to this shipment? ──
  for (const [path, col] of [['refs.booking_no', 'booking_no'], ['refs.bl_no', 'bl_no']] as const) {
    const f = fields.get(path);
    if (!f?.raw || f.confidence < APPLY_MIN) continue;
    const v = normaliseNumericText(f.raw);
    if (ship[col] && normaliseNumericText(ship[col]) !== v) {
      issues.push({ kind: 'match_conflict', detail: `${path} ${f.raw} differs from this shipment's ${col} ${ship[col]}` });
    }
  }
  if (issues.length) return issues;

  // ── shipment context: fill blanks only, never overwrite ──
  const set: Record<string, unknown> = {};
  const ref1 = (p: string) => (fields.get(p)?.confidence ?? 0) >= APPLY_MIN ? fields.get(p)!.raw : null;
  if (!ship.booking_no && ref1('refs.booking_no')) set.booking_no = ref1('refs.booking_no');
  if (!ship.bl_no && ref1('refs.bl_no')) set.bl_no = ref1('refs.bl_no');
  const pol = ref1('routing.pol') ? ref.placeByName(ref1('routing.pol')!) : undefined;
  const dest = ref1('routing.place_of_delivery') ? ref.placeByName(ref1('routing.place_of_delivery')!)
    : ref1('routing.pod') ? ref.placeByName(ref1('routing.pod')!) : undefined;
  if (!ship.origin_country && pol) set.origin_country = pol.country;
  if (!ship.destination_country && dest) set.destination_country = dest.country;
  if (!ship.direction && (pol || dest)) {
    const tenant = (await tx.query(`SELECT country FROM tenant WHERE id = app_current_tenant()`)).rows[0]?.country;
    if (dest?.country === tenant) set.direction = 'import';
    else if (pol?.country === tenant) set.direction = 'export';
  }
  if (!ship.mode && args.layout && (args.docType === 'booking_confirmation' || args.docType.endsWith('bill_of_lading'))) {
    const text = args.layout.pages.flatMap((p) => p.blocks.map((b) => b.text)).join(' ').toUpperCase();
    const lcl = /\bLCL\b|CFS\/CFS/.test(text);
    const fcl = /\bFCL\b|CY\/CY/.test(text);
    if (lcl !== fcl) set.mode = lcl ? 'LCL' : 'FCL';
  }
  if (Object.keys(set).length) {
    const cols = Object.keys(set);
    await tx.query(`UPDATE shipment SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')} WHERE id = $1`, [args.shipmentId, ...cols.map((c) => set[c])]);
    await audit(tx, { actor: 'system:extract', action: 'shipment.context_applied', entity: 'shipment', entityId: args.shipmentId, data: { from: args.documentId, set } });
  }

  // ── deadlines ──
  const sources = DEADLINE_SOURCES[args.docType] ?? [];
  if (sources.length === 0) return issues;
  const mode = (set.mode as string | undefined) ?? ship.mode;
  const cutoffZone = resolveCutoffZone(fields, ref);
  // An arrival notice from a hub agent (transshipment): its last free day and final ETA are about the hub, not about the shipment. They are accepted only from a notice tied to the FINAL port of
  // discharge. A hub notice's last free day is kept on that leg as information; its ETA is not used. With one leg (or no legs saved) nothing says it is a hub: as before.
  const hub = args.docType === 'arrival_notice' ? await hubNotice(tx, args.shipmentId, fields, ref) : null;
  for (const s of sources) {
    const f = fields.get(s.path);
    if (!f?.norm || f.confidence < APPLY_MIN) continue;
    if (hub && (s.kind === 'last_free_day' || s.kind === 'eta_final')) {
      if (s.kind === 'last_free_day' && f.norm.t === 'date') {
        await tx.query(`UPDATE shipment_leg SET info_last_free_day = $2 WHERE id = $1`, [hub.legId, f.norm.v]);
        await audit(tx, { actor: 'system:extract', action: 'deadline.hub_info', entity: 'shipment', entityId: args.shipmentId, data: { kind: s.kind, leg: hub.legSequence, port: hub.port, raw: f.raw } });
      }
      continue;
    }
    let zone: string | null;
    let basis: string;
    if (s.zone === 'cutoff') {
      zone = cutoffZone?.zone ?? null;
      basis = cutoffZone?.basis ?? '';
    } else {
      zone = placeZone(fields, s.zone === 'pol' ? 'routing.pol' : s.zone === 'pod' ? 'routing.pod' : 'routing.place_of_delivery', ref)
        ?? (s.zone === 'final' ? placeZone(fields, 'routing.pod', ref) : null);
      basis = `place on document`;
    }
    if (!zone) {
      issues.push({ kind: 'deadline_timezone_unknown', detail: `${s.path}: cannot determine the time zone "${f.raw}" is expressed in` });
      continue;
    }
    const at = toInstant(f.norm, zone, s.endOfDay);
    if (!at) continue;
    const kind: DeadlineKind = s.kind === 'cfs_cutoff' && mode === 'FCL' ? 'cy_cutoff' : s.kind;
    await tx.query(
      `INSERT INTO deadline (tenant_id, shipment_id, kind, due_at, timezone, source_field_id)
       VALUES (app_current_tenant(), $1, $2, $3, $4, $5)
       ON CONFLICT (shipment_id, kind) DO UPDATE SET due_at = EXCLUDED.due_at, timezone = EXCLUDED.timezone, source_field_id = EXCLUDED.source_field_id`,
      [args.shipmentId, kind, at, zone, f.id]);
    await audit(tx, { actor: 'system:extract', action: 'deadline.set', entity: 'shipment', entityId: args.shipmentId, data: { kind, dueAt: at.toISOString(), zone, basis, raw: f.raw, fieldId: f.id } });
  }
  return issues;
}

/** When this arrival notice is for a port that is a hub on the saved journey (not the final port): which leg, and which port. Null when it is the final port, or when nothing says otherwise. */
async function hubNotice(tx: Tx, shipmentId: string, fields: Map<string, AppliedField>, ref: ReferenceData): Promise<{ legId: string; legSequence: number; port: string } | null> {
  const legs = (await tx.query(`SELECT id, sequence, mode, discharge_locode FROM shipment_leg WHERE shipment_id = $1 ORDER BY sequence`, [shipmentId])).rows;
  if (legs.length < 2) return null;
  // The port of discharge is where the last SEA (or air) leg ends: a road leg after it is the on-carriage, so an arrival notice for that port is the notice for the final port, not a hub's.
  const seaIdx = legs.map((l) => l.mode).lastIndexOf('sea'), airIdx = legs.map((l) => l.mode).lastIndexOf('air');
  const finIdx = Math.max(seaIdx, airIdx) >= 0 ? Math.max(seaIdx, airIdx) : legs.length - 1;
  const finalCode: string | null = legs[finIdx]!.discharge_locode ?? null;
  const raw = (fields.get('routing.pod')?.confidence ?? 0) >= APPLY_MIN ? fields.get('routing.pod')!.raw : null;
  const code = raw ? ref.placeByName(raw)?.code ?? null : null;
  if (!finalCode || !code || samePortCode(code, finalCode)) return null;
  const leg = legs.slice(0, finIdx).find((l) => samePortCode(l.discharge_locode, code));
  return leg ? { legId: leg.id, legSequence: leg.sequence, port: code } : null;
}
