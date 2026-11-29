/**
 * Working time in a country: the hours between two moments that fall on a working day, where the weekend days are the country's own (its profile) and a day is the day in its time zone.
 * Pure, in whole minutes, so a test can state exactly what it expects.
 */
const DAY_NO: Record<string, number> = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
export const weekendNumbers = (names: unknown): number[] => (Array.isArray(names) ? names.map((x) => DAY_NO[String(x).trim().slice(0, 3).toLowerCase()]).filter((n): n is number => n !== undefined) : []);

function localParts(at: Date, timeZone: string): { day: number; ymd: string } {
  let tz = timeZone;
  try { new Intl.DateTimeFormat('en', { timeZone: tz }); } catch { tz = 'UTC'; }
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short' }).formatToParts(at).map((x) => [x.type, x.value]));
  return { day: DAY_NO[String(p.weekday).toLowerCase().slice(0, 3)]!, ymd: `${p.year}-${p.month}-${p.day}` };
}
export const localDay = (at: Date, timeZone = 'UTC') => localParts(at, timeZone).ymd;

/** Whole working hours from `from` to `to` (0 when `to` is not later). A minute on a weekend day, or on a day of the company's holiday list (`holidays`, as YYYY-MM-DD), does not count. */
export function workingHoursBetween(from: Date, to: Date, weekend: readonly number[], timeZone = 'UTC', holidays: ReadonlySet<string> = new Set()): number {
  if (to <= from) return 0;
  let minutes = 0;
  for (let t = from.getTime(); t < to.getTime(); t += 60_000) { const l = localParts(new Date(t), timeZone); if (!weekend.includes(l.day) && !holidays.has(l.ymd)) minutes++; }
  return Math.floor(minutes / 60);
}
/** Has the local day `from` fell in ended by `now`? (the end of the day, not of the working day) */
export const endOfDayPassed = (from: Date, now: Date, timeZone = 'UTC'): boolean => localDay(now, timeZone) > localDay(from, timeZone);
