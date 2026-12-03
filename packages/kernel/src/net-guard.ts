import { lookup as dnsLookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';

/**
 * The network guard, shared by everything that connects to an address a person typed (IMAP, SMTP, mail autoconfig in @marsa/mail, and a company's own TMS / data endpoints in
 * @marsa/module-workflow). One rule, one place:
 *
 *   - the host is RESOLVED, every answer is checked, and the connection is pinned to the checked address (a second DNS answer cannot swap it: no DNS rebinding);
 *   - a private, loopback, link-local (169.254.169.254 included), carrier-grade NAT, multicast, reserved or cloud-metadata address is refused, in every spelling (IPv4-mapped IPv6, NAT64, 6to4);
 *   - for a company's own endpoint (makeGuardedFetch) the check also runs on EVERY redirect, and the credentials are dropped when a redirect leaves the origin.
 *
 * Mail hosts are only refused in production (a development machine talks to fake local servers). A company's endpoint is refused everywhere, except in development and tests when the
 * operator sets TMS_ALLOW_PRIVATE=1 for a sandbox server; production ignores that switch (and refuses to start with it, see assertSafeAuthConfig).
 */
export class BlockedHost extends Error {}

// Two lists on purpose: net.BlockList also compares an IPv4 address with the IPv6 prefixes as if it were IPv4-mapped, so one shared list with ::ffff:0:0/96 in it would refuse every IPv4 address.
const blocked = new net.BlockList();
const blocked6 = new net.BlockList();
for (const [a, p] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24],
  ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blocked.addSubnet(a, p, 'ipv4');
for (const [a, p] of [
  ['::', 96], ['::ffff:0:0', 96], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8], ['2001:db8::', 32], ['100::', 64], ['2001::', 32], ['2002::', 16], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['::ffff:0:0:0', 96], ['3fff::', 20], ['5f00::', 16],
] as const) blocked6.addSubnet(a, p, 'ipv6');

/** Cloud metadata names, refused by name as well (their addresses are link-local, so also refused by address). */
export const METADATA_NAMES = new Set(['metadata.google.internal', 'metadata', 'instance-data', 'instance-data.ec2.internal', 'metadata.azure.internal']);

/**
 * true when the address must never be reached. Anything that is not an IP address counts as blocked. The IPv6 prefixes that only exist to carry an IPv4 address (mapped ::ffff:0:0/96,
 * compatible ::/96, NAT64 64:ff9b::/96, 6to4 2002::/16) are refused as a whole, whatever way they are spelled: no public server is reached through them.
 */
export function isBlockedAddress(ip: string): boolean {
  const bare = ip.replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  const v = net.isIP(bare);
  if (v === 4) return blocked.check(bare, 'ipv4');
  if (v !== 6) return true;
  return blocked6.check(bare, 'ipv6');
}

/** Production when EITHER the environment handed in OR the real process environment says so: a caller that passes a trimmed environment cannot make production look like development. */
const prodName = (v: string | undefined) => (v ?? '').trim().toLowerCase() === 'production';
export const isProduction = (env: NodeJS.ProcessEnv = process.env) => prodName(env.NODE_ENV) || prodName(process.env.NODE_ENV);

export interface GuardDns { lookup(host: string): Promise<Array<{ address: string; family: number }>> }
export const systemLookup: GuardDns = { lookup: (host) => dnsLookup(host, { all: true, verbatim: true }) };

const HOST_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

export interface ResolveOptions {
  /** Refuse private addresses even outside production (a company's own endpoint). */
  always?: boolean;
  /** Development and tests only: let a sandbox server on a private address through. Ignored in production. */
  allowPrivate?: boolean;
  dns?: GuardDns;
}

/** Resolves a host and returns the one address to connect to, or throws BlockedHost. */
export async function resolveGuarded(host: string, env: NodeJS.ProcessEnv = process.env, o: ResolveOptions = {}): Promise<string> {
  const h = host.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!h || (!HOST_RE.test(h) && !net.isIP(h))) throw new BlockedHost('That server name is not valid.');
  const enforce = (isProduction(env) || o.always === true) && !(o.allowPrivate === true && !isProduction(env));
  // For a company's own endpoint one message covers every refusal, so the answer cannot tell a person whether a name exists or where it points.
  const NOPE = new BlockedHost('That address cannot be used: it must be a server on the internet.');
  if (enforce && METADATA_NAMES.has(h)) throw o.always ? NOPE : new BlockedHost('That server is not allowed.');
  const addrs = net.isIP(h) ? [{ address: h, family: net.isIP(h) }] : await (o.dns ?? systemLookup).lookup(h).catch(() => []);
  if (!addrs.length) throw o.always ? NOPE : new BlockedHost(`MARSA could not find the server ${h}. Check the server name.`);
  // Every answer must be allowed: a mixed answer (one public, one private) is refused as a whole.
  if (enforce && addrs.some((a) => isBlockedAddress(a.address))) throw o.always ? NOPE : new BlockedHost('That server is on a private or internal network. MARSA only connects to servers on the internet.');
  // IPv4 first: the most widely reachable choice for servers that publish both.
  return [...addrs].sort((x, y) => (x.family === y.family ? 0 : x.family === 4 ? -1 : 1))[0]!.address;
}

// ───────────────────────── a company's own endpoint ─────────────────────────

export interface GuardCall { ca?: string | Buffer; url: URL; address: string; method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal; timeoutMs: number; maxBytes: number }
export interface GuardReply { status: number; statusText: string; headers: Record<string, string>; body: Buffer }
/** The socket work, replaceable in tests: it is only ever handed an address that has already been checked, and connects to THAT address. */
export type GuardTransport = (c: GuardCall) => Promise<GuardReply>;

