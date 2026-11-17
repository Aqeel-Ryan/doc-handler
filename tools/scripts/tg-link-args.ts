// The pure part of `pnpm tg:link` (tools/scripts/tg-link.ts): reading the arguments and building the deep link.
// No package imports, so it is unit-tested on its own.

export const USAGE = 'usage: pnpm tg:link --user <email> [--tenant <company id>]';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface TgLinkArgs { email: string; tenantId: string | null }

/** --user and an optional --tenant, as `--flag value` or `--flag=value`. Anything else is an error line. */
export function parseTgLinkArgs(argv: string[]): TgLinkArgs | { error: string } {
  const seen = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--') continue; // pnpm passes one through
    const m = /^--(user|tenant)(?:=(.*))?$/.exec(a);
    if (!m) return { error: `Unknown argument "${a}".` };
    const value = m[2] ?? argv[++i];
    if (value === undefined || value === '' || (m[2] === undefined && value.startsWith('--'))) return { error: `--${m[1]} needs a value.` };
    if (seen.has(m[1]!)) return { error: `--${m[1]} given twice.` };
    seen.set(m[1]!, value);
  }
  const email = (seen.get('user') ?? '').trim().toLowerCase();
  if (!email) return { error: '--user is required.' };
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { error: `"${email}" is not an email address.` };
  const tenantId = seen.get('tenant')?.trim() ?? null;
  if (tenantId !== null && !UUID_RE.test(tenantId)) return { error: `"${tenantId}" is not a company id.` };
  return { email, tenantId };
}

/** The deep link a person opens on their phone. The username is the bot's, without the @. */
export function deepLink(username: string, token: string): string {
  return `https://t.me/${username.replace(/^@/, '')}?start=${token}`;
}
