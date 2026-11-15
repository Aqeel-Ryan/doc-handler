import { describe, expect, it } from 'vitest';
import { AuthError, DEPARTMENTS, LAYOUT_TEMPLATES, validateLayout } from '../src/index.ts';

const fails = (draft: Parameters<typeof validateLayout>[0], re: RegExp) => {
  try { validateLayout(draft); } catch (e) { expect(e).toBeInstanceOf(AuthError); expect((e as Error).message).toMatch(re); return; }
  throw new Error('expected the layout to be refused');
};

describe('company department layouts', () => {
  it('every template is a valid layout that covers every function once', () => {
    for (const t of LAYOUT_TEMPLATES) {
      const out = validateLayout(t.departments.map((d) => ({ name: d.name, functions: d.functions })));
      expect(out.flatMap((d) => d.functions).sort()).toEqual([...DEPARTMENTS].sort());
    }
  });

  it('Operations, Customs and Documentation may share a department in one company and be apart in another', () => {
    const together = validateLayout([
      { name: 'File team', functions: ['documentation', 'operations', 'customs'] },
      { name: 'Sales', functions: ['sales'] }, { name: 'Transport', functions: ['transport'] }, { name: 'Accounts', functions: ['accounts'] },
    ]);
    expect(together).toHaveLength(4);
    const apart = validateLayout(DEPARTMENTS.map((d) => ({ name: `Team ${d}`, functions: [d] })));
    expect(apart).toHaveLength(6);
  });

  it('refuses a function nobody covers, naming it, because jobs would get stuck', () => {
    fails([{ name: 'Sales', functions: ['sales'] }, { name: 'Ops', functions: ['documentation', 'operations', 'transport', 'accounts'] }], /Customs is not in any department/);
  });

  it('refuses a function in two departments, a department with no work, a duplicate name, and an unknown function', () => {
    const rest = (name: string, functions: string[]) => ({ name, functions });
    fails([rest('Alpha', ['sales', 'documentation']), rest('Beta', ['documentation', 'operations', 'customs', 'transport', 'accounts'])], /Documentation is in both/);
    fails([rest('Alpha', ['sales', 'documentation', 'operations', 'customs', 'transport', 'accounts']), rest('Beta', [])], /does not cover any work/);
    fails([rest('Same', ['sales']), rest('same ', ['documentation', 'operations', 'customs', 'transport', 'accounts'])], /Two departments are called/);
    fails([rest('Alpha', ['sales', 'warehouse', 'documentation', 'operations', 'customs', 'transport', 'accounts'])], /Unknown function/);
    fails([rest('x', DEPARTMENTS.slice())], /name/);
    fails([], /at least one department/);
  });

  it('tidies names and keeps functions in chain order', () => {
    const [d] = validateLayout([{ name: '  One   team  ', functions: ['accounts', 'sales', 'customs', 'documentation', 'operations', 'transport'] }]);
    expect(d).toMatchObject({ name: 'One team', functions: ['sales', 'documentation', 'operations', 'customs', 'transport', 'accounts'] });
  });
});
