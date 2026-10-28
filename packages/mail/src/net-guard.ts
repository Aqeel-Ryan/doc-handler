import { lookup as dnsLookup, resolveMx, resolveSrv } from 'node:dns/promises';
import https from 'node:https';
import net from 'node:net';

/**
 * Network guard for every host a person types or a lookup suggests (IMAP, SMTP, autoconfig).
 *
 * SSRF: in production a host that resolves to a private, loopback, link-local, carrier-grade NAT,
 * multicast, reserved or cloud-metadata address is refused (every resolved address is checked, and the
 * connection is pinned to the checked address so a second DNS answer cannot swap it). Development and
 * test allow them (local fake servers). Production = NODE_ENV=production.
 */

export class BlockedHost extends Error {}

const blocked = new net.BlockList();
for (const [a, p] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24],
  ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blocked.addSubnet(a, p, 'ipv4');
for (const [a, p] of [
  ['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8], ['2001:db8::', 32], ['100::', 64], ['2001::', 32], ['2002::', 16],
] as const) blocked.addSubnet(a, p, 'ipv6');

/** Cloud metadata names, refused by name as well (their addresses are link-local, so also refused by address). */
const METADATA_NAMES = new Set(['metadata.google.internal', 'metadata', 'instance-data', 'instance-data.ec2.internal', 'metadata.azure.internal']);

/** true when the address must never be reached from production. Also unpacks IPv4 inside IPv6 (mapped, NAT64). */
export function isBlockedAddress(ip: string): boolean {
  const v = net.isIP(ip);
  if (v === 4) return blocked.check(ip, 'ipv4');
  if (v !== 6) return true;
  const lower = ip.toLowerCase();
  const embedded = lower.match(/^(?:::ffff:|64:ff9b::)(\d+\.\d+\.\d+\.\d+)$/)?.[1];
  if (embedded) return blocked.check(embedded, 'ipv4');
  const hex = lower.match(/^(?:::ffff:|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (hex) {
    const n = (parseInt(hex[1]!, 16) << 16) | parseInt(hex[2]!, 16);
    return blocked.check([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.'), 'ipv4');
  }
  return blocked.check(ip, 'ipv6');
}

export const isProduction = (env: NodeJS.ProcessEnv = process.env) => env.NODE_ENV === 'production';

/** DNS, replaceable in tests (no live lookups there). */
export interface MailDns {
  lookup(host: string): Promise<Array<{ address: string; family: number }>>;
  mx(domain: string): Promise<Array<{ exchange: string; priority: number }>>;
  srv(name: string): Promise<Array<{ name: string; port: number; priority: number; weight: number }>>;
}
export const systemDns: MailDns = {
  lookup: (host) => dnsLookup(host, { all: true, verbatim: true }),
  mx: (d) => resolveMx(d),
  srv: (n) => resolveSrv(n),
};

/** Network seams for tests: DNS answers and HTTPS fetches for autoconfig. */
export const mailNet: { dns: MailDns; fetchText: (url: string) => Promise<string | null> } = {
  dns: systemDns,
  fetchText: (url) => guardedFetchText(url),
};

const HOST_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

/** Resolves a host and returns the one address to connect to, or throws BlockedHost. */
export async function resolveGuarded(host: string, env: NodeJS.ProcessEnv = process.env): Promise<string> {
  const h = host.trim().toLowerCase().replace(/\.$/, '');
  if (!h || (!HOST_RE.test(h) && !net.isIP(h))) throw new BlockedHost('That server name is not valid.');
  if (isProduction(env) && METADATA_NAMES.has(h)) throw new BlockedHost('That server is not allowed.');
  const addrs = net.isIP(h) ? [{ address: h, family: net.isIP(h) }] : await mailNet.dns.lookup(h).catch(() => []);
  if (!addrs.length) throw new BlockedHost(`MARSA could not find the server ${h}. Check the server name.`);
  // Every answer must be allowed: a mixed answer (one public, one private) is refused as a whole.
  if (isProduction(env) && addrs.some((a) => isBlockedAddress(a.address))) throw new BlockedHost('That server is on a private or internal network. MARSA only connects to mail servers on the internet.');
  // IPv4 first: the most widely reachable choice for mail servers that publish both.
  return [...addrs].sort((x, y) => (x.family === y.family ? 0 : x.family === 4 ? -1 : 1))[0]!.address;
}

const MAX_AUTOCONFIG_BYTES = 64 * 1024;

/**
 * GET over HTTPS only, through the guard, pinned to the checked address, certificate checked, no
 * redirects followed (a redirect cannot be validated against the mail domain), 4 s timeout, 64 KB cap.
 * null for anything other than a 200 with a body.
 */
export async function guardedFetchText(url: string, env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  const u = new URL(url);
  if (u.protocol !== 'https:') return null;
  let address: string;
  try { address = await resolveGuarded(u.hostname, env); } catch { return null; }
  return new Promise((resolve) => {
    const req = https.get({
      host: address, servername: u.hostname, port: u.port || 443, path: `${u.pathname}${u.search}`, headers: { host: u.host, accept: 'application/xml, text/xml' }, timeout: 4000,
    }, (res) => {
      if (res.statusCode !== 200) { res.resume(); return resolve(null); }
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (c: Buffer) => { size += c.length; if (size > MAX_AUTOCONFIG_BYTES) { req.destroy(); resolve(null); } else chunks.push(c); });
      res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      res.on('error', () => resolve(null));
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(null));
  });
}
