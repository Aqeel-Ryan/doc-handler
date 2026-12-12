import { NextResponse, type NextRequest } from 'next/server';
import { cspHeaders, mailImagesPath } from './lib/csp';
import { publicOrigin } from './lib/public-origin';

/** Pages and calls open without a session: sign-in, the invite page and its accept call, the health check, CSP reports and static files. */
const PUBLIC = ['/sign-in', '/forgot-password', '/reset-password/', '/invite/', '/api/proxy/auth/', '/api/proxy/invites/', '/api/proxy/health', '/api/csp-report', '/_next/', '/icon.svg', '/favicon'];

/** Puts the page's Content-Security-Policy on a response (lib/csp.ts). */
function withCsp(res: NextResponse, c: ReturnType<typeof cspHeaders>): NextResponse {
  res.headers.set('Content-Security-Policy', c.enforced);
  if (c.reportOnly) res.headers.set('Content-Security-Policy-Report-Only', c.reportOnly);
  return res;
}

/** The API names the session cookie `__Host-spot_session` in production and `spot_session` otherwise (apps/api/src/common/auth.guard.ts): the gate accepts both. */
export const SESSION_COOKIE_NAMES = ['__Host-spot_session', 'spot_session'] as const;
export const hasSession = (req: Pick<NextRequest, 'cookies'>): boolean => SESSION_COOKIE_NAMES.some((n) => !!req.cookies.get(n)?.value);

/** No session cookie: send the person to sign in. (The API still checks the session on every call.) */
export function middleware(req: NextRequest) {
  const p = req.nextUrl.pathname;
  // A fresh random value per request. Next.js reads it from the policy on the REQUEST and puts it on the scripts it writes.
  const nonce = btoa(crypto.randomUUID());
  const c = cspHeaders(nonce, { dev: process.env.NODE_ENV !== 'production', enforceScripts: process.env.CSP_SCRIPT_ENFORCE !== '0', mailImages: mailImagesPath(p) });
  const requestHeaders = new Headers(req.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('Content-Security-Policy', c.reportOnly ? c.reportOnly : c.enforced);
  // A customer's attachment is not a page: it keeps a policy that lets it do nothing (this header would otherwise replace the one the API sent).
  const res = gate(req, p, requestHeaders);
  if (ATTACHMENT.test(p)) { res.headers.set('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; sandbox"); return res; }
  return withCsp(res, c);
}
const ATTACHMENT = /^\/api\/proxy\/(rfqs\/[^/]+\/image-attachment|inbox\/[^/]+\/messages\/[^/]+\/attachments\/[^/]+)$/;

/** The operator console (round 7.1): its own cookie, its own sign-in page. A company person's cookie opens nothing here and the operator's cookie opens nothing of the company's. */
export const OPERATOR_COOKIE_NAMES = ['__Host-spot_operator', 'spot_operator'] as const;
export const hasOperatorSession = (req: Pick<NextRequest, 'cookies'>): boolean => OPERATOR_COOKIE_NAMES.some((n) => !!req.cookies.get(n)?.value);
const OPERATOR_PUBLIC = ['/operator/sign-in', '/api/proxy/operator/auth/'];
const isOperatorPath = (p: string) => p === '/operator' || p.startsWith('/operator/') || p.startsWith('/api/proxy/operator/');

function gate(req: NextRequest, p: string, requestHeaders: Headers): NextResponse {
  const next = () => NextResponse.next({ request: { headers: requestHeaders } });
  if (isOperatorPath(p)) {
    if (OPERATOR_PUBLIC.some((x) => p.startsWith(x)) || hasOperatorSession(req)) return next();
    if (p.startsWith('/api/')) return NextResponse.json({ error: { code: 'signed_out', message: 'Please sign in.', params: {} } }, { status: 401 });
    return NextResponse.redirect(new URL('/operator/sign-in', publicOrigin(req)));
  }
  if (PUBLIC.some((x) => p.startsWith(x))) return next();
  if (hasSession(req)) return next();
  if (p.startsWith('/api/')) return NextResponse.json({ error: { code: 'signed_out', message: 'Please sign in.', params: {} } }, { status: 401 });
  // Redirect to the address the browser used, not req.nextUrl (localhost behind a tunnel).
  const search = p === '/' || p === '/rfqs' || p === '/inbox' ? '' : `?next=${encodeURIComponent(p + req.nextUrl.search)}`;
  return NextResponse.redirect(new URL(`/sign-in${search}`, publicOrigin(req)));
}

export const config = { matcher: ['/((?!_next/static|_next/image).*)'] };
