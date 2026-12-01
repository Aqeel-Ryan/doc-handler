import { describe, expect, it } from 'vitest';
import { endOfDayPassed, localDay, weekendNumbers, workingHoursBetween } from '../src/index.ts';

describe('working time in a country', () => {
  const sa = weekendNumbers(['Fri', 'Sat']);
  it('weekend names become day numbers; nothing unknown is guessed', () => {
    expect(sa).toEqual([5, 6]);
    expect(weekendNumbers(['Sat', 'Sun'])).toEqual([6, 0]);
    expect(weekendNumbers(['Someday'])).toEqual([]);
    expect(weekendNumbers(undefined)).toEqual([]);
  });
  it('a Thursday afternoon in Riyadh: the weekend does not count, so 24 working hours end on Sunday afternoon', () => {
    const from = new Date('2026-12-03T12:00:00Z'); // Thursday 15:00 in Riyadh
    expect(workingHoursBetween(from, new Date('2026-12-04T12:00:00Z'), sa, 'Asia/Riyadh')).toBe(9);  // only the rest of Thursday
    expect(workingHoursBetween(from, new Date('2026-12-06T11:00:00Z'), sa, 'Asia/Riyadh')).toBe(23); // Sunday 14:00
    expect(workingHoursBetween(from, new Date('2026-12-06T12:00:00Z'), sa, 'Asia/Riyadh')).toBe(24); // Sunday 15:00
    expect(workingHoursBetween(from, new Date('2026-12-03T12:00:00Z'), sa)).toBe(0);
  });
  it('with a Saturday-Sunday weekend the same Thursday is different', () => {
    expect(workingHoursBetween(new Date('2026-12-03T12:00:00Z'), new Date('2026-12-04T12:00:00Z'), weekendNumbers(['Sat', 'Sun']), 'Asia/Riyadh')).toBe(24);
  });
  it('the end of the day is the end of the LOCAL day', () => {
    const from = new Date('2026-12-02T20:30:00Z'); // 23:30 in Riyadh on the 2nd
    expect(localDay(from, 'Asia/Riyadh')).toBe('2026-12-02');
    expect(endOfDayPassed(from, new Date('2026-12-02T20:59:00Z'), 'Asia/Riyadh')).toBe(false);
    expect(endOfDayPassed(from, new Date('2026-12-02T21:00:00Z'), 'Asia/Riyadh')).toBe(true); // midnight in Riyadh
    expect(endOfDayPassed(from, new Date('2026-12-02T21:00:00Z'), 'UTC')).toBe(false);
  });
});
