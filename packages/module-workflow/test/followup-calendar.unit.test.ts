import { describe, expect, it } from 'vitest';
import { addWorkingDays, DEFAULT_CALENDAR, inSendWindow, isWorkingDay, localParts, scheduleNext, workingMorningAfter, zonedTime, type Calendar } from '../src/followups/calendar.ts';

// Qatar: UTC+3, no daylight saving. Friday + Saturday are the weekend.
const cal: Calendar = { ...DEFAULT_CALENDAR, holidays: new Set(['2026-12-18']) };
const at = (iso: string) => new Date(iso);

describe('working days (Friday + Saturday weekend, the customer’s zone)', () => {
  it('two working days after a Wednesday is Sunday morning; after a Thursday it is Monday', () => {
    expect(addWorkingDays(at('2026-11-25T08:00:00Z'), 2, cal).toISOString()).toBe('2026-11-29T06:00:00.000Z'); // Wed 25 + 2 = Sun 29, 09:00 Doha
    expect(addWorkingDays(at('2026-11-26T08:00:00Z'), 2, cal).toISOString()).toBe('2026-11-30T06:00:00.000Z'); // Thu 26 + 2 = Mon 30
  });
  it('nothing falls on Friday, Saturday or a listed holiday', () => {
    expect(isWorkingDay('2026-11-27', cal)).toBe(false);
    expect(isWorkingDay('2026-11-28', cal)).toBe(false);
    expect(isWorkingDay('2026-12-18', cal)).toBe(false); // the holiday (a Friday here, so also weekend)
    const hol: Calendar = { ...cal, holidays: new Set(['2026-12-16']) }; // a Wednesday
    expect(isWorkingDay('2026-12-16', hol)).toBe(false);
    expect(addWorkingDays(at('2026-12-15T08:00:00Z'), 1, hol).toISOString()).toBe('2026-12-17T06:00:00.000Z'); // Tue 15 + 1 skips the holiday Wed 16
  });
  it('a customer in another zone is judged in their own morning', () => {
    const london: Calendar = { ...cal, timezone: 'Europe/London', weekend: [0, 6] };
    expect(localParts(addWorkingDays(at('2026-11-26T08:00:00Z'), 1, london), 'Europe/London')).toMatchObject({ ymd: '2026-11-27', hour: 9 });
    expect(zonedTime('2026-07-01', 9, 'Europe/London').toISOString()).toBe('2026-07-01T08:00:00.000Z'); // summer time
  });
  it('a reminder is sent only on a working day inside business hours', () => {
    expect(inSendWindow(at('2026-11-29T07:00:00Z'), cal)).toBe(true);  // Sun 10:00 Doha
    expect(inSendWindow(at('2026-11-29T15:00:00Z'), cal)).toBe(false); // Sun 18:00
    expect(inSendWindow(at('2026-11-27T07:00:00Z'), cal)).toBe(false); // Friday
  });
  it('"I will send it on Sunday": chase on the working morning after Sunday', () => {
    expect(workingMorningAfter('2026-11-29', cal).toISOString()).toBe('2026-11-30T06:00:00.000Z');
    expect(workingMorningAfter('2026-11-26', cal).toISOString()).toBe('2026-11-29T06:00:00.000Z'); // after Thursday: Friday and Saturday are skipped
  });
  it('a cut-off inside the next interval brings the reminder forward, never into the past and never past the cut-off', () => {
    const base = at('2026-11-29T06:00:00Z'); // Sunday 09:00
    expect(scheduleNext(base, 2, null, cal).toISOString()).toBe('2026-12-01T06:00:00.000Z');
    const cutoff = at('2026-11-30T12:00:00Z'); // Monday noon
    const n = scheduleNext(base, 2, cutoff, cal);
    expect(n.getTime()).toBeLessThanOrEqual(cutoff.getTime());
    expect(n.getTime()).toBeGreaterThan(base.getTime());
    expect(scheduleNext(base, 2, at('2026-12-20T12:00:00Z'), cal).toISOString()).toBe('2026-12-01T06:00:00.000Z'); // far away: unchanged
  });
});
