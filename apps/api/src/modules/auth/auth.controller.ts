import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { withTenant } from '@spot/db';
import {
  acceptInvite, beginSignIn, needsStaffMfa, changePassword, completeMfaSignIn, confirmMfaSetup, disableMfa, inviteInfo, mfaStatus, signOut, startMfaSetup, takeLockoutNotice, updateProfile,
  type SignedIn,
} from '@spot/access';
import { clearSessionCookie, clientIp as ip, csrfFor, Public, setSessionCookie, type AuthedRequest } from '../../common/auth.guard.ts';
import { authHttp } from '../../common/auth-errors.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded } from '../../common/errors.ts';
import { parse } from '../../common/zod.ts';


@Controller()
export class AuthController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  private done(res: Response, s: SignedIn) {
    setSessionCookie(res, s);
    return { step: 'signed_in' as const };
  }

  @Public() @Post('auth/sign-in') @HttpCode(200)
  async signIn(@Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    const b = parse(z.object({ email: z.string().max(320), password: z.string().max(400) }), body);
    try {
      const r = await beginSignIn(this.deps.db, b.email, b.password, { ip: ip(req), userAgent: String(req.headers['user-agent'] ?? ''), now: this.deps.now() });
      return r.kind === 'mfa' ? { step: 'mfa' as const, challenge: r.challenge } : this.done(res, r.session);
    } catch (e) { return authHttp(e); }
  }

  @Public() @Post('auth/mfa') @HttpCode(200)
  async mfa(@Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response, @Body() body: unknown) {
    const b = parse(z.object({ challenge: z.string().max(200), code: z.string().max(40) }), body);
    try { return this.done(res, await completeMfaSignIn(this.deps.db, b.challenge, b.code, { ip: ip(req), userAgent: String(req.headers['user-agent'] ?? ''), now: this.deps.now() })); }
    catch (e) { return authHttp(e); }
  }

  @Post('auth/sign-out') @HttpCode(200)
  async out(@Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response) {
    await signOut(this.deps.db, req.sessionToken);
    clearSessionCookie(res);
    return { ok: true };
  }

  @Public() @Get('invites/:token')
  async invite(@Param('token') token: string) {
    try {
      const i = await inviteInfo(this.deps.db, token, this.deps.now());
      return { email: i.email, role: i.role, companyName: i.companyName };
    } catch (e) { return authHttp(e); }
  }

  @Public() @Post('invites/:token/accept') @HttpCode(200)
  async accept(@Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response, @Param('token') token: string, @Body() body: unknown) {
    const b = parse(z.object({ displayName: z.string().trim().min(1).max(120), password: z.string().max(400) }), body);
    try { return this.done(res, await acceptInvite(this.deps.db, token, b.displayName, b.password, { ip: ip(req), userAgent: String(req.headers['user-agent'] ?? ''), now: this.deps.now() })); }
    catch (e) { return authHttp(e); }
  }

  @Get('me')
  async me(@Req() req: AuthedRequest) {
    const s = req.session;
    const [company, settings, mfa] = await Promise.all([
      withTenant(this.deps.db, req.tenantId, async (tx) => (await tx.query(`SELECT id, name, country FROM company`)).rows[0]),
      withTenant(this.deps.db, req.tenantId, async (tx) => (await tx.query(`SELECT common_mailbox_address, timezone, managers_enabled, aqeel_enabled FROM company_setting`)).rows[0]),
      mfaStatus(this.deps.db, req.tenantId, s.id),
    ]);
    const csrf = csrfFor(req.sessionToken);
    return {
      user: { id: s.id, email: s.email, displayName: s.displayName, handle: s.handle, role: s.role, alsoCoordinator: s.alsoCoordinator, language: s.language, sanctionsReviewer: s.sanctionsReviewer, mfaSetupRequired: s.mfaSetupRequired },
      company, csrf,
      settings: { commonMailbox: s.role === 'admin' || s.role === 'coordinator' || s.alsoCoordinator ? settings?.common_mailbox_address ?? null : null, timezone: settings?.timezone ?? 'Asia/Qatar', managersEnabled: !!settings?.managers_enabled, aqeelEnabled: settings?.aqeel_enabled !== false },
      mfa: { enabled: mfa.enabled, pending: mfa.pending, recoveryLeft: mfa.recovery_left, requiredByCompany: mfa.required_by_company, requiredForRole: needsStaffMfa(s.role) },
    };
  }

  /** "Your account was locked on <time> after N wrong attempts from <n> sources": the newest lock the person has not been told about, once (it is marked seen as it is read), or `{ notice: null }`. No email is ever sent for a lock. */
  @Get('me/lockout-notice')
  async lockoutNotice(@Req() req: AuthedRequest) {
    return { notice: await takeLockoutNotice(this.deps.db, req.tenantId, req.session.id, this.deps.now()) };
  }

  @Patch('me')
  async patchMe(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = parse(z.object({ displayName: z.string().trim().min(1).max(120).optional(), language: z.enum(['en', 'ar']).optional(), handle: z.string().trim().toLowerCase().nullable().optional() }).strict(), body);
    try { await withTenant(this.deps.db, req.tenantId, (tx) => updateProfile(tx, req.session.id, b)); } catch (e) { return authHttp(e); }
    return { ok: true };
  }

  @Post('me/password') @HttpCode(200)
  async password(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = parse(z.object({ current: z.string().max(400), next: z.string().max(400) }), body);
    try { await changePassword(this.deps.db, req.tenantId, req.session.id, b.current, b.next, req.session.sessionId); } catch (e) { return authHttp(e); }
    return { ok: true };
  }

  @Post('me/mfa/start') @HttpCode(200)
  async mfaStart(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = parse(z.object({ password: z.string().max(400) }), body);
    try { return await startMfaSetup(this.deps.db, req.tenantId, req.session.id, req.session.email, b.password); } catch (e) { return authHttp(e); }
  }

  @Post('me/mfa/confirm') @HttpCode(200)
  async mfaConfirm(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = parse(z.object({ code: z.string().max(40) }), body);
    try { return { recoveryCodes: await confirmMfaSetup(this.deps.db, req.tenantId, req.session.id, b.code, this.deps.now()) }; } catch (e) { return authHttp(e); }
  }

  @Post('me/mfa/disable') @HttpCode(200)
  async mfaDisable(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = parse(z.object({ code: z.string().max(40), password: z.string().max(400) }), body);
    if (needsStaffMfa(req.session.role)) throw new Coded(403, 'mfa_required_for_role', 'Two-step sign-in cannot be turned off for an Owner or an Admin.');
    // the password is re-checked first (a stolen session proves nothing about it)
    const { passwordMatches } = await import('@spot/access');
    if (!(await passwordMatches(this.deps.db, req.session.id, b.password, this.deps.now()))) throw new Coded(401, 'invalid', 'Your password is not right.');
    try { await disableMfa(this.deps.db, req.tenantId, req.session.id, b.code, this.deps.now()); } catch (e) { return authHttp(e); }
    return { ok: true };
  }
}

