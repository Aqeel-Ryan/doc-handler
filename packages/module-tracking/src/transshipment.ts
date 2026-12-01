import { withoutTenant, withTenant, type Db, type Tx } from '@marsa/db';
import { audit, dbEntitlements, loadPortResolver, samePortCode } from '@marsa/kernel';
import { portCodeOf, rowToLeg, TrackingError, type Leg, type LegMode } from './legs.ts';
import type { MilestoneKind } from './milestones.ts';

/**
 * Transshipment (docs/plans/TRANSSHIPMENT.md). A shipment is an ordered chain of legs: [pre-carriage] -> mother vessel -> hub(s) -> feeder -> final port -> [on-carriage]. An event at a hub
 * is a different fact from an arrival at the final port: it never marks the shipment arrived or discharged, never starts free time, never raises a pre-notification and never makes the
 * "arrived" customer draft. Everything here is ONE place for that decision so the screens, the status mails and the port events cannot disagree.
 *   - An event carries the place it happened (typed, and resolved with the same port resolver Quotes uses) and attaches to the leg whose port matches.
 *   - The current leg is derived from the events, never stored. Per container when containers split.
 *   - Rolled and long-dwell are TASKS for a person (never assumed, never acted on).
 */
export const HUB_KINDS = ['transshipment_discharged', 'transshipment_loaded', 'hub_departed'] as const;
export const isHubKind = (k: string): boolean => (HUB_KINDS as readonly string[]).includes(k);
/**
 * The leg that ends at the port of discharge: the LAST SEA OR AIR leg. A road or rail leg after it is the on-carriage to the place of delivery, never part of the sea journey, so the sea leg's
 * arrival is the shipment's arrival at its port (docs/plans/DIVERSION-ROAD.md, G1). A journey with no sea or air leg (a truck all the way) ends at its last leg.
 */
export function finalPortLeg<T extends { sequence: number; mode: string }>(legs: T[]): T | undefined {
  for (let i = legs.length - 1; i >= 0; i--) if (legs[i]!.mode === 'sea' || legs[i]!.mode === 'air') return legs[i];
  return legs.at(-1);
}
/** The facts a customer is told about when they happen at the FINAL port. */
export const FINAL_NOTIFY: MilestoneKind[] = ['arrived', 'discharged'];
const DISCHARGE_LIKE = ['arrived', 'discharged', 'transshipment_discharged'];
const DEPART_LIKE = ['departed', 'hub_departed', 'transshipment_loaded'];
/** A connecting vessel counts as departed this long after its scheduled departure when no actual has been reported. */
export const DEPARTURE_GRACE_HOURS = 6;
export const DEFAULT_DWELL_HOURS = 72;
const HOUR = 3_600_000;

interface LegRow { id: string; sequence: number; mode: LegMode; load_port: string | null; discharge_port: string | null; load_locode: string | null; discharge_locode: string | null }

export interface EventResolution {
  /** The kind to store: a discharge or departure at a hub is a hub kind. */
  kind: MilestoneKind;
  legId: string | null;
  legSequence: number | null;
  locationCode: string | null;
  /** True for an event at a hub (not the origin, not the final port). */
  hub: boolean;
  /** True when a customer may be told this fact now: only a final-port arrival or discharge. */
  notifiable: boolean;
  /** A hub discharge at a port the plan does not name: nothing is rewritten; a person decides. */
  hubChanged: { planned: string | null; actual: string; legSequence: number } | null;
  /** A place was named, it is not the final port, and it matches no leg: recorded as written (kind unrecognised_discharge), never an arrival. */
  unrecognised?: boolean;
  /** The mode of the leg the event belongs to (sea, air, road, rail), when there is one: a truck leg is worded as a truck, never as a vessel. */
  legMode?: LegMode | null;
}

/**
 * Where an event belongs. `location` is what the mail, the port or the person said ("Jebel Ali", "AEJEA", "DXB"). With no location, or on a shipment with no legs, nothing changes from
 * the behaviour before legs existed: the event is for the whole shipment (leg_id null).
 */
