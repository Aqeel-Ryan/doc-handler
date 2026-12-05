import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import { AuthError, can, setSanctionsReviewer } from '@spot/access';
import { teamHttp } from '../../common/auth-errors.ts';
import { withTenant, type Tx } from '@spot/db';
import { rfqVisibleSql } from '@spot/kernel';
import { LIST_FORMATS } from '@spot/sanctions';
import { actorMayDecide, decideHit, getHit, importList, listsStatus, MAX_LIST_BYTES, NAME_CHECK_NOTE, noReviewerNamed, openHitsOverview, SanctionsError, sanctionsStatus, screenRfq } from '@spot/sanctions/service';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded, forbidden, notFound } from '../../common/errors.ts';
import { parse } from '../../common/zod.ts';
import { viewerOf } from '../quotation/rfq-access.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATUS = { not_found: 404, conflict: 409, invalid: 400, forbidden: 403, too_large: 413 } as const;
const sanctionsError = (e: unknown): never => {
  if (e instanceof SanctionsError) throw new Coded(STATUS[e.code], e.code, e.message, e.details.length ? { problems: e.details } : {});
  throw e;
};

const importBody = z.object({
  name: z.string().trim().min(1).max(120), format: z.enum(LIST_FORMATS), content: z.string().min(1).max(30_000_000), encoding: z.enum(['text', 'base64']).optional(),
  listDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
});

/**
 * The company's own sanctions lists and the review of hits. A NAME CHECK against the lists the company loaded, not clearance; Spot ships no list.
 * Import the list files: the Admin (sanctions.manage). Name the reviewers: the Owner (PATCH /sanctions/reviewers/:id). Decide a hit: canReviewSanctions (only a person the Owner named, who works RFQs).
 * Reading an RFQ's status: anyone who may see the RFQ.
 */
