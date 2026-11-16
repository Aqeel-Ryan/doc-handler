import { Body, ConflictException, Controller, Get, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import {
  AuthError, createInvite, DEPARTMENT_INFO, DEPARTMENTS, createServiceAccount, listTeam, MATRIX, PERMISSIONS, revokeInvite, revokeServiceAccount, ROLE_DESCRIPTION, ROLE_LABEL, ROLES,
  rotateServiceToken, SERVICE_GRANTABLE, updateUser,
} from '@marsa/access';
import { withTenant } from '@marsa/db';
import type { Deps } from '@marsa/module-consistency';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { authHttpError, messagesOnly, parse } from '../../common/http.ts';
import { Need } from '../../common/permission.guard.ts';

const Invite = z.object({ email: z.string().trim().max(200), role: z.enum(ROLES), department: z.enum(DEPARTMENTS).nullable().optional() }).strict();
const UserPatch = z.object({
  role: z.enum(ROLES).optional(),
  department: z.enum(DEPARTMENTS).nullable().optional(),
  shipment_scope: z.enum(['all', 'assigned']).optional(),
  status: z.enum(['active', 'deactivated']).optional(),
}).strict();
const NewService = z.object({
  name: z.string().trim().regex(/^[a-z0-9][a-z0-9-]{1,40}$/, 'lowercase letters, digits and dashes'),
  permissions: z.array(z.enum(SERVICE_GRANTABLE as [string, ...string[]])).min(1),
}).strict();

/** Team and roles: Owner only. Every invite, role change, scope change and deactivation is audited. */
@Controller('team')
@Need('team.manage')
export class TeamController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  @Get()
  async team(@Req() req: AuthedRequest) {
    return {
      ...(await withTenant(this.deps.db, req.tenantId, listTeam)),
      departments: DEPARTMENTS.map((d) => ({ department: d, label: DEPARTMENT_INFO[d].label, owns: DEPARTMENT_INFO[d].owns })),
      roles: ROLES.map((r) => ({ role: r, label: ROLE_LABEL[r], description: ROLE_DESCRIPTION[r] })),
      matrix: PERMISSIONS.filter((p) => p !== 'amounts.view').map((p) => ({ permission: p, grants: MATRIX[p] })),
      service_permissions: SERVICE_GRANTABLE,
    };
  }

  /** Returns a one-time link token for the Owner to copy. Nothing is emailed. */
  @Post('invites')
  async invite(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = parse(Invite, body, messagesOnly);
    try {
      const r = await withTenant(this.deps.db, req.tenantId, (tx) => createInvite(tx, b.email, b.role, req.actor, this.deps.now(), b.department ?? null));
      return { token: r.token, expires_at: r.expiresAt, role: b.role, department: b.department ?? null, email: b.email.toLowerCase() };
    } catch (e) {
      authHttpError(e);
    }
  }

  @Post('invites/:id/revoke')
  @HttpCode(200)
  async revokeInvite(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    if (!(await withTenant(this.deps.db, req.tenantId, (tx) => revokeInvite(tx, id, req.actor)))) throw new NotFoundException();
    return { ok: true };
  }

  @Patch('users/:id')
  async updateUser(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(UserPatch, body, messagesOnly);
    let after;
    try {
      after = await withTenant(this.deps.db, req.tenantId, (tx) => updateUser(tx, id, b, req.actor));
    } catch (e) {
      if ((e as { message?: string }).message?.startsWith('last_owner')) {
        throw new ConflictException('The last Owner cannot be removed or changed. Make someone else an Owner first.');
      }
      authHttpError(e);
    }
    if (!after) throw new NotFoundException();
    return after;
  }

  @Post('service-accounts')
  async createService(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = parse(NewService, body, messagesOnly);
    try {
      return await withTenant(this.deps.db, req.tenantId, (tx) => createServiceAccount(tx, b.name, b.permissions, req.actor));
    } catch (e) {
      if ((e as { code?: string }).code === '23505') throw new ConflictException('A service login with that name already exists.');
      throw e;
    }
  }

  /** New secret, shown once. The old one stops working at once. */
  @Post('service-accounts/:id/rotate')
  @HttpCode(200)
  async rotate(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    try {
      return { token: await withTenant(this.deps.db, req.tenantId, (tx) => rotateServiceToken(tx, id, req.actor)) };
    } catch (e) {
      if (e instanceof AuthError) throw new NotFoundException(e.message);
      throw e;
    }
  }

  @Post('service-accounts/:id/revoke')
  @HttpCode(200)
  async revokeService(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    if (!(await withTenant(this.deps.db, req.tenantId, (tx) => revokeServiceAccount(tx, id, req.actor)))) throw new NotFoundException();
    return { ok: true };
  }
}
