import { withoutTenant, withTenant, type Db } from '@marsa/db';
import { audit, dbEntitlements } from '@marsa/kernel';
import { AISSTREAM_URL, type AisMessage } from './aisstream.ts';
import { crossCheckEtas, parseAis, recordAis } from './ais-check.ts';

/**
 * Automatic AIS watching: the vessel of every ACTIVE shipment leg is watched without anyone starting it, and watching stops by itself.
 *   starts  when a leg with a vessel exists on a live shipment (booking or leg creation), as soon as its MMSI is known;
 *   stops   when the shipment has an actual arrival or discharge, is archived or deleted (the next sync drops it).
 * MMSI: typed on the leg by a person, or SUGGESTED by a short, bounded discovery window (vessels' static data worldwide, for the IMO numbers we are missing an MMSI for);
 * a suggestion is neither watched nor cross-checked until a person confirms it on the leg. An IMO read from the shipment's documents is preferred.
 *
 * Provider limits (aisstream.io; checked against its public documentation on 20 Nov 2026, the page itself says the API is beta and not stable):
 *   - one websocket connection, one subscription message within 3 seconds of opening; resending a subscription on the SAME connection replaces the previous one (no reconnect needed);
 *   - the MMSI filter holds a list; the documentation states no maximum. MARSA caps it at AIS_MAX_MMSI (default 50, the cap the earlier prototype used: UNVERIFIED as the provider's number);
 *   - a consumer that falls behind may be disconnected ("slow consumer"): we filter message types at the provider, do almost nothing per message, and throttle database writes;
 *   - the API key stays on the server. No documented rate figure was found: UNVERIFIED. Reconnects back off from 1 second to 5 minutes.
 * Over the cap, vessels are watched in order of the soonest expected arrival and the rest are reported, not silently dropped.
 */
export interface WatchTarget { tenantId: string; shipmentId: string; sequence: number; imo: string | null; mmsi: string | null; suggested?: string | null; vessel: string | null; eta: Date | null }
export interface WatchPlan { mmsi: Map<string, WatchTarget[]>; needMmsi: Map<string, WatchTarget[]> }

