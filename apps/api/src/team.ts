import { BadRequestException, Body, ConflictException, Controller, Get, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import {
  AuthError, createInvite, MATRIX, newToken, PERMISSIONS, ROLE_DESCRIPTION, ROLE_LABEL, ROLES, rotateServiceToken, SERVICE_GRANTABLE, sha256, signOutEverywhere,
} from '@marsa/access';
import { withTenant } from '@marsa/db';
import { audit } from '@marsa/kernel';
import type { Deps } from '@marsa/module-consistency';
import { DEPS, type AuthedRequest } from './auth.ts';
import { authHttpError } from './auth-controller.ts';
import { Need } from './permissions.ts';

const Invite = z.object({ email: z.string().trim().max(200), role: z.enum(ROLES) }).strict();
const UserPatch = z.object({
  role: z.enum(ROLES).optional(),
  shipment_scope: z.enum(['all', 'assigned']).optional(),
  status: z.enum(['active', 'deactivated']).optional(),
}).strict();
const NewService = z.object({
  name: z.string().trim().regex(/^[a-z0-9][a-z0-9-]{1,40}$/, 'lowercase letters, digits and dashes'),
  permissions: z.array(z.enum(SERVICE_GRANTABLE as [string, ...string[]])).min(1),
}).strict();

function parse<T extends z.ZodTypeAny>(schema: T, body: unknown): z.infer<T> {
  const r = schema.safeParse(body ?? {});
  if (!r.success) throw new BadRequestException(r.error.issues.map((i) => i.message).join('; '));
  return r.data;
}

/** Team and roles: Owner only. Every invite, role change, scope change and deactivation is audited. */
@Controller('team')
@Need('team.manage')
export class TeamController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  @Get()
  async team(@Req() req: AuthedRequest) {
    return withTenant(this.deps.db, req.tenantId, async (tx) => ({
      users: (await tx.query(
        `SELECT u.id, u.email, u.display_name, u.role, u.shipment_scope, u.status, u.email_verified_at, u.created_at,
                (SELECT max(last_seen_at) FROM auth_session s WHERE s.user_id = u.id) AS last_seen_at
         FROM app_user u ORDER BY u.status, u.display_name`)).rows,
      invites: (await tx.query(
        `SELECT id, email, role, created_at, expires_at FROM auth_token
         WHERE tenant_id = app_current_tenant() AND purpose = 'invite' AND used_at IS NULL AND revoked_at IS NULL AND expires_at > now() ORDER BY created_at DESC`)).rows,
      services: (await tx.query(
        `SELECT id, name, permissions, created_at, rotated_at, revoked_at FROM service_account WHERE tenant_id = app_current_tenant() ORDER BY name`)).rows,
      roles: ROLES.map((r) => ({ role: r, label: ROLE_LABEL[r], description: ROLE_DESCRIPTION[r] })),
      matrix: PERMISSIONS.filter((p) => p !== 'amounts.view').map((p) => ({ permission: p, grants: MATRIX[p] })),
      service_permissions: SERVICE_GRANTABLE,
    }));
  }

  /** Returns a one-time link token for the Owner to copy. Nothing is emailed. */
  @Post('invites')
  async invite(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = parse(Invite, body);
    try {
      const r = await withTenant(this.deps.db, req.tenantId, (tx) => createInvite(tx, b.email, b.role, req.actor, this.deps.now()));
      return { token: r.token, expires_at: r.expiresAt, role: b.role, email: b.email.toLowerCase() };
    } catch (e) {
      authHttpError(e);
    }
  }

  @Post('invites/:id/revoke')
  @HttpCode(200)
  async revokeInvite(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = await tx.query(`UPDATE auth_token SET revoked_at = now() WHERE id = $1 AND tenant_id = app_current_tenant() AND used_at IS NULL AND revoked_at IS NULL RETURNING email`, [id]);
      if (!r.rowCount) throw new NotFoundException();
      await audit(tx, { actor: req.actor, action: 'user.invite_revoked', entity: 'user', entityId: null, data: { email: r.rows[0].email } });
      return { ok: true };
    });
  }

  @Patch('users/:id')
  async updateUser(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(UserPatch, body);
    try {
      return await withTenant(this.deps.db, req.tenantId, async (tx) => {
        const before = (await tx.query(`SELECT id, role, shipment_scope, status FROM app_user WHERE id = $1 FOR UPDATE`, [id])).rows[0];
        if (!before) throw new NotFoundException();
        const sets: string[] = [];
        const vals: unknown[] = [id];
        for (const k of ['role', 'shipment_scope', 'status'] as const) {
          if (b[k] !== undefined && b[k] !== before[k]) { vals.push(b[k]); sets.push(`${k} = $${vals.length}`); }
        }
        if (!sets.length) return before;
        const after = (await tx.query(`UPDATE app_user SET ${sets.join(', ')} WHERE id = $1 RETURNING id, role, shipment_scope, status`, vals)).rows[0];
        if (b.role && b.role !== before.role) await audit(tx, { actor: req.actor, action: 'user.role_changed', entity: 'user', entityId: id, data: { from: before.role, to: b.role } });
        if (b.shipment_scope && b.shipment_scope !== before.shipment_scope) await audit(tx, { actor: req.actor, action: 'user.scope_changed', entity: 'user', entityId: id, data: { from: before.shipment_scope, to: b.shipment_scope } });
        if (b.status && b.status !== before.status) {
          await audit(tx, { actor: req.actor, action: b.status === 'deactivated' ? 'user.deactivated' : 'user.reactivated', entity: 'user', entityId: id });
          if (b.status === 'deactivated') await signOutEverywhere(tx, id);
        }
        return after;
      });
    } catch (e) {
      if ((e as { message?: string }).message?.startsWith('last_owner')) {
        throw new ConflictException('The last Owner cannot be removed or changed. Make someone else an Owner first.');
      }
      authHttpError(e);
    }
  }

  @Post('service-accounts')
  async createService(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = parse(NewService, body);
    const token = newToken();
    try {
      return await withTenant(this.deps.db, req.tenantId, async (tx) => {
        const id = (await tx.query(
          `INSERT INTO service_account (tenant_id, name, token_hash, permissions, created_by) VALUES (app_current_tenant(), $1, $2, $3, $4) RETURNING id`,
          [b.name, sha256(token), b.permissions, req.actor])).rows[0].id;
        await audit(tx, { actor: req.actor, action: 'service.created', entity: 'service_account', entityId: id, data: { name: b.name, permissions: b.permissions } });
        return { id, name: b.name, token };
      });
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
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      const r = await tx.query(`UPDATE service_account SET revoked_at = now() WHERE id = $1 AND tenant_id = app_current_tenant() AND revoked_at IS NULL RETURNING name`, [id]);
      if (!r.rowCount) throw new NotFoundException();
      await audit(tx, { actor: req.actor, action: 'service.revoked', entity: 'service_account', entityId: id, data: { name: r.rows[0].name } });
      return { ok: true };
    });
  }
}
