import type { NextRequest } from 'next/server';

/**
 * The origin the browser used (e.g. https://x.trycloudflare.com). Behind a tunnel or reverse proxy,
 * req.nextUrl carries the local host (localhost:3000), so prefer the forwarded host and scheme.
 * Edge-safe: used by the middleware and the API proxy.
 */
export function publicOrigin(req: NextRequest): string {
  const first = (v: string | null) => v?.split(',')[0]?.trim() || null;
  const host = first(req.headers.get('x-forwarded-host')) ?? first(req.headers.get('host')) ?? req.nextUrl.host;
  const proto = first(req.headers.get('x-forwarded-proto')) ?? req.nextUrl.protocol.replace(':', '');
  // Next dev sends x-forwarded-host without the port (it goes in x-forwarded-port): keep a non-default one.
  const port = first(req.headers.get('x-forwarded-port'));
  // Behind an https tunnel the port Next reports is the local one (3000), not the one the browser used: never add it to https.
  const withPort = !host.includes(':') && port && proto !== 'https' && port !== '80' && port !== '443' ? `${host}:${port}` : host;
  return `${proto}://${withPort}`;
}
