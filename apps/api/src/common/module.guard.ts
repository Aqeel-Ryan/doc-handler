import { CanActivate, ExecutionContext, ForbiddenException, Inject, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { withTenant } from '@marsa/db';
import { CORE, dbEntitlements, isModule, MODULE_LABEL, type Declared, type ModuleName } from '@marsa/kernel';
import type { Deps } from '@marsa/module-consistency';
import { DEPS, type AuthedRequest } from './auth.guard.ts';
import { recordDenial } from './permission.guard.ts';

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
    if (mod === CORE) return true;
    if (!mod) {
      await recordDenial(this.deps, req, 'undeclared_module');
      throw new ForbiddenException('This action is not available.');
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
