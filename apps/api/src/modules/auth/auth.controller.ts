import { BadRequestException, Body, Controller, Get, HttpCode, HttpException, Inject, Param, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import type { Response } from 'express';
import { modulesForSignUp } from './register-modules.ts';
import { z } from 'zod';
import { departmentsConfirmed,
  acceptInvite, beginSignIn, changePassword, completeMfaSignIn, confirmMfaSetup, DEPARTMENT_INFO, disableMfa, inviteInfo, mfaStatus, permissionsFor, registerCompany, requestPasswordReset, resetPassword, ROLE_DESCRIPTION, ROLE_LABEL,
  sendVerification, setMfaRequired, setOnboardingDone, signOut, signOutEverywhere, startMfaSetup, verifyEmail, visibleDepartments, passwordMatches,
} from '@marsa/access';
import { withTenant } from '@marsa/db';
import { startTrial } from '@marsa/module-workflow';
import { audit, dbEntitlements, landingFor, landingPath, MODULES } from '@marsa/kernel';
import { tenantInfo, type Deps } from '@marsa/module-consistency';
import { clearSessionCookies, DEPS, RateLimiter, setSessionCookies, type AuthedRequest } from '../../common/auth.guard.ts';
import { authHttpError, parse as parseBody } from '../../common/http.ts';
import { AnyUser } from '../../common/permission.guard.ts';
import { registerLimitPerHour, signInLimitPer10Min } from '../../common/limits.ts';
import { publicBaseUrl, systemMailer } from '../../common/system-mailer.ts';
import { Core } from '../../common/module.guard.ts';

const Register = z.object({
  company_name: z.string().trim().min(2).max(120),
  country: z.string().trim().length(2),
  owner_name: z.string().trim().min(1).max(120),
  email: z.string().trim().max(200),
  password: z.string().max(200),
  modules: z.array(z.enum(MODULES)).min(1).max(5).optional(),
}).strict();
const SignIn = z.object({ email: z.string().max(200), password: z.string().max(200) }).strict();
const AcceptInvite = z.object({ display_name: z.string().trim().min(1).max(120), password: z.string().max(200) }).strict();
const ChangePassword = z.object({ current: z.string().max(200), next: z.string().max(200) }).strict();
const Onboarding = z.object({ done: z.boolean() }).strict();
const Timezone = z.object({ timezone: z.string().min(1).max(64).refine((tz) => { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; } }, 'Not a time zone') }).strict();
const DefaultModule = z.object({ module: z.enum(MODULES).nullable() }).strict();
const Tour = z.object({ hidden: z.boolean() }).strict();
const Forgot = z.object({ email: z.string().max(200) }).strict();
const Reset = z.object({ password: z.string().max(200) }).strict();
const MfaCode = z.object({ challenge: z.string().max(200), code: z.string().max(40) }).strict();
const MfaEnable = z.object({ code: z.string().max(20) }).strict();
const MfaDisable = z.object({ password: z.string().max(200), code: z.string().max(40) }).strict();
const MfaRequired = z.object({ required: z.boolean() }).strict();

const parse = <T extends z.ZodTypeAny>(schema: T, body: unknown): z.infer<T> => parseBody(schema, body, 'Please fill in every field.');

let signInLimiter: RateLimiter | null = null;
const signInLimit = { allow: (k: string) => (signInLimiter ??= new RateLimiter(signInLimitPer10Min(), 10 * 60_000)).allow(k) };
const resetLimit = new RateLimiter(10, 10 * 60_000);
// Sign-ups per client address per hour (REGISTER_LIMIT_PER_HOUR, default 5). Created on first use so a test can raise it.
let registerLimiter: RateLimiter | null = null;
const registerLimit = () => (registerLimiter ??= new RateLimiter(registerLimitPerHour(), 60 * 60_000));
const meta = (req: AuthedRequest) => ({ ip: req.ip ?? null, userAgent: String(req.headers['user-agent'] ?? '') });

