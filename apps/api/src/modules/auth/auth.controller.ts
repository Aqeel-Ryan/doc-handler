import { BadRequestException, Body, Controller, Get, HttpCode, HttpException, Inject, NotFoundException, Param, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { departmentsConfirmed,
  acceptInvite, changePassword, DEPARTMENT_INFO, devResetAllowed, devResetPassword, inviteInfo, permissionsFor, registerCompany, ROLE_DESCRIPTION, ROLE_LABEL,
  setOnboardingDone, signIn, signOut, signOutEverywhere, visibleDepartments,
} from '@marsa/access';
import { withTenant } from '@marsa/db';
import { audit, dbEntitlements } from '@marsa/kernel';
import { sandboxOn, tenantInfo, type Deps } from '@marsa/module-consistency';
import { clearSessionCookies, DEPS, RateLimiter, setSessionCookies, type AuthedRequest } from '../../common/auth.guard.ts';
import { authHttpError, parse as parseBody } from '../../common/http.ts';
import { AnyUser } from '../../common/permission.guard.ts';
import { Platform } from '../../common/module.guard.ts';

const Register = z.object({
  company_name: z.string().trim().min(2).max(120),
  country: z.string().trim().length(2),
  owner_name: z.string().trim().min(1).max(120),
  email: z.string().trim().max(200),
  password: z.string().max(200),
}).strict();
const SignIn = z.object({ email: z.string().max(200), password: z.string().max(200) }).strict();
const AcceptInvite = z.object({ display_name: z.string().trim().min(1).max(120), password: z.string().max(200) }).strict();
const ChangePassword = z.object({ current: z.string().max(200), next: z.string().max(200) }).strict();
const Onboarding = z.object({ done: z.boolean() }).strict();
const Timezone = z.object({ timezone: z.string().min(1).max(64).refine((tz) => { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; } }, 'Not a time zone') }).strict();
const Tour = z.object({ hidden: z.boolean() }).strict();
const DevReset = z.object({ email: z.string().max(200), password: z.string().max(200) }).strict();

const parse = <T extends z.ZodTypeAny>(schema: T, body: unknown): z.infer<T> => parseBody(schema, body, 'Please fill in every field.');

const signInLimit = new RateLimiter(20, 10 * 60_000);
const resetLimit = new RateLimiter(10, 10 * 60_000);
// Sign-ups per client address per hour (REGISTER_LIMIT_PER_HOUR, default 5). Created on first use so a test can raise it.
let registerLimiter: RateLimiter | null = null;
const registerLimit = () => (registerLimiter ??= new RateLimiter(Number(process.env.REGISTER_LIMIT_PER_HOUR ?? 5), 60 * 60_000));
const meta = (req: AuthedRequest) => ({ ip: req.ip ?? null, userAgent: String(req.headers['user-agent'] ?? '') });

