import type { Security } from './imap.ts';
import { mailNet } from './net-guard.ts';
import { normaliseAddress } from './parse.ts';

/**
 * What kind of mailbox an address is on, and best-effort server settings. The person always sees and
 * confirms the values; nothing here connects to a mail server.
 *
 * Provider detection, from the domain's MX records (checked October 2026):
 *   Microsoft 365 / Outlook.com: MX under .protection.outlook.com (<domain>.mail.protection.outlook.com,
 *     *.olc.protection.outlook.com for Outlook.com) or, for domains added to Exchange Online from July 2026
 *     (Microsoft message MC1048624), under .mx.microsoft.
 *   Google: smtp.google.com (Workspace since 2023), aspmx.l.google.com and alt1-4.aspmx.l.google.com,
 *     aspmx2-5.googlemail.com (older Workspace), gmail-smtp-in.l.google.com and alt1-4 (gmail.com).
 *   Zoho: mx.zoho.com, mx2.zoho.com, mx3.zoho.com (US data centre); other data centres use another
 *     ending ("The TLD for the MX record will vary based on the DC"), e.g. mx.zoho.eu.
 *   Neither Microsoft 365 nor Google accepts the password route, so it is not offered for them.
 *
 * Prefill for other hosts, in this order (draft-ietf-mailmaint-autoconfig-06, June 2026; HTTPS only, no
 * redirects, through the network guard; the HTTP variant 1.3 is not used):
 *   1.1 https://autoconfig.<domain>/mail/config-v1.1.xml       (without ?emailaddress=: only the domain leaves MARSA)
 *   1.2 https://<domain>/.well-known/autoconfig/mail/config-v1.1.xml
 *   2.1 https://v1.ispdb.net/<domain>                          (Mozilla's central database; gets the domain only)
 *   3.x the same for the MX host's domain (autoconfig.<mx base domain>, ISPDB of the MX base domain)
 *   then DNS SRV (RFC 6186, RFC 8314): _imaps._tcp (TLS), _imap._tcp (STARTTLS), _submissions._tcp (TLS), _submission._tcp (STARTTLS).
 */

export interface ServerSettings {
  imap_host: string; imap_port: number; imap_security: Security;
  smtp_host: string; smtp_port: number; smtp_security: Security;
  username: string;
}

export interface Preset { id: string; label: string; settings: Omit<ServerSettings, 'username'> | null; smtp_alternative?: { port: number; security: Security }; save_sent_copy: boolean }

/** Always editable. save_sent_copy: the default for "Save a copy in Sent" (set from the live Zoho check). */
export const IMAP_PRESETS: Preset[] = [
  { id: 'zoho_personal', label: 'Zoho: personal or free organisation', settings: { imap_host: 'imap.zoho.com', imap_port: 993, imap_security: 'tls', smtp_host: 'smtp.zoho.com', smtp_port: 465, smtp_security: 'tls' }, smtp_alternative: { port: 587, security: 'starttls' }, save_sent_copy: true },
  { id: 'zoho_org', label: 'Zoho: paid organisation (custom domain)', settings: { imap_host: 'imappro.zoho.com', imap_port: 993, imap_security: 'tls', smtp_host: 'smtppro.zoho.com', smtp_port: 465, smtp_security: 'tls' }, smtp_alternative: { port: 587, security: 'starttls' }, save_sent_copy: true },
  { id: 'zoho_other', label: 'Zoho: another region', settings: null, save_sent_copy: true },
  { id: 'other', label: 'Another mail host', settings: null, save_sent_copy: true },
];

export type HostKind = 'microsoft' | 'google' | 'zoho' | 'other' | 'unknown';

export interface Detection {
  kind: HostKind;
  domain: string;
  mx: string | null;
  /** Shown instead of the form for Microsoft 365 and Google. */
  message: string | null;
  preset: string | null;
  zoho_region: string | null;
  settings: ServerSettings | null;
  source: 'preset' | 'autoconfig' | 'ispdb' | 'srv' | null;
  /** Server names not on the address's own domain: the person should check they belong to the provider. */
  check_domains: string[];
}