export async function resolveEvent(tx: Tx, shipmentId: string, i: { kind: MilestoneKind; location?: string | null; legSequence?: number | null; containerNo?: string | null }): Promise<EventResolution> {
  const base: EventResolution = { kind: i.kind, legId: null, legSequence: null, locationCode: null, hub: isHubKind(i.kind), notifiable: FINAL_NOTIFY.includes(i.kind) || ['customs_released', 'delivered'].includes(i.kind), hubChanged: null };
  const legs = (await tx.query<LegRow>(`SELECT id, sequence, mode, load_port, discharge_port, load_locode, discharge_locode FROM shipment_leg WHERE shipment_id = $1 ORDER BY sequence`, [shipmentId])).rows;
  const location = i.location?.trim() || null;
  const resolver = location ? await loadPortResolver(tx) : null;
  const code = location ? portCodeOf(resolver, location, legs.some((l) => l.mode === 'air') ? 'air' : 'sea') : null;
  /**
   * A discharge or arrival with a place NAMED must be shown to be at the final port to count as an arrival. The final port is the last leg's, else the job's destination. A place we do not
   * recognise, or one that is not the final port and matches no leg, is never an arrival (it could be a hub): it is recorded as written and a person decides. Only an event with no place at all
   * keeps the behaviour from before legs existed.
   */
  const finalCode = async (): Promise<string | null> => {
    const fromLeg = finalPortLeg(legs)?.discharge_locode ?? null;
    if (fromLeg) return fromLeg;
    const dest = (await tx.query(`SELECT COALESCE(discharge_port, destination_port) AS p FROM job WHERE shipment_id = $1 ORDER BY created_at LIMIT 1`, [shipmentId])).rows[0]?.p as string | undefined;
    return dest ? portCodeOf(resolver, dest, 'sea') : null;
  };
  const unrecognised: EventResolution = { ...base, kind: 'unrecognised_discharge', locationCode: code, hub: false, notifiable: false, unrecognised: true };
  const namedDischarge = !!location && (i.kind === 'arrived' || i.kind === 'discharged');
  if (!legs.length) {
    if (namedDischarge && !(code && code === (await finalCode()))) return unrecognised;
    return { ...base, locationCode: code, notifiable: base.notifiable && !isHubKind(i.kind) };
  }
  const first = legs[0]!, fin = finalPortLeg(legs)!;
  const beforeFinal = (l: LegRow) => l.sequence < fin.sequence;   // a leg that ends at a hub
  const taken = async (kind: string, legId: string) => !!(await tx.query(`SELECT 1 FROM shipment_milestone WHERE shipment_id = $1 AND kind = $2 AND leg_id = $3 AND COALESCE(container_no, '') = COALESCE($4, '')`, [shipmentId, kind, legId, i.containerNo ?? null])).rows[0];

  let leg: LegRow | undefined;
  if (i.legSequence) leg = legs.find((l) => l.sequence === i.legSequence);
  else if (code && DISCHARGE_LIKE.includes(i.kind)) {
    const m = legs.filter((l) => samePortCode(l.discharge_locode, code, l.mode));
    for (const l of m) { if (!(await taken(i.kind === 'transshipment_discharged' || beforeFinal(l) ? 'transshipment_discharged' : i.kind, l.id))) { leg = l; break; } }
    leg ??= m.at(-1);
  } else if (code && DEPART_LIKE.includes(i.kind)) {
    const m = legs.filter((l) => samePortCode(l.load_locode, code, l.mode));
    for (const l of m) { if (!(await taken(l === first && i.kind === 'departed' ? 'departed' : l.sequence > fin.sequence ? 'departed' : i.kind === 'transshipment_loaded' ? 'transshipment_loaded' : 'hub_departed', l.id))) { leg = l; break; } }
    leg ??= m.at(-1);
  }

  if (leg) {
    const isFirst = leg.sequence === first.sequence, onCarriage = leg.sequence > fin.sequence;
    let kind = i.kind;
    // a discharge on a leg that ends at a hub is a hub discharge; at the final sea port (or after it, at the place of delivery) it is the arrival
    if (DISCHARGE_LIKE.includes(i.kind) && i.kind !== 'transshipment_discharged' && beforeFinal(leg)) kind = 'transshipment_discharged';
    // the truck leaving the port of discharge is the on-carriage's own departure, not the "transshipment port" departure of a vessel
    if (i.kind === 'departed' && !isFirst && !onCarriage) kind = 'hub_departed';
    const hub = isHubKind(kind);
    return { kind, legId: leg.id, legSequence: leg.sequence, locationCode: code, hub, notifiable: !hub && FINAL_NOTIFY.includes(kind) && leg.sequence >= fin.sequence, hubChanged: null, legMode: leg.mode };
  }

  // A hub discharge at a port the plan does not name (the carrier changed the hub): kept, attached to the first hub the plan expects, flagged for a person.
  if (code && i.kind === 'transshipment_discharged') {
    const planned = legs.filter(beforeFinal).find((l) => l.discharge_locode);
    if (planned && !samePortCode(planned.discharge_locode, code, planned.mode)) {
      return { kind: i.kind, legId: planned.id, legSequence: planned.sequence, locationCode: code, hub: true, notifiable: false, hubChanged: { planned: planned.discharge_locode, actual: code, legSequence: planned.sequence }, legMode: planned.mode };
    }
  }
  if (namedDischarge && !(code && code === (await finalCode()))) return unrecognised;
  return { ...base, locationCode: code, notifiable: base.notifiable && !isHubKind(i.kind) };
}

