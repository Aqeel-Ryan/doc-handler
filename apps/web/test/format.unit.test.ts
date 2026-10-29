import { describe, expect, it } from 'vitest';
import { fmtDay, fmtInZone, fmtShort, fmtWeekdayDate } from '../lib/format';

// The server (Node) and the browser (Chrome) must print identical text for every date: month and weekday names come from fixed tables.
describe('date formatting is the same on the server and in the browser', () => {
  const at = '2026-09-29T21:30:00Z';
  it('fixed English month names, including September ("Sep", never "Sept")', () => {
    expect(fmtInZone(at, 'Asia/Qatar')).toBe('30 Sep 2026, 00:30');
    expect(fmtDay(at, 'Asia/Qatar')).toBe('30 Sep 2026');
    expect(fmtShort(at, 'Asia/Qatar')).toBe('30 Sep');
    expect(fmtShort(at, 'Asia/Qatar', true)).toBe('30 Sep, 00:30');
  });
  it('the zone is applied, and midnight is 00:00 (not 24:00)', () => {
    expect(fmtInZone('2026-10-14T21:00:00Z', 'Asia/Seoul')).toBe('15 Oct 2026, 06:00');
    expect(fmtInZone('2026-10-14T21:00:00Z', 'UTC')).toBe('14 Oct 2026, 21:00');
    expect(fmtInZone('2026-10-14T00:00:00Z', 'UTC')).toBe('14 Oct 2026, 00:00');
  });
  it('the day is the person\'s day, not the server\'s', () => {
    expect(fmtDay('2026-01-31T22:30:00Z', 'Asia/Qatar')).toBe('1 Feb 2026');
    expect(fmtDay('2026-01-31T22:30:00Z', 'America/New_York')).toBe('31 Jan 2026');
  });
  it('weekday and long date without a comma, from tables', () => {
    expect(fmtWeekdayDate(new Date('2026-10-29T08:00:00Z'), 'Asia/Qatar')).toBe('Thursday 29 October');
    expect(fmtWeekdayDate(new Date('2026-10-29T22:30:00Z'), 'Asia/Qatar')).toBe('Friday 30 October');
  });
  it('does not depend on Intl for any name: the output only uses the tables', () => {
    for (let m = 0; m < 12; m++) expect(fmtShort(new Date(Date.UTC(2026, m, 15, 12)), 'UTC')).toMatch(/^15 (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)$/);
  });
});
