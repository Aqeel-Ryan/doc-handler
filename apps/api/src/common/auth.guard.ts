import { CanActivate, ExecutionContext, Inject, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { sameHash, sessionUser, type SessionUser } from '@spot/access';
import { Coded } from './errors.ts';
import { DEPS, type Deps } from './deps.ts';

/**
 * Every request is a signed-in person (session cookie). The company comes only from the session, never from the
 * request. A request that changes something must carry the CSRF token issued at sign-in (x-csrf-token).
 */
export interface AuthedRequest extends Request { session: SessionUser; tenantId: string; actor: string; sessionToken: string }

/** The CSRF token is derived from the (HttpOnly) session token, so every tab gets the same one and a page script cannot compute it. */
export const csrfFor = (sessionToken: string) => createHmac('sha256', 'spot-csrf-v1').update(sessionToken).digest('base64url');

/** What an Admin or Owner without two-step sign-in may still reach: their own account (including the setup) and sign-out. */
const MFA_SETUP_ROUTES = /^\/(me(\/.*)?|auth\/sign-out)$/;

export const PUBLIC_KEY = 'spot:public';
/** Marks a route that needs no session (health, sign-in, invite accept). */
export const Public = () => SetMetadata(PUBLIC_KEY, true);

const PROD = () => process.env.NODE_ENV === 'production';
export const DEVICE_COOKIE_NAME = () => (PROD() ? '__Host-spot_device' : 'spot_device');
export const SESSION_COOKIE = () => (PROD() ? '__Host-spot_session' : 'spot_session');
const secureCookies = () => PROD() || process.env.COOKIE_INSECURE_DEV !== '1';

export function readCookie(req: { headers: Record<string, string | string[] | undefined> }, name: string): string | null {
  for (const part of String(req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) { try { return decodeURIComponent(part.slice(i + 1).trim()); } catch { return null; } }   // a malformed value ("%") is ignored, never a 500
  }
  return null;
}
export function setSessionCookie(res: Response, s: { sessionToken: string; expiresAt: Date }) {
  res.cookie(SESSION_COOKIE(), s.sessionToken, { secure: secureCookies(), sameSite: 'lax', path: '/', expires: s.expiresAt, httpOnly: true });
}
/** The known-device cookie (docs/records/LOCKOUT-PROPOSAL.md): issued after a FULL sign-in, 60 days, HttpOnly, Secure; the API keeps only its hash. */
export function setDeviceCookie(res: Response, token: string) {
  res.cookie(DEVICE_COOKIE_NAME(), token, { secure: secureCookies(), sameSite: 'lax', path: '/', maxAge: 60 * 86_400_000, httpOnly: true });
}
export function clearSessionCookie(res: Response) {
  res.clearCookie(SESSION_COOKIE(), { path: '/', secure: secureCookies(), sameSite: 'lax' });
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(@Inject(DEPS) private readonly deps: Deps, @Inject(Reflector) private readonly reflector: Reflector) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, [ctx.getHandler(), ctx.getClass()])) return true;
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const cookie = readCookie(req, SESSION_COOKIE());
    const s = cookie ? await sessionUser(this.deps.db, cookie, this.deps.now()) : null;
    if (!cookie || !s) throw new Coded(401, 'unauthenticated', 'Please sign in.');
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      const presented = String(req.headers['x-csrf-token'] ?? '');
      if (!presented || !sameHash(presented, csrfFor(cookie))) throw new Coded(403, 'csrf', 'Your page is out of date. Reload it and try again.');
    }
    // Admin and Owner must have a second sign-in factor: until it is set up only the account routes (set it up, sign out, the person's own page) work.
    if (s.mfaSetupRequired && !MFA_SETUP_ROUTES.test(String(req.path ?? req.url).split('?')[0]!)) throw new Coded(403, 'mfa_setup_required', 'Set up two-step sign-in first. Owners and Admins need it before they can use the app.');
    Object.assign(req, { session: s, tenantId: s.tenantId, actor: `user:${s.id}`, sessionToken: cookie });
    return true;
  }
}

/**
 * The client address for throttling. The web service forwards the browser's address in x-spot-client-ip together with a secret both services
 * share (INTERNAL_PROXY_SECRET); the header is believed only with that secret. Without the secret configured, it is never believed
 * (a stranger could otherwise pick their own address and dodge the sign-in limits).
 */
/**
 * The client address ONLY when the trusted proxy vouched for it (the shared secret matched); null otherwise. In production the sign-in routes use this and FAIL CLOSED when it is null: with no vouched address
 * every visitor would be the proxy's address and every sign-in count would merge into one source (docs/records/LOCKOUT-PROPOSAL.md).
 */
export function trustedClientIp(req: { headers: Record<string, string | string[] | undefined> }): string | null {
  const secret = process.env.INTERNAL_PROXY_SECRET;
  const given = String(req.headers['x-spot-proxy-secret'] ?? '');
  const claimed = String(req.headers['x-spot-client-ip'] ?? '');
  return secret && claimed && given.length === secret.length && timingSafeEqual(Buffer.from(given), Buffer.from(secret)) ? claimed.slice(0, 80) : null;
}
export function clientIp(req: { ip?: string; headers: Record<string, string | string[] | undefined> }): string {
  const secret = process.env.INTERNAL_PROXY_SECRET;
  const given = String(req.headers['x-spot-proxy-secret'] ?? '');
  const claimed = String(req.headers['x-spot-client-ip'] ?? '');
  if (secret && claimed && given.length === secret.length && timingSafeEqual(Buffer.from(given), Buffer.from(secret))) return claimed.slice(0, 80);
  return req.ip ?? 'unknown';
}
