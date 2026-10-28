import { describe, expect, it } from 'vitest';
import { greetingAt, greetingForHour, msToNextBoundary } from '../lib/greeting';

describe('greeting follows the person\'s local time', () => {
  it('boundaries: 05:00 morning, 12:00 afternoon, 17:00 evening, 04:59 still evening', () => {
    const at = (h: number) => greetingForHour(h);
    expect([4, 5, 11, 12, 16, 17, 23, 0].map(at)).toEqual(['evening', 'morning', 'morning', 'afternoon', 'afternoon', 'evening', 'evening', 'evening']);
  });
  it('is decided in the person\'s own zone, not the server\'s', () => {
    const t = new Date('2026-10-27T08:59:00Z'); // 11:59 in Qatar (UTC+3), 17:59 in Tokyo (UTC+9), 01:59 in Auckland (UTC+13)
    expect(greetingAt(t, 'Asia/Qatar')).toBe('morning');
    expect(greetingAt(t, 'Asia/Tokyo')).toBe('evening');
    expect(greetingAt(t, 'Pacific/Auckland')).toBe('evening');
    const u = new Date('2026-10-27T09:00:00Z'); // 12:00 in Qatar
    expect(greetingAt(u, 'Asia/Qatar')).toBe('afternoon');
  });
  it('the timer wakes at the next boundary, so an open page changes its greeting on its own', () => {
    const justBefore = new Date('2026-10-27T08:59:30Z'); // 11:59:30 Qatar
    const ms = msToNextBoundary(justBefore, 'Asia/Qatar');
    expect(ms).toBeGreaterThanOrEqual(30_000);
    expect(ms).toBeLessThan(32_000);
    expect(greetingAt(new Date(justBefore.getTime() + ms), 'Asia/Qatar')).toBe('afternoon');
    const beforeFive = new Date('2026-10-27T01:59:59Z'); // 04:59:59 Qatar
    expect(greetingAt(new Date(beforeFive.getTime() + msToNextBoundary(beforeFive, 'Asia/Qatar')), 'Asia/Qatar')).toBe('morning');
    expect(msToNextBoundary(new Date('2026-10-27T20:00:00Z'), 'Asia/Qatar')).toBeLessThanOrEqual(3600_000);
  });
});
