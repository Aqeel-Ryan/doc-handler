import { describe, expect, it } from 'vitest';
import { DEFAULT_CALENDAR, workingHoursPassed, workingMinutesBetween, type WorkingCalendar } from '../src/working-time.ts';

// Qatar is UTC+3 all year. Thursday 3 Dec 2026 08:00 local = 05:00 UTC.
const at = (iso: string) => new Date(iso);
const cal: WorkingCalendar = { ...DEFAULT_CALENDAR, timeZone: 'Asia/Qatar' };

describe('working time', () => {
  it('counts only minutes inside the working hours of a working day', () => {
    expect(workingMinutesBetween(at('2026-12-03T05:00:00Z'), at('2026-12-03T09:00:00Z'), cal)).toBe(240);       // Thu 08:00 to 12:00 local
    expect(workingMinutesBetween(at('2026-12-03T03:00:00Z'), at('2026-12-03T05:30:00Z'), cal)).toBe(30);        // from 06:00 local: only 08:00-08:30 counts
    expect(workingMinutesBetween(at('2026-12-03T14:00:00Z'), at('2026-12-03T17:00:00Z'), cal)).toBe(0);        // 17:00-20:00 local: after hours
  });
  it('Friday and Saturday are off by default; a thursday afternoon to sunday morning counts the hours that are left', () => {
    // Thu 15:00 local to Sun 10:00 local = Thu 2h (15-17) + Sun 2h (08-10)
    expect(workingMinutesBetween(at('2026-12-03T12:00:00Z'), at('2026-12-06T07:00:00Z'), cal)).toBe(240);
  });
  it('a day on the holiday list never counts', () => {
    const withHoliday = { ...cal, holidays: new Set(['2026-12-06']) };
    expect(workingMinutesBetween(at('2026-12-03T12:00:00Z'), at('2026-12-06T07:00:00Z'), withHoliday)).toBe(120);
    expect(workingMinutesBetween(at('2026-12-03T12:00:00Z'), at('2026-12-07T07:00:00Z'), withHoliday)).toBe(240);  // Mon 08:00-10:00 instead
  });
  it('workingHoursPassed: four working hours', () => {
    expect(workingHoursPassed(at('2026-12-03T05:00:00Z'), at('2026-12-03T08:59:00Z'), 4, cal)).toBe(false);
    expect(workingHoursPassed(at('2026-12-03T05:00:00Z'), at('2026-12-03T09:00:00Z'), 4, cal)).toBe(true);
    // created on a Friday: nothing passes until Sunday's hours
    expect(workingHoursPassed(at('2026-12-04T05:00:00Z'), at('2026-12-05T20:00:00Z'), 4, cal)).toBe(false);
    expect(workingHoursPassed(at('2026-12-04T05:00:00Z'), at('2026-12-06T09:00:00Z'), 4, cal)).toBe(true);
  });
  it('an unknown time zone falls back to UTC rather than failing', () => {
    expect(workingMinutesBetween(at('2026-12-03T08:00:00Z'), at('2026-12-03T09:00:00Z'), { ...cal, timeZone: 'Not/AZone' })).toBe(60);
  });
});
