import { describe, expect, it } from 'vitest';
import { can, canEditCustomer, canReviewSanctions, canSetAccountOwner, isOwnWork, MATRIX, PERMISSIONS, permissionsFor, ROLES, worksRfqs, type Permission, type Role } from '../src/index.ts';

// The table as text, so the test is independent of the MATRIX constant it checks. Columns: coordinator | manager | owner | admin.
const TABLE = `
rfq.view          | yes | no  | no  | no
rfq.view_managed  | no  | yes | no  | no
rfq.work          | yes | no  | no  | no
rfq.send          | yes | no  | no  | no
rfq.approve       | no  | yes | no  | no
aqeel.use         | yes | no  | no  | no
aqeel.whatsapp    | yes | yes | no  | no
partner.manage    | yes | no  | no  | no
rates.manage      | yes | no  | no  | no
alias.manage      | yes | no  | no  | no
customer.work     | yes | no  | no  | no
mailbox.own       | yes | no  | no  | no
mail.read         | yes | no  | no  | no
mail.manage       | yes | no  | no  | no
footer.own        | yes | no  | no  | no
policy.company    | no  | no  | yes | no
margin.manage     | no  | no  | yes | no
policy.manage     | no  | no  | yes | no
tariff.manage     | no  | no  | yes | no
templates.manage  | no  | no  | yes | no
protection.document | no | no  | yes | no
sanctions.name    | no  | no  | yes | no
audit.business    | no  | no  | yes | no
report.view       | no  | no  | yes | no
team.manage       | no  | no  | no  | yes
team.managers     | no  | no  | no  | yes
settings.system   | no  | no  | no  | yes
mailbox.admin     | no  | no  | no  | yes
sanctions.manage  | no  | no  | no  | yes
audit.security    | no  | no  | no  | yes
aqeel.usage       | no  | no  | no  | yes
`;
const rows = TABLE.trim().split('\n').map((l) => l.split('|').map((c) => c.trim()));
const ORDER: Role[] = ['coordinator', 'manager', 'owner', 'admin'];

describe('permission matrix', () => {
  it('there are four roles and the matrix covers every permission for all of them', () => {
    expect([...ROLES]).toEqual(ORDER);
    for (const p of PERMISSIONS) expect(Object.keys(MATRIX[p]).sort(), p).toEqual([...ORDER].sort());
  });
  it('matches the table', () => {
    expect(rows.map((r) => r[0]).sort()).toEqual(PERMISSIONS.filter((p) => p !== 'sanctions.review').sort());
    for (const [p, ...cells] of rows) ORDER.forEach((role, i) => expect(can({ role }, p as Permission), `${p} ${role}`).toBe(cells[i] === 'yes'));
  });
  it('nobody has "all RFQs": the Owner and the Admin work and see none; the manager only reads', () => {
    for (const role of ['owner', 'admin'] as Role[]) for (const p of ['rfq.view', 'rfq.view_managed', 'rfq.work', 'rfq.send', 'rfq.approve'] as Permission[]) expect(can({ role }, p), `${role} ${p}`).toBe(false);
    for (const p of ['rfq.work', 'rfq.send', 'partner.manage', 'rates.manage', 'customer.work', 'mailbox.own', 'mail.read', 'mail.manage', 'aqeel.use'] as Permission[]) expect(can({ role: 'manager' }, p), p).toBe(false);
  });
  it('the Admin sets up the system and sees no price, markup or policy; the Owner does no technical set-up', () => {
    for (const p of ['policy.company', 'margin.manage', 'policy.manage', 'tariff.manage', 'templates.manage', 'protection.document', 'report.view', 'audit.business'] as Permission[]) expect(can({ role: 'admin' }, p), p).toBe(false);
    for (const p of ['team.manage', 'team.managers', 'settings.system', 'mailbox.admin', 'sanctions.manage', 'audit.security', 'aqeel.usage'] as Permission[]) expect(can({ role: 'owner' }, p), p).toBe(false);
  });
  it('an Owner marked also a coordinator holds the coordinator\'s permissions as well, and nothing of the Admin\'s or the Manager\'s', () => {
    const o = { role: 'owner' as Role, alsoCoordinator: true };
    for (const p of PERMISSIONS) {
      const expected = MATRIX[p].owner === 'yes' || MATRIX[p].coordinator === 'yes';
      if (p !== 'sanctions.review') expect(can(o, p), p).toBe(expected);
    }
    expect(can(o, 'team.manage')).toBe(false);
    expect(can(o, 'rfq.view_managed')).toBe(false);
    expect(can(o, 'rfq.approve')).toBe(false);   // an also-coordinator Owner never approves
    expect(worksRfqs(o)).toBe(true);
    expect(worksRfqs({ role: 'owner' })).toBe(false);
    // the flag means nothing on any other role
    for (const role of ['manager', 'admin'] as Role[]) expect(can({ role, alsoCoordinator: true }, 'rfq.work')).toBe(false);
  });
  it('denies by default: unknown role, unknown permission, nothing', () => {
    expect(can({ role: 'guest' as Role }, 'rfq.view')).toBe(false);
    expect(can({ role: 'owner' }, 'records.purge' as Permission)).toBe(false);
    expect(can({ role: 'admin' }, 'team.manage')).toBe(true);
    expect(can(null as never, 'rfq.view')).toBe(false);
    expect(can({} as never, 'rfq.view')).toBe(false);
  });
  it('permissionsFor lists what can() grants', () => {
    expect(permissionsFor({ role: 'coordinator' })).toEqual(['rfq.view', 'rfq.work', 'rfq.send', 'aqeel.use', 'aqeel.whatsapp', 'partner.manage', 'rates.manage', 'alias.manage', 'customer.work', 'mailbox.own', 'mail.read', 'footer.own', 'mail.manage']);
    expect(permissionsFor({ role: 'manager' })).toEqual(['rfq.view_managed', 'rfq.approve', 'aqeel.whatsapp']);
    // round 4.4 (decision 67): the staff line is for a coordinator (and an Owner marked also a coordinator) or a Manager; a plain Owner and the Admin have none
    expect(can({ role: 'owner' }, 'aqeel.whatsapp')).toBe(false);
    expect(can({ role: 'admin' }, 'aqeel.whatsapp')).toBe(false);
    expect(can({ role: 'owner', alsoCoordinator: true }, 'aqeel.whatsapp')).toBe(true);
  });
});

