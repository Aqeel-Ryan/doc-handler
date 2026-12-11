import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import { withTenant, type Tx } from '@spot/db';
import { aliasNorm, audit, loadPortResolver, placeModeOf, plainPlaceName, recordPlaceConfirmation, saveCompanyAlias, type PlaceMode, type PortResolution } from '@spot/kernel';
import { can } from '@spot/access';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded, forbidden, notFound } from '../../common/errors.ts';
import { runOnRfq } from '../quotation/rfq-access.ts';
import { parse } from '../../common/zod.ts';

const MODE = z.enum(['sea', 'air', 'road']).default('sea');

const RESOLVE_BODY = z.object({ text: z.string().max(200), mode: MODE, country: z.string().regex(/^[A-Za-z]{2}$/).optional() });
const CONFIRM_BODY = z.object({ written: z.string().trim().min(2).max(120), locode: z.string().trim().toUpperCase().regex(/^[A-Z]{2}[A-Z2-9]{3}$/) });

function displayResolution(result: PortResolution) {
  if (result.status === 'known') return { ...result, name: plainPlaceName(result.name) };
  if (result.status === 'uncertain') return { ...result, suggestions: result.suggestions.map((place) => ({ ...place, name: plainPlaceName(place.name) })) };
  return result;
}

/** A person confirms what a written place means: the company remembers it, the audit says so, and the review log gets its `place` row (with the context the caller worked out, if any). */
export async function confirmWrittenPlace(tx: Tx, actor: string, b: z.infer<typeof CONFIRM_BODY>, context: { rfqId?: string | null; ctx?: { type: 'partner' | 'customer'; id: string } | null; mode?: PlaceMode; target?: string } = {}) {
  // On an RFQ (decision 46) the confirmation is a review the company learns from: the words are SUGGESTED to everyone after 3 agreeing reviews from 2 RFQs, not applied at once. With no RFQ it stays what it was: the company's alias.
  const saved = await (context.rfqId
    ? recordPlaceConfirmation(tx, actor, b.written, b.locode, { rfqId: context.rfqId, ctx: context.ctx ?? null, mode: context.mode ?? 'sea', target: context.target ?? 'other' })
    : saveCompanyAlias(tx, b.written, b.locode, actor, 'confirmed', context)).catch((e: unknown) => { throw new Coded(422, 'unknown_place', e instanceof Error ? e.message : 'Unknown place.'); });
  if (saved.remembered === false) return saved;
  if (context.rfqId) await audit(tx, { actor, action: 'place.confirmed', entity: 'rfq', entityId: context.rfqId, data: { locode: saved.locode, target: context.target ?? 'other' } });
  else await audit(tx, { actor, action: 'place.alias_confirmed', entity: 'company_port_alias', data: { alias: saved.aliasNorm, locode: saved.locode } });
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
      return r.suggest(q.slice(0, 120), hint, 10, m).map((s) => ({ code: s.code, name: plainPlaceName(s.name), country: s.country, functions: r.ref(s.code)?.functions ?? null }));
    });
  }

  @Post('resolve') @HttpCode(200)
  async resolve(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = parse(RESOLVE_BODY, body);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = await loadPortResolver(tx);
      const x = r.resolve(b.text, b.country ?? null, b.mode);
      return { ...displayResolution(x), text: b.text };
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
      // which lane side these words are (so a later edit of that field is known to be a correction), and the kind of place its mode asks for
      const lanes = (await tx.query(`SELECT seq, mode, origin_text, dest_text FROM rfq_lane WHERE rfq_id = $1 ORDER BY seq`, [id])).rows as Array<{ seq: number; mode: string | null; origin_text: string | null; dest_text: string | null }>;
      const key = aliasNorm(b.written);
      let target = 'other', mode = placeModeOf(lanes[0]?.mode);
      for (const l of lanes) {
        if (l.origin_text && aliasNorm(l.origin_text) === key) { target = `lane${l.seq}.origin`; mode = placeModeOf(l.mode); break; }
        if (l.dest_text && aliasNorm(l.dest_text) === key) { target = `lane${l.seq}.dest`; mode = placeModeOf(l.mode); break; }
      }
      return confirmWrittenPlace(tx, req.actor, b, { rfqId: id, ctx: rfq.customer_id ? { type: 'customer', id: rfq.customer_id as string } : null, mode, target });
    });
  }

  /**
   * "What do these words mean?" ON AN RFQ: the same answer as /places/resolve, plus what a person already confirmed for these very words on THIS RFQ (decision 43: asked once per RFQ). The words are never asked again on the same
   * RFQ (a second lane, where a quote stops short), and they are not a company-wide alias until learning has seen enough agreeing reviews.
   */
  @Post('places/resolve') @HttpCode(200)
  async resolveOnRfq(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    if (!can(req.session, 'rfq.work')) throw forbidden();
    return runOnRfq(this.deps, req, id, false, async (tx) => {
      const b = parse(RESOLVE_BODY, body);
      const r = (await loadPortResolver(tx, { rfqId: id })).resolve(b.text, b.country ?? null, b.mode);
      return { ...displayResolution(r), text: b.text };
    });
  }

  @Post('quotes/:qid/places/confirm') @HttpCode(200)
  async onQuote(@Req() req: AuthedRequest, @Param('id') id: string, @Param('qid') qid: string, @Body() body: unknown) {
    if (!can(req.session, 'rfq.work')) throw forbidden();
    return runOnRfq(this.deps, req, id, true, async (tx) => {
      const q = /^[0-9a-f-]{36}$/i.test(qid) ? (await tx.query(`SELECT partner_id FROM partner_quote WHERE id = $1 AND rfq_id = $2`, [qid, id])).rows[0] : null;
      if (!q) throw notFound();   // the quote must be this RFQ's: checked before the body
      const b = parse(CONFIRM_BODY, body);
      const lane = (await tx.query(`SELECT mode FROM rfq_lane WHERE rfq_id = $1 ORDER BY seq LIMIT 1`, [id])).rows[0];
      return confirmWrittenPlace(tx, req.actor, b, { rfqId: id, ctx: q.partner_id ? { type: 'partner', id: q.partner_id as string } : null, mode: placeModeOf(lane?.mode as string | null), target: `quote:${qid}.stop` });
    });
  }
}
