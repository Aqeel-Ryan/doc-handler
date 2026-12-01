import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import { withoutViewer, withTenant } from '@marsa/db';
import type { Deps } from '@marsa/module-consistency';
import { importTariff, listTariff, parseCsv, removeTariffLine, saveTariffLine } from '@marsa/module-workflow';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { messagesOnly, parse, workflowHttpError } from '../../common/http.ts';
import { Need } from '../../common/permission.guard.ts';
import { workflowActor } from '../../common/workflow-actor.ts';
import { InModule } from '../../common/module.guard.ts';

const Line = z.object({
  port: z.string().trim().min(1).max(120), mode: z.enum(['FCL', 'LCL']).nullable().optional(), container_type: z.string().trim().max(12).nullable().optional(),
  label: z.string().trim().min(1).max(80), basis: z.enum(['per_container', 'per_cbm', 'per_bl', 'per_shipment']), currency: z.string().trim().length(3), amount: z.number().positive().max(10_000_000), notes: z.string().trim().max(300).nullable().optional(),
}).strict();
const Import = z.object({ csv: z.string().min(1).max(500_000) }).strict();

/** Our own charges at the destination port: what makes a FOB/FCA quote complete, and what the customer quotation's cost follows. Sales' managers and Owners. */
@InModule('customs')
@Controller()
export class TariffController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}
  private run<T>(req: AuthedRequest, fn: Parameters<typeof withTenant<T>>[2]) { return withoutViewer(() => withTenant(this.deps.db, req.tenantId, fn)).catch(workflowHttpError); }

  /** Our charges are priced by Sales (and the Owner and Managers); another department can read them, not change them. */
  private salesOnly(req: AuthedRequest) {
    const s = req.session;
    if (!s || !(s.functions.includes('sales') || s.role === 'owner' || s.role === 'manager')) throw new ForbiddenException('The destination tariff is kept by Sales.');
  }

  @Need('job.view')
  @Get('destination-tariff')
  async list(@Req() req: AuthedRequest) { return this.run(req, (tx) => listTariff(tx)); }

  @Need('partner.manage')
  @Post('destination-tariff')
  @HttpCode(200)
  async save(@Req() req: AuthedRequest, @Body() body: unknown) {
    this.salesOnly(req);
    const actor = workflowActor(req);
    const b = parse(Line, body, messagesOnly);
    return { id: await this.run(req, (tx) => saveTariffLine(tx, actor, b)) };
  }

  @Need('partner.manage')
  @Post('destination-tariff/import')
  @HttpCode(200)
  async import(@Req() req: AuthedRequest, @Body() body: unknown) {
    this.salesOnly(req);
    const actor = workflowActor(req);
    const b = parse(Import, body, messagesOnly);
    return this.run(req, (tx) => importTariff(tx, actor, parseCsv(b.csv)));
  }

  @Need('partner.manage')
  @Delete('destination-tariff/:id')
  @HttpCode(200)
  async remove(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    this.salesOnly(req);
    const actor = workflowActor(req);
    await this.run(req, (tx) => removeTariffLine(tx, actor, id));
    return { ok: true };
  }
}