const MICROSOFT = [/\.protection\.outlook\.com$/, /\.mx\.microsoft$/];
const GOOGLE = [/^smtp\.google\.com$/, /^(alt\d\.)?aspmx\.l\.google\.com$/, /^aspmx\d\.googlemail\.com$/, /^(alt\d\.)?gmail-smtp-in\.l\.google\.com$/];
const ZOHO = /^mx\d*\.(zoho(?:cloud)?\.[a-z.]+)$/;
const GOOGLE_DOMAINS = new Set(['gmail.com', 'googlemail.com']);
const MICROSOFT_DOMAINS = new Set(['outlook.com', 'hotmail.com', 'live.com', 'msn.com']);
const ZOHO_PERSONAL = new Set(['zoho.com', 'zohomail.com']);

export function classifyMx(host: string): HostKind {
  const h = host.toLowerCase().replace(/\.$/, '');
  if (MICROSOFT.some((r) => r.test(h))) return 'microsoft';
  if (GOOGLE.some((r) => r.test(h))) return 'google';
  if (ZOHO.test(h)) return 'zoho';
  return 'other';
}

export const microsoftMessage = 'This mailbox is on Microsoft 365. Connect it with “Connect Outlook” on your Account page instead: you sign in on Microsoft’s own page, no app password needed.';
export function googleMessage(googleSetUp: boolean) {
  return googleSetUp
    ? 'This mailbox is on Google. Use "Connect Google" on your Account page instead: you sign in on Google\'s own page.'
    : 'This mailbox is on Google. Google sign-in is not set up for MARSA yet; for now drop the emails onto the shipment as files.';
}

/** Registrable domain, roughly (last two labels, three under a two-letter country code with a short second level). */
export function baseDomain(host: string): string {
  const p = host.toLowerCase().replace(/\.$/, '').split('.');
  if (p.length > 2 && p.at(-1)!.length === 2 && ['co', 'com', 'net', 'org', 'ac', 'gov', 'edu'].includes(p.at(-2)!)) return p.slice(-3).join('.');
  return p.slice(-2).join('.');
}

const pick = (block: string, tag: string) => block.match(new RegExp(`<${tag}>\\s*([^<]*?)\\s*</${tag}>`, 'i'))?.[1] ?? null;

/** Parses a Mozilla autoconfig document. Only SSL or STARTTLS servers are taken; plain is ignored. */
export function parseAutoconfig(xml: string, email: string): ServerSettings | null {
  const [local, domain] = email.split('@');
  const fill = (s: string | null) => (s ?? '').replace(/%EMAILADDRESS%/g, email).replace(/%EMAILLOCALPART%/g, local ?? '').replace(/%EMAILDOMAIN%/g, domain ?? '');
  const servers = (kind: 'incomingServer' | 'outgoingServer', type: string) =>
    [...xml.matchAll(new RegExp(`<${kind}\\s+type="${type}"\\s*>([\\s\\S]*?)</${kind}>`, 'gi'))].map((m) => m[1]!).map((b) => ({
      host: fill(pick(b, 'hostname')), port: Number(pick(b, 'port')), socket: (pick(b, 'socketType') ?? '').toUpperCase(), username: fill(pick(b, 'username')),
    })).filter((s) => /^[a-z0-9.-]+$/i.test(s.host) && s.port > 0 && s.port < 65536 && (s.socket === 'SSL' || s.socket === 'STARTTLS'));
  const imap = servers('incomingServer', 'imap')[0];
  const smtp = servers('outgoingServer', 'smtp')[0];
  if (!imap || !smtp) return null;
  const sec = (s: string): Security => (s === 'SSL' ? 'tls' : 'starttls');
  return { imap_host: imap.host.toLowerCase(), imap_port: imap.port, imap_security: sec(imap.socket), smtp_host: smtp.host.toLowerCase(), smtp_port: smtp.port, smtp_security: sec(smtp.socket), username: imap.username || email };
}

