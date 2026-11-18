// The pure parts of `pnpm wa:link` (tools/scripts/wa-link.ts): reading the arguments, picking the one account the
// email names, and the lines the check prints. No database here, so they are unit-tested on their own
// (apps/web/test/link-number.unit.test.ts). No package imports, so the web app's tsconfig can check the test: the
// script passes in channels' own e164(), the normaliser the webhook uses, so a linked number matches what Meta sends.

export const USAGE = 'usage: pnpm wa:link --user <email> --number <E.164, e.g. +97312345678> [--tenant <company id>]';

export interface LinkArgs { email: string; number: string; tenantId: string | null }

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** --user, --number and an optional --tenant, as `--flag value` or `--flag=value`. Anything else is an error line. */
export function parseLinkArgs(argv: string[], e164: (raw: string) => string | null): LinkArgs | { error: string } {
  const seen = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--') continue; // pnpm passes one through
    const m = /^--(user|number|tenant)(?:=(.*))?$/.exec(a);
    if (!m) return { error: `Unknown argument "${a}".` };
    const value = m[2] ?? argv[++i];
    if (value === undefined || value === '' || (m[2] === undefined && value.startsWith('--'))) return { error: `--${m[1]} needs a value.` };
    if (seen.has(m[1]!)) return { error: `--${m[1]} given twice.` };
    seen.set(m[1]!, value);
  }
  const email = (seen.get('user') ?? '').trim().toLowerCase();
  if (!email) return { error: '--user is required.' };
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { error: `"${email}" is not an email address.` };
  const rawNumber = seen.get('number');
  if (!rawNumber) return { error: '--number is required.' };
  // E.164 means the country code: a number given with a leading 0 or without the + is most likely local, so refuse it.
  if (!/^\s*\+/.test(rawNumber)) return { error: `"${rawNumber}" has no country code. Write it as +<country code><number>, e.g. +97312345678.` };
  const number = e164(rawNumber);
  if (!number) return { error: `"${rawNumber}" is not a phone number in E.164 form (+, then 7 to 15 digits).` };
  const tenantId = seen.get('tenant')?.trim() ?? null;
  if (tenantId !== null && !UUID_RE.test(tenantId)) return { error: `"${tenantId}" is not a company id.` };
  return { email, number, tenantId };
}

export interface AccountMatch { tenantId: string; userId: string; status: string }

/**
 * The one active account the email names. The email decides the company; --tenant only picks between companies
 * when the same email has an active account in more than one.
 */
export function pickAccount(matches: AccountMatch[], email: string, tenantId: string | null): AccountMatch | { error: string } {
  const scoped = tenantId ? matches.filter((m) => m.tenantId === tenantId) : matches;
  const active = scoped.filter((m) => m.status === 'active');
  if (active.length === 1) return active[0]!;
  const where = tenantId ? ` in company ${tenantId}` : '';
  if (active.length > 1) {
    return { error: `${email} has an active account in ${active.length} companies (${active.map((m) => m.tenantId).join(', ')}). Pick one with --tenant <company id>.` };
  }
  if (scoped.length > 0) return { error: `The account for ${email}${where} is not active (${scoped[0]!.status}). Only active staff can be linked.` };
  return { error: `No account with the email ${email}${where}.` };
}

/** Only the last 4 digits, for the audit log and the printed lines. */
export function maskNumber(n: string): string {
  const plus = n.startsWith('+') ? '+' : '';
  const digits = n.slice(plus.length);
  return digits.length <= 4 ? n : `${plus}${'•'.repeat(digits.length - 4)}${digits.slice(-4)}`;
}

export interface LinkChecks {
  /** channel_registry points the number at this company (the webhook's first lookup). */
  registered: boolean;
  /** person_channel holds it verified and opted in for this person (the allowlist). */
  reachable: boolean;
  /** The reachable row belongs to the person we linked, not someone else in the company. */
  samePerson: boolean;
  /** The company has the agent prototype on; off, the webhook hears the number but answers nothing. */
  agentOn: boolean;
}

/** One line per check, and whether the webhook will hear the number. The agent switch warns; the rest must pass. */
export function checkLines(c: LinkChecks): { lines: string[]; ok: boolean } {
  const lines = [
    `${c.registered ? 'pass' : 'FAIL'}  the webhook finds the company from this number`,
    `${c.reachable ? 'pass' : 'FAIL'}  the number is verified and opted in (on the allowlist)`,
    `${c.samePerson ? 'pass' : 'FAIL'}  it belongs to this person`,
    c.agentOn ? 'pass  the agent prototype is on for this company' : 'warn  the agent prototype is off for this company: messages are heard but get no reply. Run pnpm seed:agent-demo, or POST settings/agent-prototype { "enabled": true } as a team manager.',
  ];
  return { lines, ok: c.registered && c.reachable && c.samePerson };
}
