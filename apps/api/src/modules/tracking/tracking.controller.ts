import { z } from 'zod';
import { BadRequestException, Body, ConflictException, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Query, Req, Res, ServiceUnavailableException } from '@nestjs/common';
import type { Response } from 'express';
import { withoutViewer, withTenant } from '@marsa/db';
import { shipmentDocumentLegs, type Deps } from '@marsa/module-consistency';
import { draftTransshipmentNotice } from '@marsa/module-workflow';
import { saveLegContainer, voyageState, ManualProvider, decideSuggestedMmsi, setLegMmsi, crossCheckEtas, isMmsi, recordAis, listLegs, refreshShipment, saveLeg, watchVessels, setTrackingSettings, timeHistory, trackingSettings, TrackingError } from '@marsa/module-tracking';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { parse } from '../../common/http.ts';
import { Need } from '../../common/permission.guard.ts';
import { visibleShipment } from '../../common/visibility.ts';
import * as S from '../../schemas.ts';
import { InModule } from '../../common/module.guard.ts';

const NOT_ON = 'Vessel tracking is not switched on for this company.';

/** Vessel tracking (module-tracking): the company setting, off by default, and each shipment's Voyage panel. */
@InModule('ops_docs')
@Controller()
export class TrackingController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  @Need('team.manage')
  @Get('settings/tracking')
  async trackingSettingsGet(@Req() req: AuthedRequest) {
    const t = await trackingSettings(this.deps.db, req.tenantId);
    return { enabled: t.enabled, alert_hours: t.alertHours, dwell_hours: t.dwellHours, provider: 'manual' };
  }

  @Need('team.manage')
  @Post('settings/tracking')
  @HttpCode(200)
  async trackingSettingsSet(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = parse(S.TrackingSettings, body);
    try {
      const t = await setTrackingSettings(this.deps.db, req.tenantId, { enabled: b.enabled, alertHours: b.alert_hours, dwellHours: b.dwell_hours }, req.actor);
      return { enabled: t.enabled, alert_hours: t.alertHours, dwell_hours: t.dwellHours };
    } catch (e) {
      if (e instanceof TrackingError) throw new BadRequestException(e.message);
      throw e;
    }
  }

  /** The Voyage panel: saved legs with their times, else the legs the documents describe (no dates yet), plus the history of every change. */
  @Need('shipment.view')
  @Get('shipments/:id/voyage')
  async voyage(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    await visibleShipment(this.deps, req, id);
    const t = await trackingSettings(this.deps.db, req.tenantId);
    if (!t.enabled) return { enabled: false, legs: [], history: [], alert_hours: t.alertHours, provider: 'manual' };
    const saved = await listLegs(this.deps.db, req.tenantId, id);
    // Legs a person has saved win; legs the documents describe and nobody has dated yet are listed beside them.
    const docs = await shipmentDocumentLegs(this.deps.db, req.tenantId, id);
    const fromDocs = docs.legs.filter((l) => !saved.some((s) => s.sequence === l.sequence)).map((l) => ({
      id: null, sequence: l.sequence, vessel: l.vessel, imo: l.imo, voyage: l.voyage, loadPort: l.loadPort, dischargePort: l.dischargePort,
      mode: 'sea', kind: null, carrier: null, loadCode: null, dischargeCode: null, actualDeparture: null, actualArrival: null, infoLastFreeDay: null,
      scheduledDeparture: null, latestDeparture: null, scheduledArrival: null, latestArrival: null, lastUpdateAt: null, updateSource: null, fromDocuments: true,
    }));
    const legs = [...saved, ...fromDocs].sort((a, b) => a.sequence - b.sequence);
    const state = await voyageState(this.deps.db, req.tenantId, id, this.deps.now());
    return { enabled: true, legs, history: await timeHistory(this.deps.db, req.tenantId, id), alert_hours: t.alertHours, dwell_hours: t.dwellHours, provider: 'manual', from_documents: docs.from,
      current_leg: state.currentLeg, final_eta: state.finalEta, containers: state.containers, arrived: state.arrived };
  }

  /** A person enters or updates a leg's dates (the Manual provider). Every change is kept; a large arrival move alerts the people on the shipment. */
  @Need('document.upload')
  @Post('shipments/:id/voyage/legs/:sequence')
  @HttpCode(200)
  async saveVoyageLeg(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Param('sequence') sequence: string, @Body() body: unknown) {
    const b = parse(S.LegBody, body);
    await visibleShipment(this.deps, req, id);
    if (!(await trackingSettings(this.deps.db, req.tenantId)).enabled) throw new ConflictException(NOT_ON);
    const d = (v: string | null | undefined) => (v === undefined ? undefined : v === null ? null : new Date(v));
    try {
      const saved = await withoutViewer(() => saveLeg(this.deps.db, req.tenantId, id, {
        sequence: Number(sequence), vessel: b.vessel, imo: b.imo, voyage: b.voyage, loadPort: b.load_port, dischargePort: b.discharge_port,
        scheduledDeparture: d(b.scheduled_departure), latestDeparture: d(b.latest_departure), scheduledArrival: d(b.scheduled_arrival), latestArrival: d(b.latest_arrival),
        mode: b.mode, kind: b.kind, carrier: b.carrier, actualDeparture: d(b.actual_departure), actualArrival: d(b.actual_arrival),
      }, 'manual', req.actor, this.deps.now()));
      if (b.mmsi !== undefined) await withoutViewer(() => setLegMmsi(this.deps.db, req.tenantId, id, Number(sequence), b.mmsi!, req.actor));
      return saved;
    } catch (e) {
      if (e instanceof TrackingError) throw new BadRequestException(e.message);
      throw e;
    }
  }

  /** One container on a leg that differs from the rest (rolled onto a later vessel, or connecting on its own): its own vessel, voyage and times. A later arrival drafts a delay message for the customer (never sent). */
  @Need('document.upload')
  @Post('shipments/:id/voyage/legs/:sequence/containers/:container')
  @HttpCode(200)
  async saveContainerLeg(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Param('sequence') sequence: string, @Param('container') container: string, @Body() body: unknown) {
    const b = parse(S.LegContainerBody, body);
    await visibleShipment(this.deps, req, id);
    if (!(await trackingSettings(this.deps.db, req.tenantId)).enabled) throw new ConflictException(NOT_ON);
    const d = (v: string | null | undefined) => (v === undefined ? undefined : v === null ? null : new Date(v));
    try {
      const r = await withoutViewer(() => saveLegContainer(this.deps.db, req.tenantId, id, Number(sequence), container, {
        vessel: b.vessel, imo: b.imo, voyage: b.voyage, carrier: b.carrier, scheduledDeparture: d(b.scheduled_departure), latestDeparture: d(b.latest_departure), actualDeparture: d(b.actual_departure),
        scheduledArrival: d(b.scheduled_arrival), latestArrival: d(b.latest_arrival), actualArrival: d(b.actual_arrival),
      }, 'manual', req.actor, this.deps.now()));
      const draft = r.delay ? await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => draftTransshipmentNotice(tx, id, { kind: 'transshipment_notice', what: r.delay!.reason, container: r.delay!.containerNo, from: r.delay!.from?.toISOString() ?? null, to: r.delay!.to.toISOString() }))).catch(() => false) : false;
      return { id: r.id, delay: !!r.delay, customer_draft: draft };
    } catch (e) {
      if (e instanceof TrackingError) throw new BadRequestException(e.message);
      throw e;
    }
  }

  /** Ask the provider again. With the Manual provider (the only one shipped) nothing is asked of anyone. */
  @Need('document.upload')
  @Post('shipments/:id/voyage/refresh')
  @HttpCode(200)
  async refreshVoyage(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    await visibleShipment(this.deps, req, id);
    if (!(await trackingSettings(this.deps.db, req.tenantId)).enabled) throw new ConflictException(NOT_ON);
    const r = await withoutViewer(() => refreshShipment(this.deps.db, req.tenantId, id, new ManualProvider(), req.actor, this.deps.now()));
    return { ...r, note: 'No live tracking provider is connected: dates are entered by hand.' };
  }

  /**
   * Tracking page (prototype): live AIS for up to 50 vessels by MMSI, relayed from aisstream.io as server-sent events. The key stays
   * here (AISSTREAM_API_KEY); the stream ends when the person leaves the page. Events: `ais` (one aisstream message), `end` (why it stopped).
   */
  @Need('shipment.view')
  @Get('tracking/live')
  live(@Req() req: AuthedRequest & { on(e: 'close', f: () => void): void }, @Query('mmsi') raw: string | undefined, @Res() res: Response) {
    const apiKey = process.env.AISSTREAM_API_KEY;
    if (!apiKey) throw new ServiceUnavailableException('Live tracking is not set up: AISSTREAM_API_KEY is empty.');
    const mmsi = [...new Set((raw ?? '').split(',').map((s) => s.trim()).filter(Boolean))];
    if (!mmsi.length || mmsi.length > 50 || !mmsi.every(isMmsi)) throw new BadRequestException('Give 1 to 50 MMSI numbers (9 digits each), separated by commas.');
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write(': connected\n\n');
    const stop = new AbortController();
    const ping = setInterval(() => res.write(': ping\n\n'), 20_000);
    req.on('close', () => { clearInterval(ping); stop.abort(); });
    watchVessels({
      apiKey, mmsi, signal: stop.signal,
      onMessage: (m) => {
        res.write(`event: ais\ndata: ${JSON.stringify(m)}\n\n`);
        // What the vessels say is kept (their declared ETA and last position) and checked against the ETAs we hold: a disagreement is a problem for a person, never an overwrite.
        void recordAis(this.deps.db, req.tenantId, m, this.deps.now()).then((imo) => (imo ? crossCheckEtas(this.deps.db, req.tenantId, this.deps.now(), imo) : null)).catch(() => undefined);
      },
      onClose: (reason) => {
        clearInterval(ping);
        if (reason) res.write(`event: end\ndata: ${JSON.stringify({ reason })}\n\n`);
        res.end();
      },
    });
  }

  /** A person confirms (or rejects) the MMSI AIS discovery suggested for a leg's vessel. */
  @Need('document.upload')
  @Post('shipments/:id/voyage/legs/:sequence/mmsi')
  @HttpCode(200)
  async decideMmsi(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Param('sequence') sequence: string, @Body() body: unknown) {
    const b = parse(z.object({ accept: z.boolean() }).strict(), body);
    await visibleShipment(this.deps, req, id);
    try { return await withoutViewer(() => decideSuggestedMmsi(this.deps.db, req.tenantId, id, Number(sequence), b.accept, req.actor)); } catch (e) { if (e instanceof TrackingError) throw new BadRequestException(e.message); throw e; }
  }
}
