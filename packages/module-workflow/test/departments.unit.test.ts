import { describe, expect, it } from 'vitest';
import { DEFAULT_SCOPE, defaultScopeFor, DEPARTMENTS, DEPARTMENT_INFO, mayWorkIn, ROLES, visibleDepartments, type Role } from '@marsa/access';
import { STAGES, firstStage, handTargets, lastStage } from '../src/index.ts';

describe('department catalogue', () => {
  it('every department has stages, and hand-off targets are real departments', () => {
    for (const d of DEPARTMENTS) {
      expect(STAGES[d].length).toBeGreaterThan(2);
      expect(new Set(STAGES[d].map((s) => s.key)).size).toBe(STAGES[d].length);
      expect(firstStage(d)).not.toBe(lastStage(d));
      for (const n of DEPARTMENT_INFO[d].next) expect(DEPARTMENTS).toContain(n);
    }
  });
  it('the pipeline reaches Accounts from Sales', () => {
    const reach = new Set<string>(['sales']);
    for (let i = 0; i < 5; i++) for (const d of [...reach]) DEPARTMENT_INFO[d as (typeof DEPARTMENTS)[number]].next.forEach((n) => reach.add(n));
    expect([...reach].sort()).toEqual([...DEPARTMENTS].sort());
  });
});

describe('who sees which departments', () => {
  it('a department member sees only their own, whatever else', () => {
    for (const d of DEPARTMENTS) expect(visibleDepartments({ role: 'staff', department: d })).toEqual([d]);
    expect(visibleDepartments({ role: 'sales_manager', department: 'sales' })).toEqual(['sales']);
    expect(visibleDepartments({ role: 'staff', department: null })).toEqual([]);
  });
  it('Owner, Manager and Viewer see all; they never lose that by having a department set', () => {
    for (const r of ['owner', 'manager', 'viewer'] as Role[]) {
      expect(visibleDepartments({ role: r, department: null })).toEqual(DEPARTMENTS);
      expect(visibleDepartments({ role: r, department: 'sales' })).toEqual(DEPARTMENTS);
    }
  });
  it('only your own department, or Owner/Manager, may work a job; read-only roles never', () => {
    expect(mayWorkIn({ role: 'staff', department: 'sales' }, 'sales')).toBe(true);
    expect(mayWorkIn({ role: 'staff', department: 'sales' }, 'operations')).toBe(false);
    expect(mayWorkIn({ role: 'manager', department: null }, 'customs')).toBe(true);
    expect(mayWorkIn({ role: 'viewer', department: null }, 'sales')).toBe(false);
    expect(mayWorkIn({ role: 'finance', department: 'accounts' }, 'accounts')).toBe(false);
  });
  it('covers every role', () => {
    for (const r of ROLES) expect(Array.isArray(visibleDepartments({ role: r, department: null }))).toBe(true);
  });
});

describe('hand-off targets', () => {
  it('forward targets plus a return to whoever passed it here', () => {
    expect(handTargets('operations', [{ from_department: 'sales', to_department: 'operations' }]).sort()).toEqual(['customs', 'sales', 'transport']);
    expect(handTargets('sales', [])).toEqual(['operations']);
    expect(handTargets('accounts', [{ from_department: 'transport', to_department: 'accounts' }])).toEqual(['transport']);
  });
});

describe('which shipments a department sees', () => {
  it('Operations and Customs work the shipment files; Sales, Transport and Accounts see only shipments they are on', () => {
    expect(defaultScopeFor('staff', 'operations')).toBe('all');
    expect(defaultScopeFor('staff', 'customs')).toBe('all');
    for (const d of ['sales', 'transport', 'accounts'] as const) expect(defaultScopeFor('staff', d)).toBe('assigned');
    expect(defaultScopeFor('staff', null)).toBe('assigned');
  });
  it('the older roles keep the scope they always had', () => {
    for (const r of ROLES.filter((x) => x !== 'staff')) expect(defaultScopeFor(r, 'accounts')).toBe(DEFAULT_SCOPE[r]);
  });
});
