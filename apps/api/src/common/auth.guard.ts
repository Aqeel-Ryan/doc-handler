import { CanActivate, ExecutionContext, ForbiddenException, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import type { Request, Response } from 'express';
import { sameHash, serviceFromToken, sessionUser, sha256, type Principal, type ServicePrincipal, type SessionUser } from '@marsa/access';
import type { Deps } from '@marsa/module-consistency';

/**
 * Every request is a signed-in person (session cookie) or a service login (bearer token). The tenant
 * comes only from that principal, never from the request. Any x-user header is ignored.
 * Cookie requests that change something must carry the CSRF token (x-csrf-token) issued at sign-in.
 */
export interface AuthedRequest {
  tenantId: string;
  actor: string;
  principal: Principal;
  session: SessionUser | null;
  service: ServicePrincipal | null;
  sessionToken: string | null;
  headers: Record<string, string | string[] | undefined>;
  ip?: string;
  method: string;
  path: string;
}

export const DEPS = Symbol('DEPS');

const PROD = () => process.env.NODE_ENV === 'production';
export const SESSION_COOKIE = () => (PROD() ? '__Host-marsa_session' : 'marsa_session');
export const CSRF_COOKIE = () => (PROD() ? '__Host-marsa_csrf' : 'marsa_csrf');

const PUBLIC = [/^\/health$/, /^\/openapi\.json$/, /^\/auth\/(sign-in|sign-in\/mfa|config|register|forgot-password)$/, /^\/auth\/(invite|verify-email|reset-password)\/[^/]+$/, /^\/operator(\/|$)/, /^\/webhooks\/(whatsapp|telegram|inbound-email)$/];

export function readCookie(req: { headers: Record<string, string | string[] | undefined> }, name: string): string | null {
  const raw = String(req.headers.cookie ?? '');
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

/** httpOnly + Secure + SameSite=Lax session cookie; the CSRF cookie is readable by the page (double submit). */
export function setSessionCookies(res: Response, s: { sessionToken: string; csrfToken: string; expiresAt: Date }) {
  // Secure everywhere: browsers accept Secure cookies on http://localhost. COOKIE_INSECURE_DEV=1 (never in
  // production) allows plain http on a LAN address, e.g. to try the phone camera from a real phone.
  const secure = PROD() || process.env.COOKIE_INSECURE_DEV !== '1';
  const base = { secure, sameSite: 'lax' as const, path: '/', expires: s.expiresAt };
  res.cookie(SESSION_COOKIE(), s.sessionToken, { ...base, httpOnly: true });
  res.cookie(CSRF_COOKIE(), s.csrfToken, { ...base, httpOnly: false });
}

export function clearSessionCookies(res: Response) {
  const secure = PROD() || process.env.COOKIE_INSECURE_DEV !== '1';
  for (const name of [SESSION_COOKIE(), CSRF_COOKIE()]) res.clearCookie(name, { path: '/', secure, sameSite: 'lax' });
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<Request & AuthedRequest>();
    if (PUBLIC.some((re) => re.test(req.path))) return true;

    const cookie = readCookie(req, SESSION_COOKIE());
    if (cookie) {
      const s = await sessionUser(this.deps.db, cookie, this.deps.now());
      if (!s) throw new UnauthorizedException('Please sign in again.');
      if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
        const presented = String(req.headers['x-csrf-token'] ?? '');
        if (!presented || !sameHash(sha256(presented), s.csrfHash)) throw new ForbiddenException('Your page is out of date. Reload it and try again.');
      }
      Object.assign(req, {
        session: s, service: null, sessionToken: cookie, tenantId: s.tenantId, actor: `user:${s.userId}`,
        principal: { kind: 'user', userId: s.userId, tenantId: s.tenantId, role: s.role, department: s.department, functions: s.functions, capabilities: s.capabilities } satisfies Principal,
      });
      return true;
    }

    const h = String(req.headers.authorization ?? '');
    const svc = h.startsWith('Bearer ') ? await serviceFromToken(this.deps.db, h.slice(7)) : null;
    if (svc) {
      Object.assign(req, {
        session: null, service: svc, sessionToken: null, tenantId: svc.tenantId, actor: `service:${svc.name}`,
        principal: { kind: 'service', name: svc.name, tenantId: svc.tenantId, permissions: svc.permissions } satisfies Principal,
      });
      return true;
    }
    throw new UnauthorizedException('Please sign in.');
  }
}

/** Sliding window per client address for sign-in and the dev reset (in memory: one API process). */
export class RateLimiter {
  private readonly hits = new Map<string, number[]>();
  constructor(private readonly max: number, private readonly windowMs: number) {}
  allow(key: string, now = Date.now()): boolean {
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (recent.length >= this.max) { this.hits.set(key, recent); return false; }
    recent.push(now);
    this.hits.set(key, recent);
    if (this.hits.size > 10_000) this.hits.clear();
    return true;
  }
}
