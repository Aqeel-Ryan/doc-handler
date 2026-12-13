import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Put, Req } from '@nestjs/common';
import { z } from 'zod';
import { can } from '@spot/access';
import { withTenant } from '@spot/db';
import { editCustomerMargin, getPersonalDefaultMargin, listCustomerMargins, QuotingError, removeCustomerMargin, setPersonalDefaultMargin } from '@spot/quoting/service';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded, notFound } from '../../common/errors.ts';
import { parse } from '../../common/zod.ts';

/**
 * THE COORDINATOR'S OWN MARGIN (decision 77). Every route is the signed-in person's own: rows are looked up by THEIR user id, there is no user id in any path or body, so nobody can read or change
 * another person's margins. Only the people who work RFQs (a coordinator, or an Owner the Admin marked as also a coordinator) have these routes: a Manager, an Owner who is not also a coordinator and the
 * Admin (who sees no prices at all) get 404, as if the routes did not exist.
 *   GET /me/default-margin                          the person's default margin on cost (null until they set it)
 *   PUT /me/default-margin                          { marginPct: number | null } 0 up to under 100; null clears it
 *   GET /customers/:id/margins                      the person's remembered margins for that customer (lane, margin, when set)
 *   PUT /customers/:id/margins/:marginId            { marginPct } edits one of the person's own remembered margins (set_how 'edited')
 *   DELETE /customers/:id/margins/:marginId         removes one of the person's own remembered margins
 * A remembered margin is written when a quotation is SENT (packages/quoting send step), never here. It is only ever suggested; a person confirms the margin on each quotation.
 */
const UUID = /^[0-9a-f-]{36}$/i;
const marginBody = z.object({ marginPct: z.number().nullable() }).strict();
const quotingError = (e: unknown): never => {
  if (e instanceof QuotingError) throw new Coded(e.code === 'not_found' ? 404 : e.code === 'invalid' ? 400 : 422, e.code, e.message, e.params);
  throw e;
};
const may = (req: AuthedRequest): void => { if (!can(req.session, 'rfq.work')) throw notFound(); };

@Controller('me/default-margin')
export class DefaultMarginController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  @Get()
  async mine(@Req() req: AuthedRequest) {
    may(req);
    return withTenant(this.deps.db, req.tenantId, async (tx) => ({ marginPct: await getPersonalDefaultMargin(tx, req.session.id) }));
  }

  @Put() @HttpCode(200)
  async set(@Req() req: AuthedRequest, @Body() body: unknown) {
    may(req);
    const b = parse(marginBody, body, 'Give your default margin on cost as a number from 0 up to under 100, or leave it empty.');
    return withTenant(this.deps.db, req.tenantId, async (tx) => ({ marginPct: await setPersonalDefaultMargin(tx, req.session.id, b.marginPct) })).catch(quotingError);
  }
}

@Controller('customers/:id/margins')
export class CustomerMarginsController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  private async customerOrNotFound(tx: import('@spot/db').Tx, id: string): Promise<void> {
    if (!UUID.test(id) || !(await tx.query(`SELECT 1 FROM customer WHERE id = $1`, [id])).rowCount) throw notFound();
  }

  @Get()
  async list(@Req() req: AuthedRequest, @Param('id') id: string) {
    may(req);
    return withTenant(this.deps.db, req.tenantId, async (tx) => { await this.customerOrNotFound(tx, id); return { items: await listCustomerMargins(tx, req.session.id, id) }; });
  }

  @Put(':marginId') @HttpCode(200)
  async edit(@Req() req: AuthedRequest, @Param('id') id: string, @Param('marginId') marginId: string, @Body() body: unknown) {
    may(req);
    const b = parse(marginBody, body, 'Give the margin on cost as a number from 0 up to under 100.');
    return withTenant(this.deps.db, req.tenantId, async (tx) => { await this.customerOrNotFound(tx, id); if (!UUID.test(marginId)) throw notFound(); return editCustomerMargin(tx, req.session.id, id, marginId, b.marginPct); }).catch(quotingError);
  }

  @Delete(':marginId') @HttpCode(200)
  async remove(@Req() req: AuthedRequest, @Param('id') id: string, @Param('marginId') marginId: string) {
    may(req);
    return withTenant(this.deps.db, req.tenantId, async (tx) => { await this.customerOrNotFound(tx, id); if (!UUID.test(marginId)) throw notFound(); await removeCustomerMargin(tx, req.session.id, id, marginId); return { ok: true }; }).catch(quotingError);
  }
}
