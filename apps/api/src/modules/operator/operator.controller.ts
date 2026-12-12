import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import {
  AuthError, operatorActions, operatorAddCompany, operatorAddSampleCompany, operatorBeginSignIn, operatorChangeAccess, operatorCompanies, operatorCompleteMfa, operatorConfirmSetup, operatorSendAdminLink, webOrigin, operatorSignOut, operatorStartSetup, OperatorInputError,
  type OperatorSignedIn,
} from '@spot/access';
import { clientIp, Public, trustedClientIp } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded } from '../../common/errors.ts';
import { parse } from '../../common/zod.ts';
import { OPERATOR_COOKIE, OperatorGuard, operatorCsrfFor, type OperatorRequest } from './operator.guard.ts';

/**
 * The operator console's API (decision 73). Everything is under /operator. The company's guard lets these routes through (they have no company session) and the OPERATOR's guard protects every one
 * but the four sign-in steps. The operator reads and changes a company ONLY through the fixed functions of @spot/access (counts, dates, names of companies and countries), with the operator's
 * own database role. NOTHING here may query a table, import a company service other than through those functions, or return a company's content:
 * apps/api/test/operator-structure.unit.test.ts reads this file and fails if it does, and apps/api/test/operator-api.db.test.ts is the access walk of these routes.
 */
const UUID = z.string().uuid();
const secure = () => process.env.NODE_ENV === 'production' || process.env.COOKIE_INSECURE_DEV !== '1';

function http(e: unknown, signIn = false): never {
  if (e instanceof OperatorInputError) throw new Coded(422, 'invalid', e.message);
  if (e instanceof AuthError) {
    switch (e.code) {
      case 'invalid': throw signIn ? new Coded(401, 'invalid', e.message) : new Coded(422, 'invalid', e.message);
      case 'locked': throw new Coded(429, 'locked', e.message, e.params);
      case 'expired': throw new Coded(410, 'gone', e.message);
      case 'exists': throw new Coded(409, 'exists', e.message);
      default: throw new Coded(403, 'forbidden', e.message);
    }
  }
  throw e;
}

