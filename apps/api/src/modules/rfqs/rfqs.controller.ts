import { Controller, Get, Inject, Param, Query, Req } from '@nestjs/common';
import { withTenant } from '@spot/db';
import { rfqVisibleSql, timelineFor } from '@spot/kernel';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { notFound } from '../../common/errors.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The board and one RFQ. Round 1 builds the visibility rule and its 404; the intake fills the board in Round 2. */
@Controller('rfqs')
export class RfqsController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  private async viewer(req: AuthedRequest, tx: Parameters<Parameters<typeof withTenant>[2]>[0]) {
    const v = (await tx.query(`SELECT rfq_visibility FROM company_setting`)).rows[0]?.rfq_visibility ?? 'own_and_unassigned';
    return { userId: req.session.id, role: req.session.role, visibility: v } as const;
  }

  @Get()
  async list(@Req() req: AuthedRequest, @Query('scope') scope?: string, @Query('tab') tab?: string) {
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const viewer = await this.viewer(req, tx);
      const vis = rfqVisibleSql(viewer, 1);
      const me = req.session.id;
      const where = [vis, `r.status IN ('open', 'paused')`];
      if (scope === 'mine') where.push(`r.assignee_id = $1::uuid`);
      else if (scope === 'unassigned') where.push(`r.assignee_id IS NULL`);
      if (tab !== 'all') where.push(`(r.assignee_id IS NULL OR r.assignee_id = $1::uuid)`);
      const items = (await tx.query(
        `SELECT r.id, r.reference, r.stage, r.status, r.assignee_id, r.assigned_how, r.updated_at, c.name AS customer_name, u.display_name AS assignee_name,
                (SELECT string_agg(coalesce(l.origin_locode, '?') || ' > ' || coalesce(l.dest_locode, '?') || ' ' || l.mode, ', ' ORDER BY l.seq) FROM rfq_lane l WHERE l.rfq_id = r.id) AS lane
         FROM rfq r LEFT JOIN customer c ON c.id = r.customer_id AND c.tenant_id = r.tenant_id LEFT JOIN app_user u ON u.id = r.assignee_id AND u.tenant_id = r.tenant_id
         WHERE ${where.join(' AND ')} ORDER BY r.created_at DESC LIMIT 200`, [me])).rows;
      const n = async (extra: string) => Number((await tx.query(`SELECT count(*)::int AS n FROM rfq r WHERE ${vis} AND r.status IN ('open','paused') ${extra}`, [me])).rows[0].n);
      const shaped = items.map((r) => ({ id: r.id, reference: r.reference, customer: r.customer_name, lane: r.lane, status: r.stage, statusTone: r.status === 'paused' ? 'wait' : 'need', assignee: r.assignee_name ?? null, updatedAt: r.updated_at }));
      return {
        items: shaped,
        counts: { mine: await n(`AND r.assignee_id = $1::uuid`), unassigned: await n(`AND r.assignee_id IS NULL`), all: await n(''), todo: await n(`AND (r.assignee_id IS NULL OR r.assignee_id = $1::uuid)`) },
        banners: { unassigned: await n(`AND r.assignee_id IS NULL`), needPerson: 0 },
      };
    });
  }

  @Get(':id')
  async one(@Req() req: AuthedRequest, @Param('id') id: string) {
    if (!UUID.test(id)) throw notFound();
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const viewer = await this.viewer(req, tx);
      const r = (await tx.query(`SELECT r.* FROM rfq r WHERE r.id = $2 AND ${rfqVisibleSql(viewer, 1)}`, [req.session.id, id])).rows[0];
      if (!r) throw notFound();
      const lanes = (await tx.query(`SELECT * FROM rfq_lane WHERE rfq_id = $1 ORDER BY seq`, [id])).rows;
      return { rfq: r, lanes };
    });
  }

  @Get(':id/timeline')
  async timeline(@Req() req: AuthedRequest, @Param('id') id: string) {
    if (!UUID.test(id)) throw notFound();
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const viewer = await this.viewer(req, tx);
      const r = (await tx.query(`SELECT 1 FROM rfq r WHERE r.id = $2 AND ${rfqVisibleSql(viewer, 1)}`, [req.session.id, id])).rows[0];
      if (!r) throw notFound();
      return { events: await timelineFor(tx, id) };
    });
  }
}
