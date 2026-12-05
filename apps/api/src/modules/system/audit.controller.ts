import { Controller, Get, Inject, Param, Post, Query, Req } from '@nestjs/common';
import { withTenant } from '@spot/db';
import { can } from '@spot/access';
import { auditEntries } from '@spot/kernel';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { forbidden, notFound } from '../../common/errors.ts';

@Controller()
export class AuditController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  @Get('audit')
  async audit(@Req() req: AuthedRequest, @Query('before') before?: string) {
    // the Admin reads the security and setup events, the Owner the business events; neither reads the other's (packages/kernel/src/audit-area.ts)
    const area = can(req.session, 'audit.security') ? 'security' : can(req.session, 'audit.business') ? 'business' : null;
    if (!area) throw forbidden('You cannot read the audit log.');
    const b = before && /^\d+$/.test(before) ? before : null;
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const rows = await auditEntries(tx, b, area);
      const entries = rows.map((r) => ({ ...r, actor: r.actor_name ?? r.actor, summary: `${r.action}${r.entity_id ? '' : ''} (${r.entity})` }));
      return { entries, items: entries, next: rows.length === 200 ? String(rows[rows.length - 1]!.id) : null };
    });
  }

  @Get('alerts')
  async alerts(@Req() req: AuthedRequest) {
    return withTenant(this.deps.db, req.tenantId, async (tx) => ({
      alerts: (await tx.query(`SELECT id, kind, rfq_id, text, created_at, read_at FROM alert WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100`, [req.session.id])).rows,
    }));
  }

  @Post('alerts/:id/read')
  async read(@Req() req: AuthedRequest, @Param('id') id: string) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound();
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = await tx.query(`UPDATE alert SET read_at = now() WHERE id = $1 AND user_id = $2 AND read_at IS NULL RETURNING id`, [id, req.session.id]);
      if (!r.rowCount) throw notFound();
      return { ok: true };
    });
  }
}
