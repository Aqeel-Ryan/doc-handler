import { BadRequestException, Body, Controller, Get, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Query, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { addParticipant, can } from '@marsa/access';
import { withoutViewer, withTenant } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { queries, type Deps } from '@marsa/module-consistency';
import { DEPS, type AuthedRequest } from './auth.ts';
import { Need, requireCan } from './permissions.ts';
import { actorNames, isParticipant, visibleShipment } from './visibility.ts';

const AddPerson = z.object({ user_id: z.string().uuid() }).strict();
const BulkAssign = z.object({ shipment_ids: z.array(z.string().uuid()).min(1).max(500), user_id: z.string().uuid() }).strict();

@Controller()
export class PeopleController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  @Need('shipment.view')
  @Get('shipments/:id/people')
  async people(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    await visibleShipment(this.deps, req, id);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const rows = (await tx.query(
        `SELECT p.user_id, u.display_name, u.email, u.role, p.source, p.added_by, p.added_at, p.evidence
         FROM shipment_participant p JOIN app_user u ON u.id = p.user_id
         WHERE p.shipment_id = $1 AND p.removed_at IS NULL ORDER BY p.added_at`, [id])).rows;
      const names = await actorNames(tx, rows.map((r) => r.added_by));
      const onIt = await isParticipant(tx, id, req.session?.userId);
      const canAdd = can(req.principal, 'assignment.manage', { action: 'add', isParticipant: onIt });
      const canRemove = can(req.principal, 'assignment.manage', { action: 'remove', isParticipant: onIt });
      const team = canAdd ? (await tx.query(
        `SELECT id, display_name, email, role FROM app_user WHERE status = 'active'
           AND id NOT IN (SELECT user_id FROM shipment_participant WHERE shipment_id = $1 AND removed_at IS NULL) ORDER BY display_name`, [id])).rows : [];
      return {
        people: rows.map((r) => ({ ...r, added_by_name: names.get(r.added_by)?.name ?? r.added_by })),
        can_add: canAdd, can_remove: canRemove, team,
        can_invite: can(req.principal, 'team.manage'),
      };
    });
  }

  @Need('assignment.manage')
  @Post('shipments/:id/people')
  @HttpCode(200)
  async add(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = AddPerson.safeParse(body ?? {});
    if (!b.success) throw new BadRequestException('Choose a person.');
    await visibleShipment(this.deps, req, id);
    const onIt = await withTenant(this.deps.db, req.tenantId, (tx) => isParticipant(tx, id, req.session?.userId));
    await requireCan(this.deps, req, 'assignment.manage', { action: 'add', isParticipant: onIt });
    const r = await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => addParticipant(tx, { shipmentId: id, userId: b.data.user_id, source: 'manual', actor: req.actor })));
    if (r.reason === 'not_on_team') throw new BadRequestException('That person is not on the team. Invite them first.');
    return r;
  }

  @Need('assignment.manage')
  @Post('shipments/:id/people/:userId/remove')
  @HttpCode(200)
  async remove(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Param('userId', ParseUUIDPipe) userId: string) {
    await visibleShipment(this.deps, req, id);
    await requireCan(this.deps, req, 'assignment.manage', { action: 'remove' });
    return withoutViewer(() => withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = await tx.query(
        `UPDATE shipment_participant SET removed_at = now(), removed_by = $3 WHERE shipment_id = $1 AND user_id = $2 AND removed_at IS NULL RETURNING source`,
        [id, userId, req.actor]);
      if (!r.rowCount) throw new NotFoundException('That person is not on this shipment.');
      await audit(tx, { actor: req.actor, action: 'shipment.participant_removed', entity: 'shipment', entityId: id, data: { user_id: userId, source: r.rows[0].source } });
      return { removed: true };
    }));
  }

  /** Owner only: put one person on many shipments at once (All shipments → "Assign to…"). */
  @Need('team.manage')
  @Post('shipments/assign')
  @HttpCode(200)
  async bulkAssign(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = BulkAssign.safeParse(body ?? {});
    if (!b.success) throw new BadRequestException('Choose shipments and a person.');
    for (const id of b.data.shipment_ids) await visibleShipment(this.deps, req, id);
    return withoutViewer(() => withTenant(this.deps.db, req.tenantId, async (tx) => {
      let added = 0;
      for (const id of b.data.shipment_ids) {
        const r = await addParticipant(tx, { shipmentId: id, userId: b.data.user_id, source: 'manual', actor: req.actor });
        if (r.reason === 'not_on_team') throw new BadRequestException('That person is not on the team. Invite them first.');
        if (r.added) added++;
      }
      return { added };
    }));
  }

  @Need('shipment.view')
  @Get('team/people')
  async teamPeople(@Req() req: AuthedRequest) {
    return withTenant(this.deps.db, req.tenantId, async (tx) => (await tx.query(
      `SELECT id, display_name, email, role FROM app_user WHERE status = 'active' ORDER BY display_name`)).rows);
  }

  /**
   * Audit log. People who see every shipment see every entry. Anyone else sees only entries about
   * shipments they can see (and their documents and problems).
   */
  @Need('audit.view')
  @Get('audit')
  async auditLog(@Req() req: AuthedRequest, @Query('before') before?: string) {
    const scoped = req.session?.scope === 'assigned';
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const rows = (await tx.query(
        `SELECT a.id, a.at, a.actor, a.action, a.entity, a.entity_id, a.data FROM audit_entry a
         WHERE ($1::bigint IS NULL OR a.id < $1)
           AND (NOT $2 OR (a.entity = 'shipment' AND a.entity_id IN (SELECT id::text FROM shipment))
                       OR (a.entity = 'document' AND a.entity_id IN (SELECT id::text FROM document))
                       OR (a.entity = 'finding' AND a.entity_id IN (SELECT id::text FROM finding)))
         ORDER BY a.id DESC LIMIT 200`, [before && /^\d+$/.test(before) ? before : null, scoped])).rows;
      const names = await actorNames(tx, rows.map((r) => r.actor));
      return rows.map((r) => ({ ...r, actor_name: names.get(r.actor)?.name, actor_unverified: names.get(r.actor)?.unverified }));
    });
  }

  /** CSV of the shipments the person can see (same list as All shipments). */
  @Need('data.export')
  @Get('export/shipments.csv')
  async exportCsv(@Req() req: AuthedRequest, @Res() res: Response) {
    const rows = await queries.listShipments(this.deps.db, req.tenantId, { archived: false });
    const cell = (v: unknown) => {
      const s = v == null ? '' : v instanceof Date ? v.toISOString() : String(v);
      // Quote everything; neutralise spreadsheet formulas.
      return `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
    };
    const cols = ['reference', 'booking_no', 'bl_no', 'direction', 'mode', 'origin_country', 'destination_country', 'party', 'documents', 'open_findings', 'next_deadline', 'created_at'];
    const csv = [cols.join(','), ...rows.map((r: Record<string, unknown>) => cols.map((c) => cell(r[c])).join(','))].join('\r\n');
    await withTenant(this.deps.db, req.tenantId, (tx) => audit(tx, { actor: req.actor, action: 'data.exported', entity: 'export', entityId: 'shipments.csv', data: { rows: rows.length } }));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="shipments.csv"');
    res.setHeader('Cache-Control', 'no-store');
    res.end(csv);
  }
}
