import { CanActivate, ExecutionContext, ForbiddenException, Inject, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { withTenant } from '@marsa/db';
import { dbEntitlements, type ModuleName } from '@marsa/kernel';
import type { Deps } from '@marsa/module-consistency';
import { DEPS, type AuthedRequest } from './auth.guard.ts';
import { recordDenial } from './permission.guard.ts';

/**
 * Every route belongs to exactly one sellable module or to the platform (always present). Checked on the server for every
 * signed-in request: a company without the module gets 403, whatever the web shows. apps/api/test/routes.unit.test.ts fails if a
 * route declares neither, and apps/api/test/modules.db.test.ts proves the 403.
 *
 *   @InModule('quotes')   on a controller, or on one handler to override the controller's module
 *   @Platform()           sign-in, team, shipment files, tasks, audit, channels, approvals: never sold separately
 */
export const MODULE_KEY = 'marsa:module';
export const InModule = (m: ModuleName) => SetMetadata(MODULE_KEY, m);
export const Platform = () => SetMetadata(MODULE_KEY, 'platform');

@Injectable()
export class ModuleGuard implements CanActivate {
  constructor(@Inject(Reflector) private readonly reflector: Reflector, @Inject(DEPS) private readonly deps: Deps) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const mod = this.reflector.getAllAndOverride<ModuleName | 'platform' | undefined>(MODULE_KEY, [ctx.getHandler(), ctx.getClass()]);
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    if (!req.principal) return true; // public routes (sign-in, webhooks with their own signature check)
    if (mod === 'platform') return true;
    if (!mod) {
      await recordDenial(this.deps, req, 'undeclared_module');
      throw new ForbiddenException('This action is not available.');
    }
    const on = await withTenant(this.deps.db, req.tenantId, (tx) => dbEntitlements(tx, this.deps.now).has(mod));
    if (on) return true;
    await recordDenial(this.deps, req, `module.${mod}`, { reason: 'module_not_licensed' });
    throw new ForbiddenException('This is not part of your plan.');
  }
}
