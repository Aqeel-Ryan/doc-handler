import { Controller, Get, Inject, Query, Req } from '@nestjs/common';
import { withTenant } from '@spot/db';
import { can } from '@spot/access';
import { LOST_REASONS } from '@spot/outcome';
import { defaultRange, ownerReports, ReportError } from '@spot/outcome/service';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded, forbidden } from '../../common/errors.ts';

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
}
