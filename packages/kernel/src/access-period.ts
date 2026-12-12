import { withoutTenant, withTenant, type Db, type Tx } from '@spot/db';

/**
 * A company's ACCESS PERIOD (decision 74), in one place. The operator sets a start date, an end date and a suspended flag (migration 0076, table company_access);
 * everything that cares what a company may do reads the STATE this one pure function gives (unit tests: test/access-period.unit.test.ts):
 *  - the worker reads a company's mailboxes only while the state is `active`;
 *  - the API refuses every change from a company's people unless the state is `active` (sign-out, the Owner's data export and the person's own account stay open);
 *  - sign-in is refused, with one plain sentence, when the state is `closed`;
 *  - the reminders (14, 7 and 1 days before the end) come from `reminderDue`.
 * Days are calendar dates (`YYYY-MM-DD`) on the UTC clock, the same day for everyone. The end date is the first day WITHOUT normal access.
 *   active       from the start date up to (not including) the end date, no suspension
 *   not_started  before the start date: nothing can be created and no mail is read yet
 *   read_only    from the end date for 30 days: people sign in, see their RFQs and export their data; nothing is created or sent; no mail is read
 *   suspended    the operator suspended it (until lifted) and the 30 days after the end have not passed: it behaves like read_only
 *   closed       30 days after the end date and later (whatever the suspension): sign-in is refused
 * A company with no access period row (made before round 7.1, or by the command line) has no end: always active.
 */
export type AccessState = 'active' | 'not_started' | 'read_only' | 'suspended' | 'closed';
export interface AccessPeriod { start: string; end: string; suspended: boolean }
export const READ_ONLY_DAYS = 30;
export const REMINDER_DAYS = [14, 7, 1] as const;
export type ReminderDay = (typeof REMINDER_DAYS)[number];

const DAY = 86_400_000;
const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;
export function parseDay(s: string): number {
  const m = ISO.exec(s);
  if (!m) throw new Error(`not a date: ${s}`);
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (new Date(t).toISOString().slice(0, 10) !== s) throw new Error(`not a date: ${s}`);
  return t;
}
export const isDay = (s: unknown): s is string => typeof s === 'string' && (() => { try { parseDay(s); return true; } catch { return false; } })();
/** Today on the UTC clock, as `YYYY-MM-DD`. */
export const dayOf = (now: Date): string => now.toISOString().slice(0, 10);
export const addDays = (day: string, n: number): string => new Date(parseDay(day) + n * DAY).toISOString().slice(0, 10);
/** Whole days from `a` to `b` (b - a). */
export const daysBetween = (a: string, b: string): number => Math.round((parseDay(b) - parseDay(a)) / DAY);

export function accessState(p: AccessPeriod | null, today: string): AccessState {
  if (!p) return 'active';
  if (daysBetween(p.end, today) >= READ_ONLY_DAYS) return 'closed';
  if (p.suspended) return 'suspended';
  if (daysBetween(p.start, today) < 0) return 'not_started';
  if (daysBetween(p.end, today) >= 0) return 'read_only';
  return 'active';
}

export const isOpenState = (s: AccessState): boolean => s === 'active';
/** Mail is read, and anything is created or sent, only while the company is `active`. */
export const mayWrite = (s: AccessState): boolean => s === 'active';
export const mayReadMail = (s: AccessState): boolean => s === 'active';
export const maySignIn = (s: AccessState): boolean => s !== 'closed';

/** The reminder due today, if any: 14, 7 or 1. Only the NEAREST step that is already reached (so a company added 5 days before its end gets the 7-day one, not three at once). Null once the end has come. */
export function reminderDue(end: string, today: string): ReminderDay | null {
  const left = daysBetween(today, end);
  if (left <= 0) return null;
  for (const n of [1, 7, 14] as const) if (left <= n) return n;
  return null;
}

/** The plain sentences a person is told. */
export const CLOSED_TEXT = 'Your company\'s access to MARSA Spot has ended and the account is closed. Please contact MARSA.';
export const READ_ONLY_TEXT = 'Your company\'s access period has ended. You can still look at your RFQs and export your data, but nothing can be created or sent.';
export const SUSPENDED_TEXT = 'Your company\'s access is suspended. You can still look at your RFQs and export your data, but nothing can be created or sent. Please contact MARSA.';
export const NOT_STARTED_TEXT = 'Your company\'s access period has not started yet. Nothing can be created or sent until it does.';
export function accessText(s: AccessState): string | null {
  return s === 'closed' ? CLOSED_TEXT : s === 'read_only' ? READ_ONLY_TEXT : s === 'suspended' ? SUSPENDED_TEXT : s === 'not_started' ? NOT_STARTED_TEXT : null;
}

/** Reads the company's own period (inside a company transaction; row-level security gives the one row, if there is one). */
export async function readAccessPeriod(tx: Tx): Promise<AccessPeriod | null> {
  const r = (await tx.query(`SELECT to_char(access_start, 'YYYY-MM-DD') AS s, to_char(access_end, 'YYYY-MM-DD') AS e, suspended FROM company_access`)).rows[0];
  return r ? { start: r.s as string, end: r.e as string, suspended: !!r.suspended } : null;
}
export async function readAccessState(tx: Tx, now: Date): Promise<AccessState> {
  return accessState(await readAccessPeriod(tx), dayOf(now));
}

/**
 * The companies whose access is `active` today, for the worker passes that create alerts, change an RFQ, draft or send to people (decision 74: nothing is created once access has ended).
 * Passes that only keep the data tidy (retention purges) and the access reminders themselves keep walking every company.
 */
export async function activeTenants(db: Db, now: Date = new Date()): Promise<string[]> {
  const all = await withoutTenant(db, async (tx) => (await tx.query(`SELECT tenant_id FROM company_directory`)).rows.map((r) => r.tenant_id as string));
  const out: string[] = [];
  for (const t of all) if (mayWrite(await withTenant(db, t, (tx) => readAccessState(tx, now)))) out.push(t);
  return out;
}
