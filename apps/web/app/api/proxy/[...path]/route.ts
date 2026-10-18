import { type NextRequest } from 'next/server';

/** Browser -> API proxy that attaches the server-held token. Only API paths are reachable. */
async function forward(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  const url = `${process.env.API_URL ?? 'http://localhost:4000'}/${path.map(encodeURIComponent).join('/')}${req.nextUrl.search}`;
  const headers: Record<string, string> = { Authorization: `Bearer ${process.env.API_TOKEN ?? 'dev-token'}`, 'x-user': 'web' };
  const ct = req.headers.get('content-type');
  if (ct) headers['content-type'] = ct;
  const res = await fetch(url, {
    method: req.method,
    headers,
    body: req.method === 'GET' ? undefined : await req.arrayBuffer(),
    cache: 'no-store',
  });
  return new Response(res.body, {
    status: res.status,
    headers: { 'content-type': res.headers.get('content-type') ?? 'application/json' },
  });
}
export { forward as GET, forward as POST, forward as PATCH, forward as DELETE };
