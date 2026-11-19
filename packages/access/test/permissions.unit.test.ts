import { describe, expect, it } from 'vitest';
import { can, canRestoreDeleted, FILE_WORK_PERMISSIONS, mayDoFileWork, isCustomerRecipient, isSeniorTo, permissionsFor, rolesToNotify, ROLES, type Permission, type Principal, type Role } from '../src/index.ts';

/**
 * The permission table from the build brief, copied here as text so the test is independent of the
 * MATRIX constant it checks. Columns: Owner | Manager | Operations | Sales manager | Sales coordinator | Customs declarant | Finance | Viewer | Team member (staff).
 */
const BRIEF = `
shipment.view | all | all | all | assigned only | assigned only | all | all | all | all
shipment.create | yes | yes | yes | yes | yes | no | no | no | yes
document.upload | yes | yes | yes | yes | yes | yes | no | no | yes
finding.resolve | yes | yes | yes | no | no | yes | no | no | yes
message.draft | yes | yes | yes | yes | yes | yes | no | no | yes
message.approve_send | yes | yes | yes | yes (customer messages on shipments they are on) | yes (customer messages on shipments they are on) | yes | no | no | yes
data.export | yes | yes | no | no | no | no | yes | no | no
audit.view | yes | yes | no | no | no | no | no | yes | no
settings.templates_rules | yes | templates only | no | no | no | no | no | no | no
assignment.manage | yes | yes | yes | add people only, on shipments they are on | add people only, on shipments they are on | yes | no | no | yes
team.manage | yes | no | no | no | no | no | no | no | no
records.purge | yes | no | no | no | no | no | no | no | no
shipment.archive | yes | yes | yes | no | no | no | no | no | no
shipment.delete | yes | yes | yes | yes | yes | yes | yes | yes | yes
job.view | yes | yes | yes | yes | yes | yes | yes | yes | yes
job.create | yes | yes | yes | yes | yes | yes | no | no | yes
job.work | yes | yes | yes | yes | yes | yes | no | no | yes
job.handoff | yes | yes | yes | yes | yes | yes | no | no | yes
partner.manage | yes | yes | no | yes | yes | no | no | no | yes
margin.view | yes | yes | no | yes | company setting | no | yes | yes | yes
declaration.file         | no | no | no | no | no | yes | no | no | no
`;
const COLS: Role[] = ['owner', 'manager', 'operations', 'sales_manager', 'sales_coordinator', 'customs_declarant', 'finance', 'viewer', 'staff'];
const rows = BRIEF.trim().split('\n').map((l) => l.split('|').map((c) => c.trim()));
const user = (role: Role): Principal => ({ kind: 'user', userId: 'u', tenantId: 't', role });

// Every resource situation that matters to a conditional grant.
const SITUATIONS = [
  {}, { isParticipant: true }, { recipientIsCustomer: true }, { isParticipant: true, recipientIsCustomer: true },
  { action: 'add' as const }, { action: 'add' as const, isParticipant: true }, { action: 'remove' as const, isParticipant: true },
  { part: 'templates' as const }, { part: 'rules' as const }, { companyAllowsCoordinatorMargins: true },
];

describe('capabilities on top of the single role', () => {
  const owner = (capabilities?: string[]): Principal => ({ kind: 'user', userId: 'u', tenantId: 't', role: 'owner', capabilities });
  it('declarant lets any role record a filing, and only that permission', () => {
    expect(can(owner(), 'declaration.file')).toBe(false);
    expect(can(owner(['declarant']), 'declaration.file')).toBe(true);
    expect(permissionsFor(owner(['declarant']))).toContain('declaration.file');
    expect(permissionsFor(owner())).not.toContain('declaration.file');
    expect(can(owner(['declarant']), 'team.manage')).toBe(true); // the Owner keeps being an Owner
    expect(can({ kind: 'user', userId: 'u', tenantId: 't', role: 'viewer', capabilities: ['declarant'] }, 'shipment.create')).toBe(false); // nothing else is added
  });
});

