import { CanActivate, ExecutionContext, ForbiddenException, Inject, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { can, CAPABILITY_FOR, FILE_WORK_PERMISSIONS, MATRIX, mayDoFileWork, type Permission, type Principal, type Resource } from '@marsa/access';
import { withTenant } from '@marsa/db';
import { audit } from '@marsa/kernel';
import type { Deps } from '@marsa/module-consistency';
import { DEPS, type AuthedRequest } from './auth.guard.ts';

/**
 * Every route declares what it needs: @Need('perm'), @Need(['a', 'b']) (any of them), @AnyUser() (any
 * signed-in person or service) or @Public() (the auth guard's own list). A route with none is refused:
 * apps/api/test/routes.unit.test.ts fails if one is added without a declaration.
 *
 * Conditional grants (Sales manager sends customer messages on their own shipments; adds people to
 * their own shipments) pass the guard and are decided in the handler with requireCan(), which knows
 * the shipment and the recipient. Every refusal is written to the audit log.
 */
export const NEED_KEY = 'marsa:need';
export const Need = (perm: Permission | Permission[]) => SetMetadata(NEED_KEY, Array.isArray(perm) ? perm : [perm]);
export const AnyUser = () => SetMetadata(NEED_KEY, 'any');
export const Public = () => SetMetadata(NEED_KEY, 'public');

/** Could this principal hold the permission in some situation? (The handler checks the situation.) */
export function mayEver(p: Principal, perm: Permission): boolean {
  if (p.kind === 'service') return can(p, perm);
  if (CAPABILITY_FOR[perm] && p.capabilities?.includes(CAPABILITY_FOR[perm]!)) return true;
  return (MATRIX[perm]?.[p.role] ?? 'no') !== 'no';
}

export async function recordDenial(deps: Deps, req: AuthedRequest, perm: string, detail: Record<string, unknown> = {}) {
  await withTenant(deps.db, req.tenantId, (tx) => audit(tx, {
    actor: req.actor, action: 'permission.denied', entity: 'permission', entityId: perm,
    data: { method: req.method, path: req.path, ...detail },
  })).catch(() => { /* never let auditing a refusal turn it into a 500 */ });
}

/** For conditional grants: decides with the resource, audits and throws 403 when refused. */
export async function requireCan(deps: Deps, req: AuthedRequest, perm: Permission, r: Resource = {}): Promise<void> {
  if (can(req.principal, perm, r)) return;
  await recordDenial(deps, req, perm, { resource: r });
  throw new ForbiddenException('Your role does not allow this.');
}

/** The check the guard makes for a route that names this permission (also used where a person acts through a chat button instead of a web request). */
export const mayUse = (principal: Parameters<typeof mayEver>[0], perm: Permission) => mayEver(principal, perm) && (mayDoFileWork(principal) || !FILE_WORK_PERMISSIONS.includes(perm));

@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(@Inject(Reflector) private readonly reflector: Reflector, @Inject(DEPS) private readonly deps: Deps) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const need = this.reflector.getAllAndOverride<Permission[] | 'any' | 'public' | undefined>(NEED_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (need === 'public') return true;
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    if (!req.principal) return true; // public auth routes (the auth guard let them through)
    if (need === 'any') return true;
    if (!need?.length) {
      await recordDenial(this.deps, req, 'undeclared');
      throw new ForbiddenException('This action is not available.');
    }
    // Documents, problems and follow-up are the shipment file's work: a team member does them only in Operations or Customs.
    const allowed = need.filter((perm) => mayUse(req.principal, perm));
    if (allowed.length) return true;
    await recordDenial(this.deps, req, need.join('|'));
    throw new ForbiddenException('Your role does not allow this.');
  }
}
