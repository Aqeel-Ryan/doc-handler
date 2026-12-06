import { Controller, Get, Inject, Query, Req } from '@nestjs/common';
import { withTenant } from '@spot/db';
import { can } from '@spot/access';
import { LOST_REASONS } from '@spot/outcome';
import { defaultRange, ownerReports, ReportError } from '@spot/outcome/service';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded, forbidden } from '../../common/errors.ts';
import { reviewAccuracy } from '@spot/kernel';

/**
 * The Owner's reports: per person, over a date range, aggregates only (counts, medians, averages, percentages; no RFQ, no customer, no price of one RFQ, no link).
 * Only the Owner (report.view); the Admin, the Manager and the coordinators are refused (403). It reads the company's own rows (row-level security), not through the RFQ visibility rule.
 */
@Controller('reports')
export class ReportsController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  @Get()
  async get(@Req() req: AuthedRequest, @Query('from') from?: string, @Query('to') to?: string) {
    if (!can(req.session, 'report.view')) throw forbidden('Only the Owner reads the reports.');
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const range = from && to ? { from, to } : { ...(await defaultRange(tx, this.deps.now())), ...(from ? { from } : {}), ...(to ? { to } : {}) };
      try { return { ...(await ownerReports(tx, range)), reasons: LOST_REASONS }; } catch (e) {
        if (e instanceof ReportError) throw new Coded(400, e.code, e.message);
        throw e;
      }
    });
  }

  /**
   * The accuracy of the system's own answers, per kind of review (the review log, round L1): how often a person agreed with it, how often they corrected it, and the 95% upper bound on its error rate.
   * The Owner reads the whole company's; a coordinator reads only their OWN counts (no bound); the Admin and the Manager read nothing (403).
   */
  @Get('accuracy')
  async accuracy(@Req() req: AuthedRequest, @Query('from') from?: string, @Query('to') to?: string) {
    const owner = can(req.session, 'report.view');
    if (!owner && !can(req.session, 'rfq.work')) throw forbidden('Only the Owner reads the reports.');
    const day = /^\d{4}-\d{2}-\d{2}$/;
    if ((from && !day.test(from)) || (to && !day.test(to))) throw new Coded(400, 'invalid', 'Give the dates as YYYY-MM-DD.');
    return withTenant(this.deps.db, req.tenantId, async (tx) => ({
      scope: owner ? 'company' : 'own',
      rows: await reviewAccuracy(tx, { userId: owner ? null : req.session.id, from: from ? new Date(`${from}T00:00:00Z`) : null, to: to ? new Date(`${to}T00:00:00Z`) : null }),
    }));
  }
}