// ───────────────────────── legs for one container ─────────────────────────

export interface LegContainerInput {
  vessel?: string | null; imo?: string | null; voyage?: string | null; carrier?: string | null;
  scheduledDeparture?: Date | null; latestDeparture?: Date | null; actualDeparture?: Date | null; scheduledArrival?: Date | null; latestArrival?: Date | null; actualArrival?: Date | null;
}
export interface ContainerLeg { containerNo: string; legSequence: number; vessel: string | null; imo: string | null; voyage: string | null; carrier: string | null; departure: Date | null; eta: Date | null; actualArrival: Date | null }
export interface DelayNotice { containerNo: string; legSequence: number; vessel: string | null; voyage: string | null; from: Date | null; to: Date; reason: 'rollover' | 'later_connection' }

/**
 * One container on a leg that is not like the rest: a container rolled onto the next feeder, or the containers of one B/L connecting on different vessels. It has its own vessel, voyage and
 * times; the leg itself is unchanged. A later ETA than the container had (or than the leg's) is returned as a delay for the caller to draft to the customer (never sent here).
 */
export async function saveLegContainer(db: Db, tenantId: string, shipmentId: string, sequence: number, containerNo: string, input: LegContainerInput, source: string, actor: string, now: Date = new Date()): Promise<{ id: string; delay: DelayNotice | null }> {
  const container = containerNo.toUpperCase().replace(/[\s-]/g, '');
  if (container.length < 4) throw new TrackingError('Give the container number.');
  return withTenant(db, tenantId, async (tx) => {
    const leg = (await tx.query(`SELECT id, latest_arrival, scheduled_arrival, vessel, voyage FROM shipment_leg WHERE shipment_id = $1 AND sequence = $2`, [shipmentId, sequence])).rows[0];
    if (!leg) throw new TrackingError('Save the leg first.');
    const prev = (await tx.query(`SELECT * FROM leg_container WHERE leg_id = $1 AND container_no = $2 FOR UPDATE`, [leg.id, container])).rows[0];
    const pick = <T>(v: T | undefined, old: T) => (v === undefined ? old : v);
    const n = {
      vessel: pick(input.vessel, prev?.vessel ?? null), imo: pick(input.imo, prev?.imo ?? null), voyage: pick(input.voyage, prev?.voyage ?? null), carrier: pick(input.carrier, prev?.carrier ?? null),
      sd: pick(input.scheduledDeparture, prev?.scheduled_departure ?? null), ld: pick(input.latestDeparture, prev?.latest_departure ?? null), ad: pick(input.actualDeparture, prev?.actual_departure ?? null),
      sa: pick(input.scheduledArrival, prev?.scheduled_arrival ?? null), la: pick(input.latestArrival, prev?.latest_arrival ?? null), aa: pick(input.actualArrival, prev?.actual_arrival ?? null),
    };
    if (!prev?.scheduled_arrival && n.la && n.sa === null) n.sa = n.la;
    const id = (await tx.query(
      `INSERT INTO leg_container (tenant_id, shipment_id, leg_id, container_no, vessel, imo, voyage, carrier, scheduled_departure, latest_departure, actual_departure, scheduled_arrival, latest_arrival, actual_arrival, updated_by, updated_at)
       VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
       ON CONFLICT (leg_id, container_no) DO UPDATE SET vessel = EXCLUDED.vessel, imo = EXCLUDED.imo, voyage = EXCLUDED.voyage, carrier = EXCLUDED.carrier, scheduled_departure = EXCLUDED.scheduled_departure,
         latest_departure = EXCLUDED.latest_departure, actual_departure = EXCLUDED.actual_departure, scheduled_arrival = EXCLUDED.scheduled_arrival, latest_arrival = EXCLUDED.latest_arrival,
         actual_arrival = EXCLUDED.actual_arrival, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at RETURNING id`,
      [shipmentId, leg.id, container, n.vessel, n.imo, n.voyage, n.carrier, n.sd, n.ld, n.ad, n.sa, n.la, n.aa, actor, now])).rows[0].id as string;
    await audit(tx, { actor, action: 'shipment.leg_container_saved', entity: 'shipment', entityId: shipmentId, data: { sequence, container, source } });
    const before: Date | null = prev?.latest_arrival ?? leg.latest_arrival ?? leg.scheduled_arrival ?? null;
    const delay: DelayNotice | null = n.la && before && n.la.getTime() - before.getTime() > 6 * HOUR
      ? { containerNo: container, legSequence: sequence, vessel: n.vessel, voyage: n.voyage, from: before, to: n.la, reason: !prev && n.vessel && n.vessel !== leg.vessel ? 'rollover' : 'later_connection' } : null;
    if (delay && before) {
      const people = await peopleOn(tx, shipmentId);
      const ref = (await tx.query(`SELECT reference FROM shipment WHERE id = $1`, [shipmentId])).rows[0]?.reference;
      for (const uid of people) await tx.query(`INSERT INTO user_alert (tenant_id, user_id, kind, shipment_id, data, created_at) VALUES (app_current_tenant(), $1, 'arrival_moved', $2, $3, $4)`,
        [uid, shipmentId, JSON.stringify({ reference: ref, leg: sequence, vessel: n.vessel, container, from: before.toISOString(), to: n.la.toISOString(), delta_hours: Math.round(((n.la.getTime() - before.getTime()) / HOUR) * 10) / 10, threshold_hours: 6 }), now]);
    }
    return { id, delay };
  });
}

