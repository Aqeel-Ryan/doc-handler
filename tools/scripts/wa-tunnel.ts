// DEVELOPMENT ONLY: makes the dev stack reachable for a real WhatsApp test on your phone (docs/WHATSAPP-SETUP.md).
//   pnpm wa:tunnel
// Starts two cloudflared quick tunnels (no Cloudflare account needed):
//   1. the webhook: a small local proxy that passes only GET and POST on /webhooks/whatsapp to the API, with the
//      body untouched (Meta's signature covers the raw bytes), and answers 404 to everything else;
//   2. the web app, so "Check and send" and the other links open on the phone (behind sign-in).
// Prints the callback URL for Meta and the WEB_ORIGIN / TRUSTED_ORIGINS lines, then checks both from the outside.
// Ctrl+C stops everything. Reads only PORT and WEB_PORT from the environment; prints no secrets.
// Exits 1 when cloudflared is missing, a dev server is down, or a tunnel stops on its own.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { loadEnv } from '../../packages/db/src/env.ts';
import { closedProbe, MAX_WEBHOOK_BYTES, quickTunnelUrl, summary, verdictLine, WEBHOOK_PATH, webhookAllowed, webhookProbe, webProbe } from './wa-tunnel-lib.ts';

loadEnv();
if (process.env.NODE_ENV === 'production') throw new Error('wa:tunnel is for development only');

const API = `http://127.0.0.1:${Number(process.env.PORT ?? 4000)}`;
const WEB = `http://127.0.0.1:${Number(process.env.WEB_PORT ?? 3000)}`;

function fail(lines: string[]): never {
  for (const l of lines) console.error(l);
  process.exit(1);
}

// 1. cloudflared on PATH.
const version = spawnSync('cloudflared', ['--version'], { encoding: 'utf8' });
if (version.error || version.status !== 0) {
  fail([
    'cloudflared was not found on PATH. Install it, then run pnpm wa:tunnel again:',
    '  https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/',
    '  (Fedora: the cloudflared .rpm from that page, then: cloudflared --version)',
  ]);
}

// 2. Both dev servers answer locally (pnpm dev runs them; this script never starts them).
async function status(url: string, timeoutMs = 5000): Promise<number | null> {
  try {
    const r = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
    await r.body?.cancel();
    return r.status;
  } catch {
    return null;
  }
}
const [apiUp, webUp] = await Promise.all([status(`${API}${WEBHOOK_PATH}`), status(`${WEB}/sign-in`)]);
if (apiUp === null || webUp === null) {
  fail([
    ...(apiUp === null ? [`The API does not answer at ${API}.`] : []),
    ...(webUp === null ? [`The web app does not answer at ${WEB}.`] : []),
    'Start the dev stack in its own window first (pnpm dev), then run pnpm wa:tunnel again.',
  ]);
}

// 3. The webhook-only proxy, on a free local port.
const proxy = http.createServer((req, res) => {
  if (!webhookAllowed(req.method, req.url)) {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
    req.resume();
    return;
  }
  if (Number(req.headers['content-length'] ?? 0) > MAX_WEBHOOK_BYTES) {
    res.writeHead(413, { 'content-type': 'text/plain' }).end('Too large');
    req.resume();
    return;
  }
  const headers: http.OutgoingHttpHeaders = {};
  for (const h of ['content-type', 'content-length', 'x-hub-signature-256', 'user-agent']) {
    const v = req.headers[h];
    if (v !== undefined) headers[h] = v;
  }
  const up = http.request(`${API}${req.url}`, { method: req.method, headers }, (r) => {
    res.writeHead(r.statusCode ?? 502, { 'content-type': r.headers['content-type'] ?? 'text/plain' });
    r.pipe(res);
  });
  up.on('error', () => {
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain' });
    res.end('The API is not answering');
  });
  req.pipe(up);
});
await new Promise<void>((ok) => proxy.listen(0, '127.0.0.1', ok));
const proxyUrl = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;

// 4. Two quick tunnels; each prints its public address once it is up.
const children: ChildProcess[] = [];
let stopping = false;
function stop(code: number) {
  if (stopping) return;
  stopping = true;
  for (const c of children) c.kill('SIGTERM');
  proxy.close();
  process.exitCode = code;
  setTimeout(() => process.exit(code), 3000).unref();
}
process.on('SIGINT', () => { console.log('\nStopping the tunnels.'); stop(0); });
process.on('SIGTERM', () => stop(0));

function tunnel(name: string, target: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const c = spawn('cloudflared', ['tunnel', '--no-autoupdate', '--url', target], { stdio: ['ignore', 'pipe', 'pipe'] });
    children.push(c);
    let seen = '';
    let found = false;
    const onData = (b: Buffer) => {
      if (found) return;
      seen = (seen + b.toString()).slice(-20_000);
      const url = quickTunnelUrl(seen);
      if (url) { found = true; resolve(url); }
    };
    c.stdout!.on('data', onData);
    c.stderr!.on('data', onData);
    c.on('exit', (code) => {
      if (!found) reject(new Error(`the ${name} tunnel stopped before it was up (cloudflared exit ${code}). Last output:\n${seen.trim().split('\n').slice(-5).join('\n')}`));
      else if (!stopping) { console.error(`\nThe ${name} tunnel stopped (cloudflared exit ${code}). Run pnpm wa:tunnel again.`); stop(1); }
    });
    setTimeout(() => { if (!found) reject(new Error(`the ${name} tunnel gave no address within 60 seconds`)); }, 60_000).unref();
  });
}

let hookBase: string, webBase: string;
try {
  [hookBase, webBase] = await Promise.all([tunnel('webhook', proxyUrl), tunnel('web', WEB)]);
} catch (e) {
  stop(1);
  fail([`Could not start the tunnels: ${e instanceof Error ? e.message : String(e)}`]);
}
console.log(summary(hookBase, webBase).join('\n'));

// 5. Check both from the outside. A new trycloudflare name can take a little while to resolve, so retry.
async function settled(url: string, done: (s: number | null) => boolean): Promise<number | null> {
  let s: number | null = null;
  for (let i = 0; i < 12 && !stopping; i++) {
    s = await status(url, 10_000);
    if (done(s)) return s;
    await new Promise((r) => setTimeout(r, 5000));
  }
  return s;
}
const wrong = randomBytes(12).toString('hex');
const [hook, closed, web] = await Promise.all([
  settled(`${hookBase}${WEBHOOK_PATH}?hub.mode=subscribe&hub.verify_token=${wrong}&hub.challenge=probe`, (s) => s === 403 || s === 404),
  settled(`${hookBase}/me`, (s) => s === 404),
  settled(`${webBase}/sign-in`, (s) => s === 200),
]);
if (!stopping) {
  console.log('\nChecks from the outside:');
  for (const v of [webhookProbe(hook), closedProbe(closed), webProbe(web)]) console.log(verdictLine(v));
  console.log('\nAnyone with the web URL reaches the sign-in page: synthetic data only (D-08). Stop the tunnel when you are done.');
}
