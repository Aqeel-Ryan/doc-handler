import { Controller, Get, Inject, Query, Req } from '@nestjs/common';
import { withTenant, type Tx } from '@spot/db';
import type { Viewer } from '@spot/kernel';
import { archiveStats, listArchive } from '@spot/outcome/service';
import { LOST_REASONS } from '@spot/outcome';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';

/** Closed RFQs (won, lost, expired, cancelled) and the numbers read from them. The same visibility as the board: the Owner sees all; a coordinator sees what the company setting lets them. */
@Controller('archive')
export class ArchiveController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}
  private async viewer(req: AuthedRequest, tx: Tx): Promise<Viewer> {
    const v = (await tx.query(`SELECT rfq_visibility FROM company_setting`)).rows[0]?.rfq_visibility ?? 'own_and_unassigned';
    return { userId: req.session.id, role: req.session.role, visibility: v };
  }

  @Get()
  list(@Req() req: AuthedRequest, @Query('status') status?: string, @Query('q') q?: string, @Query('from') from?: string, @Query('to') to?: string, @Query('before') before?: string) {
    return withTenant(this.deps.db, req.tenantId, async (tx) => ({ ...(await listArchive(tx, await this.viewer(req, tx), { status, q, from, to, before })), reasons: LOST_REASONS }));
  }

  @Get('stats')
  stats(@Req() req: AuthedRequest, @Query('from') from?: string, @Query('to') to?: string) {
    return withTenant(this.deps.db, req.tenantId, async (tx) => archiveStats(tx, await this.viewer(req, tx), { from, to }));
  }
}
