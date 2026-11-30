import { BadRequestException, Body, ConflictException, Controller, Get, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Query, Req, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { withoutViewer, withTenant } from '@marsa/db';
import { ApprovalError, ApprovalGate, pgApprovalStore } from '@marsa/kernel';
import type { Deps } from '@marsa/module-consistency';
import { draftMilestoneNotice, draftTransshipmentNotice, onVesselDeparted, parseCsv, sanctions, startArrivalClocks } from '@marsa/module-workflow';
import {
  assignEvent, cancelPrenotification, confirmEvent, dismissEvent, exportPrenotification, listEvents, listMilestones, listPrenotifications, MILESTONE_KINDS, parsePortCsv, portAdapterFor, portSettings,
  listEstimates, preparePrenotification, proposeEvents, reportEstimate, setTrustOrder, trustOrder, recordMilestone, removeMilestone, sandboxScript, setPortSettings, TrackingError, type MilestoneKind, type RecordResult,
} from '@marsa/module-tracking';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { InModule } from '../../common/module.guard.ts';
import { messagesOnly, parse } from '../../common/http.ts';
import { Need } from '../../common/permission.guard.ts';
import { visibleShipment } from '../../common/visibility.ts';

const Kind = z.enum(MILESTONE_KINDS);
const When = z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'Give a date, like 2026-11-12 or 2026-11-12T14:00:00Z.');
const MilestoneBody = z.object({ kind: Kind, occurred_at: When, container_no: z.string().max(20).nullish(), cause: z.string().max(300).nullish(), detail: z.string().max(300).nullish(), location: z.string().max(120).nullish(), transit: z.record(z.string(), z.unknown()).nullish(), leg: z.number().int().min(1).nullish() }).strict();
const PreBody = z.object({ direction: z.enum(['pickup', 'delivery']), container_no: z.string().max(20), pin: z.string().max(40).nullish(), truck_plate: z.string().max(30).nullish(), slot_at: When.nullish(), terminal: z.string().max(80).nullish() }).strict();
const SettingsBody = z.object({ adapter: z.enum(['manual', 'csv', 'sandbox', 'pcs']), settings: z.record(z.string(), z.string().max(300)).default({}) }).strict();
const EstimateBody = z.object({ sequence: z.number().int().min(1).default(1), field: z.enum(['departure', 'arrival']), at: When, source: z.enum(['manual', 'carrier', 'port']).default('manual'), detail: z.string().max(300).nullish() }).strict();
const NOTIFY: MilestoneKind[] = ['arrived', 'discharged', 'customs_released', 'delivered'];

const wrap = async <T,>(fn: () => Promise<T>): Promise<T> => { try { return await fn(); } catch (e) { if (e instanceof TrackingError) throw new BadRequestException(e.message); throw e; } };

/**
 * The port side of tracking: milestones, the queue of port events (from status mails, CSV files, a person, the sandbox), pre-notifications, and the adapter settings.
 * See module-tracking/src/port.ts. Reads run as the person; changes look the shipment up as the person first (404, never 403). Nothing here sends anything:
 * a pre-notification is exported as a pack, through the ApprovalGate, for a person to enter in the port system.
 */
