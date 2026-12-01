import { Body, Controller, ForbiddenException, Get, HttpCode, HttpException, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { MODULES } from '@marsa/kernel';
import {
  AuthError, companyDetail, createCompanyForOwner, platformActivity, listCompanies, operatorSession, operatorSetCompany, operatorSetUserStatus, operatorSignIn, operatorSignOut, RETENTION_DAYS, sameHash, sha256,
  type OperatorSession,
} from '@marsa/access';
import type { Deps } from '@marsa/module-consistency';
import { withTenant } from '@marsa/db';
import { DEPS, RateLimiter, readCookie } from '../../common/auth.guard.ts';
import { authHttpError, messagesOnly, parse } from '../../common/http.ts';
import { Public } from '../../common/permission.guard.ts';
import { Core } from '../../common/module.guard.ts';

/**
 * The platform operator (the app owner) is not a person of any company: own sign-in, own session cookie, own audit trail. The company
 * guard lets /operator/* through (auth.guard.ts PUBLIC) and this controller checks the operator session itself on every call, with
 * the CSRF token on every change. Operators are created from the command line (pnpm operator:create), never here.
 */
const PROD = () => process.env.NODE_ENV === 'production';
export const OPERATOR_COOKIE = () => (PROD() ? '__Host-marsa_operator' : 'marsa_operator');
export const OPERATOR_CSRF_COOKIE = () => (PROD() ? '__Host-marsa_operator_csrf' : 'marsa_operator_csrf');
const signInLimit = new RateLimiter(10, 10 * 60_000);

const SignIn = z.object({ email: z.string().trim().max(200), password: z.string().max(200) }).strict();
const NewCompany = z.object({
  company_name: z.string().trim().min(2).max(120), country: z.string().trim().length(2), owner_email: z.string().trim().max(200),
  modules: z.array(z.enum(MODULES)).min(1).max(5), plan_code: z.string().trim().max(60).optional(),
}).strict();
const Reason = z.object({ reason: z.string().max(500) }).strict();

export type Rq = { headers: Record<string, string | string[] | undefined>; method: string; ip?: string };

/** The operator's session, checked (and the CSRF token on a change). Used by every /operator route. */
export async function requireOperator(deps: Deps, req: Rq, change: boolean): Promise<OperatorSession> {
  const token = readCookie(req, OPERATOR_COOKIE());
  const op = token ? await operatorSession(deps.db, token, deps.now()) : null;
  if (!op) throw new UnauthorizedException('Please sign in.');
  if (change && !sameHash(sha256(String(req.headers['x-csrf-token'] ?? '')), op.csrfHash)) throw new ForbiddenException('Your page is out of date. Reload it and try again.');
  return op;
}

@Public()
@Core()
@Controller('operator')
export class OperatorController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  private operator(req: Rq, change: boolean): Promise<OperatorSession> { return requireOperator(this.deps, req, change); }

  @Post('sign-in')
  @HttpCode(200)
  async signIn(@Req() req: Rq, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    if (!signInLimit.allow(`ip:${req.ip}`)) throw new HttpException('Too many attempts from here. Wait a few minutes and try again.', 429);
    const b = parse(SignIn, body, messagesOnly);
    try {
      const s = await operatorSignIn(this.deps.db, b.email, b.password, { ip: req.ip ?? null, now: this.deps.now() });
      const secure = PROD() || process.env.COOKIE_INSECURE_DEV !== '1';
      const base = { secure, sameSite: 'lax' as const, path: '/', expires: s.expiresAt };
      res.cookie(OPERATOR_COOKIE(), s.sessionToken, { ...base, httpOnly: true });
      res.cookie(OPERATOR_CSRF_COOKIE(), s.csrfToken, { ...base, httpOnly: false });
      return { ok: true };
    } catch (e) {
      authHttpError(e);
    }
  }

  @Post('sign-out')
  @HttpCode(200)
  async signOut(@Req() req: Rq, @Res({ passthrough: true }) res: Response) {
    const token = readCookie(req, OPERATOR_COOKIE());
    if (token) await operatorSignOut(this.deps.db, token);
    const secure = PROD() || process.env.COOKIE_INSECURE_DEV !== '1';
    for (const n of [OPERATOR_COOKIE(), OPERATOR_CSRF_COOKIE()]) res.clearCookie(n, { path: '/', secure, sameSite: 'lax' });
    return { ok: true };
  }

  @Get('me')
  async me(@Req() req: Rq) {
    const op = await this.operator(req, false);
    return { email: op.email, display_name: op.displayName, retention_days: RETENTION_DAYS };
  }

  @Get('companies')
  async companies(@Req() req: Rq) {
    await this.operator(req, false);
    return (await listCompanies(this.deps.db)).map((c) => ({
      id: c.tenantId, name: c.name, status: c.status, status_reason: c.statusReason, purge_after: c.purgeAfter, created_at: c.createdAt, people: c.people, owners: c.owners,
    }));
  }

  /**
   * The owner of the product sets a company up for a customer: the company with the chosen modules, and an INVITE for its first Owner (a one-time link, valid a few days, shown once).
   * No password passes through the operator. The change is written to the platform audit trail.
   */
  @Post('companies') @HttpCode(200)
  async create(@Req() req: Rq, @Body() body: unknown) {
    const op = await this.operator(req, true);
    const b = parse(NewCompany, body, messagesOnly);
    try {
      const r = await createCompanyForOwner(this.deps.db, { companyName: b.company_name, country: b.country, ownerEmail: b.owner_email, modules: b.modules, planCode: b.plan_code }, `operator:${op.operatorId}`, this.deps.now());
      await this.deps.db.query(`INSERT INTO platform_audit (operator_id, actor, action, tenant_id, data) VALUES ($1, $2, 'company.created', $3, $4)`, [op.operatorId, `operator:${op.operatorId}`, r.tenantId, JSON.stringify({ name: b.company_name, modules: b.modules, plan: b.plan_code ?? 'internal' })]);
      return { id: r.tenantId, invite_path: `/invite/${r.inviteToken}`, invite_expires_at: r.inviteExpiresAt };
    } catch (e) {
      authHttpError(e);
    }
  }

  /** What is happening now, per company: who is signed in, jobs and requests in the last day, mailboxes with trouble. Counts and times only. */
  @Get('activity')
  async activity(@Req() req: Rq) {
    await this.operator(req, false);
    return platformActivity(this.deps.db, this.deps.now());
  }

  @Get('companies/:id')
  async company(@Req() req: Rq, @Param('id', ParseUUIDPipe) id: string) {
    await this.operator(req, false);
    const d = await companyDetail(this.deps.db, id);
    if (!d) throw new NotFoundException();
    // A trial company's data is visible to the trial user alone: the operator sees that it exists, its status and its usage, not who is in it.
    const trial = d.company.status !== 'purged' && (await withTenant(this.deps.db, id, async (tx) => (await tx.query(`SELECT 1 FROM tenant_plan t JOIN plan p ON p.id = t.plan_id WHERE p.kind = 'trial'`)).rows[0]));
    return { company: d.company, users: trial ? [] : d.users, trail: d.trail, retention_days: RETENTION_DAYS, trial: !!trial, people_hidden: !!trial };
  }

  private async companyAction(req: Rq, id: string, action: 'suspend' | 'close' | 'reopen', body: unknown) {
    const op = await this.operator(req, true);
    const b = parse(Reason, body, messagesOnly);
    try {
      await operatorSetCompany(this.deps.db, op, id, action, b.reason);
      return { ok: true };
    } catch (e) {
      if (e instanceof AuthError && e.code === 'not_found') throw new NotFoundException(e.message);
      authHttpError(e);
    }
  }

  @Post('companies/:id/suspend') @HttpCode(200)
  suspend(@Req() req: Rq, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) { return this.companyAction(req, id, 'suspend', body); }

  @Post('companies/:id/close') @HttpCode(200)
  close(@Req() req: Rq, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) { return this.companyAction(req, id, 'close', body); }

  @Post('companies/:id/reopen') @HttpCode(200)
  reopen(@Req() req: Rq, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) { return this.companyAction(req, id, 'reopen', body); }

  private async userAction(req: Rq, id: string, userId: string, active: boolean, body: unknown) {
    const op = await this.operator(req, true);
    const b = parse(Reason, body, messagesOnly);
    try {
      await operatorSetUserStatus(this.deps.db, op, id, userId, active, b.reason);
      return { ok: true };
    } catch (e) {
      if (e instanceof AuthError && e.code === 'not_found') throw new NotFoundException(e.message);
      authHttpError(e);
    }
  }

  @Post('companies/:id/users/:userId/deactivate') @HttpCode(200)
  deactivate(@Req() req: Rq, @Param('id', ParseUUIDPipe) id: string, @Param('userId', ParseUUIDPipe) userId: string, @Body() body: unknown) { return this.userAction(req, id, userId, false, body); }

  @Post('companies/:id/users/:userId/reactivate') @HttpCode(200)
  reactivate(@Req() req: Rq, @Param('id', ParseUUIDPipe) id: string, @Param('userId', ParseUUIDPipe) userId: string, @Body() body: unknown) { return this.userAction(req, id, userId, true, body); }
}
