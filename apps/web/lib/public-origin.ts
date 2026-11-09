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
  return `${proto}://${host}`;
}
