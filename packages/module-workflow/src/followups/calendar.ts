/**
 * Working days and the customer's business hours, for chasing documents. Pure: dates in, dates out.
 * Weekdays are numbered 0 = Sunday … 6 = Saturday (the company's weekend is a list of them; the default for Qatar is Friday + Saturday = 5, 6).
 * "Local" means the CUSTOMER's time zone: a reminder is due in the customer's morning and goes out inside the customer's business hours.
 */
export interface Calendar {
  weekend: number[]; holidays: ReadonlySet<string>; timezone: string; businessStart: number; businessEnd: number;
}
export const DEFAULT_CALENDAR: Calendar = { weekend: [5, 6], holidays: new Set(), timezone: 'Asia/Qatar', businessStart: 9, businessEnd: 17 };

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: string): Intl.DateTimeFormat {
  let f = fmtCache.get(tz);
  if (!f) { f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', weekday: 'short' }); fmtCache.set(tz, f); }
  return f;
}
const WEEKDAY: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export interface Local { ymd: string; hour: number; minute: number; weekday: number }
/** The date, hour and weekday of an instant in a time zone. */
export function localParts(at: Date, tz: string): Local {
  const p = Object.fromEntries(fmt(tz).formatToParts(at).map((x) => [x.type, x.value]));
  return { ymd: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour), minute: Number(p.minute), weekday: WEEKDAY[p.weekday as string] ?? 0 };
}
/** The instant at which the clock in `tz` shows y-m-d h:00. */
export function zonedTime(ymd: string, hour: number, tz: string): Date {
  const [y, m, d] = ymd.split('-').map(Number) as [number, number, number];
  const guess = Date.UTC(y, m - 1, d, hour, 0, 0);
  const off = (t: number) => { const l = localParts(new Date(t), tz); const [ly, lm, ld] = l.ymd.split('-').map(Number) as [number, number, number]; return Date.UTC(ly, lm - 1, ld, l.hour, l.minute, 0) - t; };
  const first = guess - off(guess);
  return new Date(guess - off(first));
}
const addDay = (ymd: string, n: number): string => { const [y, m, d] = ymd.split('-').map(Number) as [number, number, number]; return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
const weekdayOf = (ymd: string) => new Date(`${ymd}T00:00:00Z`).getUTCDay();

export const isWorkingDay = (ymd: string, cal: Calendar) => !cal.weekend.includes(weekdayOf(ymd)) && !cal.holidays.has(ymd);

/** The first working day strictly after this date. */
export function nextWorkingDay(ymd: string, cal: Calendar): string {
  let d = addDay(ymd, 1);
  for (let i = 0; i < 400 && !isWorkingDay(d, cal); i++) d = addDay(d, 1);
  return d;
}
/** The last working day strictly before this date (null if none within a year). */
export function previousWorkingDay(ymd: string, cal: Calendar): string | null {
  let d = addDay(ymd, -1);
  for (let i = 0; i < 400; i++, d = addDay(d, -1)) if (isWorkingDay(d, cal)) return d;
  return null;
}

/** N working days after the date of `from` in the customer's zone, at the start of business that morning. */
export function addWorkingDays(from: Date, n: number, cal: Calendar): Date {
  let d = localParts(from, cal.timezone).ymd;
  for (let i = 0; i < n; i++) d = nextWorkingDay(d, cal);
  if (n === 0 && !isWorkingDay(d, cal)) d = nextWorkingDay(d, cal);
  return zonedTime(d, cal.businessStart, cal.timezone);
}
/** The next working morning after a calendar date (for "I will send it on Sunday": chase on the working morning after Sunday). */
export function workingMorningAfter(ymd: string, cal: Calendar): Date { return zonedTime(nextWorkingDay(ymd, cal), cal.businessStart, cal.timezone); }

/** May a reminder go out now: a working day, inside the customer's business hours. */
export function inSendWindow(now: Date, cal: Calendar): boolean {
  const l = localParts(now, cal.timezone);
  return isWorkingDay(l.ymd, cal) && l.hour >= cal.businessStart && l.hour < cal.businessEnd;
}

/**
 * Deadline-aware scheduling: a reminder that would fall after a cut-off, or on the day of it, is brought forward to the last working morning before the cut-off
 * (never into the past: at least the next working morning after `base`). Nothing is scheduled past a cut-off; at the cut-off a person decides (see the engine).
 */
export function scheduleNext(base: Date, everyDays: number, cutoff: Date | null, cal: Calendar): Date {
  const plain = addWorkingDays(base, everyDays, cal);
  if (!cutoff || cutoff <= base) return plain;
  const cutDay = localParts(cutoff, cal.timezone).ymd;
  if (cutoff > plain && localParts(plain, cal.timezone).ymd < cutDay) return plain;
  const before = previousWorkingDay(cutDay, cal);
  const floor = addWorkingDays(base, 1, cal);
  if (!before) return floor;
  const forward = zonedTime(before, cal.businessStart, cal.timezone);
  return forward > floor ? forward : floor;
}