// ───────────────────────── the current leg, the final ETA ─────────────────────────

export interface ContainerState { containerNo: string; currentLeg: number; vessel: string | null; voyage: string | null; eta: Date | null; arrived: boolean }
export interface VoyageState {
  /** The leg the cargo is on now, from the events. Null with no legs. */
  currentLeg: number | null;
  legs: Leg[];
  containers: ContainerState[];
  /** The ETA at the FINAL port: the last leg's own (or each container's connecting vessel). Until the connection is known it is "pending connection", never the mother vessel's ETA. */
  finalEta: { at: Date | null; state: 'known' | 'pending_connection' } | null;
  /** The shipment has arrived at its final port (every container, or the shipment as a whole). */
  arrived: boolean;
}
const effective = (l: { actual?: Date | null; latest?: Date | null; scheduled?: Date | null }) => l.actual ?? l.latest ?? l.scheduled ?? null;

export async function voyageState(db: Db, tenantId: string, shipmentId: string, _now: Date = new Date()): Promise<VoyageState> {
  return withTenant(db, tenantId, async (tx) => voyageStateIn(tx, shipmentId));
}
export async function voyageStateIn(tx: Tx, shipmentId: string): Promise<VoyageState> {
  const legRows = (await tx.query(`SELECT * FROM shipment_leg WHERE shipment_id = $1 ORDER BY sequence`, [shipmentId])).rows;
  if (!legRows.length) return { currentLeg: null, legs: [], containers: [], finalEta: null, arrived: false };
  const legs: Leg[] = legRows.map(rowToLeg);
  const seqOf = new Map(legRows.map((l) => [l.id as string, l.sequence as number]));
  const overrides = (await tx.query(`SELECT * FROM leg_container WHERE shipment_id = $1`, [shipmentId])).rows;
  const ms = (await tx.query(`SELECT kind, container_no, leg_id FROM shipment_milestone WHERE shipment_id = $1 AND kind = ANY($2)`, [shipmentId, ['arrived', 'discharged', 'transshipment_discharged']])).rows as Array<{ kind: string; container_no: string | null; leg_id: string | null }>;
  const lastSeq = legs.at(-1)!.sequence, finSeq = finalPortLeg(legs)!.sequence;
  const containers = new Set<string>([...overrides.map((o) => o.container_no as string), ...ms.filter((m) => m.container_no).map((m) => m.container_no as string)]);
  /** A container is on leg k+1 once it was discharged at the hub that ends leg k; it is done once it arrived or was discharged at the final port. */
  const legOf = (c: string | null): { leg: number; arrived: boolean } => {
    let leg = 1, arrived = false;
    for (const m of ms) {
      if (m.container_no && c && m.container_no !== c) continue;
      if (m.container_no && !c) continue;
      const seq = m.leg_id ? seqOf.get(m.leg_id) : undefined;
      if (m.kind === 'transshipment_discharged' && seq) leg = Math.max(leg, Math.min(seq + 1, lastSeq));
      if ((m.kind === 'arrived' || m.kind === 'discharged') && (seq === undefined || seq >= finSeq)) {
        arrived = true;   // at the port of discharge (the last sea leg), or later, at the place of delivery
        if (seq !== undefined && seq === finSeq) leg = Math.max(leg, Math.min(finSeq + 1, lastSeq));   // the cargo is now on the on-carriage, if there is one
      }
    }
    return { leg, arrived };
  };
  const lastLeg = legs.at(-1)!;
  const states: ContainerState[] = [...containers].sort().map((c) => {
    const l = legOf(c), shipmentLevel = legOf(null);
    const current = Math.max(l.leg, shipmentLevel.leg);
    // The vessel the container is on, or connects on: its own row on the current leg or the next one that has one, else the leg's own vessel.
    const mine = overrides.filter((x) => x.container_no === c && (seqOf.get(x.leg_id) ?? 0) >= current).sort((a, b) => (seqOf.get(a.leg_id) ?? 0) - (seqOf.get(b.leg_id) ?? 0))[0];
    const own = legs.find((x) => x.sequence === Math.min(current, lastSeq))!;
    return { containerNo: c, currentLeg: current, vessel: mine?.vessel ?? own.vessel, voyage: mine?.voyage ?? own.voyage, eta: mine ? effective({ actual: mine.actual_arrival, latest: mine.latest_arrival, scheduled: mine.scheduled_arrival }) : null, arrived: l.arrived || shipmentLevel.arrived };
  });
  const shipmentLevel = legOf(null);
  const currentLeg = states.length ? Math.min(...states.map((s) => s.currentLeg)) : shipmentLevel.leg;
  const arrived = states.length ? states.every((s) => s.arrived) : shipmentLevel.arrived;
  // Final ETA: each container's connecting vessel (its own override on the last leg), else the last leg's own. A journey with more than one leg and no ETA for the last one is "pending connection".
  const lastOwn = effective({ actual: lastLeg.actualArrival, latest: lastLeg.latestArrival, scheduled: lastLeg.scheduledArrival });
  const perContainer = states.length ? states.map((s) => {
    const o = overrides.find((x) => x.container_no === s.containerNo && seqOf.get(x.leg_id) === lastSeq);
    return o ? effective({ actual: o.actual_arrival, latest: o.latest_arrival, scheduled: o.scheduled_arrival }) ?? lastOwn : lastOwn;
  }) : [lastOwn];
  const known = perContainer.every((x) => x);
  const finalEta = { at: known ? new Date(Math.max(...perContainer.map((x) => x!.getTime()))) : null, state: (known ? 'known' : 'pending_connection') as 'known' | 'pending_connection' };
  return { currentLeg, legs, containers: states.map((s) => ({ ...s, eta: s.eta ?? (s.currentLeg >= lastSeq ? lastOwn : null) })), finalEta, arrived };
}

