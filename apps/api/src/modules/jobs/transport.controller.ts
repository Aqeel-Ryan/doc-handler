import { Body, Controller, ForbiddenException, Get, Header, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import { visibleDepartments } from '@marsa/access';
import { withTenant } from '@marsa/db';
import type { Deps } from '@marsa/module-consistency';
import {
  bookHaulier, closeHaulage, getJob, getOrder, HAULIER_TEMPLATE_CSV, importHauliers, jobMessages, jobRow, listHauliers, parseHaulierCsv, rankFor, recordAppointment, recordDelivered,
  recordEmptyReturned, recordTruckLeft, selectHaulage, setDeliveryDetails, WorkflowError, type JobRow,
  isHaulageFollowup,
} from '@marsa/module-workflow';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { messagesOnly, parse, workflowHttpError } from '../../common/http.ts';
import { Need, recordDenial } from '../../common/permission.guard.ts';
import { workflowActor } from '../../common/workflow-actor.ts';
import { sendingInfo } from './mailbox-info.ts';
import { jobMessageView } from './message-view.ts';
import { InModule } from '../../common/module.guard.ts';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Dates look like 2026-12-31').nullable().optional();
const Details = z.object({
  address: z.string().trim().min(1).max(300), area: z.string().trim().min(1).max(120), contact_name: z.string().trim().max(120).nullable().optional(), contact_phone: z.string().trim().max(40).nullable().optional(),
  delivery_date: day, equipment: z.string().trim().max(80).nullable().optional(), pickup_port: z.string().trim().max(80).nullable().optional(),
}).strict();
const Appointment = z.object({ at: z.string().min(8).max(40), ref: z.string().trim().max(60).nullable().optional(), gate_pass: z.string().trim().max(60).nullable().optional() }).strict();
const Delivered = z.object({ note: z.string().trim().min(1).max(500), empty_depot: z.string().trim().max(120).nullable().optional(), empty_return_by: day }).strict();
const Import = z.object({ csv: z.string().min(1).max(2_000_000) }).strict();
const TRANSPORT_KINDS = ['delivery_request', 'truck_request', 'truck_booking'];

/** Trucks, port appointments, delivery and the empty container's return. Prices and the haulier directory are Transport's (and the Owner's and Managers'). */
@InModule('transport')
@Controller()
export class TransportController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  private async transportOnly(req: AuthedRequest) {
    const s = req.session;
    if (!s || !(s.functions.includes('transport') || s.role === 'owner' || s.role === 'manager')) {
      await recordDenial(this.deps, req, 'partner.manage', { reason: 'not_transport' });
      throw new ForbiddenException('The hauliers are managed by Transport.');
    }
  }

  private run<T>(req: AuthedRequest, fn: Parameters<typeof withTenant<T>>[2]) { return withTenant(this.deps.db, req.tenantId, fn).catch(workflowHttpError); }

  @Need('partner.manage')
  @Get('hauliers')
  async hauliers(@Req() req: AuthedRequest) { await this.transportOnly(req); return withTenant(this.deps.db, req.tenantId, listHauliers); }

  @Need('partner.manage')
  @Get('hauliers/template.csv')
  @Header('content-type', 'text/csv; charset=utf-8')
  @Header('content-disposition', 'attachment; filename="hauliers-template.csv"')
  async template(@Req() req: AuthedRequest) { await this.transportOnly(req); return HAULIER_TEMPLATE_CSV; }

  @Need('partner.manage')
  @Post('hauliers/import')
  @HttpCode(200)
  async import(@Req() req: AuthedRequest, @Body() body: unknown) {
    await this.transportOnly(req);
    const b = parse(Import, body, messagesOnly);
    const { rows, problems } = parseHaulierCsv(b.csv);
    if (!rows.length) return { imported: null, problems };
    const skipped = new Set(problems.map((p) => p.line)).size;
    return { imported: await withTenant(this.deps.db, req.tenantId, (tx) => importHauliers(tx, rows, req.actor, skipped)), problems };
  }

  private async view(req: AuthedRequest, id: string) {
    const actor = workflowActor(req);
    const seen = visibleDepartments({ role: actor.role, functions: actor.functions });
    const job = await withTenant(this.deps.db, req.tenantId, (tx) => getJob(tx, actor, id));
    if (!job || !seen.includes('transport')) throw new NotFoundException('Not found.');
    const now = this.deps.now();
    const data = await withTenant(this.deps.db, req.tenantId, async (tx) => {
      const order = await getOrder(tx, id);
      const rank = order ? await rankFor(tx, jobRow({ ...(job as unknown as JobRow), ready_date: null, required_by: null }), now, 'haulage') : null;
      const allMessages = await jobMessages(tx, id);
      const messages = allMessages.filter((m) => TRANSPORT_KINDS.includes(m.kind) || isHaulageFollowup(m, allMessages)); // our replies to a haulier are Transport's
      return { order, rank, messages };
    });
    const sending = await sendingInfo(this.deps.db, req.tenantId, actor.userId);
    return {
      order: data.order, can_work: job.access === 'work' && job.current_department === 'transport' && job.status === 'open', stage: job.stage,
      quotes: (data.rank?.ranked ?? []).map((r) => ({ id: r.stored.id, partner_name: r.stored.partner_name, currency: r.stored.currency, unit_amount: Number(r.stored.unit_amount), unit: r.stored.unit,
        total_amount: Number(r.stored.total_amount), converted: r.converted, quote_currency: data.rank!.currency, eligible: r.eligible, reasons: r.reasons, notes: r.stored.notes, selected: r.stored.id === data.order?.selected_quote_id })),
      suggested_id: data.rank?.best?.stored.id ?? null, messages: data.messages.map(jobMessageView), ...sending,
    };
  }

  @Need('job.view')
  @Get('jobs/:id/transport')
  transport(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) { return this.view(req, id); }

  private async act(req: AuthedRequest, id: string, fn: (tx: Parameters<Parameters<typeof withTenant<unknown>>[2]>[0], a: ReturnType<typeof workflowActor>) => Promise<unknown>) {
    const actor = workflowActor(req);
    try { await withTenant(this.deps.db, req.tenantId, (tx) => fn(tx, actor)); } catch (e) { workflowHttpError(e); }
    return this.view(req, id);
  }

  @Need('job.work')
  @Post('jobs/:id/transport/details')
  @HttpCode(200)
  details(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(Details, body, messagesOnly);
    return this.act(req, id, (tx, a) => setDeliveryDetails(tx, a, id, { address: b.address, area: b.area, contactName: b.contact_name, contactPhone: b.contact_phone, deliveryDate: b.delivery_date, equipment: b.equipment, pickupPort: b.pickup_port }, this.deps.now()));
  }

  @Need('job.work')
  @Post('jobs/:id/transport/compare')
  @HttpCode(200)
  compare(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) { return this.act(req, id, (tx, a) => closeHaulage(tx, a, id, 'manual', this.deps.now())); }

  @Need('job.work')
  @Post('jobs/:id/transport/quotes/:quoteId/select')
  @HttpCode(200)
  select(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Param('quoteId', ParseUUIDPipe) quoteId: string) { return this.act(req, id, (tx, a) => selectHaulage(tx, a, id, quoteId)); }

  @Need('job.work')
  @Post('jobs/:id/transport/book')
  @HttpCode(200)
  book(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) { return this.act(req, id, (tx, a) => bookHaulier(tx, a, id)); }

  @Need('job.work')
  @Post('jobs/:id/transport/appointment')
  @HttpCode(200)
  appointment(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(Appointment, body, messagesOnly);
    return this.act(req, id, (tx, a) => recordAppointment(tx, a, id, { at: b.at, ref: b.ref, gatePass: b.gate_pass }));
  }

  @Need('job.work')
  @Post('jobs/:id/transport/left')
  @HttpCode(200)
  left(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) { return this.act(req, id, (tx, a) => recordTruckLeft(tx, a, id)); }

  @Need('job.work')
  @Post('jobs/:id/transport/delivered')
  @HttpCode(200)
  delivered(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(Delivered, body, messagesOnly);
    return this.act(req, id, (tx, a) => recordDelivered(tx, a, id, { note: b.note, emptyDepot: b.empty_depot, emptyReturnBy: b.empty_return_by }));
  }

  @Need('job.work')
  @Post('jobs/:id/transport/empty-returned')
  @HttpCode(200)
  emptyReturned(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) { return this.act(req, id, (tx, a) => recordEmptyReturned(tx, a, id)); }
}

export { WorkflowError };
