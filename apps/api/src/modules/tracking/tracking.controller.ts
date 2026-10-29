import { BadRequestException, Body, ConflictException, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { withoutViewer } from '@marsa/db';
import { shipmentDocumentLegs, type Deps } from '@marsa/module-consistency';
import { ManualProvider, listLegs, refreshShipment, saveLeg, setTrackingSettings, timeHistory, trackingSettings, TrackingError } from '@marsa/module-tracking';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { parse } from '../../common/http.ts';
import { Need } from '../../common/permission.guard.ts';
import { visibleShipment } from '../../common/visibility.ts';
import * as S from '../../schemas.ts';

const NOT_ON = 'Vessel tracking is not switched on for this company.';

/** Vessel tracking (module-tracking): the company setting, off by default, and each shipment's Voyage panel. */
@Controller()
export class TrackingController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  @Need('team.manage')
  @Get('settings/tracking')
  async trackingSettingsGet(@Req() req: AuthedRequest) {
    const t = await trackingSettings(this.deps.db, req.tenantId);
    return { enabled: t.enabled, alert_hours: t.alertHours, provider: 'manual' };
  }

  @Need('team.manage')
  @Post('settings/tracking')
  @HttpCode(200)
  async trackingSettingsSet(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = parse(S.TrackingSettings, body);
    try {
      const t = await setTrackingSettings(this.deps.db, req.tenantId, { enabled: b.enabled, alertHours: b.alert_hours }, req.actor);
      return { enabled: t.enabled, alert_hours: t.alertHours };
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
      scheduledDeparture: null, latestDeparture: null, scheduledArrival: null, latestArrival: null, lastUpdateAt: null, updateSource: null, fromDocuments: true,
    }));
    const legs = [...saved, ...fromDocs].sort((a, b) => a.sequence - b.sequence);
    return { enabled: true, legs, history: await timeHistory(this.deps.db, req.tenantId, id), alert_hours: t.alertHours, provider: 'manual', from_documents: docs.from };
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
      return await withoutViewer(() => saveLeg(this.deps.db, req.tenantId, id, {
        sequence: Number(sequence), vessel: b.vessel, imo: b.imo, voyage: b.voyage, loadPort: b.load_port, dischargePort: b.discharge_port,
        scheduledDeparture: d(b.scheduled_departure), latestDeparture: d(b.latest_departure), scheduledArrival: d(b.scheduled_arrival), latestArrival: d(b.latest_arrival),
      }, 'manual', req.actor, this.deps.now()));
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
}