// ───────────────────────── rolled and long dwell: tasks for a person ─────────────────────────

export async function peopleOn(tx: Tx, shipmentId: string): Promise<string[]> {
  const people = (await tx.query<{ user_id: string }>(`SELECT DISTINCT user_id FROM shipment_participant WHERE shipment_id = $1 AND removed_at IS NULL`, [shipmentId])).rows.map((r) => r.user_id);
  if (people.length) return people;
  return (await tx.query<{ id: string }>(`SELECT id FROM app_user WHERE role IN ('owner', 'manager') AND status = 'active'`)).rows.map((r) => r.id);
}

async function task(tx: Tx, shipmentId: string, title: string, detail: string, now: Date): Promise<boolean> {
  const people = await peopleOn(tx, shipmentId);
  let made = false;
  for (const uid of people) {
    const exists = (await tx.query(`SELECT 1 FROM user_task WHERE user_id = $1 AND title = $2 AND status = 'open'`, [uid, title])).rows[0];
    if (exists) continue;
    await tx.query(`INSERT INTO user_task (tenant_id, user_id, title, detail, link, created_by, created_at) VALUES (app_current_tenant(), $1, $2, $3, $4, 'system:transshipment', $5)`, [uid, title.slice(0, 300), detail.slice(0, 2000), `/shipments/${shipmentId}`, now]);
    made = true;
  }
  return made;
}

