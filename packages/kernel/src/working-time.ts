/**
 * Working time for a company: only minutes that fall inside the working hours of a working day count. The working days are the company's
 * (Friday and Saturday off by default), the hours are its own (08:00 to 17:00 by default), a day is the day in the company's time zone, and a
 * day on the company's holiday list never counts. Pure and in whole minutes, so a test can state exactly what it expects.
 */
export interface WorkingCalendar {
  /** 0 = Sunday ... 6 = Saturday. */
  workingDays: readonly number[];
  /** "HH:MM" local. */
  start: string;
  end: string;
  timeZone: string;
  /** Local dates as YYYY-MM-DD. */
  holidays?: ReadonlySet<string>;
}

const DAY_NO: Record<string, number> = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
export const DEFAULT_CALENDAR: WorkingCalendar = { workingDays: [0, 1, 2, 3, 4], start: '08:00', end: '17:00', timeZone: 'Asia/Qatar' };

const minutesOf = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return (h ?? 0) * 60 + (m ?? 0); };

function formatter(timeZone: string): Intl.DateTimeFormat {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }); }
  catch { return formatter('UTC'); }
}

/** Is this minute inside the company's working time? */
function isWorking(f: Intl.DateTimeFormat, at: number, cal: WorkingCalendar, s: number, e: number): boolean {
  const p: Record<string, string> = {};
  for (const x of f.formatToParts(new Date(at))) p[x.type] = x.value;
  const day = DAY_NO[String(p.weekday).toLowerCase().slice(0, 3)];
  if (day === undefined || !cal.workingDays.includes(day)) return false;
  if (cal.holidays?.has(`${p.year}-${p.month}-${p.day}`)) return false;
  const m = Number(p.hour) * 60 + Number(p.minute);
  return m >= s && m < e;
}

/**
 * Whole working minutes from `from` to `to`; 0 when `to` is not later. `stopAt` ends the count early once that many minutes are reached
 * (a "has it waited four working hours?" check does not need to walk a month).
 */
export function workingMinutesBetween(from: Date, to: Date, cal: WorkingCalendar = DEFAULT_CALENDAR, stopAt = Infinity): number {
  if (to <= from) return 0;
  const f = formatter(cal.timeZone), s = minutesOf(cal.start), e = minutesOf(cal.end);
  let n = 0;
  for (let t = Math.floor(from.getTime() / 60_000) * 60_000; t < to.getTime(); t += 60_000) {
    if (isWorking(f, t, cal, s, e) && ++n >= stopAt) return n;
  }
  return n;
}

/** Has `hours` working hours passed since `from`? */
export const workingHoursPassed = (from: Date, now: Date, hours: number, cal: WorkingCalendar = DEFAULT_CALENDAR): boolean => workingMinutesBetween(from, now, cal, hours * 60) >= hours * 60;

/** The longest walk (in days) before a calendar with no working time at all gives up. */
const MAX_WALK_DAYS = 800;
const noWorkingTime = (cal: WorkingCalendar) => cal.workingDays.length === 0 || minutesOf(cal.start) >= minutesOf(cal.end);

/** The first moment at or after `from` that is inside working time (`from` itself when it already is). A calendar with no working time at all answers `from`. */
export function nextWorkingMoment(from: Date, cal: WorkingCalendar = DEFAULT_CALENDAR): Date {
  if (noWorkingTime(cal)) return from;
  const f = formatter(cal.timeZone), s = minutesOf(cal.start), e = minutesOf(cal.end);
  const first = Math.floor(from.getTime() / 60_000) * 60_000;
  if (isWorking(f, first, cal, s, e)) return from;
  for (let t = first + 60_000, i = 0; i < MAX_WALK_DAYS * 1440; t += 60_000, i++) if (isWorking(f, t, cal, s, e)) return new Date(t);
  return from;
}

/**
 * The inverse of workingMinutesBetween: the moment by which `minutes` working minutes have passed since `from` (the same calendar: working days, hours,
 * time zone, holidays). Minutes outside working time do not count, so a start at night or on a day off begins counting at the next working start, and the
 * answer for a count that ends exactly when the day ends is that closing time. 0 answers `from`. A calendar with no working time answers clock time.
 */
export function addWorkingMinutes(from: Date, minutes: number, cal: WorkingCalendar = DEFAULT_CALENDAR): Date {
  const need = Math.ceil(minutes);
  if (!(need > 0)) return from;
  if (noWorkingTime(cal)) return new Date(from.getTime() + need * 60_000);
  const f = formatter(cal.timeZone), s = minutesOf(cal.start), e = minutesOf(cal.end);
  let t = Math.floor(from.getTime() / 60_000) * 60_000, n = 0;
  for (let i = 0; i < MAX_WALK_DAYS * 1440; i++, t += 60_000) {
    if (isWorking(f, t, cal, s, e) && ++n >= need) return new Date(t + 60_000);
  }
  return new Date(from.getTime() + need * 60_000);
}

/** `hours` working hours after `from`; see addWorkingMinutes. */
export const addWorkingHours = (from: Date, hours: number, cal: WorkingCalendar = DEFAULT_CALENDAR): Date => addWorkingMinutes(from, hours * 60, cal);
