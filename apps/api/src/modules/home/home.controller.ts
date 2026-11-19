import { Controller, Get, Inject, Req } from '@nestjs/common';
import { withTenant } from '@marsa/db';
import { queries, tenantInfo, type Deps } from '@marsa/module-consistency';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { AnyUser, Need } from '../../common/permission.guard.ts';
import { meFor } from '../auth/auth.controller.ts';
import { Platform } from '../../common/module.guard.ts';

/** Who is calling, the company, and the Today screen. */
@Platform()
@Controller()
export class HomeController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  @AnyUser()
  @Get('me')
  me(@Req() req: AuthedRequest) {
    return meFor(this.deps, req);
  }

  @Need('shipment.view')
  @Get('home')
  home(@Req() req: AuthedRequest) {
    return queries.homeData(this.deps, req.tenantId, this.deps.now(), req.actor, req.session?.timezone);
  }

  @Need('shipment.view')
  @Get('home/counts')
  async homeCounts(@Req() req: AuthedRequest) {
    const h = await queries.homeData(this.deps, req.tenantId, this.deps.now(), req.actor, req.session?.timezone);
    return { today: h.counts.needYou, review: h.counts.review };
  }

  @Need('shipment.view')
  @Get('today')
  today(@Req() req: AuthedRequest) {
    return queries.today(this.deps.db, req.tenantId, this.deps.now());
  }

  @AnyUser()
  @Get('tenant')
  async tenant(@Req() req: AuthedRequest) {
    const t = await withTenant(this.deps.db, req.tenantId, tenantInfo);
    return t ? { name: t.name, country: t.country } : null;
  }
}