@Platform()
@Controller('auth')
@AnyUser()
export class AuthController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  /** Public: what the sign-in page may offer. */
  @Get('config')
  config() {
    return { devReset: devResetAllowed() };
  }

  @Post('sign-in')
  @HttpCode(200)
  async signIn(@Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    if (!signInLimit.allow(`ip:${req.ip}`)) throw new HttpException('Too many attempts from here. Wait a few minutes and try again.', 429);
    const b = parse(SignIn, body);
    try {
      const s = await signIn(this.deps.db, b.email, b.password, { ...meta(req), now: this.deps.now() });
      setSessionCookies(res, s);
      return { ok: true };
    } catch (e) {
      authHttpError(e);
    }
  }

  /** Public: a company registers itself. Creates the company and its first Owner and signs them in. */
  @Post('register')
  @HttpCode(200)
  async register(@Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    if (!registerLimit().allow(`ip:${req.ip}`)) throw new HttpException('Too many sign-ups from here. Try again later.', 429);
    const b = parse(Register, body);
    try {
      const s = await registerCompany(this.deps.db, { companyName: b.company_name, country: b.country, ownerName: b.owner_name, email: b.email, password: b.password }, { ...meta(req), now: this.deps.now() });
      setSessionCookies(res, s);
      return { ok: true };
    } catch (e) {
      // Two sign-ups with the same email at the same moment: the database's unique key decides.
      if ((e as { code?: string }).code === '23505') throw new BadRequestException('Someone already uses that email.');
      authHttpError(e);
    }
  }

  @Post('sign-out')
  @HttpCode(200)
  async signOut(@Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response) {
    if (req.sessionToken) await signOut(this.deps.db, req.sessionToken);
    clearSessionCookies(res);
    return { ok: true };
  }

  @Post('sign-out-everywhere')
  @HttpCode(200)
  async signOutEverywhere(@Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response) {
    if (!req.session) throw new UnauthorizedException();
    const n = await signOutEverywhere(this.deps.db, req.session.userId);
    await withTenant(this.deps.db, req.tenantId, (tx) => audit(tx, { actor: req.actor, action: 'auth.signed_out_everywhere', entity: 'user', entityId: req.session!.userId, data: { sessions: n } }));
    clearSessionCookies(res);
    return { ok: true, sessions: n };
  }

  @Post('password')
  @HttpCode(200)
  async password(@Req() req: AuthedRequest, @Body() body: unknown) {
    if (!req.session) throw new UnauthorizedException();
    const b = parse(ChangePassword, body);
    try {
      await changePassword(this.deps.db, req.tenantId, req.session.userId, b.current, b.next, req.session.sessionId);
      return { ok: true };
    } catch (e) {
      authHttpError(e);
    }
  }

  /** The guided first shipment: done (finished or skipped) or shown again ("Take the 2-minute tour"). */
  @Post('onboarding')
  @HttpCode(200)
  async onboarding(@Req() req: AuthedRequest, @Body() body: unknown) {
    if (!req.session) throw new UnauthorizedException();
    const b = parse(Onboarding, body);
    await withTenant(this.deps.db, req.tenantId, (tx) => setOnboardingDone(tx, req.session!.userId, b.done));
    return { done: b.done };
  }

  /** The person's own time zone, taken from their browser: "today" and the greeting follow it. */
  @Post('timezone')
  @HttpCode(200)
  async timezone(@Req() req: AuthedRequest, @Body() body: unknown) {
    if (!req.session) throw new UnauthorizedException();
    const b = parse(Timezone, body);
    await withTenant(this.deps.db, req.tenantId, (tx) => tx.query(`UPDATE app_user SET timezone = $2 WHERE id = $1`, [req.session!.userId, b.timezone]));
    return { timezone: b.timezone };
  }

  /** Close (or show again) the "New here?" box. Saved per person on the server. */
  @Post('tour')
  @HttpCode(200)
  async tour(@Req() req: AuthedRequest, @Body() body: unknown) {
    if (!req.session) throw new UnauthorizedException();
    const b = parse(Tour, body);
    await withTenant(this.deps.db, req.tenantId, (tx) => tx.query(
      `UPDATE app_user SET tour_hidden_at = CASE WHEN $2 THEN now() END WHERE id = $1`, [req.session!.userId, b.hidden]));
    return { hidden: b.hidden };
  }

  /** Public: the accept-invite page shows the company and the role in plain words. */
  @Get('invite/:token')
  async invite(@Param('token') token: string) {
    try {
      const i = await inviteInfo(this.deps.db, token, this.deps.now());
      return {
        email: i.email, role: i.role, role_label: ROLE_LABEL[i.role], role_description: ROLE_DESCRIPTION[i.role], tenant: i.tenantName,
        department: i.department, department_id: i.departmentId,
        department_label: i.departmentName ?? (i.department ? DEPARTMENT_INFO[i.department].label : null),
        department_owns: i.department ? DEPARTMENT_INFO[i.department].owns : null,
      };
    } catch (e) {
      authHttpError(e);
    }
  }

  @Post('invite/:token')
  @HttpCode(200)
  async accept(@Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response, @Param('token') token: string, @Body() body: unknown) {
    const b = parse(AcceptInvite, body);
    try {
      const s = await acceptInvite(this.deps.db, token, b.display_name, b.password, { ...meta(req), now: this.deps.now() });
      setSessionCookies(res, s);
      return { ok: true };
    } catch (e) {
      authHttpError(e);
    }
  }

  /** DEVELOPMENT ONLY: sets a new password with no proof of identity. Off in production; audited. */
  @Post('dev-reset')
  @HttpCode(200)
  async devReset(@Req() req: AuthedRequest, @Body() body: unknown) {
    if (!devResetAllowed()) throw new NotFoundException();
    if (!resetLimit.allow(`ip:${req.ip}`)) throw new HttpException('Too many attempts from here. Wait a few minutes and try again.', 429);
    const b = parse(DevReset, body);
    try {
      await devResetPassword(this.deps.db, b.email, b.password, { ip: req.ip ?? null });
      // Same answer whether or not the email exists.
      return { ok: true };
    } catch (e) {
      authHttpError(e);
    }
  }
}

/** Who is calling and what they may do. The UI hides what is not listed; the server checks every use. */
export async function meFor(deps: Deps, req: AuthedRequest) {
  const tenant = await withTenant(deps.db, req.tenantId, async (tx) => {
    const t = await tenantInfo(tx);
    return { tenant: t ? { id: t.id, name: t.name } : undefined, sandbox: await sandboxOn(tx), departmentsConfirmed: await departmentsConfirmed(tx), modules: await dbEntitlements(tx, deps.now).all() };
  });
  const s = req.session;
  return {
    user: s ? {
      id: s.userId, email: s.email, display_name: s.displayName, role: s.role, department: s.department, shipment_scope: s.scope,
      department_id: s.departmentId, department_name: s.departmentName, functions: s.functions,
      onboarding_done_at: s.onboardingDoneAt, email_verified_at: s.emailVerifiedAt,
      timezone: s.timezone, tour_hidden_at: s.tourHiddenAt,
    } : null,
    service: req.service?.name ?? null,
    tenant: tenant.tenant,
    departments: s ? visibleDepartments({ role: s.role, functions: s.functions }) : [],
    // An Owner of a company that has not yet confirmed how its departments are set up is taken through the setup wizard.
    setup: { departments_confirmed: tenant.departmentsConfirmed, needs_setup: s?.role === 'owner' && !tenant.departmentsConfirmed },
    /** The modules this company has; the web shows only these. The server enforces it either way (ModuleGuard). */
    modules: tenant.modules,
    permissions: permissionsFor(req.principal),
    settings_scope: s?.role === 'owner' ? 'all' : s?.role === 'manager' ? 'templates' : null,
    sandbox: tenant.sandbox,
    dev_reset: devResetAllowed(),
  };
}
