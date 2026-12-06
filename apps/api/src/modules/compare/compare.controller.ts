import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Put, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import { can } from '@spot/access';
import { withTenant, type Tx } from '@spot/db';
import { canEditRfq, rfqVisibleSql } from '@spot/kernel';
import { chooseOption, createMarginRule, deleteMarginRule, EXAMPLE_COST, getComparison, listMarginRules, marginPreview, QuotingError, reorderMarginRules, runComparison, updateMarginRule } from '@spot/quoting/service';
import { markupResult } from '@spot/quoting';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { requestLang } from '../../common/lang.ts';
import { Coded, forbidden, notFound } from '../../common/errors.ts';
import { parse } from '../../common/zod.ts';
import { claimIfUnassigned, viewerOf } from '../quotation/rfq-access.ts';

const COVERAGE_ANSWER = z.discriminatedUnion('answer', [z.object({ answer: z.literal('yes') }).strict(), z.object({ answer: z.literal('no'), place: z.string().trim().min(2).max(120) }).strict()]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const quotingError = (e: unknown): never => {
  if (e instanceof QuotingError) {
    const status = e.code === 'not_found' ? 404 : e.code === 'conflict' ? 409 : e.code === 'invalid' ? 400 : 422;
    throw new Coded(status, e.code, e.message, e.params);
  }
  throw e;
};

/**
 * Step 2 of an RFQ: compare the partner prices, choose one option, and see the margin that is SUGGESTED for it. An RFQ the person may not see answers 404; running the comparison
 * and choosing need the RFQ to be theirs (403 otherwise). Nothing here confirms a margin or sends anything: the quotation does that.
 */
@Controller('rfqs/:id')
export class CompareController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  private async run<T>(req: AuthedRequest, id: string, edit: boolean, fn: (tx: Tx) => Promise<T>): Promise<T> {
    if (!UUID.test(id)) throw notFound();
    try {
      return await withTenant(this.deps.db, req.tenantId, async (tx) => {
        const v = viewerOf(req);
        const r = (await tx.query(`SELECT r.assignee_id, r.created_by_id, r.forwarded_by_id, r.requested_by_id, r.passed_from_id FROM rfq r WHERE r.id = $2 AND ${rfqVisibleSql(v, 1)}`, [req.session.id, id])).rows[0];
        if (!r) throw notFound();
        if (edit && !canEditRfq(v, r)) throw forbidden('This RFQ is not yours to change.');
        return fn(tx);
      });
    } catch (e) { return quotingError(e); }
  }

  /** The stored comparison: every option with the reasons written when it was built. */
  @Get('compare') one(@Req() req: AuthedRequest, @Param('id') id: string) { return this.run(req, id, false, (tx) => getComparison(tx, id, { lang: requestLang(req) })); }

  @Post('compare/run') @HttpCode(200)
  async runIt(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.run(req, id, true, async (tx) => { await runComparison(tx, req.actor, id, { now: this.deps.now() }); return getComparison(tx, id, { lang: requestLang(req) }); });
  }

  /**
   * "Review the price" opens the comparison by itself (decision 23, merge 2): the stored one when it is current, else it is built now. Closing sourcing is not needed (a comparison may be built while partners
   * are still asked); "Compare again" is `compare/run`, which always rebuilds. Nothing is chosen.
   */
  @Post('compare/open') @HttpCode(200)
  async open(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.run(req, id, true, async (tx) => {
      const has = (await tx.query(`SELECT 1 FROM quote_option WHERE rfq_id = $1 AND status = 'current' LIMIT 1`, [id])).rowCount! > 0;
      if (!has) await runComparison(tx, req.actor, id, { now: this.deps.now() });
      return getComparison(tx, id, { lang: requestLang(req) });
    });
  }

  /**
   * Choose one option for the quotation. A complete, eligible one is chosen as it is. An INCOMPLETE one needs `acknowledgedReasons`: the components it does not price ("destination") or their
   * reason codes; without all of them the answer is 422 with `params.unpriced` listing what is not priced. An ineligible option, or one whose freight is unpriced, is 422 whatever is sent.
   * 409 once a quotation was sent. A person confirms the coverage of EVERY quote of the option (once: not again for the same quotes): `coverage` is `{answer:'yes'}`, `{answer:'no', place}` or an ARRAY of them in question order (one per quote
   * of the option, in lane order). Without it the answer is 422 `coverage_question` with params {destination, quoteIds, questions: [{quoteId, destination, read, sentence, preAnswer: 'yes'|'no'|null, prePlace}]}; GET compare
   * shows the same per option (`coverageQuestion`). The pre-answer is a suggestion (null: the sentence has limiting words or names another place, nothing is suggested); the recorded answer is the person's (a different one is flagged coverage_override). A No resolves the place like an RFQ place
   * (422 `place_unresolved` with suggestions) and opens the second-lane review (not a second one when a stated stop-short raised it already); it does not block the choice.
   */
  @Post('compare/choose') @HttpCode(200)
  async choose(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ optionId: z.string().uuid(), acknowledgedReasons: z.array(z.string().trim().max(60)).max(20).default([]),
      coverage: z.union([COVERAGE_ANSWER, z.array(COVERAGE_ANSWER).min(1).max(2)]).optional() }), body, 'Choose one of the options.');
    return this.run(req, id, true, async (tx) => { await claimIfUnassigned(tx, req, id); const chosen = await chooseOption(tx, req.actor, id, b.optionId, b.acknowledgedReasons, { now: this.deps.now(), coverage: b.coverage }); return { chosen, comparison: await getComparison(tx, id) }; });
  }

  /** The markup on cost SUGGESTED for this RFQ, the company's minimum for its mode, the cost of the chosen option, and what that markup comes to (`result`: sell, profit, margin of the sell price). A suggestion only: the quotation step confirms. */
  @Get('margin') margin(@Req() req: AuthedRequest, @Param('id') id: string) { return this.run(req, id, false, (tx) => marginPreview(tx, id)); }
}