/** Every live leg with a vessel, over all companies. Active = shipment not deleted or archived, and no actual arrival or discharge on record. */
export async function collectTargets(db: Db, only?: string[]): Promise<WatchTarget[]> {
  const tenants = only ?? await withoutTenant(db, async (tx) => (await tx.query(`SELECT tenant_id FROM tenant_directory WHERE status = 'active'`)).rows.map((r) => r.tenant_id as string));
  const out: WatchTarget[] = [];
  for (const t of tenants) {
    // Vessel watching is part of Operations and Documentation: a company without it is not watched.
    if (!(await withTenant(db, t, (tx) => dbEntitlements(tx).has('ops_docs')))) continue;
    const rows = await withTenant(db, t, async (tx) => {
      // An IMO read from the shipment's documents is preferred, and kept on a leg that has none (said as such).
      await tx.query(
        `UPDATE shipment_leg l SET imo = d.imo, imo_source = 'document'
         FROM (SELECT DISTINCT ON (doc.shipment_id) doc.shipment_id, regexp_replace(f.value_raw, '\\D', '', 'g') AS imo
               FROM extracted_field f JOIN document_version v ON v.id = f.document_version_id JOIN document doc ON doc.id = v.document_id
               WHERE f.path = 'routing.imo' AND f.superseded_at IS NULL AND regexp_replace(f.value_raw, '\\D', '', 'g') ~ '^[0-9]{7}$'
               ORDER BY doc.shipment_id, f.created_at DESC) d
         WHERE l.shipment_id = d.shipment_id AND l.sequence = 1 AND l.imo IS NULL`);
      // Only the vessel of the CURRENT leg is watched: the mother vessel until the cargo is discharged at the hub, the connecting vessel after it (a hub discharge a person confirmed).
      // A container on its own connecting vessel (leg_container) is watched too.
      const CUR = `LEAST((SELECT COALESCE(max(x.sequence), 0) + 1 FROM shipment_milestone m JOIN shipment_leg x ON x.id = m.leg_id WHERE m.shipment_id = l.shipment_id AND m.kind = 'transshipment_discharged'), (SELECT max(sequence) FROM shipment_leg WHERE shipment_id = l.shipment_id))`;
      const legs = (await tx.query(
        `SELECT l.shipment_id, l.sequence, l.imo, CASE WHEN l.mmsi_status = 'confirmed' THEN l.mmsi END AS mmsi, l.mmsi_suggested, l.vessel, COALESCE(l.latest_arrival, l.scheduled_arrival) AS latest_arrival FROM shipment_leg l JOIN shipment s ON s.id = l.shipment_id AND s.deleted_at IS NULL AND s.archived_at IS NULL
         WHERE (l.imo IS NOT NULL OR (l.mmsi IS NOT NULL AND l.mmsi_status = 'confirmed')) AND l.sequence = ${CUR}
           AND NOT EXISTS (SELECT 1 FROM shipment_milestone m WHERE m.shipment_id = l.shipment_id AND m.kind IN ('arrived', 'discharged', 'delivered'))`)).rows;
      const boxes = (await tx.query(
        `SELECT DISTINCT ON (c.imo, c.shipment_id) c.shipment_id, l.sequence, c.imo, NULL::text AS mmsi, NULL::text AS mmsi_suggested, c.vessel, COALESCE(c.latest_arrival, c.scheduled_arrival) AS latest_arrival
         FROM leg_container c JOIN shipment_leg l ON l.id = c.leg_id JOIN shipment s ON s.id = c.shipment_id AND s.deleted_at IS NULL AND s.archived_at IS NULL
         WHERE c.imo IS NOT NULL AND c.actual_arrival IS NULL AND l.sequence = ${CUR.replace(/l\.shipment_id/g, 'c.shipment_id')}
           AND NOT EXISTS (SELECT 1 FROM shipment_milestone m WHERE m.shipment_id = c.shipment_id AND m.kind IN ('arrived', 'discharged', 'delivered') AND m.container_no IS NULL)`)).rows;
      return [...legs, ...boxes];
    });
    for (const r of rows) out.push({ tenantId: t, shipmentId: r.shipment_id, sequence: r.sequence, imo: r.imo ? String(r.imo).replace(/^IMO/i, '') : null, mmsi: r.mmsi, suggested: r.mmsi_suggested ?? null, vessel: r.vessel, eta: r.latest_arrival });
  }
  return out;
}

export function planWatch(targets: WatchTarget[], max: number): { plan: WatchPlan; over: number } {
  // Earliest arrival first; vessels with the same (or no) arrival keep a fixed order, so the subscription does not change from one run to the next with the database's row order.
  const byEta = [...targets].sort((a, b) => (a.eta?.getTime() ?? Infinity) - (b.eta?.getTime() ?? Infinity) || String(a.mmsi ?? a.imo ?? '').localeCompare(String(b.mmsi ?? b.imo ?? '')));
  const plan: WatchPlan = { mmsi: new Map(), needMmsi: new Map() };
  let over = 0;
  for (const t of byEta) {
    if (t.mmsi) {
      const cur = plan.mmsi.get(t.mmsi);
      if (cur) cur.push(t);
      else if (plan.mmsi.size < max) plan.mmsi.set(t.mmsi, [t]);
      else over++;
    } else if (t.suggested) { /* a suggestion waits for a person: not watched, not looked for again */ } else if (t.imo && /^\d{7}$/.test(t.imo)) (plan.needMmsi.get(t.imo) ?? plan.needMmsi.set(t.imo, []).get(t.imo)!).push(t);
  }
  return { plan, over };
}

export interface SocketLike { send(data: string): void; close(): void; addEventListener(ev: 'open' | 'message' | 'close' | 'error', fn: (e: any) => void): void }
export type SocketFactory = (url: string) => SocketLike;

