// Cloudflare Worker: serves app.<domain> from the Cloud Run web service.
// Cloud Run in me-central1 has no custom-domain mapping, so Cloudflare sits in front and forwards
// each request to the run.app address. Replace this with the Google load balancer when traffic grows
// (see docs/DEPLOYMENT.md). The API is not exposed here: the web app reaches it through /api/proxy.
const ORIGIN = 'marsa-web-4tuz46zfsa-ww.a.run.app';

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const publicHost = url.host;
    const target = new URL(url.pathname + url.search, `https://${ORIGIN}`);

    const headers = new Headers(request.headers);
    headers.set('x-forwarded-host', publicHost);
    headers.set('x-forwarded-proto', 'https');
    // Cloud Run only sees Cloudflare's address, so pass the visitor's real one on for rate limits and sessions.
    const client = request.headers.get('cf-connecting-ip');
    if (client) headers.set('x-forwarded-for', client);

    const res = await fetch(target, {
      method: request.method,
      headers,
      body: ['GET', 'HEAD'].includes(request.method) ? undefined : request.body,
      redirect: 'manual',
    });

    // Keep redirects on our own domain instead of leaking the run.app address.
    const out = new Headers(res.headers);
    const loc = out.get('location');
    if (loc) out.set('location', loc.replace(`https://${ORIGIN}`, `https://${publicHost}`));
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers: out });
  },
};
