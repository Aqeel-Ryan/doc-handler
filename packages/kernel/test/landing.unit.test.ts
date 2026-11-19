import { describe, expect, it } from 'vitest';
import { landingFor, landingPath, MODULES } from '../src/index.ts';

const all = MODULES;
describe('post-login landing', () => {
  it('the person\'s own default wins when the company has it', () => {
    expect(landingFor({ entitled: all, defaultModule: 'customs', role: 'owner' })).toEqual({ kind: 'module', module: 'customs' });
  });
  it('a default for a module the company lacks is ignored', () => {
    expect(landingFor({ entitled: ['inbox', 'documents'], defaultModule: 'quotes', role: 'owner' })).toEqual({ kind: 'tasks' });
  });
  it('then the role default', () => {
    expect(landingPath(landingFor({ entitled: all, role: 'sales_manager' }))).toBe('/modules/quotes');
    expect(landingPath(landingFor({ entitled: all, role: 'customs_declarant' }))).toBe('/modules/customs');
    expect(landingPath(landingFor({ entitled: all, role: 'finance' }))).toBe('/modules/invoices');
  });
  it('a staff member lands by the function of their department', () => {
    expect(landingPath(landingFor({ entitled: all, role: 'staff', functions: ['transport'] }))).toBe('/modules/bookings');
    expect(landingPath(landingFor({ entitled: all, role: 'staff', functions: ['documentation', 'operations'] }))).toBe('/modules/documents');
  });
  it('a company with one module always lands in it, whatever the role says', () => {
    expect(landingFor({ entitled: ['quotes'], role: 'operations' })).toEqual({ kind: 'module', module: 'quotes' });
    expect(landingFor({ entitled: ['tracking'], role: 'owner' })).toEqual({ kind: 'module', module: 'tracking' });
  });
  it('otherwise the task list', () => {
    expect(landingPath(landingFor({ entitled: all, role: 'owner' }))).toBe('/tasks');
    expect(landingPath(landingFor({ entitled: ['inbox', 'documents'], role: 'finance' }))).toBe('/tasks');
    expect(landingFor({ entitled: [], role: 'owner' })).toEqual({ kind: 'tasks' });
  });
});
