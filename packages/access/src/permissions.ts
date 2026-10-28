/**
 * Roles and permissions: one table, one function. Deny by default: anything not granted here is refused.
 * The server checks every route with can(); the web only hides controls (it asks /me for the list).
 *
 * Shipment visibility (which shipments exist for you at all) is separate: users.shipment_scope plus the
 * Postgres row-level policy. can() answers "may this person do X", given they can see the shipment.
 */

export const ROLES = ['owner', 'manager', 'documentation', 'sales_manager', 'finance', 'viewer'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABEL: Record<Role, string> = {
  owner: 'Owner', manager: 'Manager', documentation: 'Documentation', sales_manager: 'Sales manager', finance: 'Finance', viewer: 'Viewer',
};

/** What each role means, in plain words (invite page, Team page). */
export const ROLE_DESCRIPTION: Record<Role, string> = {
  owner: 'You can do everything, including managing the team, settings and deleting old records.',
  manager: 'You can add shipments, fix problems, send messages, export data and see the audit log. You can change message templates but not team settings.',
  documentation: "You can add shipments, upload documents, fix problems and send messages. You can't change team settings.",
  sales_manager: "You see the shipments you are on. You can add shipments and documents, and send messages to your customers on those shipments. You can't close problems.",
  finance: 'You can see every shipment and export data. You can’t change anything.',
  viewer: 'You can see every shipment and the audit log. You can’t change anything.',
};

export const PERMISSIONS = [
  'shipment.view', 'shipment.create', 'document.upload', 'finding.resolve', 'message.draft', 'message.approve_send',
  'amounts.view', 'data.export', 'audit.view', 'settings.templates_rules', 'assignment.manage', 'team.manage', 'records.purge',
  'shipment.archive', 'shipment.delete',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

/**
 * yes: granted. no: refused. Conditional grants:
 *   customer_on_shipment  only on shipments the person is on, and only messages to the customer
 *                         (consignee on an import, shipper on an export)
 *   templates_only        message templates, not rules
 *   add_on_shipment       add people (never remove), only on shipments the person is on
 */
export type Grant = 'yes' | 'no' | 'customer_on_shipment' | 'templates_only' | 'add_on_shipment';

// The brief's table, column by column: Owner | Manager | Documentation | Sales manager | Finance | Viewer.
export const MATRIX: Record<Permission, Record<Role, Grant>> = {
  'shipment.view':            { owner: 'yes', manager: 'yes', documentation: 'yes', sales_manager: 'yes', finance: 'yes', viewer: 'yes' },
  'shipment.create':          { owner: 'yes', manager: 'yes', documentation: 'yes', sales_manager: 'yes', finance: 'no', viewer: 'no' },
  'document.upload':          { owner: 'yes', manager: 'yes', documentation: 'yes', sales_manager: 'yes', finance: 'no', viewer: 'no' },
  'finding.resolve':          { owner: 'yes', manager: 'yes', documentation: 'yes', sales_manager: 'no', finance: 'no', viewer: 'no' },
  'message.draft':            { owner: 'yes', manager: 'yes', documentation: 'yes', sales_manager: 'yes', finance: 'no', viewer: 'no' },
  'message.approve_send':     { owner: 'yes', manager: 'yes', documentation: 'yes', sales_manager: 'customer_on_shipment', finance: 'no', viewer: 'no' },
  // Defined but not enforced for now: amounts are visible to every role.
  'amounts.view':             { owner: 'yes', manager: 'yes', documentation: 'yes', sales_manager: 'yes', finance: 'yes', viewer: 'yes' },
  'data.export':              { owner: 'yes', manager: 'yes', documentation: 'no', sales_manager: 'no', finance: 'yes', viewer: 'no' },
  'audit.view':               { owner: 'yes', manager: 'yes', documentation: 'no', sales_manager: 'no', finance: 'no', viewer: 'yes' },
  'settings.templates_rules': { owner: 'yes', manager: 'templates_only', documentation: 'no', sales_manager: 'no', finance: 'no', viewer: 'no' },
  'assignment.manage':        { owner: 'yes', manager: 'yes', documentation: 'yes', sales_manager: 'add_on_shipment', finance: 'no', viewer: 'no' },
  'team.manage':              { owner: 'yes', manager: 'no', documentation: 'no', sales_manager: 'no', finance: 'no', viewer: 'no' },
  'records.purge':            { owner: 'yes', manager: 'no', documentation: 'no', sales_manager: 'no', finance: 'no', viewer: 'no' },
  // Archive and restore: Owner, Manager, Documentation. Delete: any signed-in person, on a shipment they can see,
  // with a written reason (the route enforces the reason and the typed reference; every deletion tells the seniors).
  'shipment.archive':         { owner: 'yes', manager: 'yes', documentation: 'yes', sales_manager: 'no', finance: 'no', viewer: 'no' },
  'shipment.delete':          { owner: 'yes', manager: 'yes', documentation: 'yes', sales_manager: 'yes', finance: 'yes', viewer: 'yes' },
};

/**
 * Seniority, used for who is told about a deletion and who may restore it: the Owner is above the Manager;
 * the Manager is above Documentation, Sales manager, Finance and Viewer (which are level with each other).
 */
export const ROLE_RANK: Record<Role, number> = { owner: 3, manager: 2, documentation: 1, sales_manager: 1, finance: 1, viewer: 1 };

export const isSeniorTo = (a: Role, b: Role): boolean => (ROLE_RANK[a] ?? 0) > (ROLE_RANK[b] ?? 0);

/** Roles told when someone with `role` deletes a shipment: every role above it; when an Owner deletes, the other Owners. */
export function rolesToNotify(role: Role): Role[] {
  return ROLES.filter((r) => isSeniorTo(r, role) || (role === 'owner' && r === 'owner'));
}

/**
 * May this person restore a deleted shipment? The person who deleted it, anyone senior to them, and (an Owner's
 * deletion having no one above) the other Owners.
 */
export function canRestoreDeleted(restorer: { userId: string; role: Role }, deleted: { byUserId: string | null; byRole: Role | null }): boolean {
  if (deleted.byUserId && restorer.userId === deleted.byUserId) return true;
  if (!deleted.byRole) return restorer.role === 'owner';
  return isSeniorTo(restorer.role, deleted.byRole) || (deleted.byRole === 'owner' && restorer.role === 'owner');
}

/** Default shipment scope by role: Sales managers see shipments they are on; everyone else sees all. */
export const DEFAULT_SCOPE: Record<Role, 'all' | 'assigned'> = {
  owner: 'all', manager: 'all', documentation: 'all', sales_manager: 'assigned', finance: 'all', viewer: 'all',
};

/** Permissions a service login may hold. Sending and anything about people or deletion are for humans only. */
export const SERVICE_GRANTABLE: Permission[] = ['shipment.view', 'shipment.create', 'document.upload', 'data.export'];

export type Principal =
  | { kind: 'user'; userId: string; tenantId: string; role: Role }
  | { kind: 'service'; name: string; tenantId: string; permissions: readonly string[] };

export interface Resource {
  /** The person is on this shipment (an active participant). */
  isParticipant?: boolean;
  /** The message goes to the customer: consignee on an import, shipper on an export. */
  recipientIsCustomer?: boolean;
  /** assignment.manage: adding or removing a person. */
  action?: 'add' | 'remove';
  /** settings.templates_rules: which part. */
  part?: 'templates' | 'rules';
}

export function can(p: Principal | null | undefined, perm: Permission, r: Resource = {}): boolean {
  if (!p) return false;
  if (p.kind === 'service') return SERVICE_GRANTABLE.includes(perm) && p.permissions.includes(perm);
  const grant = MATRIX[perm]?.[p.role] ?? 'no';
  switch (grant) {
    case 'yes': return true;
    case 'customer_on_shipment': return r.isParticipant === true && r.recipientIsCustomer === true;
    case 'templates_only': return r.part === 'templates';
    case 'add_on_shipment': return r.action === 'add' && r.isParticipant === true;
    default: return false;
  }
}

/** Every permission granted in at least one situation: what the UI may offer (the server still checks each use). */
export function permissionsFor(p: Principal | null | undefined): Permission[] {
  if (!p) return [];
  if (p.kind === 'service') return PERMISSIONS.filter((x) => can(p, x));
  return PERMISSIONS.filter((x) => (MATRIX[x][p.role] ?? 'no') !== 'no');
}

/** A customer message: to the consignee on an import, or the shipper on an export. Unknown direction: not a customer message. */
export function isCustomerRecipient(direction: string | null | undefined, partyRole: string | null | undefined): boolean {
  return (direction === 'import' && partyRole === 'consignee') || (direction === 'export' && partyRole === 'shipper');
}
