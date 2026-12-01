import { describe, expect, it } from 'vitest';
import { isEntitled, isModule, moduleStatus, MODULES, notLicensedLine } from '../src/index.ts';

const now = new Date('2026-11-19T12:00:00Z');
const row = (o: Partial<{ module: string; enabled: boolean; starts_at: string | null; ends_at: string | null; status: string | null }> = {}) => ({ module: 'sales', enabled: true, starts_at: null, ends_at: null, status: 'active', ...o });

describe('isEntitled', () => {
  it('a missing row is not licensed', () => expect(isEntitled([], 'sales', now)).toBe(false));
  it('only the named module counts', () => expect(isEntitled([row({ module: 'customs' })], 'sales', now)).toBe(false));
  it('a disabled row is not licensed', () => expect(isEntitled([row({ enabled: false })], 'sales', now)).toBe(false));
  it('an enabled row is licensed', () => expect(isEntitled([row()], 'sales', now)).toBe(true));
  it('respects start and end dates', () => {
    expect(isEntitled([row({ starts_at: '2026-12-01T00:00:00Z' })], 'sales', now)).toBe(false);
    expect(isEntitled([row({ ends_at: '2026-11-19T12:00:00Z' })], 'sales', now)).toBe(false);
    expect(isEntitled([row({ starts_at: '2026-11-01T00:00:00Z', ends_at: '2026-12-01T00:00:00Z' })], 'sales', now)).toBe(true);
  });
  it('the old names do not license the new modules', () => {
    for (const old of ['quotes', 'consistency', 'documents', 'bookings', 'invoices']) expect(isEntitled([row({ module: old })], 'sales', now)).toBe(false);
  });
  it('there are five modules, and Core is not one of them', () => { expect(MODULES).toEqual(['sales', 'ops_docs', 'customs', 'transport', 'accounts']); expect(isModule('core')).toBe(false); });
});

describe('a module has its own state', () => {
  it('trial and active work; an ended module is read-only for the grace period, then off', () => {
    expect(moduleStatus([row({ status: 'trial' })], 'sales', now)).toBe('trial');
    expect(moduleStatus([row()], 'sales', now)).toBe('active');
    expect(moduleStatus([row({ ends_at: '2026-11-18T12:00:00Z' })], 'sales', now, 168)).toBe('grace');
    expect(moduleStatus([row({ ends_at: '2026-11-01T12:00:00Z' })], 'sales', now, 168)).toBe('off');
    expect(moduleStatus([row({ status: 'off' })], 'sales', now)).toBe('off');
  });
  it('only trial and active license it for use; grace does not', () => {
    expect(isEntitled([row({ ends_at: '2026-11-18T12:00:00Z' })], 'sales', now)).toBe(false);
    expect(isEntitled([row({ status: 'trial' })], 'sales', now)).toBe(true);
  });
  it('the line for a missing module names it', () => expect(notLicensedLine('transport')).toBe("That's part of the Transport module, which isn't active for your company."));
});
