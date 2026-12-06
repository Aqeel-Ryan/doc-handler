import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Req } from '@nestjs/common';
import { z } from 'zod';
import { withTenant } from '@spot/db';
import { can } from '@spot/access';
import { isPaused, LearningError, learningSettings, listEntries, revokeEntry, setKindTrusted, setPaused } from '@spot/kernel';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded, forbidden, notFound } from '../../common/errors.ts';
import { parse } from '../../common/zod.ts';
import { runOnRfq, UUID } from '../quotation/rfq-access.ts';
import { buildSuggestions } from './suggestions.ts';

/**
 * LEARNING, AS THE PEOPLE WHO RUN IT SEE IT (docs/plans/LEARNING.md 3.9, question 14; decision 46).
 *   the list of entries        the Owner (all) and a coordinator (all that are not private to another person); never the Admin or a Manager
 *   Revoke                     the Owner, and a coordinator who may see the entry; never the Admin
 *   Pause all learning         the Owner only
 *   the per-kind switch        the Owner only (default off; it only decides when the "recommended" mark is dropped)
 *   an RFQ's suggestions       the person who works the RFQ (what the screen shows is recorded as shown)
 */
const isOwner = (req: AuthedRequest) => can(req.session, 'policy.company');
const mayList = (req: AuthedRequest) => isOwner(req) || can(req.session, 'rfq.work');

@Controller('learning')
export class LearningController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  @Get('entries')
  async entries(@Req() req: AuthedRequest) {
    if (!mayList(req)) throw forbidden('This list is for the Owner and the coordinators.');
    return withTenant(this.deps.db, req.tenantId, async (tx) => ({ entries: await listEntries(tx, { userId: req.session.id, owner: isOwner(req) }), paused: await isPaused(tx) }));
  }

  @Get('settings')
  async settings(@Req() req: AuthedRequest) {
    if (!isOwner(req)) throw forbidden('Only the Owner changes what Spot learns.');
    return withTenant(this.deps.db, req.tenantId, (tx) => learningSettings(tx));
  }

  @Post('entries/:id/revoke') @HttpCode(200)
  async revoke(@Req() req: AuthedRequest, @Param('id') id: string) {
    if (!mayList(req)) throw forbidden('Only the Owner or a coordinator can revoke an entry.');
    if (!UUID.test(id)) throw notFound();
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      try { await revokeEntry(tx, id, { userId: req.session.id, owner: isOwner(req) }); } catch (e) { if (e instanceof LearningError) throw notFound(); throw e; }
      return { ok: true };
    });
  }

  @Put('pause') @HttpCode(200)
  async pause(@Req() req: AuthedRequest, @Body() body: unknown) {
    if (!isOwner(req)) throw forbidden('Only the Owner can pause learning.');
    const b = parse(z.object({ paused: z.boolean() }).strict(), body);
    return withTenant(this.deps.db, req.tenantId, async (tx) => { await setPaused(tx, { userId: req.session.id }, b.paused); return { ok: true, paused: b.paused }; });
  }

  /** The Owner's switch for one kind of review: off by default; on, the strict count decides when "recommended" is dropped. */
  @Put('kinds') @HttpCode(200)
  async kind(@Req() req: AuthedRequest, @Body() body: unknown) {
    if (!isOwner(req)) throw forbidden('Only the Owner changes what Spot learns.');
    const b = parse(z.object({ kind: z.string().min(1).max(40), trusted: z.boolean() }).strict(), body);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      try { await setKindTrusted(tx, { userId: req.session.id }, b.kind, b.trusted); } catch (e) { if (e instanceof LearningError) throw new Coded(422, e.code, e.message); throw e; }
      return { ok: true };
    });
  }
}

/** What a screen of the RFQ shows as recommended (and records as shown). A coordinator who works the RFQ only: a Manager reads the RFQ and nothing of this. */
@Controller('rfqs/:id')
export class RfqSuggestionsController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  /** READ-ONLY: what the screen should draw as recommended. It writes nothing (no shown record, no counter, no secret). */
  @Get('suggestions')
  async suggestions(@Req() req: AuthedRequest, @Param('id') id: string) {
    return runOnRfq(this.deps, req, id, true, async (tx, rfq) => {   // the RFQ must be visible (404 else) and the person's to work on (403 else: a Manager)
      if (!can(req.session, 'rfq.work')) throw forbidden('This RFQ is not yours to work on.');
      const items = await buildSuggestions(tx, req.actor, rfq, 'peek');
      return { paused: await isPaused(tx), items, recommended: items.filter((i) => i.recommended).length };
    });
  }

  /**
   * The screen reports what it DISPLAYED (the targets it drew). The server records those, and only those, as shown TO THIS PERSON (the value is the entry's own, rebuilt here, never one the client names): that
   * is what makes the person's button able to accept them, and their review of the same value a review of a value they saw.
   */
  @Post('suggestions/shown') @HttpCode(200)
  async shown(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ targets: z.array(z.string().max(80)).max(20) }).strict(), body);
    return runOnRfq(this.deps, req, id, true, async (tx, rfq) => {
      if (!can(req.session, 'rfq.work')) throw forbidden('This RFQ is not yours to work on.');
      const want = new Set(b.targets);
      const recorded = await buildSuggestions(tx, req.actor, rfq, 'show', want);   // only the targets the screen drew
      return { ok: true, recorded: recorded.length };
    });
  }
}