@Controller()
export class SanctionsController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  private async visible(req: AuthedRequest, tx: Tx, id: string) {
    if (!UUID.test(id)) throw notFound();
    const v = viewerOf(req);
    const r = (await tx.query(`SELECT r.id, r.reference, r.status FROM rfq r WHERE r.id = $2 AND ${rfqVisibleSql(v, 1)}`, [req.session.id, id])).rows[0];
    if (!r) throw notFound();
    return r as { id: string; reference: string; status: string };
  }
  private run<T>(req: AuthedRequest, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return withTenant(this.deps.db, req.tenantId, fn).catch(sanctionsError);
  }

  /** The loaded lists with date and age, which are stale, the company's blocked countries (read-only here: the Owner edits them in Policy). The Admin and the Owner read it; so does anyone who works RFQs (the status line on the RFQ page). */
  @Get('sanctions/lists')
  lists(@Req() req: AuthedRequest) {
    if (!can(req.session, 'sanctions.manage') && !can(req.session, 'policy.company') && !can(req.session, 'rfq.work')) throw forbidden('You cannot see the sanctions lists.');
    return this.run(req, async (tx) => {
      const s = await listsStatus(tx, this.deps.now());
      const bc = (await tx.query(`SELECT blocked_countries FROM company_setting`)).rows[0]?.blocked_countries;
      const blockedCountries = (Array.isArray(bc) ? bc : []).map((c: string) => c.trim());
      const noReviewer = await noReviewerNamed(tx);
      return { ...s, blockedCountries, noReviewer, reviewerWarning: !s.noLists && noReviewer, canImport: can(req.session, 'sanctions.manage'), maxBytes: MAX_LIST_BYTES, note: NAME_CHECK_NOTE };
    });
  }

  /** The people who can be named a sanctions reviewer (active coordinators and Owners who are also coordinators), and who is. The Owner's page ("Policy > Sanctions reviewers"). */
  @Get('sanctions/reviewers')
  reviewers(@Req() req: AuthedRequest) {
    if (!can(req.session, 'sanctions.name')) throw forbidden('Only the Owner names sanctions reviewers.');
    return this.run(req, async (tx) => ({
      items: (await tx.query(`SELECT id, display_name AS "displayName", role, sanctions_reviewer AS "sanctionsReviewer" FROM app_user WHERE status = 'active' AND (role = 'coordinator' OR (role = 'owner' AND also_coordinator)) ORDER BY display_name`)).rows,
    }));
  }

  /** The Owner names a sanctions reviewer, or takes the naming back. Audited. */
  @Patch('sanctions/reviewers/:id')
  async nameReviewer(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    if (!can(req.session, 'sanctions.name')) throw forbidden('Only the Owner names sanctions reviewers.');
    if (!UUID.test(id)) throw notFound();
    const b = parse(z.object({ sanctionsReviewer: z.boolean() }).strict(), body, 'Say whether this person reviews sanctions matches.');
    try {
      const r = await withTenant(this.deps.db, req.tenantId, (tx) => setSanctionsReviewer(tx, id, b.sanctionsReviewer, req.actor));
      if (!r) throw notFound();
      return r;
    } catch (e) { if (e instanceof AuthError) return teamHttp(e); throw e; }
  }

  /** JSON { name, format, content, encoding?: 'text' | 'base64', listDate? }. The decoded file is capped at 20 MB (this route alone reads a body up to 28 MB; see import-body.ts). */
  @Post('sanctions/lists/import') @HttpCode(200)
  async importFile(@Req() req: AuthedRequest, @Body() body: unknown) {
    if (!can(req.session, 'sanctions.manage')) throw forbidden('Only the Admin loads sanctions lists.');
    const b = parse(importBody, body, 'Give the list a name, choose its format and send the file.');
    const bytes = b.encoding === 'base64' ? Buffer.from(b.content, 'base64') : Buffer.from(b.content, 'utf8');
    if (bytes.length > MAX_LIST_BYTES) throw new Coded(413, 'too_large', 'The file is larger than 20 MB.');
    return this.run(req, (tx) => importList(tx, req.actor, { name: b.name, format: b.format, bytes, listDate: b.listDate ?? null, now: this.deps.now() }));
  }

  @Get('rfqs/:id/sanctions')
  rfqStatus(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.run(req, async (tx) => {
      const r = await this.visible(req, tx, id);
      const s = await sanctionsStatus(tx, r.id, this.deps.now());
      return { ...s, rfqStatus: r.status, canDecide: await actorMayDecide(tx, req.actor), noReviewer: await noReviewerNamed(tx), note: NAME_CHECK_NOTE };
    });
  }

  /** Screen the RFQ's parties against the lists now (the person who works the RFQ). */
  @Post('rfqs/:id/sanctions/screen') @HttpCode(200)
  screen(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.run(req, async (tx) => {
      const r = await this.visible(req, tx, id);
      if (!can(req.session, 'rfq.work')) throw forbidden('This RFQ is not yours to change.');
      const result = await screenRfq(tx, req.actor, r.id, 'manual');
      return { result: result.result, open: result.open, newHits: result.newHits };
    });
  }

  /** Every open possible match of every subject (RFQs, customers, partners) for the reviewers the Owner named; anyone else is refused. */
  @Get('sanctions/open-hits')
  openHits(@Req() req: AuthedRequest) {
    return this.run(req, async (tx) => {
      if (!(await actorMayDecide(tx, req.actor))) throw forbidden('You cannot review sanctions matches. Ask the Owner.');
      return { items: await openHitsOverview(tx) };
    });
  }

  @Get('sanctions/hits/:id')
  hit(@Req() req: AuthedRequest, @Param('id') id: string) {
    if (!UUID.test(id)) throw notFound();
    return this.run(req, async (tx) => {
      const h = await getHit(tx, id);
      if (!h) throw notFound();
      if (!(await actorMayDecide(tx, req.actor))) { if (!h.rfqId) throw notFound(); await this.visible(req, tx, h.rfqId); }
      return h;
    });
  }

  @Post('sanctions/hits/:id/decide') @HttpCode(200)
  decide(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    if (!UUID.test(id)) throw notFound();
    const b = parse(z.object({ decision: z.enum(['not_same', 'confirmed']), note: z.string().trim().max(500) }), body, 'Choose a decision and say why.');
    return this.run(req, async (tx) => {
      if (!(await actorMayDecide(tx, req.actor))) throw forbidden('You cannot decide a sanctions match. Ask the Owner.');
      return decideHit(tx, req.actor, id, b);
    });
  }
}
