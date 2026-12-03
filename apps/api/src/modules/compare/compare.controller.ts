import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Put, Req } from '@nestjs/common';
import { z } from 'zod';
import { can } from '@spot/access';
import { withTenant, type Tx } from '@spot/db';
import { canEditRfq, rfqVisibleSql, type Viewer } from '@spot/kernel';
import { chooseOption, createMarginRule, deleteMarginRule, getComparison, listMarginRules, marginPreview, QuotingError, reorderMarginRules, runComparison, updateMarginRule } from '@spot/quoting/service';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded, forbidden, notFound } from '../../common/errors.ts';
import { parse } from '../../common/zod.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const quotingError = (e: unknown): never => {
  if (e instanceof QuotingError) {
    const status = e.code === 'not_found' ? 404 : e.code === 'conflict' ? 409 : e.code === 'invalid' ? 400 : 422;
    throw new Coded(status, e.code, e.message);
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
        const vis = (await tx.query(`SELECT rfq_visibility FROM company_setting`)).rows[0]?.rfq_visibility ?? 'own_and_unassigned';
        const v: Viewer = { userId: req.session.id, role: req.session.role, visibility: vis };
        const r = (await tx.query(`SELECT r.assignee_id, r.created_by_id, r.forwarded_by_id, r.requested_by_id, r.passed_from_id FROM rfq r WHERE r.id = $2 AND ${rfqVisibleSql(v, 1)}`, [req.session.id, id])).rows[0];
        if (!r) throw notFound();
        if (edit && !canEditRfq({ userId: req.session.id, role: req.session.role }, r)) throw forbidden('This RFQ is not yours to change.');
        return fn(tx);
      });
    } catch (e) { return quotingError(e); }
  }

  /** The stored comparison: every option with the reasons written when it was built. */
  @Get('compare') one(@Req() req: AuthedRequest, @Param('id') id: string) { return this.run(req, id, false, (tx) => getComparison(tx, id)); }

  @Post('compare/run') @HttpCode(200)
  async runIt(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.run(req, id, true, async (tx) => { await runComparison(tx, req.actor, id, { now: this.deps.now() }); return getComparison(tx, id); });
  }

  /** Choose one option for the quotation. Refused (422) with the stored reason for an incomplete or not-eligible one; 409 once a quotation was sent. */
  @Post('compare/choose') @HttpCode(200)
  async choose(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ optionId: z.string().uuid() }), body, 'Choose one of the options.');
    return this.run(req, id, true, async (tx) => { const chosen = await chooseOption(tx, req.actor, id, b.optionId); return { chosen, comparison: await getComparison(tx, id) }; });
  }

  /** The margin SUGGESTED for this RFQ, the company's minimum for its mode, and the cost of the chosen option. A suggestion only: the quotation step confirms. */
  @Get('margin') margin(@Req() req: AuthedRequest, @Param('id') id: string) { return this.run(req, id, false, (tx) => marginPreview(tx, id)); }
}

const ruleBody = z.object({
  mode: z.enum(['FCL', 'LCL', 'AIR', 'FTL', 'LTL']).nullable().optional(), originCountry: z.string().trim().max(2).nullable().optional(), destCountry: z.string().trim().max(2).nullable().optional(),
  customerId: z.string().uuid().nullable().optional(), marginPct: z.number().min(0).lt(100).optional(), enabled: z.boolean().optional(), note: z.string().trim().max(300).nullable().optional(),
}).strict();

/** The company's margin rules. Anyone signed in who works RFQs reads them; only the Owner (margin.manage) changes them. */
@Controller('margin-rules')
export class MarginRulesController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}
  private must(req: AuthedRequest) { if (!can(req.session, 'margin.manage')) throw forbidden('Only the Owner can change margin rules.'); }
  private in<T>(req: AuthedRequest, fn: (tx: Tx) => Promise<T>) { return withTenant(this.deps.db, req.tenantId, fn).catch(quotingError); }

  @Get() async list(@Req() req: AuthedRequest) {
    return this.in(req, async (tx) => {
      const s = (await tx.query(`SELECT default_margin_pct, min_margin_pct FROM company_setting`)).rows[0] ?? {};
      return { items: await listMarginRules(tx), defaultPct: Number(s.default_margin_pct ?? 12), minimumPct: s.min_margin_pct ?? {}, canEdit: can(req.session, 'margin.manage') };
    });
  }
  @Post() create(@Req() req: AuthedRequest, @Body() body: unknown) {
    this.must(req);
    const b = parse(ruleBody, body, 'That margin rule is not valid.');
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
    const b = parse(ruleBody, body, 'That margin rule is not valid.');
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
