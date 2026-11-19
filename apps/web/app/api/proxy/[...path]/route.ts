import { type NextRequest } from 'next/server';
import { publicOrigin } from '../../../../lib/public-origin';

/**
 * Browser -> API proxy. Forwards the session cookie and the CSRF header; passes Set-Cookie back.
 * Changing requests must come from this site (Origin check), on top of the API's CSRF token check.
 * No token is held here: the API decides who the caller is from their own session.
 */
async function forward(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    const origin = req.headers.get('origin');
    // TRUSTED_ORIGINS: extra comma-separated origins allowed to make changes (e.g. a dev tunnel URL).
    const trusted = (process.env.TRUSTED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    if (origin && origin !== req.nextUrl.origin && origin !== publicOrigin(req) && !trusted.includes(origin)) return Response.json({ message: 'Cross-site request refused.' }, { status: 403 });
  }
  const url = `${process.env.API_URL ?? 'http://localhost:4000'}/${path.map(encodeURIComponent).join('/')}${req.nextUrl.search}`;
  const headers: Record<string, string> = {};
  for (const h of ['cookie', 'content-type', 'x-csrf-token', 'idempotency-key', 'user-agent']) {
    const v = req.headers.get(h);
    if (v) headers[h] = v;
  }
  const fwd = req.headers.get('x-forwarded-for');
  headers['x-forwarded-for'] = fwd ?? '127.0.0.1';
  const res = await fetch(url, {
    method: req.method,
    headers,
    body: req.method === 'GET' || req.method === 'HEAD' ? undefined : await req.arrayBuffer(),
    cache: 'no-store',
    signal: req.signal,
    redirect: 'manual',
  });
  const out = new Headers({ 'content-type': res.headers.get('content-type') ?? 'application/json', 'cache-control': 'no-store' });
  for (const h of ['content-disposition']) {
    const v = res.headers.get(h);
    if (v) out.set(h, v);
  }
  for (const c of res.headers.getSetCookie()) out.append('set-cookie', c);
  return new Response(res.body, { status: res.status, headers: out });
}
export { forward as GET, forward as POST, forward as PUT, forward as PATCH, forward as DELETE };
