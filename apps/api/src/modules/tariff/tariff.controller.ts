import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import { can } from '@spot/access';
import { withTenant, type Tx } from '@spot/db';
import { createTariffLine, deleteTariffLine, listTariff, QuotingError, updateTariffLine } from '@spot/quoting/service';
import { TARIFF_BASES, TARIFF_EQUIPMENT, TARIFF_MODES } from '@spot/quoting';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded, forbidden, notFound } from '../../common/errors.ts';
import { parse } from '../../common/zod.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const quotingError = (e: unknown): never => {
  if (e instanceof QuotingError) throw new Coded(e.code === 'not_found' ? 404 : e.code === 'conflict' ? 409 : e.code === 'invalid' ? 400 : 422, e.code, e.message, e.params);
  throw e;
};
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const body = z.object({
  locode: z.string().trim().length(5), mode: z.enum(TARIFF_MODES), equipmentKey: z.enum(TARIFF_EQUIPMENT).nullable().optional(), label: z.string().trim().min(1).max(120),
  amount: z.number().positive().max(1e9), currency: z.string().trim().min(1).max(30), basis: z.enum(TARIFF_BASES), validFrom: date, validTo: date.nullable().optional(),
  note: z.string().trim().max(300).nullable().optional(), active: z.boolean().optional(),
}).strict();

/** The company's own destination charges (the destination tariff). The Owner (tariff.manage) reads and writes it; coordinators read it; nobody else. It fills a destination gap in the comparison and says "our tariff". */
@Controller('tariff')
export class TariffController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}
  private must(req: AuthedRequest) { if (!can(req.session, 'tariff.manage')) throw forbidden('Only the Owner can change the destination tariff.'); }
  private in<T>(req: AuthedRequest, fn: (tx: Tx) => Promise<T>) { return withTenant(this.deps.db, req.tenantId, fn).catch(quotingError); }

  @Get() list(@Req() req: AuthedRequest) {
    if (!can(req.session, 'tariff.manage') && !can(req.session, 'rfq.work')) throw forbidden('You cannot see the destination tariff.');
    return this.in(req, async (tx) => ({ items: await listTariff(tx), canEdit: can(req.session, 'tariff.manage') }));
  }
  @Post() create(@Req() req: AuthedRequest, @Body() b: unknown) {
    this.must(req);
    const x = parse(body, b, 'That tariff line is not valid.');
    return this.in(req, (tx) => createTariffLine(tx, req.actor, x));
  }
  @Patch(':lid') patch(@Req() req: AuthedRequest, @Param('lid') lid: string, @Body() b: unknown) {
    this.must(req);
    if (!UUID.test(lid)) throw notFound();
    const x = parse(body.partial(), b, 'That tariff line is not valid.');
    return this.in(req, (tx) => updateTariffLine(tx, req.actor, lid, x));
  }
  @Delete(':lid') @HttpCode(200)
  async remove(@Req() req: AuthedRequest, @Param('lid') lid: string) {
    this.must(req);
    if (!UUID.test(lid)) throw notFound();
    await this.in(req, (tx) => deleteTariffLine(tx, req.actor, lid));
    return { ok: true };
  }
}
