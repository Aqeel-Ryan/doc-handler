import { Body, ConflictException, Controller, Get, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import {
  AuthError, bulkInvite, createInvite, DEPARTMENT_INFO, DEPARTMENTS, createServiceAccount, departmentUsage, listCompanyDepartments, listTeam, MATRIX, PERMISSIONS, revokeInvite, revokeServiceAccount, ROLE_DESCRIPTION, ROLE_LABEL, ROLES,
  rotateServiceToken, SERVICE_GRANTABLE, updateUser, listCoordinatorAssignments, setCoordinatorAssignments, setCoordinatorSeesMargins,
} from '@marsa/access';
import { withTenant, type Tx } from '@marsa/db';
import { dbEntitlements, MODULE_LABEL, ROLE_MODULE, notLicensedLine, unlicensedWork } from '@marsa/kernel';
import { assertWithinLimit, fallBackDeactivatedHandovers, WorkflowError } from '@marsa/module-workflow';
import type { Deps } from '@marsa/module-consistency';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { authHttpError, messagesOnly, parse, workflowHttpError } from '../../common/http.ts';
import { Need } from '../../common/permission.guard.ts';
import { Core } from '../../common/module.guard.ts';

const Invite = z.object({ email: z.string().trim().max(200), role: z.enum(ROLES), department: z.enum(DEPARTMENTS).nullable().optional(), department_id: z.string().uuid().nullable().optional() }).strict();
const Bulk = z.object({
  people: z.array(z.object({ email: z.string().trim().max(200), name: z.string().trim().max(120).nullish(), department: z.string().trim().max(80).nullish() }).strict()).min(1).max(200),
  department_id: z.string().uuid().nullish(),
}).strict();
const UserPatch = z.object({
  role: z.enum(ROLES).optional(),
  department: z.enum(DEPARTMENTS).nullable().optional(),
  department_id: z.string().uuid().nullable().optional(),
  shipment_scope: z.enum(['all', 'assigned']).optional(),
  status: z.enum(['active', 'deactivated']).optional(),
  can_declare: z.boolean().optional(),
  can_release_sanctions: z.boolean().optional(),
}).strict();
const Coordinator = z.object({ sales_manager_ids: z.array(z.string().uuid()).max(50) }).strict();
const CoordinatorMargins = z.object({ allowed: z.boolean() }).strict();
const NewService = z.object({
  name: z.string().trim().regex(/^[a-z0-9][a-z0-9-]{1,40}$/, 'lowercase letters, digits and dashes'),
  permissions: z.array(z.enum(SERVICE_GRANTABLE as [string, ...string[]])).min(1),
}).strict();

/** A role that belongs to a department's module can be given only while the company has that module. */
async function assertRoleLicensed(tx: Tx, role: string | undefined, now: () => Date) {
  const m = role ? ROLE_MODULE[role] : undefined;
  if (m && !(await dbEntitlements(tx, now).has(m))) throw new ConflictException(`${notLicensedLine(m)} The ${MODULE_LABEL[m]} roles can be given once it is on.`);
}

/** Team and roles: Owner only. Every invite, role change, scope change and deactivation is audited. */
@Core()
@Controller('team')
@Need('team.manage')
export class TeamController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  @Get()
  async team(@Req() req: AuthedRequest) {
    const { team, company, usage, licensed } = await withTenant(this.deps.db, req.tenantId, async (tx) => ({ team: await listTeam(tx), company: await listCompanyDepartments(tx), usage: await departmentUsage(tx), licensed: await dbEntitlements(tx, this.deps.now).all() }));
    return {
      ...team,
      // people whose work belongs to a module the company does not have (their logins stay; their screens for it are closed)
      users: team.users.map((u: { role: string; department_functions?: string[] | null }) => ({ ...u, needs_modules: unlicensedWork({ role: u.role, functions: u.department_functions ?? [] }, licensed).map((m) => ({ module: m, label: MODULE_LABEL[m] })) })),
      company_departments: company.map((d) => ({ ...d, people: usage[d.id]?.people ?? 0, invites: usage[d.id]?.invites ?? 0 })),
      departments: DEPARTMENTS.map((d) => ({ department: d, label: DEPARTMENT_INFO[d].label, owns: DEPARTMENT_INFO[d].owns })),
      roles: await Promise.all(ROLES.map(async (r) => ({ role: r, label: ROLE_LABEL[r], description: ROLE_DESCRIPTION[r], module: ROLE_MODULE[r] ?? null, licensed: ROLE_MODULE[r] ? await withTenant(this.deps.db, req.tenantId, (tx) => dbEntitlements(tx, this.deps.now).has(ROLE_MODULE[r]!)) : true }))),
      matrix: PERMISSIONS.filter((p) => p !== 'amounts.view').map((p) => ({ permission: p, grants: MATRIX[p] })),
      service_permissions: SERVICE_GRANTABLE,
    };
  }

  /** Which Sales managers each Sales coordinator works for, and whether coordinators may see margins. */
  @Get('coordinators')
  coordinators(@Req() req: AuthedRequest) { return withTenant(this.deps.db, req.tenantId, (tx) => listCoordinatorAssignments(tx)); }

  @Post('coordinators/margins')
  @HttpCode(200)
  async coordinatorMargins(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = parse(CoordinatorMargins, body, messagesOnly);
    await withTenant(this.deps.db, req.tenantId, (tx) => setCoordinatorSeesMargins(tx, b.allowed, req.actor));
    return { coordinator_sees_margins: b.allowed };
  }

  @Post('coordinators/:id')
  @HttpCode(200)
  async setCoordinator(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(Coordinator, body, messagesOnly);
    try { await withTenant(this.deps.db, req.tenantId, (tx) => setCoordinatorAssignments(tx, id, b.sales_manager_ids, req.actor)); } catch (e) { authHttpError(e); }
    return withTenant(this.deps.db, req.tenantId, (tx) => listCoordinatorAssignments(tx));
  }

  /** Returns a one-time link token for the Owner to copy. Nothing is emailed. */
  @Post('invites')
  async invite(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = parse(Invite, body, messagesOnly);
    try {
      const r = await withTenant(this.deps.db, req.tenantId, async (tx) => { await assertRoleLicensed(tx, b.role, this.deps.now); await assertWithinLimit(tx, 'users'); return createInvite(tx, b.email, b.role, req.actor, this.deps.now(), b.department ?? null, b.department_id ?? null); });
      return { token: r.token, expires_at: r.expiresAt, role: b.role, department: b.department ?? null, department_id: b.department_id ?? null, email: b.email.toLowerCase() };
    } catch (e) {
      if (e instanceof WorkflowError) return workflowHttpError(e);
      if (e instanceof WorkflowError) return workflowHttpError(e);
      authHttpError(e);
    }
  }

  /** Many invites at once; each row is made or refused on its own and the answer lists them all. Nothing is emailed. */
  @Post('invites/bulk')
  @HttpCode(200)
  async inviteMany(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = parse(Bulk, body, messagesOnly);
    try {
      const results = await withTenant(this.deps.db, req.tenantId, (tx) => bulkInvite(tx, b.people, req.actor, { fallbackDepartmentId: b.department_id ?? null, now: this.deps.now() }));
      return { results: results.map((r) => ({ row: r.row, email: r.email, ok: r.ok, department: r.department ?? null, token: r.token ?? null, expires_at: r.expiresAt ?? null, error: r.error ?? null })), made: results.filter((r) => r.ok).length };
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
      after = await withTenant(this.deps.db, req.tenantId, async (tx) => { await assertRoleLicensed(tx, b.role, this.deps.now); return updateUser(tx, id, { ...b, departmentId: b.department_id, canDeclare: b.can_declare, canReleaseSanctions: b.can_release_sanctions }, req.actor); });
    } catch (e) {
      if ((e as { message?: string }).message?.startsWith('last_owner')) {
        throw new ConflictException('The last Owner cannot be removed or changed. Make someone else an Owner first.');
      }
      authHttpError(e);
    }
    if (!after) throw new NotFoundException();
    // Jobs handed to this person by name go back to their department's list now (and the history says so).
    if (b.status === 'deactivated') await withTenant(this.deps.db, req.tenantId, (tx) => fallBackDeactivatedHandovers(tx, { userId: id })).catch(() => 0);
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
