import { lookup as dnsLookup, resolveMx, resolveSrv } from 'node:dns/promises';
import https from 'node:https';
import { BlockedHost, isBlockedAddress, isProduction, resolveGuarded as resolveShared } from '@spot/kernel';

/**
 * Network guard for every host a person types or a lookup suggests (IMAP, SMTP, autoconfig). The rules and the address list are in @spot/kernel (net-guard.ts), shared with a company's own
 * TMS and data endpoints; this file keeps the mail seams (DNS, autoconfig fetch) the tests replace.
 *
 * SSRF: in production a host that resolves to a private, loopback, link-local, carrier-grade NAT,
 * multicast, reserved or cloud-metadata address is refused (every resolved address is checked, and the
 * connection is pinned to the checked address so a second DNS answer cannot swap it). Development and
 * test allow them (local fake servers). Production = NODE_ENV=production.
 */

export { BlockedHost, isBlockedAddress, isProduction };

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

/** Resolves a host and returns the one address to connect to, or throws BlockedHost. The rules live in @spot/kernel (net-guard.ts), shared with a company's own endpoints; here the mail DNS seam is used and private hosts are refused in production only. */
export async function resolveGuarded(host: string, env: NodeJS.ProcessEnv = process.env): Promise<string> {
  return resolveShared(host, env, { dns: mailNet.dns });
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
