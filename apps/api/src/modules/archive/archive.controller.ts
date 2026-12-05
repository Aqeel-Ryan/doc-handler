import { Controller, Get, Inject, Query, Req } from '@nestjs/common';
import { withTenant } from '@spot/db';
import { can } from '@spot/access';
import { archiveStats, listArchive } from '@spot/outcome/service';
import { LOST_REASONS } from '@spot/outcome';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { forbidden } from '../../common/errors.ts';
import { viewerOf } from '../quotation/rfq-access.ts';

/** Closed RFQs (won, lost, expired, cancelled) and the numbers read from them. The same visibility as the board (rfqVisibleSql): a coordinator sees their own, a Manager (read only) their coordinators'. The Owner and the Admin have no archive: the Owner reads aggregate reports. */
@Controller('archive')
export class ArchiveController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}
  private viewer(req: AuthedRequest) { if (!can(req.session, 'rfq.view') && !can(req.session, 'rfq.view_managed')) throw forbidden('You do not see RFQs.'); return viewerOf(req); }

  @Get()
  list(@Req() req: AuthedRequest, @Query('status') status?: string, @Query('q') q?: string, @Query('from') from?: string, @Query('to') to?: string, @Query('before') before?: string) {
    return withTenant(this.deps.db, req.tenantId, async (tx) => ({ ...(await listArchive(tx, this.viewer(req), { status, q, from, to, before })), reasons: LOST_REASONS }));
  }

  @Get('stats')
  stats(@Req() req: AuthedRequest, @Query('from') from?: string, @Query('to') to?: string) {
    return withTenant(this.deps.db, req.tenantId, async (tx) => archiveStats(tx, this.viewer(req), { from, to }));
  }
}
