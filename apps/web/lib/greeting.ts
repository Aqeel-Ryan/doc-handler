/** "Good morning" 05:00–11:59, "Good afternoon" 12:00–16:59, "Good evening" otherwise (17:00–04:59). */
export function greetingForHour(hour: number): 'morning' | 'afternoon' | 'evening' {
  if (hour >= 5 && hour < 12) return 'morning';
  if (hour >= 12 && hour < 17) return 'afternoon';
  return 'evening';
}

/** The hour of day (0–23) at `now` in a time zone. */
export function hourIn(now: Date, timeZone?: string): number {
  return Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', ...(timeZone ? { timeZone } : {}) }).format(now));
}

export const greetingAt = (now: Date, timeZone?: string) => greetingForHour(hourIn(now, timeZone));

/** The next moment the greeting can change (05:00, 12:00 or 17:00 local), for a timer. Never more than an hour away. */
export function msToNextBoundary(now: Date, timeZone?: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', { hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23', ...(timeZone ? { timeZone } : {}) }).formatToParts(now);
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const secs = n('hour') * 3600 + n('minute') * 60 + n('second');
  const next = [5, 12, 17, 24 + 5].map((h) => h * 3600).find((b) => b > secs) ?? 24 * 3600;
  return Math.min((next - secs) * 1000 + 500, 3600_000);
}