@Core()
@Controller('auth')
@AnyUser()
export class AuthController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  /** Public: what the sign-in page may offer. */
  @Get('config')
  config() {
    return {};
  }

  @Post('sign-in')
  @HttpCode(200)
  async signIn(@Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    if (!signInLimit.allow(`ip:${req.ip}`)) throw new HttpException('Too many attempts from here. Wait a few minutes and try again.', 429);
    const b = parse(SignIn, body);
    try {
      const r = await beginSignIn(this.deps.db, b.email, b.password, { ...meta(req), now: this.deps.now() });
      if (r.kind === 'mfa') return { ok: false, mfa: true, challenge: r.challenge };
      setSessionCookies(res, r.session);
      return { ok: true };
    } catch (e) {
      authHttpError(e);
    }
  }

  /** Public: the second step of sign-in, a code from the authenticator app (or a recovery code). */
  @Post('sign-in/mfa')
  @HttpCode(200)
  async signInMfa(@Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    if (!signInLimit.allow(`ip:${req.ip}`)) throw new HttpException('Too many attempts from here. Wait a few minutes and try again.', 429);
    const b = parse(MfaCode, body);
    try {
      setSessionCookies(res, await completeMfaSignIn(this.deps.db, b.challenge, b.code, { ...meta(req), now: this.deps.now() }));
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
    const mods = modulesForSignUp(b.modules);
    if (!mods.ok) throw new HttpException({ statusCode: 403, error: 'Forbidden', reason: mods.reason === 'closed' ? 'signup_closed' : 'module_not_open', message: mods.message }, 403);
    try {
      const s = await registerCompany(this.deps.db, { companyName: b.company_name, country: b.country, ownerName: b.owner_name, email: b.email, password: b.password, modules: mods.modules }, { ...meta(req), now: this.deps.now() });
      setSessionCookies(res, s);
      await this.sendConfirmation(s.userId, s.tenantId);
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
  /** The module this person lands in after signing in (null: by role). Only a module the company has. */
  @Post('default-module')
  @HttpCode(200)
  async defaultModule(@Req() req: AuthedRequest, @Body() body: unknown) {
    if (!req.session) throw new UnauthorizedException();
    const b = parse(DefaultModule, body);
    return withTenant(this.deps.db, req.tenantId, async (tx) => {
      if (b.module && !(await dbEntitlements(tx, this.deps.now).has(b.module))) throw new BadRequestException('Your company does not have that module.');
      await tx.query(`UPDATE app_user SET default_module = $2 WHERE id = $1`, [req.session!.userId, b.module]);
      await audit(tx, { actor: req.actor, action: 'auth.default_module', entity: 'user', entityId: req.session!.userId, data: { module: b.module } });
      return { default_module: b.module };
    });
  }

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
      await this.sendConfirmation(s.userId, s.tenantId);
      return { ok: true };
    } catch (e) {
      authHttpError(e);
    }
  }

  /** The confirm-your-email link. A failure to send must not break sign-up; the person can ask again. */
  private async sendConfirmation(userId: string, tenantId: string) {
    await sendVerification(this.deps.db, systemMailer(), publicBaseUrl(), userId, tenantId, this.deps.now())
      .catch((e) => console.error(`[auth] could not send the confirmation email: ${(e as Error).message}`));
  }

  /** Public: the link in the confirmation email. */
  @Post('verify-email/:token')
  @HttpCode(200)
  async verify(@Param('token') token: string) {
    try {
      const { tenantId } = await verifyEmail(this.deps.db, token, this.deps.now());
      // A trial's clock starts when the owner confirms their email address (3 days, 25 requests): once only.
      await withTenant(this.deps.db, tenantId, (tx) => startTrial(tx, this.deps.now())).catch(() => undefined);
      return { ok: true };
    } catch (e) { authHttpError(e); }
  }

  /** "Send it again" for a signed-in person who has not confirmed yet. */
  @Post('verify-email-resend')
  @HttpCode(200)
  async resend(@Req() req: AuthedRequest) {
    if (!req.session) throw new UnauthorizedException();
    if (!resetLimit.allow(`user:${req.session.userId}`)) throw new HttpException('Wait a few minutes before asking again.', 429);
    await this.sendConfirmation(req.session.userId, req.tenantId);
    return { ok: true };
  }

  /** Public. The answer is the same whether or not the address has an account. */
  @Post('forgot-password')
  @HttpCode(200)
  async forgot(@Req() req: AuthedRequest, @Body() body: unknown) {
    if (!resetLimit.allow(`ip:${req.ip}`)) throw new HttpException('Too many attempts from here. Wait a few minutes and try again.', 429);
    const b = parse(Forgot, body);
    await requestPasswordReset(this.deps.db, systemMailer(), publicBaseUrl(), b.email, this.deps.now())
      .catch((e) => console.error(`[auth] could not send the reset email: ${(e as Error).message}`));
    return { ok: true };
  }

  /** Public: the link in the reset email. Ends every session. */
  @Post('reset-password/:token')
  @HttpCode(200)
  async reset(@Req() req: AuthedRequest, @Param('token') token: string, @Body() body: unknown) {
    if (!resetLimit.allow(`ip:${req.ip}`)) throw new HttpException('Too many attempts from here. Wait a few minutes and try again.', 429);
    const b = parse(Reset, body);
    try { await resetPassword(this.deps.db, token, b.password, this.deps.now()); return { ok: true }; } catch (e) { authHttpError(e); }
  }

  // ── two-step sign-in (authenticator app) ──

  @Get('mfa')
  async mfa(@Req() req: AuthedRequest) {
    if (!req.session) throw new UnauthorizedException();
    return mfaStatus(this.deps.db, req.tenantId, req.session.userId);
  }

  @Post('mfa/setup')
  @HttpCode(200)
  async mfaSetup(@Req() req: AuthedRequest) {
    if (!req.session) throw new UnauthorizedException();
    try { return await startMfaSetup(this.deps.db, req.tenantId, req.session.userId, req.session.email); } catch (e) { authHttpError(e); }
  }

  /** Confirms the first code. Returns the recovery codes: shown once. */
  @Post('mfa/enable')
  @HttpCode(200)
  async mfaEnable(@Req() req: AuthedRequest, @Body() body: unknown) {
    if (!req.session) throw new UnauthorizedException();
    const b = parse(MfaEnable, body);
    try { return { recovery_codes: await confirmMfaSetup(this.deps.db, req.tenantId, req.session.userId, b.code, this.deps.now()) }; } catch (e) { authHttpError(e); }
  }

  @Post('mfa/disable')
  @HttpCode(200)
  async mfaDisable(@Req() req: AuthedRequest, @Body() body: unknown) {
    if (!req.session) throw new UnauthorizedException();
    const b = parse(MfaDisable, body);
    try {
      if (!(await passwordMatches(this.deps.db, req.session.userId, b.password))) throw new BadRequestException('Your password is not right.');
      await disableMfa(this.deps.db, req.tenantId, req.session.userId, b.code, this.deps.now());
      return { ok: true };
    } catch (e) { authHttpError(e); }
  }

  /** Owner: everyone in the company must use two-step sign-in. */
  @Post('mfa/required')
  @HttpCode(200)
  async mfaRequired(@Req() req: AuthedRequest, @Body() body: unknown) {
    if (req.session?.role !== 'owner') throw new BadRequestException('Only an Owner can change this.');
    const b = parse(MfaRequired, body);
    await setMfaRequired(this.deps.db, req.tenantId, b.required, req.actor);
    return { required: b.required };
  }
}

