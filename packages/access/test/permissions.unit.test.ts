import { describe, expect, it } from 'vitest';
import { can, canEditCustomer, canReviewSanctions, canSetAccountOwner, MATRIX, PERMISSIONS, permissionsFor, ROLES, type Permission, type Role } from '../src/index.ts';

// The table as text, so the test is independent of the MATRIX constant it checks. Columns: owner | coordinator.
const TABLE = `
settings.manage  | yes | no
team.manage      | yes | no
rfq.work         | yes | yes
rfq.view         | yes | yes
rfq.send         | yes | yes
partner.manage   | yes | yes
rates.manage     | yes | yes
tariff.manage    | yes | no
margin.manage    | yes | no
policy.manage    | yes | no
alias.manage     | yes | no
sanctions.manage | yes | no
`;
const rows = TABLE.trim().split('\n').map((l) => l.split('|').map((c) => c.trim()));

describe('permission matrix', () => {
  it('there are two roles and the matrix covers every permission for both', () => {
    expect([...ROLES]).toEqual(['owner', 'coordinator']);
    for (const p of PERMISSIONS) expect(Object.keys(MATRIX[p]).sort(), p).toEqual(['coordinator', 'owner']);
  });
  it('matches the table', () => {
    for (const [p, owner, coordinator] of rows) {
      expect(can({ role: 'owner' }, p as Permission), `${p} owner`).toBe(owner === 'yes');
      expect(can({ role: 'coordinator' }, p as Permission), `${p} coordinator`).toBe(coordinator === 'yes');
    }
  });
  it('a naming as sanctions reviewer or the company setting grants nothing else', () => {
    const reviewer = { role: 'coordinator' as Role, sanctionsReviewer: true };
    for (const p of PERMISSIONS) if (p !== 'sanctions.review') expect(can(reviewer, p, { coordinatorsMayClear: true }), p).toBe(MATRIX[p].coordinator === 'yes');
  });
  it('denies by default: unknown role, unknown permission, nothing', () => {
    expect(can({ role: 'manager' as Role }, 'rfq.view')).toBe(false);
    expect(can({ role: 'owner' }, 'records.purge' as Permission)).toBe(false);
    expect(can({ role: 'owner' }, 'team.manage')).toBe(true);
    expect(can(null as never, 'rfq.view')).toBe(false);
    expect(can({} as never, 'rfq.view')).toBe(false);
  });
  it('permissionsFor lists what can() grants', () => {
    expect(permissionsFor({ role: 'coordinator' })).toEqual(['rfq.work', 'rfq.view', 'partner.manage', 'rates.manage', 'rfq.send']);
    expect(permissionsFor({ role: 'owner' })).toEqual([...PERMISSIONS]);
  });
});

describe('canReviewSanctions: three ways, nothing else', () => {
  it('the Owner always may', () => {
    expect(canReviewSanctions({ role: 'owner' }, {})).toBe(true);
    expect(canReviewSanctions({ role: 'owner', sanctionsReviewer: false }, { coordinatorsMayClear: false })).toBe(true);
  });
  it('a coordinator the Owner named may, whatever the setting', () => {
    expect(canReviewSanctions({ role: 'coordinator', sanctionsReviewer: true }, { coordinatorsMayClear: false })).toBe(true);
  });
  it('any coordinator may when the company setting is on', () => {
    expect(canReviewSanctions({ role: 'coordinator', sanctionsReviewer: false }, { coordinatorsMayClear: true })).toBe(true);
    expect(canReviewSanctions({ role: 'coordinator' }, { coordinatorsMayClear: true })).toBe(true);
  });
  it('a plain coordinator may not, by default or with the setting off', () => {
    expect(canReviewSanctions({ role: 'coordinator' }, {})).toBe(false);
    expect(canReviewSanctions({ role: 'coordinator', sanctionsReviewer: false }, { coordinatorsMayClear: false })).toBe(false);
  });
  it('an unknown role may not, even with every flag', () => {
    expect(canReviewSanctions({ role: 'manager' as Role, sanctionsReviewer: true }, { coordinatorsMayClear: true })).toBe(false);
  });
  it('can() agrees for sanctions.review', () => {
    expect(can({ role: 'owner' }, 'sanctions.review')).toBe(true);
    expect(can({ role: 'coordinator' }, 'sanctions.review')).toBe(false);
    expect(can({ role: 'coordinator', sanctionsReviewer: true }, 'sanctions.review')).toBe(true);
    expect(can({ role: 'coordinator' }, 'sanctions.review', { coordinatorsMayClear: true })).toBe(true);
  });
});

describe('customers and contacts: who changes them', () => {
  const owner = { id: 'o', role: 'owner' }, sara = { id: 's', role: 'coordinator' }, omar = { id: 'm', role: 'coordinator' };
  it('the Owner and the account owner change a customer; another coordinator only reads it; nobody owns it: any coordinator changes it', () => {
    expect(canEditCustomer(owner, 's')).toBe(true);
    expect(canEditCustomer(sara, 's')).toBe(true);
    expect(canEditCustomer(omar, 's')).toBe(false);
    expect(canEditCustomer(omar, null)).toBe(true);
    expect(canEditCustomer({ id: 'x', role: 'guest' }, null)).toBe(false);
  });
  it('the account owner: the Owner sets, changes or clears it; a coordinator only takes an unowned customer for themselves', () => {
    expect(canSetAccountOwner(owner, 's', 'm')).toBe(true);
    expect(canSetAccountOwner(owner, 's', null)).toBe(true);
    expect(canSetAccountOwner(sara, null, 's')).toBe(true);
    expect(canSetAccountOwner(sara, null, 'm')).toBe(false);
    expect(canSetAccountOwner(sara, 's', null)).toBe(false);
    expect(canSetAccountOwner(omar, 's', 'm')).toBe(false);
  });
});
