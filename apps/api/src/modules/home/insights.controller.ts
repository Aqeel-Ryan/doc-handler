import { Controller, ForbiddenException, Get, Inject, NotFoundException, Param, Query, Req } from '@nestjs/common';
import { withTenant } from '@marsa/db';
import { dbEntitlements } from '@marsa/kernel';
import type { Deps } from '@marsa/module-consistency';
import { insight, REPORTS, WorkflowError, type ReportKey } from '@marsa/module-workflow';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { Platform } from '../../common/module.guard.ts';
import { mayViewMargin } from '../../common/margin.ts';
import { workflowHttpError } from '../../common/http.ts';
import { Need, recordDenial } from '../../common/permission.guard.ts';
import { workflowActor } from '../../common/workflow-actor.ts';

/** Who may open which report. Margin is stricter still (margin.view, checked in the report itself). */
export async function mayOpenReport(deps: Deps, req: AuthedRequest, key: ReportKey): Promise<boolean> {
  const s = req.session;
  if (!s) return false;
  const admin = ['owner', 'manager'].includes(s.role);
  const sales = s.functions.includes('sales') || ['sales_manager', 'sales_coordinator'].includes(s.role);
  switch (key) {
    case 'jobs': return true;
    case 'quotes': return admin || sales || ['finance', 'viewer'].includes(s.role);
    case 'inbox': return admin || sales || s.functions.includes('operations');
    case 'documents': return true;
    case 'automation': return admin;
    case 'accounts': return admin || s.functions.includes('accounts') || s.role === 'finance';
    case 'margin': return mayViewMargin(deps, req);
  }
}

/** Insights (Phase 8): one report per module, from what the person may already see. See module-workflow/src/phase8/insights.ts for what each figure counts. */
@Platform()
@Controller()
export class InsightsController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  @Need('job.view')
  @Get('insights')
  async index(@Req() req: AuthedRequest) {
    const modules = await withTenant(this.deps.db, req.tenantId, (tx) => dbEntitlements(tx, this.deps.now).all());
    const needs: Partial<Record<ReportKey, string>> = { quotes: 'quotes', inbox: 'inbox', accounts: 'invoices', margin: 'quotes', documents: 'documents' };
    const mine: string[] = [];
    if (modules.includes('insights')) for (const k of REPORTS) if (await mayOpenReport(this.deps, req, k) && (!needs[k] || modules.includes(needs[k]! as never))) mine.push(k);
    return { reports: mine };
  }

  @Need('job.view')
  @Get('insights/:report')
  async report(@Req() req: AuthedRequest, @Param('report') report: string, @Query('month') month?: string, @Query('from') from?: string, @Query('to') to?: string) {
    if (!(REPORTS as readonly string[]).includes(report)) throw new NotFoundException('Not found.');
    const key = report as ReportKey;
    if (!(await mayOpenReport(this.deps, req, key))) { await recordDenial(this.deps, req, 'job.view', { reason: 'insight', report }); throw key === 'margin' ? new NotFoundException('Not found.') : new ForbiddenException('This report is not for your role.'); }
    const day = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
    const mayMargin = await mayViewMargin(this.deps, req);
    if (!(await withTenant(this.deps.db, req.tenantId, (tx) => dbEntitlements(tx, this.deps.now).has('insights')))) throw new NotFoundException('Not found.');
    try {
      return await withTenant(this.deps.db, req.tenantId, async (tx) => insight(tx, key, { actor: workflowActor(req), now: this.deps.now(), mayMargin, modules: await dbEntitlements(tx, this.deps.now).all(), month: month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : undefined, from: day(from), to: day(to) }));
    } catch (e) { if (e instanceof WorkflowError && e.code === 'not_found') throw new NotFoundException('Not found.'); return workflowHttpError(e); }
  }
}
