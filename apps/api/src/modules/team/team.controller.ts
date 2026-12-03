import { Body, Controller, Delete, Get, Inject, Param, Patch, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import { withTenant } from '@spot/db';
import { can, createInvite, listTeam, revokeInvite, updateUser } from '@spot/access';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { authHttp } from '../../common/auth-errors.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { forbidden, notFound } from '../../common/errors.ts';
import { parse } from '../../common/zod.ts';

const UUID = /^[0-9a-f-]{36}$/i;

@Controller('team')
export class TeamController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  /** Everyone signed in may read the list (needed to pass an RFQ on); only the Owner changes it. */
  @Get()
  async list(@Req() req: AuthedRequest) {
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const t = await listTeam(tx);
      const activeOwners = t.users.filter((u) => u.role === 'owner' && u.status === 'active').length;
      // setup suggests a second Owner (the way back in if one is locked out) but never requires one
      return req.session.role === 'owner' ? { ...t, activeOwners, suggestSecondOwner: activeOwners < 2 } : { users: t.users.filter((u) => u.status === 'active'), invites: [] };
    });
  }

  @Post('invites')
  async invite(@Req() req: AuthedRequest, @Body() body: unknown) {
    if (!can(req.session, 'team.manage')) throw forbidden('Only the Owner can invite people.');
    const b = parse(z.object({ email: z.string().trim().toLowerCase().email(), role: z.enum(['owner', 'coordinator']) }), body);
    try { return await withTenant(this.deps.db, req.tenantId, (tx) => createInvite(tx, b.email, b.role, req.actor, this.deps.now())); } catch (e) { return authHttp(e); }
  }

  @Delete('invites/:id')
  async revoke(@Req() req: AuthedRequest, @Param('id') id: string) {
    if (!can(req.session, 'team.manage')) throw forbidden('Only the Owner can change invites.');
    if (!UUID.test(id)) throw notFound();
    const ok = await withTenant(this.deps.db, req.tenantId, (tx) => revokeInvite(tx, id, req.actor));
    if (!ok) throw notFound();
    return { ok: true };
  }

  @Patch('users/:id')
  async patch(@Req() req: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    if (!can(req.session, 'team.manage')) throw forbidden('Only the Owner can change people.');
    if (!UUID.test(id)) throw notFound();
    const b = parse(z.object({ role: z.enum(['owner', 'coordinator']).optional(), handle: z.string().trim().toLowerCase().nullable().optional(), status: z.enum(['active', 'deactivated']).optional(), sanctionsReviewer: z.boolean().optional() }).strict(), body);
    try {
      const r = await withTenant(this.deps.db, req.tenantId, (tx) => updateUser(tx, id, b, req.actor));
      if (!r) throw notFound();
      return { ok: true };
    } catch (e) { return authHttp(e); }
  }
}
