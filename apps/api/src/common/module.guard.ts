import { CanActivate, ExecutionContext, ForbiddenException, HttpException, Inject, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { withTenant } from '@marsa/db';
import { CORE, dbEntitlements, isModule, MODULE_LABEL, type Declared, type ModuleName } from '@marsa/kernel';
import type { Deps } from '@marsa/module-consistency';
import { DEPS, type AuthedRequest } from './auth.guard.ts';
import { recordDenial } from './permission.guard.ts';
import { gateChange } from './plan-gate.ts';

/**
 * Every route belongs to exactly one sellable module or to Core (every company has it). Checked on the server for every signed-in request:
 * a company without the module gets 403 (with the module named, so the web can say "not part of your plan"), whatever the web shows.
 * A module in its grace period can be read but not changed. apps/api/test/routes.unit.test.ts fails if a route declares neither, and
 * apps/api/test/modules.db.test.ts proves the 403.
 *
 *   @InModule('sales')   on a controller, or on one handler to override the controller's module
 *   @Core()              sign-in, team, jobs, tasks, inbox, document reading and review, sanctions, audit, assistant, channels, approvals: never sold separately
 */
export const MODULE_KEY = 'marsa:module';
export const InModule = (m: ModuleName) => SetMetadata(MODULE_KEY, m);
/**
 * A handler that two modules share (the replies of freight partners belong to Sales and the replies of hauliers to Transport): licensed if the company has ANY of them. The first is the one the
 * route is counted under; the handler itself must then check the module of what it is asked for (assertModuleFor). Used sparingly: every use is listed in routes.unit.test.ts.
 */
export const MODULES_ANY_KEY = 'marsa:modules-any';
export const InAnyModule = (...m: ModuleName[]) => (target: object, key?: string | symbol, desc?: PropertyDescriptor) => { SetMetadata(MODULE_KEY, m[0])(target, key as never, desc as never); SetMetadata(MODULES_ANY_KEY, m)(target, key as never, desc as never); };
/** The 403 a company gets for a module it does not have (the same one the guard gives). */
export async function assertModuleFor(deps: Deps, req: AuthedRequest, mod: ModuleName): Promise<void> {
  const st = await withTenant(deps.db, req.tenantId, async (tx) => (await dbEntitlements(tx, deps.now).statuses())[mod]);
  if (st === 'trial' || st === 'active' || (st === 'grace' && ['GET', 'HEAD'].includes(req.method))) return;
  await recordDenial(deps, req, `module.${mod}`, { reason: st === 'grace' ? 'module_read_only' : 'module_not_licensed' });
  throw new ForbiddenException({ statusCode: 403, error: 'Forbidden', reason: st === 'grace' ? 'module_read_only' : 'module_not_licensed', module: mod, message: st === 'grace' ? `${MODULE_LABEL[mod]} is in its grace period: it can be read, not changed.` : 'This is not part of your plan.', code: st === 'grace' ? undefined : 'This is not part of your plan.', params: {} });
}
export const Core = () => SetMetadata(MODULE_KEY, CORE);

@Injectable()
export class ModuleGuard implements CanActivate {
  constructor(@Inject(Reflector) private readonly reflector: Reflector, @Inject(DEPS) private readonly deps: Deps) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const mod = this.reflector.getAllAndOverride<Declared | undefined>(MODULE_KEY, [ctx.getHandler(), ctx.getClass()]);
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    if (!req.principal) return true; // public routes (sign-in, webhooks with their own signature check)
    // A company that requires two-step sign-in holds everyone without it on the account page until they set it up.
    if (req.session && !/^\/(auth|me|health)(\/|$)/.test(req.path)) {
      const blocked = await withTenant(this.deps.db, req.tenantId, async (tx) => !!(await tx.query(
        `SELECT 1 FROM company_setting cs WHERE cs.mfa_required AND NOT EXISTS (SELECT 1 FROM user_mfa m WHERE m.user_id = $1 AND m.confirmed_at IS NOT NULL)`, [req.session!.userId])).rows[0]);
      if (blocked) throw new ForbiddenException('Your company requires two-step sign-in. Set it up on your Account page first.');
    }
    // Billing and company state gate every CHANGE (reads always work). Sign-in, sign-out and the account pages stay open so a company can still get in and see why.
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !/^\/(auth|me|health)(\/|$)/.test(req.path)) {
      const st = await withTenant(this.deps.db, req.tenantId, async (tx) => (await tx.query(
        `SELECT (SELECT status FROM tenant_directory WHERE tenant_id = app_current_tenant()) AS company, p.status AS plan, p.changed_at FROM (SELECT 1) one LEFT JOIN tenant_plan p ON true LIMIT 1`)).rows[0] as { company: string | null; plan: string | null; changed_at: Date | null } | undefined);
      const gate = gateChange({ company: st?.company ?? null, plan: st?.plan ?? null, planChangedAt: st?.changed_at ?? null }, this.deps.now());
      if (!gate.ok) {
        await recordDenial(this.deps, req, gate.reason);
        throw new HttpException({ statusCode: gate.status, error: gate.status === 402 ? 'Payment Required' : 'Forbidden', reason: gate.reason, message: gate.message }, gate.status);
      }
    }
    if (mod === CORE) return true;
    if (!mod) {
      await recordDenial(this.deps, req, 'undeclared_module');
      throw new ForbiddenException('This action is not available.');
    }
    const any = this.reflector.getAllAndOverride<ModuleName[] | undefined>(MODULES_ANY_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (any?.length) {
      const sts = await withTenant(this.deps.db, req.tenantId, async (tx) => dbEntitlements(tx, this.deps.now).statuses());
      if (any.some((m) => sts[m] === 'trial' || sts[m] === 'active' || (sts[m] === 'grace' && ['GET', 'HEAD'].includes(req.method)))) return true;
      await assertModuleFor(this.deps, req, any[0]!);
    }
    if (!isModule(mod)) { await recordDenial(this.deps, req, 'undeclared_module'); throw new ForbiddenException('This action is not available.'); }
    const st = await withTenant(this.deps.db, req.tenantId, async (tx) => (await dbEntitlements(tx, this.deps.now).statuses())[mod]);
    if (st === 'trial' || st === 'active') return true;
    // Grace: the module's data can still be read; nothing is changed or sent.
    if (st === 'grace' && ['GET', 'HEAD'].includes(req.method)) return true;
    await recordDenial(this.deps, req, `module.${mod}`, { reason: st === 'grace' ? 'module_read_only' : 'module_not_licensed' });
    throw new ForbiddenException({ statusCode: 403, error: 'Forbidden', reason: st === 'grace' ? 'module_read_only' : 'module_not_licensed', module: mod, message: st === 'grace' ? `${MODULE_LABEL[mod]} is in its grace period: it can be read, not changed.` : 'This is not part of your plan.' });
  }
}
