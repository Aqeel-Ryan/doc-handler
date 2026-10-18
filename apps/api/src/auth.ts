import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';

/**
 * Phase 1 single-tenant auth: static bearer tokens mapped to a tenant (API_TOKENS=token:tenantId,...).
 * Replaced by OIDC (Entra ID) in Phase 3. The tenant id set here is the ONLY source of tenant
 * scope for every query (via withTenant -> RLS).
 */
export interface AuthedRequest {
  tenantId: string;
  actor: string;
  headers: Record<string, string | string[] | undefined>;
}

function tokens(): Array<[Buffer, string]> {
  return (process.env.API_TOKENS ?? '').split(',').filter(Boolean).map((pair) => {
    const i = pair.lastIndexOf(':');
    return [Buffer.from(pair.slice(0, i)), pair.slice(i + 1)];
  });
}

@Injectable()
export class TokenGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest();
    if (req.path === '/health' || req.path === '/openapi.json') return true;
    const h = String(req.headers.authorization ?? '');
    const presented = Buffer.from(h.startsWith('Bearer ') ? h.slice(7) : '');
    for (const [tok, tenant] of tokens()) {
      if (tok.length === presented.length && timingSafeEqual(tok, presented)) {
        req.tenantId = tenant;
        req.actor = `user:${String(req.headers['x-user'] ?? 'api')}`.slice(0, 80);
        return true;
      }
    }
    throw new UnauthorizedException();
  }
}