export interface GuardedFetchOptions {
  env?: NodeJS.ProcessEnv;
  dns?: GuardDns;
  transport?: GuardTransport;
  /** An extra certificate authority to trust, for a test server with its own certificate. Never read from the environment. */
  ca?: string | Buffer;
  /** Redirects followed, each one checked again. Default 3. */
  maxRedirects?: number;
  /** The response is cut off, and the call fails, above this many bytes. Default 5 MB. */
  maxBytes?: number;
  timeoutMs?: number;
}

/** TLS (or plain http for a sandbox) to the already-checked address; the certificate is verified for the host name the company typed. */
export const socketTransport: GuardTransport = (c) => new Promise((resolve, reject) => {
  const { url } = c;
  const lib = (url.protocol === 'https:' ? https : http) as typeof https;
  const h = { ...c.headers, host: url.host, ...(c.body !== undefined ? { 'content-length': String(Buffer.byteLength(c.body)) } : {}) };
  const req = lib.request({
    host: c.address, port: url.port || (url.protocol === 'https:' ? 443 : 80), method: c.method, path: `${url.pathname}${url.search}`, headers: h,
    ...(url.protocol === 'https:' ? { servername: net.isIP(url.hostname.replace(/^\[|\]$/g, '')) ? undefined : url.hostname } : {}), timeout: c.timeoutMs, signal: c.signal, ...(c.ca ? { ca: c.ca } : {}),
  }, (res) => {
    const chunks: Buffer[] = []; let size = 0;
    res.on('data', (d: Buffer) => { size += d.length; if (size > c.maxBytes) req.destroy(new BlockedHost('The answer is too large.')); else chunks.push(d); });
    res.on('end', () => resolve({ status: res.statusCode ?? 0, statusText: res.statusMessage ?? '', headers: Object.fromEntries(Object.entries(res.headers).map(([k, v]) => [k, Array.isArray(v) ? v.join(', ') : String(v ?? '')])), body: Buffer.concat(chunks) }));
    res.on('error', reject);
  });
  req.on('timeout', () => req.destroy(new Error('The server did not answer in time.')));
  req.on('error', reject);
  if (c.body !== undefined) req.write(c.body);
  req.end();
});

/** The only headers that survive a redirect to another origin. The company chooses the NAME of its key header, so a list of credential names cannot be complete: everything else is dropped. */
const CROSS_ORIGIN_KEEP = new Set(['accept', 'content-type', 'idempotency-key', 'user-agent']);

/**
 * A `fetch` for a company's own endpoint (the shape callers already inject, so tests can still replace it). Per call, and per redirect hop: https only; the host is resolved and every answer
 * checked; the TLS connection goes to the checked address with the host name as the server name, so the certificate is verified for the name the company typed and DNS cannot be swapped.
 * A POST is only re-sent on a 307 or 308 (the same method and body); any other redirect of a POST is an error. The body is read up to maxBytes.
 */
export function makeGuardedFetch(o: GuardedFetchOptions = {}): typeof fetch {
  const env = o.env ?? process.env;
  const allowPrivate = env.TMS_ALLOW_PRIVATE === '1' && !isProduction(env);
  const maxRedirects = o.maxRedirects ?? 3, maxBytes = o.maxBytes ?? 5_000_000, timeoutMs = o.timeoutMs ?? 15_000;

  const transport = o.transport ?? socketTransport;
  const hop = async (url: URL, method: string, headers: Record<string, string>, body: string | undefined, signal: AbortSignal | undefined): Promise<GuardReply> => {
    if (url.protocol !== 'https:' && !(allowPrivate && url.protocol === 'http:')) throw new BlockedHost('The address must start with https://.');
    if (url.username || url.password) throw new BlockedHost('The address may not contain a user name or password.');
    const address = await resolveGuarded(url.hostname, env, { always: true, allowPrivate, dns: o.dns });
    return transport({ url, address, method, headers, body, signal, timeoutMs, maxBytes, ca: o.ca });
  };

  return (async (input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> => {
    let url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url);
    const method = (init?.method ?? 'GET').toUpperCase();
    let headers: Record<string, string> = {};
    const given = init?.headers;
    if (given instanceof Headers) given.forEach((v, k) => { headers[k.toLowerCase()] = v; });
    else if (Array.isArray(given)) for (const [k, v] of given) headers[k!.toLowerCase()] = v!;
    else for (const [k, v] of Object.entries((given ?? {}) as Record<string, string>)) headers[k.toLowerCase()] = String(v);
    delete headers.host;
    const body = typeof init?.body === 'string' ? init.body : undefined;
    for (let n = 0; ; n++) {
      const r = await hop(url, method, headers, body, init?.signal ?? undefined);
      const loc = r.headers.location;
      if ([301, 302, 303, 307, 308].includes(r.status) && loc) {
        if (n >= maxRedirects) throw new BlockedHost('The server redirected too many times.');
        if (method !== 'GET' && method !== 'HEAD' && ![307, 308].includes(r.status)) throw new BlockedHost('The server answered a POST with a redirect, which is not followed.');
        const next = new URL(loc, url);           // the next address is checked from the top (https, user info, resolve, every answer, pinned) on the next turn
        if (next.origin !== url.origin) headers = Object.fromEntries(Object.entries(headers).filter(([k]) => CROSS_ORIGIN_KEEP.has(k)));
        url = next;
        continue;
      }
      const nullBody = [101, 204, 205, 304].includes(r.status) || method === 'HEAD';
      return new Response(nullBody ? null : new Uint8Array(r.body), { status: r.status, statusText: r.statusText, headers: r.headers });
    }
  }) as typeof fetch;
}
