import { BadRequestException, Body, Controller, Get, HttpCode, Inject, Post, Req } from '@nestjs/common';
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

  /** The person's own language, set when they switch it in the app: internal alerts, digests and notice emails to them follow it (D-64). A service login has none. */
  @AnyUser()
  @Post('me/language')
  @HttpCode(200)
  async setLanguage(@Req() req: AuthedRequest, @Body() body: { language?: unknown }) {
    if (body?.language !== 'en' && body?.language !== 'ar') throw new BadRequestException('Choose English or Arabic.');
    const id = /^user:([0-9a-f-]{36})$/i.exec(req.actor)?.[1];
    if (!id) return { language: body.language, saved: false };
    await withTenant(this.deps.db, req.tenantId, (tx) => tx.query(`UPDATE app_user SET language = $2 WHERE id = $1`, [id, body.language]));
    return { language: body.language, saved: true };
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
