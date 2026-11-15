import { describe, expect, it } from 'vitest';
import { DEFAULT_SCOPE, defaultScopeFor, DEPARTMENTS, DEPARTMENT_INFO, mayWorkIn, ROLES, visibleDepartments, type Role } from '@marsa/access';
import { STAGES, firstStage, handTargets, lastStage } from '../src/index.ts';

describe('department catalogue', () => {
  it('every department has stages, and hand-off targets are real departments', () => {
    for (const d of DEPARTMENTS) {
      expect(STAGES[d].length).toBeGreaterThan(1);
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

describe('who sees which functions', () => {
  it('a department member sees only the functions their department covers', () => {
    for (const d of DEPARTMENTS) expect(visibleDepartments({ role: 'staff', functions: [d] })).toEqual([d]);
    expect(visibleDepartments({ role: 'staff', functions: ['documentation', 'operations', 'customs'] })).toEqual(['documentation', 'operations', 'customs']);
    expect(visibleDepartments({ role: 'sales_manager', functions: ['sales'] })).toEqual(['sales']);
    expect(visibleDepartments({ role: 'staff', functions: [] })).toEqual([]);
  });
  it('Owner, Manager and Viewer see all; they never lose that by having a department set', () => {
    for (const r of ['owner', 'manager', 'viewer'] as Role[]) {
      expect(visibleDepartments({ role: r, functions: [] })).toEqual(DEPARTMENTS);
      expect(visibleDepartments({ role: r, functions: ['sales'] })).toEqual(DEPARTMENTS);
    }
  });
  it('only your own department, or Owner/Manager, may work a job; read-only roles never', () => {
    expect(mayWorkIn({ role: 'staff', functions: ['sales'] }, 'sales')).toBe(true);
    expect(mayWorkIn({ role: 'staff', functions: ['sales'] }, 'operations')).toBe(false);
    expect(mayWorkIn({ role: 'staff', functions: ['documentation', 'operations'] }, 'documentation')).toBe(true);
    expect(mayWorkIn({ role: 'staff', functions: ['operations'] }, 'documentation')).toBe(false);
    expect(mayWorkIn({ role: 'manager', functions: [] }, 'customs')).toBe(true);
    expect(mayWorkIn({ role: 'viewer', functions: [] }, 'sales')).toBe(false);
    expect(mayWorkIn({ role: 'finance', functions: ['accounts'] }, 'accounts')).toBe(false);
  });
  it('every role resolves to a list, never a throw', () => {
    for (const r of ROLES) expect(Array.isArray(visibleDepartments({ role: r, functions: [] }))).toBe(true);
  });
});

describe('hand-off targets', () => {
  it('forward targets plus a return to whoever passed it here', () => {
    expect(handTargets('operations', [{ from_department: 'documentation', to_department: 'operations' }]).sort()).toEqual(['customs', 'documentation', 'transport']);
    expect(handTargets('documentation', [{ from_department: 'sales', to_department: 'documentation' }]).sort()).toEqual(['operations', 'sales']);
    expect(handTargets('sales', [])).toEqual(['documentation']);
    expect(handTargets('accounts', [{ from_department: 'transport', to_department: 'accounts' }])).toEqual(['transport']);
  });
});

describe('which shipments a department sees', () => {
  it('Documentation, Operations and Customs work the shipment files; Sales, Transport and Accounts see only shipments they are on', () => {
    for (const d of ['documentation', 'operations', 'customs'] as const) expect(defaultScopeFor('staff', [d])).toBe('all');
    for (const d of ['sales', 'transport', 'accounts'] as const) expect(defaultScopeFor('staff', [d])).toBe('assigned');
    expect(defaultScopeFor('staff', ['sales', 'customs'])).toBe('all');
    expect(defaultScopeFor('staff', [])).toBe('assigned');
  });
  it('the older roles keep the scope they always had', () => {
    for (const r of ROLES.filter((x) => x !== 'staff')) expect(defaultScopeFor(r, ['accounts'])).toBe(DEFAULT_SCOPE[r]);
  });
});
