import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { createHmac } from 'node:crypto';
import { operatorSession, sameHash, type OperatorSession } from '@spot/access';
import { readCookie } from '../../common/auth.guard.ts';
import { DEPS, type Deps } from '../../common/deps.ts';
import { Coded } from '../../common/errors.ts';

/**
 * The operator's own guard (decision 73). It reads ONLY the operator's cookie and ONLY the operator's session table (through the operator's database role): a company person's session cookie is not
 * looked at here, and the company guard never looks at this cookie. The routes of the operator are marked public for the COMPANY guard (they have no company session) and carry this guard instead.
 */
export interface OperatorRequest extends Request { operator: OperatorSession; operatorToken: string }

const PROD = () => process.env.NODE_ENV === 'production';
export const OPERATOR_COOKIE = () => (PROD() ? '__Host-spot_operator' : 'spot_operator');
export const operatorCsrfFor = (token: string) => createHmac('sha256', 'spot-operator-csrf-v1').update(token).digest('base64url');

@Injectable()
export class OperatorGuard implements CanActivate {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<OperatorRequest>();
    const db = this.deps.operatorDb;
    if (!db) throw new Coded(503, 'unavailable', 'The operator console is not set up on this server.');
    const cookie = readCookie(req, OPERATOR_COOKIE());
    const s = cookie ? await operatorSession(db, cookie, this.deps.now()) : null;
    if (!cookie || !s) throw new Coded(401, 'unauthenticated', 'Please sign in.');
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      const presented = String(req.headers['x-csrf-token'] ?? '');
      if (!presented || !sameHash(presented, operatorCsrfFor(cookie))) throw new Coded(403, 'csrf', 'Your page is out of date. Reload it and try again.');
    }
    Object.assign(req, { operator: s, operatorToken: cookie });
    return true;
  }
}
