import { BadRequestException, Body, Controller, Get, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import { activePeople, addParticipant, can, isParticipant, listParticipants, removeParticipant, teamNotOnShipment } from '@marsa/access';
import { withoutViewer, withTenant } from '@marsa/db';
import { actorNames } from '@marsa/kernel';
import type { Deps } from '@marsa/module-consistency';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { Need, requireCan } from '../../common/permission.guard.ts';
import { visibleShipment } from '../../common/visibility.ts';
import { Platform } from '../../common/module.guard.ts';

const AddPerson = z.object({ user_id: z.string().uuid() }).strict();
const BulkAssign = z.object({ shipment_ids: z.array(z.string().uuid()).min(1).max(500), user_id: z.string().uuid() }).strict();

/** Who is on a shipment, and adding or removing people. */
@Platform()
@Controller()
export class PeopleController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  @Need('shipment.view')
  @Get('shipments/:id/people')
  async people(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    await visibleShipment(this.deps, req, id);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const rows = await listParticipants(tx, id);
      const names = await actorNames(tx, rows.map((r) => r.added_by));
      const onIt = await isParticipant(tx, id, req.session?.userId);
      const canAdd = can(req.principal, 'assignment.manage', { action: 'add', isParticipant: onIt });
      const canRemove = can(req.principal, 'assignment.manage', { action: 'remove', isParticipant: onIt });
      return {
        people: rows.map((r) => ({ ...r, added_by_name: names.get(r.added_by)?.name ?? r.added_by })),
        can_add: canAdd, can_remove: canRemove, team: canAdd ? await teamNotOnShipment(tx, id) : [],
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
    const removed = await withoutViewer(() => withTenant(this.deps.db, req.tenantId, (tx) => removeParticipant(tx, id, userId, req.actor)));
    if (!removed) throw new NotFoundException('That person is not on this shipment.');
    return { removed: true };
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
  teamPeople(@Req() req: AuthedRequest) {
    return withTenant(this.deps.db, req.tenantId, activePeople);
  }
}
