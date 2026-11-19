import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Query, Req, UnauthorizedException } from '@nestjs/common';
import { z } from 'zod';
import { canRestoreDeleted, rolesToNotify, type Role } from '@marsa/access';
import { withoutViewer, withTenant, type Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { DELETED_RETENTION_DAYS, type Deps } from '@marsa/module-consistency';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { Need } from '../../common/permission.guard.ts';
import { visibleShipment } from '../../common/visibility.ts';
import { Platform } from '../../common/module.guard.ts';

/**
 * Deleting a shipment (U8). Any signed-in person may delete a shipment they can see (anything else is 404),
 * with a written reason (10+ characters) and the shipment's reference typed to confirm. The shipment goes to
 * "Recently deleted" for 30 days (hidden everywhere; archived_at is set too), then the existing purge removes it
 * (summary record and audit trail kept, files shared with another shipment kept). Deleting overrides the retention period.
 * Seniors are alerted in the app (user_alert): see rolesToNotify. The person who deleted it and anyone senior can restore.
 * Everything is audited: who, when, reason, reference, document count and file hashes.
 */

const DeleteBody = z.object({ reason: z.string().trim().min(10, 'Write a reason of at least 10 characters.').max(1000), reference: z.string().max(64) }).strict();
const parse = <T extends z.ZodTypeAny>(s: T, b: unknown): z.infer<T> => {
  const r = s.safeParse(b ?? {});
  if (!r.success) throw new BadRequestException(r.error.issues.map((i) => i.message).join('; '));
  return r.data;
};

const filesOf = async (tx: Tx, shipmentId: string) => (await tx.query(
  `SELECT count(DISTINCT d.id)::int AS documents, COALESCE(array_agg(v.content_sha256) FILTER (WHERE v.id IS NOT NULL), '{}') AS hashes
   FROM document d LEFT JOIN document_version v ON v.document_id = d.id WHERE d.shipment_id = $1`, [shipmentId])).rows[0] as { documents: number; hashes: string[] };

@Platform()
@Controller()
export class LifecycleController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  private person(req: AuthedRequest) {
    if (!req.session) throw new UnauthorizedException(); // services never delete or restore
    return req.session;
  }

  @Need('shipment.delete')
  @Post('shipments/:id/delete')
  @HttpCode(200)
  async remove(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const me = this.person(req);
    const b = parse(DeleteBody, body);
    const seen = await visibleShipment(this.deps, req, id); // not visible (or already deleted): 404
    if (b.reference.trim() !== seen.reference) throw new BadRequestException('Type the shipment reference exactly to confirm.');
    return withoutViewer(() => withTenant(this.deps.db, req.tenantId, async (tx) => {
      const s = (await tx.query(`SELECT id, reference, archived_at FROM shipment WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [id])).rows[0];
      if (!s) throw new NotFoundException('Not found.');
      const files = await filesOf(tx, id);
      await tx.query(
        `UPDATE shipment SET deleted_at = now(), deleted_by = $2, deleted_by_user = $3, deleted_by_role = $4, deletion_reason = $5,
           deleted_was_archived = (archived_at IS NOT NULL), archived_at = COALESCE(archived_at, now()), archived_by = COALESCE(archived_by, $2)
         WHERE id = $1`, [id, req.actor, me.userId, me.role, b.reason]);
      await audit(tx, {
        actor: req.actor, action: 'shipment.deleted', entity: 'shipment', entityId: id,
        data: { reference: s.reference, reason: b.reason, by_role: me.role, documents: files.documents, file_hashes: files.hashes, recoverable_days: DELETED_RETENTION_DAYS },
      });
      const roles = rolesToNotify(me.role as Role);
      const seniors = (await tx.query(
        `SELECT id FROM app_user WHERE status = 'active' AND role = ANY($1) AND id <> $2`, [roles, me.userId])).rows as Array<{ id: string }>;
      for (const u of seniors) {
        await tx.query(
          `INSERT INTO user_alert (tenant_id, user_id, kind, shipment_id, data) VALUES (app_current_tenant(), $1, 'shipment_deleted', $2, $3)`,
          [u.id, id, JSON.stringify({ reference: s.reference, by_name: me.displayName, by_user_id: me.userId, by_role: me.role, reason: b.reason, deleted_at: new Date().toISOString() })]);
      }
      await audit(tx, { actor: req.actor, action: 'shipment.deletion_alerted', entity: 'shipment', entityId: id, data: { reference: s.reference, notified_users: seniors.map((u) => u.id), roles } });
      return { reference: s.reference, recoverable_days: DELETED_RETENTION_DAYS, notified: seniors.length };
    }));
  }

  /** Recently deleted: Owners and Managers see all of it; everyone else only what they deleted. */
  @Need('shipment.view')
  @Get('shipments-deleted')
  async deleted(@Req() req: AuthedRequest) {
    const me = this.person(req);
    const all = me.role === 'owner' || me.role === 'manager';
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const rows = (await tx.query(
        `SELECT s.id, s.reference, s.deleted_at, s.deleted_by_user, s.deleted_by_role, s.deletion_reason, u.display_name AS deleted_by_name,
                (SELECT count(*)::int FROM document d WHERE d.shipment_id = s.id) AS documents
         FROM shipment s LEFT JOIN app_user u ON u.id = s.deleted_by_user
         WHERE s.deleted_at IS NOT NULL AND ($1 OR s.deleted_by_user = $2) ORDER BY s.deleted_at DESC`, [all, me.userId])).rows;
      return rows.map((r) => ({
        id: r.id, reference: r.reference, deleted_at: r.deleted_at, deleted_by_name: r.deleted_by_name ?? 'Someone on your team', reason: r.deletion_reason, documents: r.documents,
        removed_on: new Date(new Date(r.deleted_at).getTime() + DELETED_RETENTION_DAYS * 86_400_000),
        can_restore: canRestoreDeleted({ userId: me.userId, role: me.role }, { byUserId: r.deleted_by_user, byRole: r.deleted_by_role }),
      }));
    });
  }

  @Need('shipment.view')
  @Post('shipments/:id/restore-deleted')
  @HttpCode(200)
  async restore(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const me = this.person(req);
    // Looked up under the person's own view: a shipment outside it is 404.
    const seen = await withTenant(this.deps.db, req.tenantId, async (tx) => (await tx.query(
      `SELECT id, reference, deleted_by_user, deleted_by_role FROM shipment WHERE id = $1 AND deleted_at IS NOT NULL`, [id])).rows[0]);
    if (!seen) throw new NotFoundException('Not found.');
    if (!canRestoreDeleted({ userId: me.userId, role: me.role }, { byUserId: seen.deleted_by_user, byRole: seen.deleted_by_role })) {
      throw new ForbiddenException('Only the person who deleted it, or someone senior to them, can restore it.');
    }
    return withoutViewer(() => withTenant(this.deps.db, req.tenantId, async (tx) => {
      const s = (await tx.query(`SELECT * FROM shipment WHERE id = $1 AND deleted_at IS NOT NULL FOR UPDATE`, [id])).rows[0];
      if (!s) throw new NotFoundException('Not found.');
      await tx.query(
        `UPDATE shipment SET deleted_at = NULL, deleted_by = NULL, deleted_by_user = NULL, deleted_by_role = NULL, deletion_reason = NULL,
           archived_at = CASE WHEN deleted_was_archived THEN archived_at END, archived_by = CASE WHEN deleted_was_archived THEN archived_by END, deleted_was_archived = NULL
         WHERE id = $1`, [id]);
      await tx.query(`UPDATE user_alert SET read_at = now() WHERE shipment_id = $1 AND kind = 'shipment_deleted' AND read_at IS NULL`, [id]);
      const files = await filesOf(tx, id);
      await audit(tx, {
        actor: req.actor, action: 'shipment.restored_after_delete', entity: 'shipment', entityId: id,
        data: { reference: s.reference, deleted_at: s.deleted_at, deleted_by: s.deleted_by, reason: s.deletion_reason, documents: files.documents, file_hashes: files.hashes },
      });
      return { id, reference: s.reference, archived: !!s.deleted_was_archived };
    }));
  }

  /** The signed-in person's alerts, newest first. `filter=unread` (default) or `all`. Read state is per person, on the server. */
  @Need('shipment.view')
  @Get('alerts')
  async alerts(@Req() req: AuthedRequest, @Query('filter') filter?: string) {
    const me = this.person(req);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const rows = (await tx.query(
        `SELECT n.id, n.kind, n.shipment_id, n.job_id, n.data, n.created_at, n.read_at,
                s.deleted_at IS NOT NULL AS still_deleted, s.deleted_by_user, s.deleted_by_role
         FROM user_alert n LEFT JOIN shipment s ON s.id = n.shipment_id
         WHERE n.user_id = $1 AND ($2 OR n.read_at IS NULL) ORDER BY n.created_at DESC LIMIT 500`, [me.userId, filter === 'all'])).rows;
      return rows.map((r) => ({
        id: r.id, kind: r.kind, shipment_id: r.shipment_id, job_id: r.job_id, data: r.data, created_at: r.created_at, read_at: r.read_at,
        can_restore: !!r.still_deleted && canRestoreDeleted({ userId: me.userId, role: me.role }, { byUserId: r.deleted_by_user, byRole: r.deleted_by_role }),
      }));
    });
  }

  @Need('shipment.view')
  @Get('alerts/count')
  async alertCount(@Req() req: AuthedRequest) {
    const me = this.person(req);
    return withTenant(this.deps.db, req.tenantId, async (tx) => ({
      unread: (await tx.query(`SELECT count(*)::int AS n FROM user_alert WHERE user_id = $1 AND read_at IS NULL`, [me.userId])).rows[0].n as number,
    }));
  }

  @Need('shipment.view')
  @Post('alerts/read-all')
  @HttpCode(200)
  async readAll(@Req() req: AuthedRequest) {
    const me = this.person(req);
    const r = await withTenant(this.deps.db, req.tenantId, (tx) => tx.query(`UPDATE user_alert SET read_at = now() WHERE user_id = $1 AND read_at IS NULL`, [me.userId]));
    return { marked: r.rowCount };
  }

  @Need('shipment.view')
  @Post('alerts/:id/read')
  @HttpCode(200)
  async markRead(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const me = this.person(req);
    const r = await withTenant(this.deps.db, req.tenantId, (tx) => tx.query(
      `UPDATE user_alert SET read_at = COALESCE(read_at, now()) WHERE id = $1 AND user_id = $2`, [id, me.userId]));
    if (!r.rowCount) throw new NotFoundException('Not found.');
    return { ok: true };
  }
}