/** A place the system does not recognise as the final port or as a leg's port: a person confirms whether it is a hub or the final port. */
export async function unrecognisedPortTask(tx: Tx, shipmentId: string, reference: string, place: string, now: Date): Promise<void> {
  await task(tx, shipmentId, `${reference}: Unrecognised port – confirm whether hub or final`,
    `The cargo was reported discharged at “${place}”. That is not the final port of discharge and it matches no leg, so MARSA did not count it as an arrival and told no one. Confirm with the carrier whether it is a transshipment port or the final port, then record the right event (a hub discharge, or the arrival) and correct the legs.`, now);
}

/** Tasks a hub-change or a rollover raises right away (the caller also drafts the customer message). */
export async function hubChangeTask(tx: Tx, shipmentId: string, reference: string, planned: string | null, actual: string, location: string | null, now: Date): Promise<void> {
  await task(tx, shipmentId, `${reference}: the transshipment port is ${location ?? actual}, not ${planned ?? 'the planned port'}`,
    `The carrier discharged the cargo at ${location ?? actual} (${actual}) for transshipment; the plan names ${planned ?? 'another port'}. MARSA changed nothing: check the connection with the carrier, correct the legs if the hub really changed, and tell the customer if the arrival moves.`, now);
}

/**
 * For every shipment with a connecting leg:
 *   rolled: the connecting vessel has departed (an actual, or its scheduled departure plus a few hours) and a container discharged at the hub has no LOAD or departure on it: "possibly rolled".
 *   dwell: a container has been at the hub longer than the company's threshold with no connecting vessel loaded.
 * Each raises ONE task per person on the shipment. Nothing is assumed and nothing is changed.
 */
export async function checkTransshipments(db: Db, tenantId: string, now: Date = new Date(), only: { shipmentId?: string } = {}): Promise<{ rolled: number; dwell: number }> {
  return withTenant(db, tenantId, async (tx) => {
    const dwellHours = (await tx.query(`SELECT tracking_dwell_hours FROM company_setting`)).rows[0]?.tracking_dwell_hours ?? DEFAULT_DWELL_HOURS;
    const ships = (await tx.query(
      `SELECT s.id, s.reference FROM shipment s WHERE s.deleted_at IS NULL AND s.archived_at IS NULL AND ($1::uuid IS NULL OR s.id = $1) AND (SELECT count(*) FROM shipment_leg l WHERE l.shipment_id = s.id) > 1
         AND NOT EXISTS (SELECT 1 FROM shipment_milestone m WHERE m.shipment_id = s.id AND m.kind IN ('arrived', 'discharged', 'delivered') AND m.container_no IS NULL)`, [only.shipmentId ?? null])).rows as Array<{ id: string; reference: string }>;
    let rolled = 0, dwell = 0;
    for (const s of ships) {
      const legs = (await tx.query(`SELECT * FROM shipment_leg WHERE shipment_id = $1 ORDER BY sequence`, [s.id])).rows;
      const ms = (await tx.query(`SELECT kind, container_no, leg_id, occurred_at FROM shipment_milestone WHERE shipment_id = $1`, [s.id])).rows as Array<{ kind: string; container_no: string | null; leg_id: string | null; occurred_at: Date }>;
      const overrides = (await tx.query(`SELECT leg_id, container_no, actual_departure, latest_departure FROM leg_container WHERE shipment_id = $1`, [s.id])).rows;
      // only the legs that end at a hub: the sea leg that ends at the port of discharge, and any road leg after it, are not a connection to wait for
      const finIdx = legs.findIndex((l) => l.id === finalPortLeg(legs as Array<{ id: string; sequence: number; mode: string }>)!.id);
      for (let k = 0; k < finIdx; k++) {
        const hubLeg = legs[k]!, next = legs[k + 1]!;
        const hubName = hubLeg.discharge_port ?? hubLeg.discharge_locode ?? 'the hub';
        const discharged = ms.filter((m) => m.kind === 'transshipment_discharged' && m.leg_id === hubLeg.id);
        const boxes = [...new Set(discharged.map((m) => m.container_no ?? ''))];
        for (const box of boxes) {
          const at = discharged.filter((m) => (m.container_no ?? '') === box).map((m) => m.occurred_at.getTime()).sort()[0]!;
          const label = box || 'The cargo';
          const loaded = ms.some((m) => (m.kind === 'transshipment_loaded' || m.kind === 'hub_departed') && m.leg_id === next.id && (m.container_no === null || m.container_no === box));
          const rescheduled = overrides.some((o) => o.leg_id === next.id && o.container_no === box);
          if (loaded || rescheduled) continue;
          const sched = next.actual_departure ?? next.latest_departure ?? next.scheduled_departure;
          const departed = !!next.actual_departure || ms.some((m) => m.kind === 'hub_departed' && m.leg_id === next.id) || (sched && sched.getTime() + DEPARTURE_GRACE_HOURS * HOUR <= now.getTime());
          if (departed) {
            if (await task(tx, s.id, `${s.reference}: ${label} possibly rolled at ${hubName}`,
              `${next.vessel ?? 'The connecting vessel'}${next.voyage ? ` ${next.voyage}` : ''} left ${hubName} and there is no record of ${box || 'the cargo'} being loaded on it. It may have been rolled to a later vessel. Ask the carrier; if it was, enter the new vessel and ETA for this container.`, now)) rolled++;
          } else if (now.getTime() - at > dwellHours * HOUR) {
            if (await task(tx, s.id, `${s.reference}: ${label} has been at ${hubName} for over ${dwellHours} hours`,
              `Discharged at ${hubName} on ${new Date(at).toISOString().slice(0, 10)} and not yet loaded on a connecting vessel. Ask the carrier when it connects.`, now)) dwell++;
          }
        }
      }
    }
    return { rolled, dwell };
  });
}

