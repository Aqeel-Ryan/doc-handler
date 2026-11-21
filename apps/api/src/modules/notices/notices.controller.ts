import { Body, Controller, ForbiddenException, Get, HttpCode, Inject, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import { withTenant } from '@marsa/db';
import type { Deps } from '@marsa/module-consistency';
import { getPref, NOTICE_KINDS, setPref } from '@marsa/module-workflow';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { messagesOnly, parse, workflowHttpError } from '../../common/http.ts';
import { Platform } from '../../common/module.guard.ts';
import { AnyUser } from '../../common/permission.guard.ts';

/** A person's own choices for getting their alerts and a daily digest on their own Telegram chat and email (D-52). Internal only: there is no way to name another address or person. */
@Platform()
@Controller()
export class NoticesController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}
  private me(req: AuthedRequest) { if (!req.session) throw new ForbiddenException('Only a person has these settings.'); return req.session; }

  @AnyUser()
  @Get('account/notices')
  async get(@Req() req: AuthedRequest) {
    const s = this.me(req);
    const p = await withTenant(this.deps.db, req.tenantId, (tx) => getPref(tx, s.userId));
    return { ...p, kinds_available: NOTICE_KINDS, email_to: p.emailVerified ? s.email : null };
  }

  @AnyUser()
  @Post('account/notices')
  @HttpCode(200)
  async set(@Req() req: AuthedRequest, @Body() body: unknown) {
    const s = this.me(req);
    const b = parse(z.object({ telegram: z.boolean().optional(), email: z.boolean().optional(), kinds: z.array(z.enum(NOTICE_KINDS)).max(20).optional(), lang: z.enum(['en', 'ar']).optional(), digest: z.boolean().optional(), digest_hour: z.number().int().min(0).max(23).optional() }).strict(), body, messagesOnly);
    try {
      await withTenant(this.deps.db, req.tenantId, (tx) => setPref(tx, req.actor, s.userId, { telegram: b.telegram, email: b.email, kinds: b.kinds, lang: b.lang, digest: b.digest, digestHour: b.digest_hour }));
    } catch (e) { return workflowHttpError(e); }
    return this.get(req);
  }
}
