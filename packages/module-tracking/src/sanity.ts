/**
 * Sanity checks before a milestone or an estimate is offered to a person (or recorded). A fact that fails is not offered; it is reported with the reason.
 *   - a container number must pass the ISO 6346 check digit;
 *   - an ACTUAL event (every milestone) cannot be in the future (a day of slack for time zones);
 *   - an ETA cannot be before the ETD of the same leg;
 *   - no date more than a year away from today, either way.
 */
export const DAY = 86_400_000;
export const MAX_YEARS_OFF_DAYS = 365;

/** ISO 6346: owner code (3 letters) + U/J/Z + 6 digits + check digit. Letter values skip multiples of 11; weights are 2^position. */
export function iso6346Valid(input: string): boolean {
  const s = input.toUpperCase().replace(/[\s-]/g, '');
  if (!/^[A-Z]{3}[UJZ]\d{7}$/.test(s)) return false;
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    const c = s[i]!;
    let v: number;
    if (i < 4) { const n = c.charCodeAt(0) - 55; v = n + Math.floor((n - 1) / 10); } else v = Number(c);
    sum += v * 2 ** i;
  }
  return (sum % 11) % 10 === Number(s[10]);
}
/** The check digit a 10-character prefix should carry (for tests and for helping a person fix a typo). */
export function iso6346CheckDigit(prefix10: string): number | null {
  const s = prefix10.toUpperCase();
  if (!/^[A-Z]{3}[UJZ]\d{6}$/.test(s)) return null;
  let sum = 0;
  for (let i = 0; i < 10; i++) { const c = s[i]!; const v = i < 4 ? (() => { const n = c.charCodeAt(0) - 55; return n + Math.floor((n - 1) / 10); })() : Number(c); sum += v * 2 ** i; }
  return (sum % 11) % 10;
}

export function checkDate(at: Date, now: Date): string | null {
  if (Number.isNaN(at.getTime())) return 'The date is not a real date.';
  if (Math.abs(at.getTime() - now.getTime()) > MAX_YEARS_OFF_DAYS * DAY) return `The date ${at.toISOString().slice(0, 10)} is more than a year from today.`;
  return null;
}

/** Reasons an actual event should not be offered; null when it is fine. */
export function checkEvent(e: { occurredAt: Date; containerNo?: string | null }, now: Date): string | null {
  const d = checkDate(e.occurredAt, now);
  if (d) return d;
  if (e.occurredAt.getTime() > now.getTime() + DAY) return `${e.occurredAt.toISOString().slice(0, 10)} is in the future: an event that has happened cannot be dated later than today.`;
  if (e.containerNo && !iso6346Valid(e.containerNo)) {
    const want = e.containerNo.length >= 10 ? iso6346CheckDigit(e.containerNo.slice(0, 10)) : null;
    return `The container number ${e.containerNo} fails the ISO 6346 check digit${want === null ? '' : ` (it should end in ${want})`}: probably a typing or reading error.`;
  }
  return null;
}

/** An estimate: a real date, not a year off, and an arrival not before the departure of the same leg. */
export function checkEstimate(a: { field: 'departure' | 'arrival'; at: Date; departure?: Date | null }, now: Date): string | null {
  const d = checkDate(a.at, now);
  if (d) return d;
  if (a.field === 'arrival' && a.departure && a.at.getTime() < a.departure.getTime()) return `The arrival ${a.at.toISOString().slice(0, 10)} is before the departure ${a.departure.toISOString().slice(0, 10)}.`;
  return null;
}
