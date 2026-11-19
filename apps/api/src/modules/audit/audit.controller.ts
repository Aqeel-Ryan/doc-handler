import { Controller, Get, Inject, Query, Req } from '@nestjs/common';
import { withTenant } from '@marsa/db';
import { auditEntries } from '@marsa/kernel';
import type { Deps } from '@marsa/module-consistency';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { Need } from '../../common/permission.guard.ts';
import { Platform } from '../../common/module.guard.ts';

@Platform()
@Controller()
export class AuditController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  /**
   * Audit log. People who see every shipment see every entry. Anyone else sees only entries about
   * shipments they can see (and their documents and problems).
   */
  @Need('audit.view')
  @Get('audit')
  auditLog(@Req() req: AuthedRequest, @Query('before') before?: string) {
    const scoped = req.session?.scope === 'assigned';
    return withTenant(this.deps.db, req.tenantId, (tx) => auditEntries(tx, before && /^\d+$/.test(before) ? before : null, scoped));
  }
}
