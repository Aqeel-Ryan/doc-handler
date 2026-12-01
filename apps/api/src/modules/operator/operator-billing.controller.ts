import { Body, Controller, Get, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { gcpCostReport, llmCostReport } from '@marsa/access';
import { z } from 'zod';
import { withoutTenant, withTenant } from '@marsa/db';
import { MODULES } from '@marsa/kernel';
import type { Deps } from '@marsa/module-consistency';
import { modelCostByModule, activateModule, startModuleTrial, switchModuleOff, assignPlan, draftBillingInvoice, endTrial, extendTrial, listBillingInvoices, savePlan, setBillingInvoiceStatus, usageSummary, type PlanInput } from '@marsa/module-workflow';
import { DEPS } from '../../common/auth.guard.ts';
import { messagesOnly, parse, workflowHttpError } from '../../common/http.ts';
import { Core } from '../../common/module.guard.ts';
import { Public } from '../../common/permission.guard.ts';
import { requireOperator, type Rq } from './operator.controller.ts';

/**
 * Plans and what a company is on, for the platform operator (docs/guides/billing.md). Plans are DATA: the operator enters them here; no price is built in, and a price left empty reads "not on file".
 * Everything is audited. Manual invoicing: a draft is made from the plan rows, reviewed, issued and marked paid by a person. No payment provider is configured.
 */
const num = z.number().finite().min(0).max(1e9);
const PlanBody = z.object({
  code: z.string().trim().max(31), name: z.string().trim().min(2).max(80), kind: z.enum(['trial', 'paid', 'internal']).optional(), currency: z.string().trim().length(3).nullish(),
  base_price: num.nullish(), included_requests: z.number().int().min(0).max(10_000_000), overage_unit_price: num.nullish(), overage_policy: z.enum(['bill', 'block']).optional(),
  max_users: z.number().int().min(1).max(100_000).nullish(), max_mailboxes: z.number().int().min(0).max(100_000).nullish(), trial_days: z.number().int().min(1).max(365).nullish(),
  modules: z.array(z.object({ module: z.enum(MODULES), included: z.boolean().optional(), addon_price: num.nullish() }).strict()).max(20), note: z.string().max(500).nullish(),
}).strict();

@Public()
@Core()
@Controller('operator')
export class OperatorBillingController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  @Get('plans')
  async plans(@Req() req: Rq) {
    await requireOperator(this.deps, req, false);
    const rows = (await this.deps.db.query(`SELECT p.id, p.code, p.name, p.kind, trim(p.currency) AS currency, p.base_price::float8 AS base_price, p.included_requests, p.overage_unit_price::float8 AS overage_unit_price, p.overage_policy, p.max_users, p.max_mailboxes, p.trial_days, p.active, p.note,
      coalesce((SELECT json_agg(json_build_object('module', m.module, 'included', m.included, 'addon_price', m.addon_price::float8) ORDER BY m.module) FROM plan_module m WHERE m.plan_id = p.id), '[]') AS modules FROM plan p ORDER BY p.kind, p.code`)).rows;
    return rows;
  }

  /** Model cost per company, per task and model, and per request against the ceiling (docs/guides/model-routing.md). Read-only. */
  @Get('llm-cost')
  async llmCost(@Req() req: Rq, @Query('days') days?: string) {
    await requireOperator(this.deps, req, false);
    const d = Math.min(Math.max(Math.floor(Number(days)) || 30, 1), 365);
    const to = this.deps.now();
    return { days: d, ...(await llmCostReport(this.deps.db, { from: new Date(to.getTime() - d * 86_400_000), to })) };
  }

  /** What the platform costs on Google Cloud (from the billing export in BigQuery) and each company's allocated share. Off with a reason until GCP_BILLING_TABLE is set. Read-only. */
  @Get('gcp-cost')
  async gcpCost(@Req() req: Rq, @Query('days') days?: string) {
    await requireOperator(this.deps, req, false);
    const d = Math.min(Math.max(Math.floor(Number(days)) || 30, 1), 365);
    const to = this.deps.now();
    return { days: d, ...(await gcpCostReport(this.deps.db, { from: new Date(to.getTime() - d * 86_400_000), to })) };
  }

  @Post('plans')
  @HttpCode(200)
  async save(@Req() req: Rq, @Body() body: unknown) {
    const op = await requireOperator(this.deps, req, true);
    const b = parse(PlanBody, body, messagesOnly);
    const input: PlanInput = { code: b.code, name: b.name, kind: b.kind, currency: b.currency, basePrice: b.base_price, includedRequests: b.included_requests, overageUnitPrice: b.overage_unit_price, overagePolicy: b.overage_policy, maxUsers: b.max_users, maxMailboxes: b.max_mailboxes, trialDays: b.trial_days, modules: b.modules.map((m) => ({ module: m.module, included: m.included, addonPrice: m.addon_price })), note: b.note };
    try {
      // Plan rows are global (no company), so this runs outside a company's transaction, and is written to the platform audit trail.
      const id = await withoutTenant(this.deps.db, async (tx) => {
        const id = await savePlan(tx, `operator:${op.operatorId}`, input);
        await tx.query(`INSERT INTO platform_audit (operator_id, actor, action, tenant_id, data) VALUES ($1, $2, 'plan.saved', NULL, $3)`, [op.operatorId, `operator:${op.operatorId}`, JSON.stringify({ code: input.code, included_requests: input.includedRequests, priced: input.basePrice != null || input.overageUnitPrice != null })]);
        return id;
      });
      return { id };
    } catch (e) { return workflowHttpError(e); }
  }

  @Post('companies/:id/plan')
  @HttpCode(200)
  async assign(@Req() req: Rq, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const op = await requireOperator(this.deps, req, true);
    const b = parse(z.object({ plan: z.string().trim().max(31), extra_modules: z.array(z.enum(MODULES)).max(20).optional(), note: z.string().max(500).nullish() }).strict(), body, messagesOnly);
    try { await withTenant(this.deps.db, id, (tx) => assignPlan(tx, `operator:${op.operatorId}`, b.plan, { extraModules: b.extra_modules, note: b.note, now: this.deps.now() })); return { ok: true }; } catch (e) { return workflowHttpError(e); }
  }

  /** Per module: activate (a purchase, optionally until a date), start its trial, or switch it off. Each is in the company's audit log and the platform's. */
  @Post('companies/:id/modules/:module')
  @HttpCode(200)
  async setModule(@Req() req: Rq, @Param('id', ParseUUIDPipe) id: string, @Param('module') module: string, @Body() body: unknown) {
    const op = await requireOperator(this.deps, req, true);
    const b = parse(z.object({ action: z.enum(['activate', 'trial', 'off']), until: z.string().datetime().nullish(), reason: z.string().max(300).nullish() }).strict(), body, messagesOnly);
    if (!(MODULES as readonly string[]).includes(module)) throw new NotFoundException('There is no such module.');
    const m = module as (typeof MODULES)[number];
    const actor = `operator:${op.operatorId}`;
    try {
      await withTenant(this.deps.db, id, async (tx) => {
        if (b.action === 'activate') await activateModule(tx, actor, m, this.deps.now(), b.until ? new Date(b.until) : null);
        else if (b.action === 'trial') await startModuleTrial(tx, actor, m, this.deps.now());
        else await switchModuleOff(tx, actor, m, this.deps.now(), b.reason);
      });
      await withoutTenant(this.deps.db, (tx) => tx.query(`INSERT INTO platform_audit (operator_id, actor, action, tenant_id, data) VALUES ($1, $2, $3, $4, $5)`, [op.operatorId, actor, `module.${b.action}`, id, JSON.stringify({ module: m })]));
      return { ok: true };
    } catch (e) { return workflowHttpError(e); }
  }

  @Get('companies/:id/usage')
  async usage(@Req() req: Rq, @Param('id', ParseUUIDPipe) id: string) {
    await requireOperator(this.deps, req, false);
    try { const now = this.deps.now(); return await withTenant(this.deps.db, id, async (tx) => ({ ...(await usageSummary(tx, now)), model_cost_by_module: await modelCostByModule(tx, new Date(now.getTime() - 30 * 86_400_000), new Date(now.getTime() + 1000)) })); } catch (e) { return workflowHttpError(e); }
  }

  @Post('companies/:id/trial/extend')
  @HttpCode(200)
  async extend(@Req() req: Rq, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const op = await requireOperator(this.deps, req, true);
    const b = parse(z.object({ add_days: z.number().int().min(0).max(60).optional(), add_requests: z.number().int().min(0).max(1000).optional(), reason: z.string().max(500) }).strict(), body, messagesOnly);
    try { const r = await withTenant(this.deps.db, id, (tx) => extendTrial(tx, `operator:${op.operatorId}`, { addDays: b.add_days, addRequests: b.add_requests, reason: b.reason, now: this.deps.now() })); return { ends_at: r.endsAt, request_limit: r.requestLimit }; } catch (e) { return workflowHttpError(e); }
  }

  @Post('companies/:id/trial/end')
  @HttpCode(200)
  async end(@Req() req: Rq, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const op = await requireOperator(this.deps, req, true);
    const b = parse(z.object({ reason: z.string().max(500) }).strict(), body, messagesOnly);
    try { await withTenant(this.deps.db, id, (tx) => endTrial(tx, `operator:${op.operatorId}`, b.reason, this.deps.now())); return { ok: true }; } catch (e) { return workflowHttpError(e); }
  }

  @Get('companies/:id/invoices')
  async invoices(@Req() req: Rq, @Param('id', ParseUUIDPipe) id: string) {
    await requireOperator(this.deps, req, false);
    return withTenant(this.deps.db, id, (tx) => listBillingInvoices(tx));
  }

  @Post('companies/:id/invoices/draft')
  @HttpCode(200)
  async draft(@Req() req: Rq, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const op = await requireOperator(this.deps, req, true);
    const b = parse(z.object({ period_start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).strict(), body, messagesOnly);
    try { return await withTenant(this.deps.db, id, (tx) => draftBillingInvoice(tx, `operator:${op.operatorId}`, new Date(`${b.period_start}T00:00:00Z`), this.deps.now())); } catch (e) { return workflowHttpError(e); }
  }

  @Post('companies/:id/invoices/:invoiceId/:to')
  @HttpCode(200)
  async status(@Req() req: Rq, @Param('id', ParseUUIDPipe) id: string, @Param('invoiceId', ParseUUIDPipe) invoiceId: string, @Param('to') to: string, @Body() body: unknown) {
    const op = await requireOperator(this.deps, req, true);
    if (!['issued', 'paid', 'void'].includes(to)) throw new NotFoundException();
    const b = parse(z.object({ reference: z.string().max(100).nullish() }).strict(), body ?? {}, messagesOnly);
    try { await withTenant(this.deps.db, id, (tx) => setBillingInvoiceStatus(tx, `operator:${op.operatorId}`, invoiceId, to as 'issued' | 'paid' | 'void', b.reference ?? null)); return { ok: true }; } catch (e) { return workflowHttpError(e); }
  }
}
