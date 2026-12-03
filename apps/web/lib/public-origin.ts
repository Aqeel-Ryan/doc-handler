import type { NextRequest } from 'next/server';

/**
 * The origin the browser used (e.g. https://x.trycloudflare.com). Behind a tunnel or reverse proxy,
 * req.nextUrl carries the local host (localhost:3000), so prefer the forwarded host and scheme.
 * Edge-safe: used by the middleware and the API proxy.
 */
export function publicOrigin(req: Pick<NextRequest, 'headers' | 'nextUrl'>): string {
  const first = (v: string | null) => v?.split(',')[0]?.trim() || null;
  const host = first(req.headers.get('x-forwarded-host')) ?? first(req.headers.get('host')) ?? req.nextUrl.host;
  const proto = first(req.headers.get('x-forwarded-proto')) ?? req.nextUrl.protocol.replace(':', '');
  // When a proxy sends no x-forwarded-port, Next fills it with its own listening port (3000). Over plain http Next
  // is what the browser reached, so that port is real (localhost or LAN): keep a non-default one when the host
  // lacks it. Over https a proxy ended TLS (next dev serves http only), so Next's port says nothing about the public
  // address; a proxy on an unusual port keeps it in Host. Adding it there sent tunnel sign-in redirects to
  // https://<name>.trycloudflare.com:3000, which never answers.
  const port = first(req.headers.get('x-forwarded-port'));
  const withPort = proto === 'http' && !host.includes(':') && port && port !== '80' ? `${host}:${port}` : host;
  return `${proto}://${withPort}`;
}
