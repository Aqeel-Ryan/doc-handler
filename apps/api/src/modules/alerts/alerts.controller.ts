import { Body, Controller, Get, HttpCode, Inject, Post, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import { withTenant } from '@spot/db';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { parse } from '../../common/zod.ts';

const UUID = /^[0-9a-f-]{36}$/i;

/**
 * The bell. A person's own alerts and nobody else's: the company's row-level security keeps the company apart, and every query here ALSO filters on the signed-in
 * person (user_id), because the alerts of a colleague are not theirs to read. An alert holds a reference and a short line (never a document or an address). The link to the
 * RFQ is only the id: if the person can no longer see that RFQ, the RFQ page answers 404 as it always does.
 */
@Controller('alerts')
export class AlertsController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  /** Newest first, 30 at a time; `unread=1` leaves out the ones already read (the Alerts page shows only those, and marks them read as it opens); `before` is the id of the last alert the page showed. */
  @Get()
  async list(@Req() req: AuthedRequest, @Query('before') before?: string, @Query('limit') limit?: string, @Query('unread') unreadOnly?: string) {
    const me = req.session.id;
    const n = Math.min(Math.max(Number.parseInt(String(limit ?? '30'), 10) || 30, 1), 100);
    const cursor = before && UUID.test(before) ? before : null;
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const rows = (await tx.query(
        `SELECT a.id, a.kind, a.rfq_id, a.text, a.created_at, a.read_at FROM alert a
         WHERE a.user_id = $1 AND ($4::boolean IS NOT TRUE OR a.read_at IS NULL) AND ($2::uuid IS NULL OR (a.created_at, a.id) < (SELECT c.created_at, c.id FROM alert c WHERE c.id = $2 AND c.user_id = $1))
         ORDER BY a.created_at DESC, a.id DESC LIMIT $3`, [me, cursor, n + 1, unreadOnly === '1'])).rows;
      const page = rows.slice(0, n);
      const unread = Number((await tx.query(`SELECT count(*)::int AS n FROM alert WHERE user_id = $1 AND read_at IS NULL`, [me])).rows[0].n);
      return {
        items: page.map((r) => ({ id: r.id as string, kind: r.kind as string, rfqId: (r.rfq_id as string | null) ?? null, text: r.text as string, createdAt: r.created_at, read: r.read_at !== null })),
        unread, next: rows.length > n ? (page[page.length - 1]!.id as string) : null,
      };
    });
  }

  /** For the badge: one cheap number. */
  @Get('count')
  async count(@Req() req: AuthedRequest) {
    return withTenant(this.deps.db, req.tenantId, async (tx) => ({ unread: Number((await tx.query(`SELECT count(*)::int AS n FROM alert WHERE user_id = $1 AND read_at IS NULL`, [req.session.id])).rows[0].n) }));
  }

  /** Marks the person's own alerts as read: the ones named, or all of them. Someone else's id changes nothing. */
  @Post('read') @HttpCode(200)
  async read(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = parse(z.object({ ids: z.array(z.string().uuid()).max(200).optional(), all: z.boolean().optional() }), body ?? {});
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = b.all
        ? await tx.query(`UPDATE alert SET read_at = now() WHERE user_id = $1 AND read_at IS NULL`, [req.session.id])
        : await tx.query(`UPDATE alert SET read_at = now() WHERE user_id = $1 AND read_at IS NULL AND id = ANY($2::uuid[])`, [req.session.id, b.ids ?? []]);
      const unread = Number((await tx.query(`SELECT count(*)::int AS n FROM alert WHERE user_id = $1 AND read_at IS NULL`, [req.session.id])).rows[0].n);
      return { marked: r.rowCount ?? 0, unread };
    });
  }
}