describe('sanctions: only a person the Owner named, who works RFQs', () => {
  it('a named coordinator, and a named Owner who is also a coordinator, may', () => {
    expect(canReviewSanctions({ role: 'coordinator', sanctionsReviewer: true })).toBe(true);
    expect(canReviewSanctions({ role: 'owner', sanctionsReviewer: true, alsoCoordinator: true })).toBe(true);
  });
  it('nobody else: not an unnamed coordinator, not the Owner by role, not a Manager, not the Admin, even with the flag', () => {
    expect(canReviewSanctions({ role: 'coordinator' })).toBe(false);
    expect(canReviewSanctions({ role: 'coordinator', sanctionsReviewer: false })).toBe(false);
    expect(canReviewSanctions({ role: 'owner' })).toBe(false);
    expect(canReviewSanctions({ role: 'owner', sanctionsReviewer: true })).toBe(false);
    expect(canReviewSanctions({ role: 'manager', sanctionsReviewer: true })).toBe(false);
    expect(canReviewSanctions({ role: 'admin', sanctionsReviewer: true })).toBe(false);
    expect(canReviewSanctions(null)).toBe(false);
  });
  it('can() agrees for sanctions.review', () => {
    expect(can({ role: 'coordinator' }, 'sanctions.review')).toBe(false);
    expect(can({ role: 'coordinator', sanctionsReviewer: true }, 'sanctions.review')).toBe(true);
    expect(can({ role: 'owner' }, 'sanctions.review')).toBe(false);
    expect(can({ role: 'owner', alsoCoordinator: true, sanctionsReviewer: true }, 'sanctions.review')).toBe(true);
  });
});

describe('customers and contacts: who changes them', () => {
  const owner = { id: 'o', role: 'owner' }, flagged = { id: 'f', role: 'owner', alsoCoordinator: true }, sara = { id: 's', role: 'coordinator' }, omar = { id: 'm', role: 'coordinator' }, mina = { id: 'n', role: 'manager' }, ada = { id: 'a', role: 'admin' };
  it('the account owner changes a customer; another coordinator only reads it; nobody owns it: any coordinator changes it; the Owner, a Manager and the Admin change none', () => {
    expect(canEditCustomer(sara, 's')).toBe(true);
    expect(canEditCustomer(omar, 's')).toBe(false);
    expect(canEditCustomer(omar, null)).toBe(true);
    expect(canEditCustomer(owner, 's')).toBe(false);
    expect(canEditCustomer(owner, null)).toBe(false);
    expect(canEditCustomer(flagged, null)).toBe(true);   // as a coordinator
    expect(canEditCustomer(mina, null)).toBe(false);
    expect(canEditCustomer(ada, null)).toBe(false);
    expect(canEditCustomer({ id: 'x', role: 'guest' }, null)).toBe(false);
  });
  it('the account owner: the account owner hands it on or clears it; a coordinator only takes an unowned customer for themselves; the Owner does not set it', () => {
    expect(canSetAccountOwner(sara, 's', 'm')).toBe(true);
    expect(canSetAccountOwner(sara, 's', null)).toBe(true);
    expect(canSetAccountOwner(sara, null, 's')).toBe(true);
    expect(canSetAccountOwner(sara, null, 'm')).toBe(false);
    expect(canSetAccountOwner(omar, 's', 'm')).toBe(false);
    expect(canSetAccountOwner(owner, 's', 'm')).toBe(false);
    expect(canSetAccountOwner(owner, null, 'o')).toBe(false);
    expect(canSetAccountOwner(flagged, null, 'f')).toBe(true);
  });
});

describe('nobody approves their own work', () => {
  it('the assignee, creator, forwarder, requester and the one who passed it on are all the RFQ\'s own people', () => {
    const r = { assignee_id: 'a', created_by_id: 'c', forwarded_by_id: 'f', requested_by_id: 'r', passed_from_id: 'p' };
    for (const id of ['a', 'c', 'f', 'r', 'p']) expect(isOwnWork(id, r), id).toBe(true);
    expect(isOwnWork('m', r)).toBe(false);
    expect(isOwnWork('m', { assignee_id: null })).toBe(false);
  });
});