const ruleBody = z.object({
  mode: z.enum(['FCL', 'LCL', 'AIR', 'FTL', 'LTL']).nullable().optional(), originCountry: z.string().trim().max(2).nullable().optional(), destCountry: z.string().trim().max(2).nullable().optional(),
  customerId: z.string().uuid().nullable().optional(), marginPct: z.number().min(0).lt(100).optional(), enabled: z.boolean().optional(), note: z.string().trim().max(300).nullable().optional(),
}).strict();

/** The company's markup rules. The Owner (margin.manage) changes and reads them; coordinators read them (they price with them); nobody else. */
@Controller('margin-rules')
export class MarginRulesController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}
  private must(req: AuthedRequest) { if (!can(req.session, 'margin.manage')) throw forbidden('Only the Owner can change markup rules.'); }
  private in<T>(req: AuthedRequest, fn: (tx: Tx) => Promise<T>) { return withTenant(this.deps.db, req.tenantId, fn).catch(quotingError); }

  @Get() async list(@Req() req: AuthedRequest) {
    if (!can(req.session, 'margin.manage') && !can(req.session, 'rfq.work')) throw forbidden('You cannot see markup rules.');
    return this.in(req, async (tx) => {
      const s = (await tx.query(`SELECT default_margin_pct, min_margin_pct FROM company_setting`)).rows[0] ?? {};
      const defaultPct = s.default_margin_pct == null ? null : Number(s.default_margin_pct);   // null: the Owner set none (MARSA supplies no figure)
      return { items: await listMarginRules(tx), defaultPct, defaultExample: defaultPct == null ? null : markupResult(EXAMPLE_COST, defaultPct), exampleCost: EXAMPLE_COST, minimumPct: s.min_margin_pct ?? {}, canEdit: can(req.session, 'margin.manage') };
    });
  }

  /** What a markup on cost comes to: `?cost=1000&pct=12` gives sell, profit and the margin of the sell price (the one definition, `markupResult`). For showing next to any place a markup is typed. */
  @Get('preview') preview(@Query('cost') cost: string | undefined, @Query('pct') pct: string | undefined) {
    const c = Number(cost), p = Number(pct);
    if (cost === undefined || pct === undefined || cost.trim() === '' || pct.trim() === '' || !Number.isFinite(c) || !Number.isFinite(p) || c <= 0 || c > 1e12 || p < 0 || p >= 100) throw new Coded(400, 'invalid', 'Give a cost above zero and a markup on cost from 0 up to (not including) 100 percent.');
    return markupResult(c, p);
  }
  @Post() create(@Req() req: AuthedRequest, @Body() body: unknown) {
    this.must(req);
    const b = parse(ruleBody, body, 'That markup rule is not valid.');
    return this.in(req, (tx) => createMarginRule(tx, req.actor, b));
  }
  @Put('order') @HttpCode(200)
  order(@Req() req: AuthedRequest, @Body() body: unknown) {
    this.must(req);
    const b = parse(z.object({ ids: z.array(z.string().uuid()).max(500) }), body, 'That order is not valid.');
    return this.in(req, async (tx) => ({ items: await reorderMarginRules(tx, req.actor, b.ids) }));
  }
  @Patch(':rid') patch(@Req() req: AuthedRequest, @Param('rid') rid: string, @Body() body: unknown) {
    this.must(req);
    if (!UUID.test(rid)) throw notFound();
    const b = parse(ruleBody, body, 'That markup rule is not valid.');
    return this.in(req, (tx) => updateMarginRule(tx, req.actor, rid, b));
  }
  @Delete(':rid') @HttpCode(200)
  async remove(@Req() req: AuthedRequest, @Param('rid') rid: string) {
    this.must(req);
    if (!UUID.test(rid)) throw notFound();
    await this.in(req, (tx) => deleteMarginRule(tx, req.actor, rid));
    return { ok: true };
  }
}
