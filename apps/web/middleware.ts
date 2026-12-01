import { NextResponse, type NextRequest } from 'next/server';
import { publicOrigin } from './lib/public-origin';

const PUBLIC = ['/tools', '/operator', '/api/proxy/operator/', '/sign-in', '/register', '/modules-info', '/forgot-password', '/reset-password/', '/verify-email/', '/invite/', '/api/proxy/auth/', '/_next/', '/icon.svg', '/favicon'];

/** No session cookie: send the person to sign in. (The API still checks the session on every call.) */
export function middleware(req: NextRequest) {
  const p = req.nextUrl.pathname;
  if (PUBLIC.some((x) => p.startsWith(x))) return NextResponse.next();
  const has = req.cookies.get('marsa_session') ?? req.cookies.get('__Host-marsa_session');
  if (has) return NextResponse.next();
  if (p.startsWith('/api/')) return NextResponse.json({ message: 'Please sign in.' }, { status: 401 });
  // Redirect to the address the browser used, not req.nextUrl (localhost:3000 behind a tunnel).
  const search = p === '/' || p === '/today' ? '' : `?next=${encodeURIComponent(p + req.nextUrl.search)}`;
  return NextResponse.redirect(new URL(`/sign-in${search}`, publicOrigin(req)));
}

export const config = { matcher: ['/((?!_next/static|_next/image).*)'] };