@InModule('ops_docs')
@Controller()
export class PortController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  /**
   * After a milestone is recorded: a departure moves a job waiting at "Awaiting departure" to "In transit"; a fact that matters to the customer makes a DRAFT status update (never sent here).
   * Only a FINAL-port arrival or discharge is "arrived" (r.notifiable, decided in module-tracking): an event at a hub never makes that draft. A hub discharge makes a draft only for a customer who asked
   * for those; a hub that is not the planned one, or a later connection, makes a delay draft.
   */
  private async notify(req: AuthedRequest, shipmentId: string, r: RecordResult, at: Date, container: string | null, location: string | null) {
    if (r.status !== 'recorded' || !r.kind) return false;
    // The cargo reached its port of discharge by sea: the free-time clocks start there (the days are entered by a person, never assumed). Never at a transshipment hub (that is not notifiable), never by air, road or rail.
    if (r.notifiable && (r.kind === 'arrived' || r.kind === 'discharged') && (r.legMode === 'sea' || r.legMode == null)) await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => startArrivalClocks(tx, shipmentId, { legSequence: r.legSequence ?? null, legMode: r.legMode ?? null, at, place: r.location ?? location }))).catch(() => undefined);
    if (r.kind === 'departed' && (r.legSequence ?? 1) === 1) await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => onVesselDeparted(tx, shipmentId, at))).catch(() => false);
    if (r.hubChanged) return withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => draftTransshipmentNotice(tx, shipmentId, { kind: 'transshipment_notice', what: 'hub_changed', container, location, at: at.toISOString() }))).catch(() => false);
    if (r.hub) {
      if (r.kind !== 'transshipment_discharged') return false;
      return withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => draftTransshipmentNotice(tx, shipmentId, { kind: 'transshipment_notice', what: 'hub', container, location, at: at.toISOString() }))).catch(() => false);
    }
    if (!r.notifiable || !NOTIFY.includes(r.kind)) return false;
    const label = ({ arrived: 'Arrived', discharged: 'Discharged', customs_released: 'Released by customs', delivered: 'Delivered' } as Record<string, string>)[r.kind]!;
    return withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => draftMilestoneNotice(tx, shipmentId, { label, at, container, kind: r.kind, location: r.location ?? location, locationCode: r.locationCode ?? null, legMode: r.legMode ?? null }))).catch(() => false);
  }

  @Need('shipment.view')
  @Get('shipments/:id/milestones')
  async milestones(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    await visibleShipment(this.deps, req, id);
    return listMilestones(this.deps.db, req.tenantId, id);
  }

  /** A person enters a milestone. A fact already on record is reported, not written twice; a different time for the same fact is a conflict for a person to settle. */
  @Need('finding.resolve')
  @Post('shipments/:id/milestones')
  @HttpCode(200)
  async addMilestone(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(MilestoneBody, body, messagesOnly);
    await visibleShipment(this.deps, req, id);
    const at = new Date(b.occurred_at);
    const r = await wrap(() => withoutViewer(() => recordMilestone(this.deps.db, req.tenantId, id, { kind: b.kind, occurredAt: at, containerNo: b.container_no, source: 'manual', cause: b.cause, detail: b.detail, location: b.location, legSequence: b.leg, transit: b.transit ?? null }, req.actor, this.deps.now())));
    return { ...r, customer_draft: await this.notify(req, id, r, at, b.container_no ?? null, b.location ?? null) };
  }

  @Need('finding.resolve')
  @Post('shipments/:id/milestones/:mid/remove')
  @HttpCode(200)
  async removeOne(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Param('mid', ParseUUIDPipe) mid: string) {
    await visibleShipment(this.deps, req, id);
    if (!(await listMilestones(this.deps.db, req.tenantId, id)).some((m) => m.id === mid)) throw new NotFoundException('Not found.');
    await wrap(() => withoutViewer(() => removeMilestone(this.deps.db, req.tenantId, mid, req.actor)));
    return { ok: true };
  }

  // ── estimates (ETD/ETA): every report kept; the current one is chosen by source trust ──
  @Need('shipment.view')
  @Get('shipments/:id/estimates')
  async estimates(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    await visibleShipment(this.deps, req, id);
    return { reports: await listEstimates(this.deps.db, req.tenantId, id), trust: await trustOrder(this.deps.db, req.tenantId) };
  }

  @Need('finding.resolve')
  @Post('shipments/:id/estimates')
  @HttpCode(200)
  async addEstimate(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(EstimateBody, body, messagesOnly);
    await visibleShipment(this.deps, req, id);
    return wrap(() => withoutViewer(() => reportEstimate(this.deps.db, req.tenantId, id, { sequence: b.sequence, field: b.field, at: new Date(b.at), source: b.source, detail: b.detail }, req.actor)));
  }

  @Need('shipment.view')
  @Get('tracking/source-trust')
  trust(@Req() req: AuthedRequest) { return trustOrder(this.deps.db, req.tenantId).then((order) => ({ order })); }

  @Need('team.manage')
  @Post('tracking/source-trust')
  @HttpCode(200)
  async setTrust(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = parse(z.object({ order: z.array(z.string()) }).strict(), body, messagesOnly);
    return { order: await wrap(() => setTrustOrder(this.deps.db, req.tenantId, b.order, req.actor)) };
  }

  // ── the queue of port events ──
  @Need('shipment.view')
  @Get('tracking/port-events')
  events(@Req() req: AuthedRequest, @Query('status') status?: string) {
    return withTenant(this.deps.db, req.tenantId, async () => listEvents(this.deps.db, req.tenantId, (['proposed', 'unmatched', 'all'] as const).find((s) => s === status) ?? 'proposed'));
  }

  /** A CSV of port events (Event, Date, Container or B/L or Booking, Vessel, Voyage, Reason). They wait in the queue; nothing becomes a milestone until a person confirms it. */
  @Need('finding.resolve')
  @Post('tracking/port-events/import')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 4 * 1024 * 1024 } }))
  async importEvents(@Req() req: AuthedRequest, @UploadedFile() file: { buffer: Buffer; originalname: string } | undefined) {
    if (!file) throw new BadRequestException('Choose a file.');
    if (!/\.(csv|txt)$/i.test(file.originalname)) throw new BadRequestException('Upload a CSV file.');
    const parsed = parsePortCsv(parseCsv(new TextDecoder('utf-8').decode(file.buffer).replace(/^\uFEFF/, '')), this.deps.now());
    const r = await withoutViewer(() => proposeEvents(this.deps.db, req.tenantId, parsed.events, 'csv', req.actor));
    return { ...r, read: parsed.events.length, problems: parsed.problems };
  }

  @Need('finding.resolve')
  @Post('tracking/port-events/:id/confirm')
  @HttpCode(200)
  async confirm(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    await this.seen(req, id);
    const r = await wrap(() => withoutViewer(() => confirmEvent(this.deps.db, req.tenantId, id, req.actor, this.deps.now())));
    const ev = (await listEvents(this.deps.db, req.tenantId, 'all')).find((e) => e.id === id);
    return { ...r, customer_draft: await this.notify(req, r.shipmentId, r, r.at ?? ev?.occurred_at ?? this.deps.now(), r.container ?? ev?.container_no ?? null, r.location ?? null) };
  }
  @Need('finding.resolve')
  @Post('tracking/port-events/:id/dismiss')
  @HttpCode(200)
  async dismiss(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    await this.seen(req, id);
    await wrap(() => withoutViewer(() => dismissEvent(this.deps.db, req.tenantId, id, req.actor, this.deps.now())));
    return { ok: true };
  }
  @Need('finding.resolve')
  @Post('tracking/port-events/:id/assign')
  @HttpCode(200)
  async assign(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const { shipment_id } = parse(z.object({ shipment_id: z.string().uuid() }).strict(), body, messagesOnly);
    await this.seen(req, id);
    await visibleShipment(this.deps, req, shipment_id);
    await wrap(() => withoutViewer(() => assignEvent(this.deps.db, req.tenantId, id, shipment_id, req.actor)));
    return { ok: true };
  }
  private async seen(req: AuthedRequest, id: string) {
    if (!(await listEvents(this.deps.db, req.tenantId, 'all').then((l) => l.some((e) => e.id === id)))) throw new NotFoundException('Not found.');
  }

  /** The sandbox plays a scripted sequence for one container into the same queue. Only when the company's port adapter is the sandbox. */
  @Need('finding.resolve')
  @Post('tracking/port-events/sandbox')
  @HttpCode(200)
  async sandbox(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = parse(z.object({ container_no: z.string().max(20), bl_no: z.string().max(40).nullish() }).strict(), body, messagesOnly);
    if ((await portSettings(this.deps.db, req.tenantId)).adapter !== 'sandbox') throw new ConflictException('The port adapter is not the sandbox. Choose it in the port settings first.');
    return withoutViewer(() => proposeEvents(this.deps.db, req.tenantId, sandboxScript({ containerNo: b.container_no, blNo: b.bl_no ?? null, start: this.deps.now() }), 'sandbox', req.actor));
  }

  // ── settings ──
  @Need('shipment.view')
  @Get('tracking/port-settings')
  async getSettings(@Req() req: AuthedRequest) {
    const s = await portSettings(this.deps.db, req.tenantId);
    return { ...s, connected: false, note: s.adapter === 'pcs' ? 'The port community system is not connected: it needs your access to it.' : 'Events come in by mail, CSV or by hand. Nothing is read from a port portal.' };
  }
  @Need('team.manage')
  @Post('tracking/port-settings')
  @HttpCode(200)
  async setSettings(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = parse(SettingsBody, body, messagesOnly);
    await wrap(() => setPortSettings(this.deps.db, req.tenantId, b.adapter, b.settings, req.actor));
    return { ok: true };
  }

  // ── pre-notifications ──
  @Need('shipment.view')
  @Get('shipments/:id/prenotifications')
  async pre(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    await visibleShipment(this.deps, req, id);
    return listPrenotifications(this.deps.db, req.tenantId, id);
  }
  @Need('finding.resolve')
  @Post('shipments/:id/prenotifications')
  @HttpCode(200)
  async prepare(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(PreBody, body, messagesOnly);
    await visibleShipment(this.deps, req, id);
    return wrap(() => withoutViewer(() => preparePrenotification(this.deps.db, req.tenantId, id, { direction: b.direction, containerNo: b.container_no, pin: b.pin, truckPlate: b.truck_plate, slotAt: b.slot_at === undefined ? undefined : b.slot_at === null ? null : new Date(b.slot_at), terminal: b.terminal }, req.actor)));
  }
  @Need('finding.resolve')
  @Post('shipments/:id/prenotifications/:pid/cancel')
  @HttpCode(200)
  async cancelPre(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Param('pid', ParseUUIDPipe) pid: string) {
    await visibleShipment(this.deps, req, id);
    await wrap(() => withoutViewer(() => cancelPrenotification(this.deps.db, req.tenantId, pid, req.actor)));
    return { ok: true };
  }
  /** Export a prepared pre-notification: the person pressing it approves exactly this version (the ApprovalGate); the result is a pack to enter in the port system. */
  @Need('booking.push')
  @Post('shipments/:id/prenotifications/:pid/export')
  @HttpCode(200)
  async exportPre(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Param('pid', ParseUUIDPipe) pid: string, @Body() body: unknown) {
    const { version } = parse(z.object({ version: z.number().int().positive() }).strict(), body, messagesOnly);
    await visibleShipment(this.deps, req, id);
    const row = (await listPrenotifications(this.deps.db, req.tenantId, id)).rows.find((r) => r.id === pid);
    if (!row) throw new NotFoundException('Not found.');
    if (row.version !== version) throw new BadRequestException('The pre-notification changed after you opened it. Read it again before exporting.');
    const hash = createHash('sha256').update(JSON.stringify([row.id, row.version, row.containerNo, row.pin, row.truckPlate, row.slotAt, row.terminal])).digest('hex');
    let grant;
    try {
      grant = await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => new ApprovalGate(pgApprovalStore(tx), this.deps.now, undefined, sanctions.sanctionsGuard(tx)).approveAndConsume({ kind: 'port_prenotification', subjectType: 'prenotification', subjectId: pid, contentHash: hash, actor: req.actor })));
    } catch (e) { if (e instanceof ApprovalError) throw new BadRequestException(e.message); throw e; }
    const adapter = portAdapterFor((await portSettings(this.deps.db, req.tenantId)).adapter);
    return wrap(() => withoutViewer(() => exportPrenotification(this.deps.db, req.tenantId, pid, adapter, grant, req.actor, this.deps.now())));
  }
}
