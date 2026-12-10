import { type NextRequest } from 'next/server';
import { publicOrigin } from '../../../../lib/public-origin';

/**
 * Browser -> API proxy. Forwards the session cookie and the CSRF header; passes status, body and Set-Cookie back.
 * Changing requests must come from this site (Origin check), on top of the API's CSRF token check.
 * No token is held here: the API decides who the caller is from their own session.
 */
async function forward(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    const origin = req.headers.get('origin');
    // TRUSTED_ORIGINS: extra comma-separated origins allowed to make changes (e.g. a dev tunnel URL).
    const trusted = (process.env.TRUSTED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    if (origin && origin !== req.nextUrl.origin && origin !== publicOrigin(req) && !trusted.includes(origin)) return Response.json({ error: { code: 'cross_site', message: 'Cross-site request refused.', params: {} } }, { status: 403 });
  }
  const url = `${process.env.API_URL ?? 'http://127.0.0.1:4110'}/${path.map(encodeURIComponent).join('/')}${req.nextUrl.search}`;
  const headers: Record<string, string> = {};
  for (const h of ['cookie', 'content-type', 'x-csrf-token', 'user-agent', 'x-aqeel-card']) {
    const v = req.headers.get(h);
    if (v) headers[h] = v;
  }
  // The browser's address, worked out HERE from the one hop the platform's front end appends (the last entry), never from what the browser wrote in the rest of the header, and handed to the API
  // with the secret the two services share. The API believes it only with that secret. No x-spot-* header from the browser is forwarded.
  const chain = (req.headers.get('x-forwarded-for') ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  const ip = process.env.NODE_ENV === 'production' ? chain[chain.length - 1] : chain[0];
  headers['x-forwarded-for'] = ip ?? '127.0.0.1';
  if (ip && process.env.INTERNAL_PROXY_SECRET) { headers['x-spot-client-ip'] = ip; headers['x-spot-proxy-secret'] = process.env.INTERNAL_PROXY_SECRET; }
  let res: Response;
  try {
    res = await fetch(url, {
      method: req.method,
      headers,
      body: req.method === 'GET' || req.method === 'HEAD' ? undefined : await req.arrayBuffer(),
      cache: 'no-store',
      signal: req.signal,
      redirect: 'manual',
    });
  } catch {
    return Response.json({ error: { code: 'unavailable', message: 'The service is not answering. Try again in a moment.', params: {} } }, { status: 502 });
  }
  const out = new Headers({ 'content-type': res.headers.get('content-type') ?? 'application/json', 'cache-control': 'no-store' });
  for (const h of ['content-disposition', 'content-security-policy', 'x-content-type-options']) {
    const v = res.headers.get(h);
    if (v) out.set(h, v);
  }
  // A redirect from the API (the mail provider's sign-in comes back through here and ends in a redirect to the Mailboxes page) must keep its destination, or the browser shows the redirect's text instead of following it.
  if (res.status >= 300 && res.status < 400) { const to = res.headers.get('location'); if (to) out.set('location', to); }
  for (const c of res.headers.getSetCookie()) out.append('set-cookie', c);
  const bodyless = res.status === 204 || res.status === 205 || res.status === 304;
  return new Response(bodyless ? null : res.body, { status: res.status, headers: out });
}
export { forward as GET, forward as POST, forward as PUT, forward as PATCH, forward as DELETE };