export interface WatcherOptions { db: Db; apiKey: string; connect?: SocketFactory; now?: () => Date; maxMmsi?: number; positionEveryMs?: number; discoveryMs?: number; discoveryEveryMs?: number; tenants?: string[]; log?: (m: string) => void; setTimer?: (fn: () => void, ms: number) => unknown }

export class AisWatcher {
  private ws: SocketLike | null = null;
  private open = false;
  private plan: WatchPlan = { mmsi: new Map(), needMmsi: new Map() };
  private subscribed = '';
  private backoff = 1000;
  private stopped = false;
  private lastPos = new Map<string, number>();
  private lastCheck = new Map<string, number>();
  private discoveryUntil = 0;
  private lastDiscovery = 0;
  over = 0;
  messages = 0;
  readonly max: number;
  constructor(private readonly o: WatcherOptions) { this.max = o.maxMmsi ?? Number(process.env.AIS_MAX_MMSI ?? 50); }
  private get now() { return (this.o.now ?? (() => new Date()))(); }
  private log(m: string) { (this.o.log ?? console.log)(`[ais] ${m}`); }
  private connect(): SocketLike { return (this.o.connect ?? ((u) => new WebSocket(u) as unknown as SocketLike))(AISSTREAM_URL); }

  /** The subscription as it would be sent now: the watched MMSIs; or, during a discovery window, the whole world but only vessels' static data. */
  subscription(): Record<string, unknown> | null {
    const discovering = this.now.getTime() < this.discoveryUntil;
    const mmsi = [...this.plan.mmsi.keys()];
    if (discovering) return { APIKey: this.o.apiKey, BoundingBoxes: [[[-90, -180], [90, 180]]], FilterMessageTypes: ['ShipStaticData'] };
    if (!mmsi.length) return null;
    return { APIKey: this.o.apiKey, BoundingBoxes: [[[-90, -180], [90, 180]]], FiltersShipMMSI: mmsi, FilterMessageTypes: ['ShipStaticData', 'PositionReport'] };
  }

  /** Re-reads what should be watched and, if it changed, replaces the subscription on the same connection. Called on a timer by the worker. */
  async sync(): Promise<{ watching: number; needMmsi: number; over: number }> {
    const { plan, over } = planWatch(await collectTargets(this.o.db, this.o.tenants), this.max);
    this.plan = plan; this.over = over;
    if (over) this.log(`${over} vessel(s) are beyond the ${this.max}-vessel cap and not watched (the soonest arrivals are).`);
    // discovery only for IMOs we have no MMSI for, in a bounded window, not more often than the cool-down
    const every = this.o.discoveryEveryMs ?? 6 * 3_600_000, span = this.o.discoveryMs ?? 10 * 60_000;
    if (plan.needMmsi.size && this.now.getTime() - this.lastDiscovery >= every && this.now.getTime() >= this.discoveryUntil) {
      this.lastDiscovery = this.now.getTime(); this.discoveryUntil = this.now.getTime() + span;
      this.log(`looking for the MMSI of ${plan.needMmsi.size} vessel(s) for ${Math.round(span / 60000)} minutes`);
      (this.o.setTimer ?? setTimeout)(() => { void this.sync(); }, span + 1000);
    }
    this.apply();
    return { watching: plan.mmsi.size, needMmsi: plan.needMmsi.size, over };
  }

  private apply() {
    const sub = this.subscription();
    const key = JSON.stringify(sub ? { ...sub, APIKey: 'x' } : null);
    if (!sub) { if (this.ws) { this.ws.close(); this.ws = null; this.open = false; this.subscribed = ''; this.log('nothing to watch: connection closed'); } return; }
    if (!this.ws) return void this.start();
    if (this.open && key !== this.subscribed) { this.ws.send(JSON.stringify(sub)); this.subscribed = key; this.log(`subscription replaced: ${this.plan.mmsi.size} vessel(s)${this.now.getTime() < this.discoveryUntil ? ' + discovery' : ''}`); }
  }