describe('can() matches the brief table, cell by cell', () => {
  const cases = rows.flatMap(([perm, ...cells]) => COLS.map((role, i) => [perm as Permission, role, cells[i]!] as const));
  it.each(cases)('%s for %s: %s', (perm, role, cell) => {
    const results = SITUATIONS.map((r) => can(user(role), perm, r));
    if (cell === 'yes' || cell === 'all') expect(results.every(Boolean)).toBe(true);
    else if (cell === 'assigned only') expect(results.every(Boolean)).toBe(true); // scope is enforced by row-level security, not can()
    else if (cell === 'no') expect(results.some(Boolean)).toBe(false);
    else if (cell === 'company setting') {
      expect(can(user(role), perm, {})).toBe(false);
      expect(can(user(role), perm, { companyAllowsCoordinatorMargins: true })).toBe(true);
    }
    else if (cell.startsWith('yes (customer messages')) {
      expect(can(user(role), perm, { isParticipant: true, recipientIsCustomer: true })).toBe(true);
      expect(can(user(role), perm, { isParticipant: true, recipientIsCustomer: false })).toBe(false);
      expect(can(user(role), perm, { isParticipant: false, recipientIsCustomer: true })).toBe(false);
      expect(can(user(role), perm, {})).toBe(false);
    } else if (cell === 'templates only') {
      expect(can(user(role), perm, { part: 'templates' })).toBe(true);
      expect(can(user(role), perm, { part: 'rules' })).toBe(false);
      expect(can(user(role), perm, {})).toBe(false);
    } else if (cell.startsWith('add people only')) {
      expect(can(user(role), perm, { action: 'add', isParticipant: true })).toBe(true);
      expect(can(user(role), perm, { action: 'add', isParticipant: false })).toBe(false);
      expect(can(user(role), perm, { action: 'remove', isParticipant: true })).toBe(false);
    } else throw new Error(`unhandled cell "${cell}"`);
  });

  it('the table covers every role and permission (amounts.view is defined but unenforced)', () => {
    expect(rows.map((r) => r[0]).sort()).toEqual(['assignment.manage', 'audit.view', 'data.export', 'declaration.file', 'document.upload', 'finding.resolve', 'job.create', 'job.handoff', 'job.view', 'job.work',
      'margin.view', 'message.approve_send', 'message.draft', 'partner.manage', 'records.purge', 'settings.templates_rules', 'shipment.archive', 'shipment.create', 'shipment.delete',
      'shipment.view', 'team.manage']);
    expect(ROLES).toEqual(COLS);
    for (const r of ROLES) expect(can(user(r), 'amounts.view')).toBe(true);
  });

  it('denies by default: no principal, unknown permission, unknown role', () => {
    expect(can(null, 'shipment.view')).toBe(false);
    expect(can(user('owner'), 'made.up' as Permission)).toBe(false);
    expect(can({ kind: 'user', userId: 'u', tenantId: 't', role: 'intruder' as Role }, 'shipment.view')).toBe(false);
  });

  it('service logins get only what they were given, and never sending, people or purge', () => {
    const svc: Principal = { kind: 'service', name: 'x', tenantId: 't', permissions: ['shipment.view', 'document.upload', 'message.approve_send', 'team.manage', 'records.purge'] };
    expect(can(svc, 'shipment.view')).toBe(true);
    expect(can(svc, 'document.upload')).toBe(true);
    expect(can(svc, 'shipment.create')).toBe(false);
    expect(can(svc, 'message.approve_send', { isParticipant: true, recipientIsCustomer: true })).toBe(false);
    expect(can(svc, 'team.manage')).toBe(false);
    expect(can(svc, 'records.purge')).toBe(false);
  });

  // Deleting is the one change any person may make (with a written reason; seniors are told). Nothing else.
  it('finance and viewer get no changing permission except deleting a shipment they can see', () => {
    for (const r of ['finance', 'viewer'] as const) {
      expect(permissionsFor(user(r)).filter((p) => !['shipment.view', 'amounts.view', 'data.export', 'audit.view', 'shipment.delete', 'job.view', 'margin.view'].includes(p))).toEqual([]);
    }
  });

  it('a customer message is to the consignee on an import or the shipper on an export', () => {
    expect(isCustomerRecipient('import', 'consignee')).toBe(true);
    expect(isCustomerRecipient('export', 'shipper')).toBe(true);
    expect(isCustomerRecipient('import', 'shipper')).toBe(false);
    expect(isCustomerRecipient(null, 'consignee')).toBe(false);
    expect(isCustomerRecipient('transit', 'consignee')).toBe(false);
  });
});

describe('deletion hierarchy', () => {
  it('Owner is above Manager; Manager is above the four others; those four are level', () => {
    expect(isSeniorTo('owner', 'manager')).toBe(true);
    for (const r of ['operations', 'sales_manager', 'finance', 'viewer'] as const) {
      expect(isSeniorTo('manager', r)).toBe(true);
      expect(isSeniorTo('owner', r)).toBe(true);
      expect(isSeniorTo(r, 'manager')).toBe(false);
    }
    expect(isSeniorTo('operations', 'finance')).toBe(false);
    expect(isSeniorTo('manager', 'manager')).toBe(false);
  });

  it('who is told when each role deletes', () => {
    expect(rolesToNotify('owner')).toEqual(['owner']); // the other Owners (the route leaves the deleter out)
    expect(rolesToNotify('manager')).toEqual(['owner']);
    for (const r of ['operations', 'sales_manager', 'finance', 'viewer'] as const) expect(rolesToNotify(r)).toEqual(['owner', 'manager']);
  });

  it('restore: the person who deleted it and anyone senior; Owners restore an Owner deletion', () => {
    const del = (byRole: Role) => ({ byUserId: 'deleter', byRole });
    expect(canRestoreDeleted({ userId: 'deleter', role: 'viewer' }, del('viewer'))).toBe(true);
    expect(canRestoreDeleted({ userId: 'other', role: 'viewer' }, del('viewer'))).toBe(false);
    expect(canRestoreDeleted({ userId: 'm', role: 'manager' }, del('finance'))).toBe(true);
    expect(canRestoreDeleted({ userId: 'm', role: 'manager' }, del('manager'))).toBe(false);
    expect(canRestoreDeleted({ userId: 'm', role: 'manager' }, del('owner'))).toBe(false);
    expect(canRestoreDeleted({ userId: 'o', role: 'owner' }, del('manager'))).toBe(true);
    expect(canRestoreDeleted({ userId: 'o2', role: 'owner' }, del('owner'))).toBe(true);
    expect(canRestoreDeleted({ userId: 'x', role: 'operations' }, del('finance'))).toBe(false);
  });
});

describe('shipment-file work belongs to Operations and Customs', () => {
  const staff = (department: string | null): Principal => ({ kind: 'user', userId: 'u', tenantId: 't', role: 'staff', department });
  it('a team member does it only in those two departments; every other role is unchanged', () => {
    for (const d of ['operations', 'customs']) expect(mayDoFileWork(staff(d))).toBe(true);
    for (const d of ['sales', 'transport', 'accounts', null]) expect(mayDoFileWork(staff(d))).toBe(false);
    for (const r of ROLES.filter((x) => x !== 'staff')) expect(mayDoFileWork({ kind: 'user', userId: 'u', tenantId: 't', role: r, department: 'sales' })).toBe(true);
    expect(FILE_WORK_PERMISSIONS).toContain('finding.resolve');
  });
});
