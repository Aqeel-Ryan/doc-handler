import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import { withTenant, type Tx } from '@spot/db';
import { audit, loadPortResolver, saveCompanyAlias } from '@spot/kernel';
import { can } from '@spot/access';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded, forbidden, notFound } from '../../common/errors.ts';
import { runOnRfq } from '../quotation/rfq-access.ts';
import { parse } from '../../common/zod.ts';

const MODE = z.enum(['sea', 'air', 'road']).default('sea');

const CONFIRM_BODY = z.object({ written: z.string().trim().min(2).max(120), locode: z.string().trim().toUpperCase().regex(/^[A-Z]{2}[A-Z2-9]{3}$/) });

/** A person confirms what a written place means: the company remembers it, the audit says so, and the review log gets its `place` row (with the context the caller worked out, if any). */
export async function confirmWrittenPlace(tx: Tx, actor: string, b: z.infer<typeof CONFIRM_BODY>, context: { rfqId?: string | null; ctx?: { type: 'partner' | 'customer'; id: string } | null } = {}) {
  const saved = await saveCompanyAlias(tx, b.written, b.locode, actor, 'confirmed', context).catch((e: unknown) => { throw new Coded(422, 'unknown_place', e instanceof Error ? e.message : 'Unknown place.'); });
  await audit(tx, { actor, action: 'place.alias_confirmed', entity: 'company_port_alias', data: { alias: saved.aliasNorm, locode: saved.locode } });
  return saved;
}

@Controller('places')
export class PlacesController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  /** Suggestions only: never an answer. */
  @Get('search')
  async search(@Req() req: AuthedRequest, @Query('q') q = '', @Query('mode') mode = 'sea', @Query('country') country?: string) {
    const m = MODE.parse(mode);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = await loadPortResolver(tx);
      const hint = country && /^[A-Za-z]{2}$/.test(country) ? country.toUpperCase() : null;
      return r.suggest(q.slice(0, 120), hint, 10, m).map((s) => ({ code: s.code, name: s.name, country: s.country, functions: r.ref(s.code)?.functions ?? null }));
    });
  }

  @Post('resolve') @HttpCode(200)
  async resolve(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = parse(z.object({ text: z.string().max(200), mode: MODE, country: z.string().regex(/^[A-Za-z]{2}$/).optional() }), body);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = await loadPortResolver(tx);
      const x = r.resolve(b.text, b.country ?? null, b.mode);
      return { ...x, text: b.text };
    });
  }

  /** A person confirms what a written place means: the company remembers it (source "confirmed"). */
  @Post('confirm') @HttpCode(200)
  async confirm(@Req() req: AuthedRequest, @Body() body: unknown) {
    if (!can(req.session, 'rfq.work')) throw forbidden();
    const b = parse(CONFIRM_BODY, body);
    return withTenant(this.deps.db, req.tenantId, (tx) => confirmWrittenPlace(tx, req.actor, b));   // company level: no RFQ, so the review row has no context
  }
}

/**
 * The same confirmation, made on an RFQ (a lane's place, the hub) or on one of its partner quotes (where the rate stops short). The RFQ (and the quote) are in the PATH, checked like every RFQ route;
 * the body is the same two words and carries no id. The SERVER works out whose words they were for the review log: on the RFQ the customer's (rfq.customer_id), on a quote the partner's (the quote's partner).
 */
@Controller('rfqs/:id')
export class RfqPlacesController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  @Post('places/confirm') @HttpCode(200)
  async onRfq(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    if (!can(req.session, 'rfq.work')) throw forbidden();
    return runOnRfq(this.deps, req, id, true, async (tx, rfq) => {
      const b = parse(CONFIRM_BODY, body);
      return confirmWrittenPlace(tx, req.actor, b, { rfqId: id, ctx: rfq.customer_id ? { type: 'customer', id: rfq.customer_id as string } : null });
    });
  }

  @Post('quotes/:qid/places/confirm') @HttpCode(200)
  async onQuote(@Req() req: AuthedRequest, @Param('id') id: string, @Param('qid') qid: string, @Body() body: unknown) {
    if (!can(req.session, 'rfq.work')) throw forbidden();
    return runOnRfq(this.deps, req, id, true, async (tx) => {
      const q = /^[0-9a-f-]{36}$/i.test(qid) ? (await tx.query(`SELECT partner_id FROM partner_quote WHERE id = $1 AND rfq_id = $2`, [qid, id])).rows[0] : null;
      if (!q) throw notFound();   // the quote must be this RFQ's: checked before the body
      const b = parse(CONFIRM_BODY, body);
      return confirmWrittenPlace(tx, req.actor, b, { rfqId: id, ctx: q.partner_id ? { type: 'partner', id: q.partner_id as string } : null });
    });
  }
}