  private start() {
    if (this.stopped) return;
    const ws = this.connect();
    this.ws = ws; this.open = false;
    ws.addEventListener('open', () => {
      this.open = true; this.backoff = 1000;
      const sub = this.subscription();
      if (sub) { ws.send(JSON.stringify(sub)); this.subscribed = JSON.stringify({ ...sub, APIKey: 'x' }); }
    });
    ws.addEventListener('message', (e) => { void this.onMessage(e.data).catch(() => undefined); });
    const closed = (why: string) => {
      if (this.ws !== ws) return;
      this.ws = null; this.open = false; this.subscribed = '';
      if (this.stopped) return;
      this.log(`connection lost (${why}); retrying in ${Math.round(this.backoff / 1000)} s`);
      const wait = this.backoff; this.backoff = Math.min(this.backoff * 2, 300_000);
      (this.o.setTimer ?? setTimeout)(() => { if (!this.ws && this.subscription()) this.start(); }, wait);
    };
    ws.addEventListener('close', () => closed('closed'));
    ws.addEventListener('error', () => closed('error'));
  }

  stop() { this.stopped = true; try { this.ws?.close(); } catch { /* closed */ } this.ws = null; }

  async onMessage(data: unknown): Promise<void> {
    const text = typeof data === 'string' ? data : Buffer.from(data as ArrayBuffer).toString('utf8');
    let m: AisMessage & { error?: string };
    try { m = JSON.parse(text); } catch { return; }
    if (m.error) { this.log(`provider said: ${String(m.error).slice(0, 200)}`); return; }
    if (!m.MessageType || !m.MetaData) return;
    const f = parseAis(m, this.now);
    if (!f) return;
    this.messages++;
    const nowMs = this.now.getTime();
    // learning an MMSI: a static message whose IMO we are missing an MMSI for
    if (f.imo && this.plan.needMmsi.has(f.imo)) {
      for (const t of this.plan.needMmsi.get(f.imo)!) await this.learn(t, f.mmsi);
      this.plan.needMmsi.delete(f.imo);
      if (!this.plan.needMmsi.size) this.discoveryUntil = 0; // nothing left to look for: back to watching by MMSI
      void this.sync();
      return;
    }
    const targets = this.plan.mmsi.get(f.mmsi);
    if (!targets) return;
    // positions arrive every few seconds: keep one a minute per vessel
    if (!f.imo && nowMs - (this.lastPos.get(f.mmsi) ?? 0) < (this.o.positionEveryMs ?? 60_000)) return;
    if (!f.imo) this.lastPos.set(f.mmsi, nowMs);
    for (const tenantId of new Set(targets.map((t) => t.tenantId))) {
      const imo = await recordAis(this.o.db, tenantId, m, this.now);
      // the declared ETA only changes with static data; compare at most every 5 minutes per vessel
      if (imo && f.imo && nowMs - (this.lastCheck.get(`${tenantId}:${imo}`) ?? 0) > 300_000) { this.lastCheck.set(`${tenantId}:${imo}`, nowMs); await crossCheckEtas(this.o.db, tenantId, this.now, imo); }
    }
  }

  private async learn(t: WatchTarget, mmsi: string) {
    await withTenant(this.o.db, t.tenantId, async (tx) => {
      // A SUGGESTION: a person confirms it on the leg before the vessel is watched or its ETA compared.
      const r = await tx.query(`UPDATE shipment_leg SET mmsi_suggested = $3, mmsi_suggested_at = now() WHERE shipment_id = $1 AND sequence = $2 AND (mmsi IS NULL OR mmsi_status IS NULL)`, [t.shipmentId, t.sequence, mmsi]);
      if (r.rowCount) await audit(tx, { actor: 'system:ais', action: 'tracking.mmsi_suggested', entity: 'shipment', entityId: t.shipmentId, data: { imo: t.imo, mmsi } });
    });
  }
}
