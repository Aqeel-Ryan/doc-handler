import { describe, expect, it } from 'vitest';
import { landingFor, landingPath, MODULES } from '../src/index.ts';

const all = MODULES;
describe('post-login landing', () => {
  it('the person\'s own default wins when the company has it', () => {
    expect(landingFor({ entitled: all, defaultModule: 'customs', role: 'owner' })).toEqual({ kind: 'module', module: 'customs' });
  });
  it('a default for a module the company lacks is ignored', () => {
    expect(landingFor({ entitled: ['ops_docs', 'customs'], defaultModule: 'sales', role: 'owner' })).toEqual({ kind: 'tasks' });
  });
  it('then the role default', () => {
    expect(landingPath(landingFor({ entitled: all, role: 'sales_manager' }))).toBe('/modules/sales');
    expect(landingPath(landingFor({ entitled: all, role: 'customs_declarant' }))).toBe('/modules/customs');
    expect(landingPath(landingFor({ entitled: all, role: 'finance' }))).toBe('/modules/accounts');
  });
  it('a staff member lands by the function of their department', () => {
    expect(landingPath(landingFor({ entitled: all, role: 'staff', functions: ['transport'] }))).toBe('/modules/transport');
    expect(landingPath(landingFor({ entitled: all, role: 'staff', functions: ['documentation', 'operations'] }))).toBe('/modules/ops_docs');
  });
  it('a company with one module always lands in it, whatever the role says', () => {
    expect(landingFor({ entitled: ['sales'], role: 'operations' })).toEqual({ kind: 'module', module: 'sales' });
    expect(landingFor({ entitled: ['customs'], role: 'owner' })).toEqual({ kind: 'module', module: 'customs' });
  });
  it('otherwise the task list', () => {
    expect(landingPath(landingFor({ entitled: all, role: 'owner' }))).toBe('/tasks');
    expect(landingPath(landingFor({ entitled: ['sales', 'ops_docs'], role: 'finance' }))).toBe('/tasks');
    expect(landingFor({ entitled: [], role: 'owner' })).toEqual({ kind: 'tasks' });
  });
});
