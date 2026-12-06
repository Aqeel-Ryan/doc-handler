import { describe, expect, it } from 'vitest';
import { clipReview, REVIEW_KINDS, REVIEW_TEXT_MAX, upperErrorBound95 } from '../src/review-log.ts';

describe('upperErrorBound95 (one-sided exact 95% bound on the error rate)', () => {
  it('matches the rule of three and the known values', () => {
    expect(upperErrorBound95(30, 0)).toBeCloseTo(0.095, 3);
    expect(upperErrorBound95(100, 0)).toBeCloseTo(0.0295, 3);
    expect(Math.abs(upperErrorBound95(50, 1)! - 0.0922)).toBeLessThan(0.002);
  });
  it('is null with no reviews, 1 when every review was a correction, and grows with the corrections', () => {
    expect(upperErrorBound95(0, 0)).toBeNull();
    expect(upperErrorBound95(-1, 0)).toBeNull();
    expect(upperErrorBound95(5, 5)).toBe(1);
    expect(upperErrorBound95(40, 2)!).toBeGreaterThan(upperErrorBound95(40, 1)!);
    expect(upperErrorBound95(200, 1)!).toBeLessThan(upperErrorBound95(40, 1)!);
  });
});

describe('clipReview (a row can never carry a mail)', () => {
  it('cuts every string to 300 characters', () => {
    const s = clipReview('x'.repeat(5000)) as string;
    expect(s.length).toBe(REVIEW_TEXT_MAX);
    expect(s.endsWith('…')).toBe(true);
    expect(clipReview('x'.repeat(300))).toBe('x'.repeat(300));
    expect(clipReview('short')).toBe('short');
  });
  it('cuts arrays to 20 items, objects to 20 keys of 60 characters, and depth to 4', () => {
    expect((clipReview(Array.from({ length: 50 }, (_, i) => i)) as number[]).length).toBe(20);
    const o = clipReview(Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`k${i}`.padEnd(100, 'k'), 'v']))) as Record<string, string>;
    expect(Object.keys(o)).toHaveLength(20);
    expect(Object.keys(o).every((k) => k.length <= 60)).toBe(true);
    expect(clipReview({ a: { b: { c: { d: { e: 'deep' } } } } })).toEqual({ a: { b: { c: { d: null } } } });
    const nested = clipReview({ a: ['y'.repeat(900)], b: { c: 'z'.repeat(900) } }) as { a: string[]; b: { c: string } };
    expect(nested.a[0]!.length).toBe(300);
    expect(nested.b.c.length).toBe(300);
  });
  it('keeps numbers and booleans, turns undefined, functions and symbols into null', () => {
    expect(clipReview(1480.5)).toBe(1480.5);
    expect(clipReview(false)).toBe(false);
    expect(clipReview(undefined)).toBeNull();
    expect(clipReview(null)).toBeNull();
    expect(clipReview(() => 1)).toBeNull();
  });
});

describe('the kinds', () => {
  it('are stable words the table accepts', () => {
    for (const k of REVIEW_KINDS) expect(k).toMatch(/^[a-z][a-z0-9_]{0,63}$/);
    expect(new Set(REVIEW_KINDS).size).toBe(REVIEW_KINDS.length);
  });
});