@Public()
@Controller('operator')
export class OperatorController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  private db() {
    if (!this.deps.operatorDb) throw new Coded(503, 'unavailable', 'The operator console is not set up on this server.');
    return this.deps.operatorDb;
  }
  /** The visitor's address: in production only when the web proxy vouched for it (the same rule as the company sign-in). */
  private source(req: OperatorRequest): string {
    const t = trustedClientIp(req);
    if (t) return t;
    if ((process.env.NODE_ENV ?? '').trim().toLowerCase() === 'production') throw new Coded(503, 'unavailable', 'The service is not answering. Try again in a moment.');
    return clientIp(req);
  }
  private start(res: Response, s: OperatorSignedIn) {
    res.cookie(OPERATOR_COOKIE(), s.sessionToken, { secure: secure(), sameSite: 'strict', path: '/', expires: s.expiresAt, httpOnly: true });
    return { step: 'signed_in' as const };
  }

  // ── sign-in: the password, then the second step (REQUIRED; the first sign-in sets it up) ──
  @Post('auth/sign-in') @HttpCode(200)
  async signIn(@Req() req: OperatorRequest, @Body() body: unknown) {
    const b = parse(z.object({ email: z.string().max(320), password: z.string().max(400) }), body);
    try { const s = await operatorBeginSignIn(this.db(), b.email, b.password, { ip: this.source(req), now: this.deps.now() }); return { step: s.kind, challenge: s.challenge }; }
    catch (e) { return http(e, true); }
  }
  @Post('auth/setup/start') @HttpCode(200)
  async setupStart(@Body() body: unknown) {
    const b = parse(z.object({ challenge: z.string().max(200) }), body);
    try { return await operatorStartSetup(this.db(), b.challenge, this.deps.now()); } catch (e) { return http(e, true); }
  }
  @Post('auth/setup/confirm') @HttpCode(200)
  async setupConfirm(@Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    const b = parse(z.object({ challenge: z.string().max(200), code: z.string().max(40) }), body);
    try { return this.start(res, await operatorConfirmSetup(this.db(), b.challenge, b.code, this.deps.now())); } catch (e) { return http(e, true); }
  }
  @Post('auth/mfa') @HttpCode(200)
  async mfa(@Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    const b = parse(z.object({ challenge: z.string().max(200), code: z.string().max(40) }), body);
    try { return this.start(res, await operatorCompleteMfa(this.db(), b.challenge, b.code, this.deps.now())); } catch (e) { return http(e, true); }
  }

  @UseGuards(OperatorGuard) @Post('auth/sign-out') @HttpCode(200)
  async signOut(@Req() req: OperatorRequest, @Res({ passthrough: true }) res: Response) {
    await operatorSignOut(this.db(), req.operatorToken);
    res.clearCookie(OPERATOR_COOKIE(), { path: '/', secure: secure(), sameSite: 'strict' });
    return { ok: true };
  }

  @UseGuards(OperatorGuard) @Get('me')
  me(@Req() req: OperatorRequest) { return { operator: { email: req.operator.email }, csrf: operatorCsrfFor(req.operatorToken) }; }

  // ── companies: health figures only ──
  @UseGuards(OperatorGuard) @Get('companies')
  async companies() { return { companies: await operatorCompanies(this.db(), this.deps.now()) }; }

  @UseGuards(OperatorGuard) @Post('companies') @HttpCode(200)
  async add(@Req() req: OperatorRequest, @Body() body: unknown) {
    const b = parse(z.object({ name: z.string().trim().min(1).max(200), country: z.string().trim().length(2), adminEmail: z.string().max(320), accessStart: z.string().max(10), accessEnd: z.string().max(10) }).strict(), body);
    try { return await operatorAddCompany(this.db(), this.deps.db, req.operator.operatorId, b, this.deps.now(), { mailer: this.deps.systemMailer ?? null, origin: webOrigin() }); } catch (e) { return http(e); }
  }

  /** "Add a sample company" (round 7.5): the same fields as a company; the made-up data comes from the server's own sample service; the prospect's link is emailed, never shown. */
  @UseGuards(OperatorGuard) @Post('companies/sample') @HttpCode(200)
  async addSample(@Req() req: OperatorRequest, @Body() body: unknown) {
    const b = parse(z.object({ name: z.string().trim().min(1).max(200), country: z.string().trim().length(2), adminEmail: z.string().max(320), accessStart: z.string().max(10), accessEnd: z.string().max(10) }).strict(), body);
    try { return await operatorAddSampleCompany(this.db(), this.deps.db, req.operator.operatorId, b, this.deps.sampleSeed ?? null, this.deps.now(), { mailer: this.deps.systemMailer ?? null, origin: webOrigin() }); } catch (e) { return http(e); }
  }

  private async change(req: OperatorRequest, id: string, change: 'extend' | 'suspend' | 'lift' | 'end', newEnd?: string) {
    if (!UUID.safeParse(id).success) throw new Coded(404, 'not_found', 'That could not be found.');
    try { await operatorChangeAccess(this.db(), req.operator.operatorId, id, change, { newEnd }, this.deps.now()); } catch (e) { return http(e); }
    return { ok: true };
  }
  @UseGuards(OperatorGuard) @Post('companies/:id/extend') @HttpCode(200)
  extend(@Req() req: OperatorRequest, @Param('id') id: string, @Body() body: unknown) { return this.change(req, id, 'extend', parse(z.object({ accessEnd: z.string().max(10) }).strict(), body).accessEnd); }
  @UseGuards(OperatorGuard) @Post('companies/:id/suspend') @HttpCode(200)
  suspend(@Req() req: OperatorRequest, @Param('id') id: string) { return this.change(req, id, 'suspend'); }
  @UseGuards(OperatorGuard) @Post('companies/:id/lift') @HttpCode(200)
  lift(@Req() req: OperatorRequest, @Param('id') id: string) { return this.change(req, id, 'lift'); }
  @UseGuards(OperatorGuard) @Post('companies/:id/end') @HttpCode(200)
  end(@Req() req: OperatorRequest, @Param('id') id: string) { return this.change(req, id, 'end'); }

  /** "Send a fresh sign-up link to this company's Admin": emailed to the registered Admin address only; the answer is `{ ok: true }`, never the link. */
  @UseGuards(OperatorGuard) @Post('companies/:id/admin-link') @HttpCode(200)
  async adminLink(@Req() req: OperatorRequest, @Param('id') id: string) {
    if (!UUID.safeParse(id).success) throw new Coded(404, 'not_found', 'That could not be found.');
    try { await operatorSendAdminLink(this.db(), this.deps.db, req.operator.operatorId, id, { mailer: this.deps.systemMailer ?? null, origin: webOrigin() }, this.deps.now()); } catch (e) { return http(e); }
    return { ok: true };
  }

  @UseGuards(OperatorGuard) @Get('actions')
  async actions(@Query('limit') limit?: string) { return { actions: await operatorActions(this.db(), Number.parseInt(String(limit ?? '200'), 10) || 200) }; }
}
