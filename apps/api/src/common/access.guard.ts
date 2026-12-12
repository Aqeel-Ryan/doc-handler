import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { accessText, mayWrite } from '@spot/access';
import { Coded } from './errors.ts';
import type { AuthedRequest } from './auth.guard.ts';

/**
 * The company's ACCESS PERIOD on every request that changes something (decision 74). After a company's end date, while it is suspended, or before it starts, its people can still sign in, see
 * their RFQs and export their data, but cannot create or send anything: every POST, PUT, PATCH and DELETE is refused with one plain sentence (403 `access_read_only`), except the few below.
 * The state comes from the session (packages/access/src/access-period.ts, one pure function). Registered after AuthGuard; a request with no session (sign-in, the operator's routes) is not its business.
 * Reads (GET) are never refused here. A closed company has no session at all (sessionUser) and cannot sign in.
 */
const OPEN = [
  /^\/auth\/sign-out$/,                        // leaving
  /^\/dataset\/export$/,                       // the Owner's export of the company's own data (decision 47)
  /^\/alerts\/read$/,                          // marking a notice as read changes nothing of the company's work
  /^\/me(\/.*)?$/,                              // the person's own account: password, two-step sign-in, language
];
/** Routes that change something although they are GET: the mail provider's sign-in (start and callback) makes or changes a mailbox connection. They are refused like any change. */
const CHANGES_BY_GET = [/^\/mailboxes\/(google|microsoft)\/(start|callback)$/];
export const isOpenWhenReadOnly = (method: string, path: string): boolean => {
  const p = path.split('?')[0]!;
  if (CHANGES_BY_GET.some((r) => r.test(p))) return false;
  return ['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase()) || OPEN.some((r) => r.test(p));
};

@Injectable()
export class AccessGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const s = req.session;
    if (!s || mayWrite(s.access)) return true;
    if (isOpenWhenReadOnly(req.method, String(req.path ?? req.url))) return true;
    throw new Coded(403, 'access_read_only', accessText(s.access) ?? 'Your company\'s access does not allow this.', { state: s.access });
  }
}
