import { Body, Controller, HttpCode, Inject, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { closeCompany, leaveCompany, RETENTION_DAYS } from '@marsa/access';
import type { Deps } from '@marsa/module-consistency';
import { clearSessionCookies, DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { authHttpError, messagesOnly, parse } from '../../common/http.ts';
import { AnyUser, Need } from '../../common/permission.guard.ts';
import { Platform } from '../../common/module.guard.ts';

const Leave = z.object({ password: z.string().min(1).max(200) }).strict();
const Close = z.object({ company_name: z.string().min(1).max(200), password: z.string().min(1).max(200), reason: z.string().max(500).nullish() }).strict();

/**
 * A person leaving, and an Owner closing the whole company. Both ask for the password again. Nothing is deleted here:
 * accounts are deactivated, and a closed company's data is kept for the retention period (then purged by a script).
 */
@Platform()
@Controller()
export class CompanyAccountController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  /** Delete my own account: deactivated, signed out everywhere. The only Owner is told to hand over or close the company. */
  @AnyUser()
  @Post('account/leave')
  @HttpCode(200)
  async leave(@Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    if (!req.session) throw new UnauthorizedException();
    const b = parse(Leave, body, messagesOnly);
    try {
      await leaveCompany(this.deps.db, req.tenantId, req.session.userId, b.password);
    } catch (e) {
      authHttpError(e);
    }
    clearSessionCookies(res);
    return { ok: true };
  }

  @Need('team.manage')
  @Post('company/close')
  @HttpCode(200)
  async close(@Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    if (!req.session) throw new UnauthorizedException();
    const b = parse(Close, body, messagesOnly);
    try {
      const r = await closeCompany(this.deps.db, req.tenantId, req.session.userId, { companyName: b.company_name, password: b.password, reason: b.reason }, this.deps.now());
      clearSessionCookies(res);
      return { ok: true, purge_after: r.purgeAfter, retention_days: RETENTION_DAYS };
    } catch (e) {
      authHttpError(e);
    }
  }
}
