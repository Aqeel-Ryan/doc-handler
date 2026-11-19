import { describe, expect, it } from 'vitest';
import { isEntitled, MODULES } from '../src/index.ts';

const now = new Date('2026-11-19T12:00:00Z');
const row = (o: Partial<{ module: string; enabled: boolean; starts_at: string | null; ends_at: string | null }> = {}) => ({ module: 'quotes', enabled: true, starts_at: null, ends_at: null, ...o });

describe('isEntitled', () => {
  it('a missing row is not licensed', () => expect(isEntitled([], 'quotes', now)).toBe(false));
  it('only the named module counts', () => expect(isEntitled([row({ module: 'customs' })], 'quotes', now)).toBe(false));
  it('a disabled row is not licensed', () => expect(isEntitled([row({ enabled: false })], 'quotes', now)).toBe(false));
  it('an enabled row is licensed', () => expect(isEntitled([row()], 'quotes', now)).toBe(true));
  it('respects start and end dates', () => {
    expect(isEntitled([row({ starts_at: '2026-12-01T00:00:00Z' })], 'quotes', now)).toBe(false);
    expect(isEntitled([row({ ends_at: '2026-11-19T12:00:00Z' })], 'quotes', now)).toBe(false);
    expect(isEntitled([row({ starts_at: '2026-11-01T00:00:00Z', ends_at: '2026-12-01T00:00:00Z' })], 'quotes', now)).toBe(true);
  });
  it('the legacy names do not license the new modules', () => {
    expect(isEntitled([row({ module: 'consistency' })], 'documents', now)).toBe(false);
  });
  it('there are eight modules', () => expect(MODULES).toHaveLength(8));
});
