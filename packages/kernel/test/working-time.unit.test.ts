import { describe, expect, it } from 'vitest';
import { DEFAULT_CALENDAR, addWorkingHours, addWorkingMinutes, isWorkingNow, nextWorkingMoment, workingHoursPassed, workingMinutesBetween, workingMinutesBetweenByDay, type WorkingCalendar } from '../src/working-time.ts';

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

describe('adding working time (the inverse of counting it)', () => {
  const iso = (d: Date) => d.toISOString();
  it('Thursday 15:00 + 4 working hours with Friday and Saturday off = Sunday 10:00 local', () => {
    expect(iso(addWorkingHours(at('2026-12-03T12:00:00Z'), 4, cal))).toBe('2026-12-06T07:00:00.000Z');
  });
  it('is the inverse of workingMinutesBetween', () => {
    const from = at('2026-12-03T12:00:00Z');
    for (const m of [1, 59, 120, 121, 240, 600, 2880]) expect(workingMinutesBetween(from, addWorkingMinutes(from, m, cal), cal)).toBe(m);
  });
  it('a holiday is skipped', () => {
    const withHoliday = { ...cal, holidays: new Set(['2026-12-06']) };
    expect(iso(addWorkingHours(at('2026-12-03T12:00:00Z'), 4, withHoliday))).toBe('2026-12-07T07:00:00.000Z');   // Mon 10:00 local
  });
  it('a start outside the hours begins counting at the next working start', () => {
    expect(iso(addWorkingHours(at('2026-12-04T09:00:00Z'), 1, cal))).toBe('2026-12-06T06:00:00.000Z');          // Friday noon -> Sun 08:00 + 1h = 09:00 local
    expect(iso(addWorkingHours(at('2026-12-03T16:00:00Z'), 1, cal))).toBe('2026-12-06T06:00:00.000Z');          // Thu 19:00 local
    expect(iso(addWorkingHours(at('2026-12-03T01:00:00Z'), 1, cal))).toBe('2026-12-03T06:00:00.000Z');          // Thu 04:00 local -> 09:00
  });
  it('a count that ends exactly at closing time answers the closing time; zero answers the start', () => {
    expect(iso(addWorkingHours(at('2026-12-03T05:00:00Z'), 9, cal))).toBe('2026-12-03T14:00:00.000Z');
    const z = at('2026-12-04T09:00:00Z');
    expect(addWorkingHours(z, 0, cal)).toBe(z);
  });
  it('48 working hours cross the weekend (nine working hours a day)', () => {
    // 9 working hours a day: 48h = 5 days (45h) + 3h. Thu, Sun, Mon, Tue, Wed = 45h, then Thu 08-11
    expect(iso(addWorkingHours(at('2026-12-03T05:00:00Z'), 48, cal))).toBe('2026-12-10T08:00:00.000Z');
  });
  it('honours the time zone: Qatar has no daylight saving, New York does', () => {
    const ny: WorkingCalendar = { workingDays: [1, 2, 3, 4, 5], start: '08:00', end: '17:00', timeZone: 'America/New_York' };
    // Fri 6 Mar 2026 15:00 EST (20:00Z) + 4h: 2h Friday, then Mon 9 Mar 08:00-10:00 EDT (clocks went forward on Sunday 8 Mar) = 14:00Z
    expect(iso(addWorkingHours(at('2026-03-06T20:00:00Z'), 4, ny))).toBe('2026-03-09T14:00:00.000Z');
    // the same wall-clock request in November (EST again) lands an hour later in UTC
    expect(iso(addWorkingHours(at('2026-11-06T20:00:00Z'), 4, ny))).toBe('2026-11-09T15:00:00.000Z');
  });
  it('nextWorkingMoment: the same moment inside hours, the next working start otherwise', () => {
    const inside = at('2026-12-03T06:00:00Z');
    expect(nextWorkingMoment(inside, cal)).toBe(inside);
    expect(iso(nextWorkingMoment(at('2026-12-04T09:00:00Z'), cal))).toBe('2026-12-06T05:00:00.000Z');
    expect(iso(nextWorkingMoment(at('2026-12-03T14:00:00Z'), cal))).toBe('2026-12-06T05:00:00.000Z');           // closing time itself is not working
  });
  it('a calendar with no working days falls back to clock time rather than looping', () => {
    expect(iso(addWorkingHours(at('2026-12-03T05:00:00Z'), 2, { ...cal, workingDays: [] }))).toBe('2026-12-03T07:00:00.000Z');
  });
});

describe('workingMinutesBetweenByDay: the same answer, a day at a time', () => {
  const zones: WorkingCalendar[] = [
    { ...cal, holidays: new Set(['2026-12-06', '2026-12-14']) },
    { workingDays: [1, 2, 3, 4, 5], start: '09:30', end: '18:00', timeZone: 'America/New_York', holidays: new Set(['2026-11-26']) },
    { workingDays: [0, 1, 2, 3, 4, 5, 6], start: '00:00', end: '24:00', timeZone: 'Asia/Qatar' },
    { workingDays: [1, 2, 3, 4, 5, 6], start: '07:00', end: '15:00', timeZone: 'Asia/Kolkata' },
  ];
  it('agrees with the minute-by-minute count on moments of whole minutes, over four hundred random spans in four calendars', () => {
    let seed = 7;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
    for (const c of zones) {
      for (let i = 0; i < 100; i++) {
        const from = new Date(Date.UTC(2026, 10, 1) + Math.floor(rnd() * 40 * 1440) * 60_000);
        const to = new Date(from.getTime() + Math.floor(rnd() * 6 * 1440) * 60_000);
        expect(workingMinutesBetweenByDay(from, to, c), `${c.timeZone} ${from.toISOString()} to ${to.toISOString()}`).toBe(workingMinutesBetween(from, to, c));
      }
    }
  });
  it('is 0 when the span is empty or backwards, and for a calendar with no working time', () => {
    expect(workingMinutesBetweenByDay(at('2026-12-03T05:00:00Z'), at('2026-12-03T05:00:00Z'), cal)).toBe(0);
    expect(workingMinutesBetweenByDay(at('2026-12-03T09:00:00Z'), at('2026-12-03T05:00:00Z'), cal)).toBe(0);
    expect(workingMinutesBetweenByDay(at('2026-12-03T05:00:00Z'), at('2026-12-10T05:00:00Z'), { ...cal, workingDays: [] })).toBe(0);
  });
});

describe('isWorkingNow', () => {
  it('is true only inside the working hours of a working day that is not a holiday', () => {
    expect(isWorkingNow(at('2026-12-03T05:00:00Z'), cal)).toBe(true);    // Thu 08:00 local
    expect(isWorkingNow(at('2026-12-03T13:59:00Z'), cal)).toBe(true);    // 16:59
    expect(isWorkingNow(at('2026-12-03T14:00:00Z'), cal)).toBe(false);   // 17:00
    expect(isWorkingNow(at('2026-12-04T06:00:00Z'), cal)).toBe(false);   // Friday
    expect(isWorkingNow(at('2026-12-06T06:00:00Z'), { ...cal, holidays: new Set(['2026-12-06']) })).toBe(false);
  });
});