/** The worker's pass: every active company that has tracking switched on. Returns one line per company that had something to say. */
export async function checkTransshipmentsEverywhere(db: Db, now: Date = new Date()): Promise<string[]> {
  const tenants = await withoutTenant(db, async (tx) => (await tx.query(`SELECT tenant_id FROM tenant_directory WHERE status = 'active'`)).rows.map((r) => r.tenant_id as string));
  const out: string[] = [];
  for (const t of tenants) {
    if (!(await withTenant(db, t, (tx) => dbEntitlements(tx).has('ops_docs')))) continue; // part of Operations and Documentation
    const on = await withTenant(db, t, async (tx) => !!(await tx.query(`SELECT tracking_enabled FROM company_setting`)).rows[0]?.tracking_enabled);
    if (!on) continue;
    const r = await checkTransshipments(db, t, now);
    if (r.rolled || r.dwell) out.push(`${t}: ${r.rolled} possibly rolled, ${r.dwell} long dwell at a hub`);
  }
  return out;
}

/**
 * Round 2a: the job's SEA DISCHARGE PORT is the discharge port of the last sea/air leg once legs are saved (the final destination, what the customer sees, is untouched). The CUSTOMS ENTRY POINT
 * follows while nobody has set it (it still equals the destination or the old discharge port): the discharge port when the journey ends by sea, the destination when a road or rail leg follows
 * (customs is cleared where the cargo is delivered, as in round 1). A border post a person typed is never moved.
 */
export async function syncJobPortsFromLegs(tx: Tx, shipmentId: string): Promise<void> {
  const legs = (await tx.query(`SELECT sequence, mode, discharge_port FROM shipment_leg WHERE shipment_id = $1 ORDER BY sequence`, [shipmentId])).rows as Array<{ sequence: number; mode: string; discharge_port: string | null }>;
  const fin = finalPortLeg(legs);
  if (!fin || fin.mode !== 'sea' || !fin.discharge_port?.trim()) return;
  const onward = legs.some((l) => l.sequence > fin.sequence && (l.mode === 'road' || l.mode === 'rail'));
  await tx.query(
    `UPDATE job SET customs_entry_point = CASE WHEN customs_entry_point IS NULL OR customs_entry_point IS NOT DISTINCT FROM destination_port OR customs_entry_point IS NOT DISTINCT FROM discharge_port
                                               THEN (CASE WHEN $3 THEN destination_port ELSE $2 END) ELSE customs_entry_point END,
                     discharge_port = $2
      WHERE shipment_id = $1`, [shipmentId, fin.discharge_port.trim(), onward]);
}