/** Who is calling and what they may do. The UI hides what is not listed; the server checks every use. */
export async function meFor(deps: Deps, req: AuthedRequest) {
  const tenant = await withTenant(deps.db, req.tenantId, async (tx) => {
    const t = await tenantInfo(tx);
    return { tenant: t ? { id: t.id, name: t.name } : undefined, demo: !!(await tx.query(`SELECT demo AS v FROM company_setting`)).rows[0]?.v, departmentsConfirmed: await departmentsConfirmed(tx), modules: await dbEntitlements(tx, deps.now).all(), mfaRequired: !!(await tx.query(`SELECT mfa_required AS v FROM company_setting`)).rows[0]?.v, hasMfa: req.session ? !!(await tx.query(`SELECT 1 FROM user_mfa WHERE user_id = $1 AND confirmed_at IS NOT NULL`, [req.session.userId])).rows[0] : false };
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
    /** Where to go after signing in: own default module, else the role's, else the only module, else the task list. */
    landing: landingPath(landingFor({ entitled: tenant.modules, defaultModule: s?.defaultModule, role: s?.role ?? 'viewer', functions: s?.functions })),
    default_module: s?.defaultModule ?? null,
    /** Two-step sign-in: whether this person has it, and whether the company requires it (then everything but the Account page is refused until set up). */
    mfa: { enabled: tenant.hasMfa, required: tenant.mfaRequired },
    permissions: permissionsFor(req.principal),
    settings_scope: s?.role === 'owner' ? 'all' : s?.role === 'manager' ? 'templates' : null,
    /** A demo company: its data is fictional and the app says so. */
    demo: tenant.demo,
  };
}