async function viaAutoconfig(email: string, domains: string[]): Promise<{ settings: ServerSettings; source: 'autoconfig' | 'ispdb' } | null> {
  for (const d of domains) {
    for (const [url, source] of [
      [`https://autoconfig.${d}/mail/config-v1.1.xml`, 'autoconfig'],
      [`https://${d}/.well-known/autoconfig/mail/config-v1.1.xml`, 'autoconfig'],
      [`https://v1.ispdb.net/${d}`, 'ispdb'],
    ] as const) {
      const xml = await mailNet.fetchText(url).catch(() => null);
      const s = xml ? parseAutoconfig(xml, email) : null;
      if (s) return { settings: s, source };
    }
  }
  return null;
}

async function viaSrv(email: string, domain: string): Promise<ServerSettings | null> {
  const one = async (name: string) => {
    const r = (await mailNet.dns.srv(`${name}.${domain}`).catch(() => [])).filter((x) => x.name && x.name !== '.').sort((a, b) => a.priority - b.priority || b.weight - a.weight)[0];
    return r ? { host: r.name.toLowerCase().replace(/\.$/, ''), port: r.port } : null;
  };
  const imaps = await one('_imaps._tcp');
  const imap = imaps ? null : await one('_imap._tcp');
  const subs = await one('_submissions._tcp');
  const sub = subs ? null : await one('_submission._tcp');
  const i = imaps ?? imap;
  const s = subs ?? sub;
  if (!i || !s) return null;
  return { imap_host: i.host, imap_port: i.port, imap_security: imaps ? 'tls' : 'starttls', smtp_host: s.host, smtp_port: s.port, smtp_security: subs ? 'tls' : 'starttls', username: email };
}

export async function detectMailHost(emailIn: string, o: { googleSetUp: boolean }): Promise<Detection> {
  const email = normaliseAddress(emailIn) ?? '';
  const domain = email.split('@')[1] ?? '';
  const base: Detection = { kind: 'unknown', domain, mx: null, message: null, preset: null, zoho_region: null, settings: null, source: null, check_domains: [] };
  if (!domain) return base;
  const mxs = (await mailNet.dns.mx(domain).catch(() => [])).sort((a, b) => a.priority - b.priority).map((m) => m.exchange.toLowerCase().replace(/\.$/, '')).filter(Boolean);
  const mx = mxs[0] ?? null;
  const kinds = new Set(mxs.map(classifyMx));
  const kind: HostKind = GOOGLE_DOMAINS.has(domain) || kinds.has('google') ? 'google'
    : MICROSOFT_DOMAINS.has(domain) || kinds.has('microsoft') ? 'microsoft'
    : ZOHO_PERSONAL.has(domain) || kinds.has('zoho') ? 'zoho'
    : mx ? 'other' : 'unknown';
  if (kind === 'microsoft') return { ...base, kind, mx, message: microsoftMessage };
  if (kind === 'google') return { ...base, kind, mx, message: googleMessage(o.googleSetUp) };
  if (kind === 'zoho') {
    const region = ZOHO_PERSONAL.has(domain) ? 'zoho.com' : (mxs.map((m) => m.match(ZOHO)?.[1]).find(Boolean) ?? 'zoho.com');
    const id = region !== 'zoho.com' ? 'zoho_other' : ZOHO_PERSONAL.has(domain) ? 'zoho_personal' : 'zoho_org';
    const p = IMAP_PRESETS.find((x) => x.id === id)!;
    return { ...base, kind, mx, preset: id, zoho_region: region, settings: p.settings ? { ...p.settings, username: email } : null, source: p.settings ? 'preset' : null };
  }
  const domains = [domain, ...(mx && baseDomain(mx) !== baseDomain(domain) ? [baseDomain(mx)] : [])];
  const found = await viaAutoconfig(email, domains);
  const settings = found?.settings ?? (await viaSrv(email, domain));
  if (!settings) return { ...base, kind, mx, preset: 'other' };
  const mine = baseDomain(domain);
  const check = [...new Set([settings.imap_host, settings.smtp_host].map(baseDomain).filter((d) => d !== mine))];
  return { ...base, kind, mx, preset: 'other', settings, source: found?.source ?? 'srv', check_domains: check };
}
