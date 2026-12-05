import { Body, Controller, Get, HttpCode, Inject, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import { can } from '@spot/access';
import { withTenant, type Tx } from '@spot/db';
import { enterRate, listRates, QuotingError } from '@spot/quoting/service';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded, forbidden } from '../../common/errors.ts';
import { parse } from '../../common/zod.ts';

const quotingError = (e: unknown): never => {
  if (e instanceof QuotingError) throw new Coded(e.code === 'not_found' ? 404 : e.code === 'conflict' ? 409 : e.code === 'invalid' ? 400 : 422, e.code, e.message, e.params);
  throw e;
};
const body = z.object({
  base: z.string().trim().length(3), quote: z.string().trim().length(3), rate: z.number().positive().max(1e6), asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  note: z.string().trim().max(200).nullable().optional(),
}).strict();

/**
 * The company's own exchange rates (Spot never fetches one). Coordinators (rates.manage) read and enter them. A rate is never changed or deleted:
 * a correction is a new entry for the same day (the latest entry wins) and the history stays. There is no DELETE.
 */
@Controller('fx')
export class FxController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}
  private in<T>(req: AuthedRequest, fn: (tx: Tx) => Promise<T>) { return withTenant(this.deps.db, req.tenantId, fn).catch(quotingError); }

  @Get() list(@Req() req: AuthedRequest) {
    if (!can(req.session, 'rates.manage')) throw forbidden('You cannot see exchange rates.');
    return this.in(req, async (tx) => ({ ...(await listRates(tx, { now: this.deps.now() })), canEdit: can(req.session, 'rates.manage') }));
  }

  @Post() @HttpCode(201)
  enter(@Req() req: AuthedRequest, @Body() b: unknown) {
    if (!can(req.session, 'rates.manage')) throw forbidden('You cannot enter exchange rates.');
    const x = parse(body, b, 'That exchange rate is not valid: two different 3-letter currencies, a rate more than zero, and the day it is for.');
    return this.in(req, (tx) => enterRate(tx, req.actor, { base: x.base, quote: x.quote, rate: x.rate, asOf: x.asOf, note: x.note ?? null }, { now: this.deps.now() }));
  }
}
