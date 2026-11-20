/**
 * Roles and permissions: one table, one function. Deny by default: anything not granted here is refused.
 * The server checks every route with can(); the web only hides controls (it asks /me for the list).
 *
 * Shipment visibility (which shipments exist for you at all) is separate: users.shipment_scope plus the
 * Postgres row-level policy. can() answers "may this person do X", given they can see the shipment.
 */

export const ROLES = ['owner', 'manager', 'operations', 'sales_manager', 'sales_coordinator', 'customs_declarant', 'finance', 'viewer', 'staff'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABEL: Record<Role, string> = {
  owner: 'Owner', manager: 'Manager', operations: 'Operations', sales_manager: 'Sales manager', sales_coordinator: 'Sales coordinator', customs_declarant: 'Customs declarant', finance: 'Finance', viewer: 'Viewer', staff: 'Team member',
};

/** What each role means, in plain words (invite page, Team page). */
export const ROLE_DESCRIPTION: Record<Role, string> = {
  owner: 'You can do everything, including managing the team, settings and deleting old records.',
  manager: 'You can add shipments, fix problems, send messages, export data and see the audit log. You can change message templates but not team settings.',
  operations: "You can add shipments, upload documents, fix problems and send messages. You can't change team settings. Margins are hidden from you.",
  sales_coordinator: "You work for one or more Sales managers and see the shipments they are on. You can add shipments and documents and send messages to customers on those shipments. Margins are hidden unless your company allows them.",
  customs_declarant: "You prepare customs declarations and are the only role that can record one as filed. You see every shipment file. Margins are hidden from you.",
  sales_manager: "You see the shipments you are on. You can add shipments and documents, and send messages to your customers on those shipments. You can't close problems.",
  finance: 'You can see every shipment and export data. You can’t change anything.',
  viewer: 'You can see every shipment and the audit log. You can’t change anything.',
  staff: 'You work in one department. You see and work on that department’s jobs, and pass a job on to the next department when your part is done.',
};

export const PERMISSIONS = [
  'shipment.view', 'shipment.create', 'document.upload', 'finding.resolve', 'message.draft', 'message.approve_send',
  'amounts.view', 'data.export', 'audit.view', 'settings.templates_rules', 'assignment.manage', 'team.manage', 'records.purge',
  'shipment.archive', 'shipment.delete',
  'job.view', 'job.create', 'job.work', 'job.handoff', 'partner.manage', 'margin.view', 'declaration.file', 'booking.push', 'client.manage', 'sanctions.manage', 'sanctions.release', 'customs.rules', 'margin.manage', 'rates.import',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

/**
 * yes: granted. no: refused. Conditional grants:
 *   customer_on_shipment  only on shipments the person is on, and only messages to the customer
 *                         (consignee on an import, shipper on an export)
 *   templates_only        message templates, not rules
 *   add_on_shipment       add people (never remove), only on shipments the person is on
 */
export type Grant = 'yes' | 'no' | 'if_company_allows' | 'customer_on_shipment' | 'templates_only' | 'add_on_shipment';

// The brief's table, column by column: Owner | Manager | Operations | Sales manager | Sales coordinator | Finance | Viewer | Team member.
export const MATRIX: Record<Permission, Record<Role, Grant>> = {
  'shipment.view':            { owner: 'yes', manager: 'yes', operations: 'yes', sales_manager: 'yes', customs_declarant: 'yes', sales_coordinator: 'yes', finance: 'yes', viewer: 'yes', staff: 'yes' },
  'shipment.create':          { owner: 'yes', manager: 'yes', operations: 'yes', sales_manager: 'yes', customs_declarant: 'no', sales_coordinator: 'yes', finance: 'no', viewer: 'no', staff: 'yes' },
  'document.upload':          { owner: 'yes', manager: 'yes', operations: 'yes', sales_manager: 'yes', customs_declarant: 'yes', sales_coordinator: 'yes', finance: 'no', viewer: 'no', staff: 'yes' },
  'finding.resolve':          { owner: 'yes', manager: 'yes', operations: 'yes', sales_manager: 'no', customs_declarant: 'yes', sales_coordinator: 'no', finance: 'no', viewer: 'no', staff: 'yes' },
  'message.draft':            { owner: 'yes', manager: 'yes', operations: 'yes', sales_manager: 'yes', customs_declarant: 'yes', sales_coordinator: 'yes', finance: 'no', viewer: 'no', staff: 'yes' },
  'message.approve_send':     { owner: 'yes', manager: 'yes', operations: 'yes', sales_manager: 'customer_on_shipment', customs_declarant: 'yes', sales_coordinator: 'customer_on_shipment', finance: 'no', viewer: 'no', staff: 'yes' },
  // Defined but not enforced for now: amounts are visible to every role.
  'amounts.view':             { owner: 'yes', manager: 'yes', operations: 'yes', sales_manager: 'yes', customs_declarant: 'yes', sales_coordinator: 'yes', finance: 'yes', viewer: 'yes', staff: 'yes' },
  'data.export':              { owner: 'yes', manager: 'yes', operations: 'no', sales_manager: 'no', customs_declarant: 'no', sales_coordinator: 'no', finance: 'yes', viewer: 'no', staff: 'no' },
  'audit.view':               { owner: 'yes', manager: 'yes', operations: 'no', sales_manager: 'no', customs_declarant: 'no', sales_coordinator: 'no', finance: 'no', viewer: 'yes', staff: 'no' },
  'settings.templates_rules': { owner: 'yes', manager: 'templates_only', operations: 'no', sales_manager: 'no', customs_declarant: 'no', sales_coordinator: 'no', finance: 'no', viewer: 'no', staff: 'no' },
  'assignment.manage':        { owner: 'yes', manager: 'yes', operations: 'yes', sales_manager: 'add_on_shipment', customs_declarant: 'yes', sales_coordinator: 'add_on_shipment', finance: 'no', viewer: 'no', staff: 'yes' },
  'team.manage':              { owner: 'yes', manager: 'no', operations: 'no', sales_manager: 'no', customs_declarant: 'no', sales_coordinator: 'no', finance: 'no', viewer: 'no', staff: 'no' },
  'records.purge':            { owner: 'yes', manager: 'no', operations: 'no', sales_manager: 'no', customs_declarant: 'no', sales_coordinator: 'no', finance: 'no', viewer: 'no', staff: 'no' },
  // Archive and restore: Owner, Manager, Operations. Delete: any signed-in person, on a shipment they can see,
  // with a written reason (the route enforces the reason and the typed reference; every deletion tells the seniors).
  'shipment.archive':         { owner: 'yes', manager: 'yes', operations: 'yes', sales_manager: 'no', customs_declarant: 'no', sales_coordinator: 'no', finance: 'no', viewer: 'no', staff: 'no' },
  'shipment.delete':          { owner: 'yes', manager: 'yes', operations: 'yes', sales_manager: 'yes', customs_declarant: 'yes', sales_coordinator: 'yes', finance: 'yes', viewer: 'yes', staff: 'yes' },
  // Departments and jobs (migration 0026). Which jobs a person sees is decided by their department (departments.ts), not here.
  'job.view':                 { owner: 'yes', manager: 'yes', operations: 'yes', sales_manager: 'yes', customs_declarant: 'yes', sales_coordinator: 'yes', finance: 'yes', viewer: 'yes', staff: 'yes' },
  'job.create':               { owner: 'yes', manager: 'yes', operations: 'yes', sales_manager: 'yes', customs_declarant: 'yes', sales_coordinator: 'yes', finance: 'no', viewer: 'no', staff: 'yes' },
  'job.work':                 { owner: 'yes', manager: 'yes', operations: 'yes', sales_manager: 'yes', customs_declarant: 'yes', sales_coordinator: 'yes', finance: 'no', viewer: 'no', staff: 'yes' },
  'job.handoff':              { owner: 'yes', manager: 'yes', operations: 'yes', sales_manager: 'yes', customs_declarant: 'yes', sales_coordinator: 'yes', finance: 'no', viewer: 'no', staff: 'yes' },
  // Margins: hidden from Operations, and from a Sales coordinator unless the company turns on company_setting.coordinator_sees_margins.
  'margin.view':              { owner: 'yes', manager: 'yes', operations: 'no', sales_manager: 'yes', customs_declarant: 'no', sales_coordinator: 'if_company_allows', finance: 'yes', viewer: 'yes', staff: 'yes' },
  // Recording a customs declaration as filed: only the Customs declarant (a licensed person), not even the Owner.
  'declaration.file':         { owner: 'no', manager: 'no', operations: 'no', sales_manager: 'no', sales_coordinator: 'no', customs_declarant: 'yes', finance: 'no', viewer: 'no', staff: 'no' },
  // Pushing a booking to the company's TMS or a file (it also passes the ApprovalGate): Owner, Manager and Operations.
  'booking.push':             { owner: 'yes', manager: 'yes', operations: 'yes', sales_manager: 'no', customs_declarant: 'no', sales_coordinator: 'no', finance: 'no', viewer: 'no', staff: 'no' },
  // The client master: importing it, and merging duplicates (a person confirms each merge; it can be undone).
  'client.manage':            { owner: 'yes', manager: 'yes', operations: 'yes', sales_manager: 'yes', customs_declarant: 'no', sales_coordinator: 'no', finance: 'no', viewer: 'no', staff: 'no' },
  // Sanctions: importing the lists and setting how close a name must be to be shown (Owner, Manager). Releasing a hit: only the Owner, or a person the Owner named a sanctions officer
  // (capability 'sanctions_officer'); the decision is kept with their name and a written reason.
  'sanctions.manage':         { owner: 'yes', manager: 'yes', operations: 'no', sales_manager: 'no', customs_declarant: 'no', sales_coordinator: 'no', finance: 'no', viewer: 'no', staff: 'no' },
  'sanctions.release':        { owner: 'yes', manager: 'no', operations: 'no', sales_manager: 'no', customs_declarant: 'no', sales_coordinator: 'no', finance: 'no', viewer: 'no', staff: 'no' },
  // Uploading the company's own customs requirement rules (documents and permits by HS code).
  'customs.rules':            { owner: 'yes', manager: 'yes', operations: 'no', sales_manager: 'no', customs_declarant: 'yes', sales_coordinator: 'no', finance: 'no', viewer: 'no', staff: 'no' },
  // Margin rules by customer, lane, line and mode (and who may read them: margin.view). Sales managers set them for their own customers.
  'margin.manage':            { owner: 'yes', manager: 'yes', operations: 'no', sales_manager: 'yes', customs_declarant: 'no', sales_coordinator: 'no', finance: 'no', viewer: 'no', staff: 'no' },
  // Importing the company's rate sheets (Excel or CSV): the Sales department, the Owner and Managers (the route also checks the Sales function).
  'rates.import':             { owner: 'yes', manager: 'yes', operations: 'no', sales_manager: 'yes', customs_declarant: 'no', sales_coordinator: 'yes', finance: 'no', viewer: 'no', staff: 'yes' },
  // The freight-partner database: the route also requires the Sales department (or Owner / Manager).
  'partner.manage':           { owner: 'yes', manager: 'yes', operations: 'no', sales_manager: 'yes', customs_declarant: 'no', sales_coordinator: 'yes', finance: 'no', viewer: 'no', staff: 'yes' },
};

/**
 * Seniority, used for who is told about a deletion and who may restore it: the Owner is above the Manager;
 * the Manager is above Documentation, Sales manager, Finance and Viewer (which are level with each other).
 */
export const ROLE_RANK: Record<Role, number> = { owner: 3, manager: 2, operations: 1, sales_manager: 1, sales_coordinator: 1, customs_declarant: 1, finance: 1, viewer: 1, staff: 1 };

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
  owner: 'all', manager: 'all', operations: 'all', sales_manager: 'assigned', sales_coordinator: 'assigned', customs_declarant: 'all', finance: 'all', viewer: 'all', staff: 'all',
};

/** Permissions a service login may hold. Sending and anything about people or deletion are for humans only. */
export const SERVICE_GRANTABLE: Permission[] = ['shipment.view', 'shipment.create', 'document.upload', 'data.export'];

export type Principal =
  | { kind: 'user'; userId: string; tenantId: string; role: Role; department?: string | null; functions?: readonly string[]; capabilities?: readonly string[] }
  | { kind: 'service'; name: string; tenantId: string; permissions: readonly string[] };

export interface Resource {
  /** The person is on this shipment (an active participant). */
  isParticipant?: boolean;
  /** The message goes to the customer: consignee on an import, shipper on an export. */
  recipientIsCustomer?: boolean;
  /** assignment.manage: adding or removing a person. */
  action?: 'add' | 'remove';
  /** margin.view for a Sales coordinator: the company setting `coordinator_sees_margins`. */
  companyAllowsCoordinatorMargins?: boolean;
  /** settings.templates_rules: which part. */
  part?: 'templates' | 'rules';
}

/** A capability the Owner can give a person on top of their role, and the one permission it opens. */
export const CAPABILITY_FOR: Partial<Record<Permission, string>> = { 'declaration.file': 'declarant', 'sanctions.release': 'sanctions_officer' };

export function can(p: Principal | null | undefined, perm: Permission, r: Resource = {}): boolean {
  if (!p) return false;
  if (p.kind === 'service') return SERVICE_GRANTABLE.includes(perm) && p.permissions.includes(perm);
  // A capability granted on top of the role (the role is single-choice): 'declarant' may record a declaration as filed; 'sanctions_officer' may release a sanctions hit.
  if (CAPABILITY_FOR[perm] && p.capabilities?.includes(CAPABILITY_FOR[perm]!)) return true;
  const grant = MATRIX[perm]?.[p.role] ?? 'no';
  switch (grant) {
    case 'yes': return true;
    case 'customer_on_shipment': return r.isParticipant === true && r.recipientIsCustomer === true;
    case 'templates_only': return r.part === 'templates';
    case 'add_on_shipment': return r.action === 'add' && r.isParticipant === true;
    case 'if_company_allows': return r.companyAllowsCoordinatorMargins === true;
    default: return false;
  }
}

/** Every permission granted in at least one situation: what the UI may offer (the server still checks each use). */
export function permissionsFor(p: Principal | null | undefined): Permission[] {
  if (!p) return [];
  if (p.kind === 'service') return PERMISSIONS.filter((x) => can(p, x));
  return PERMISSIONS.filter((x) => (MATRIX[x][p.role] ?? 'no') !== 'no' || (!!CAPABILITY_FOR[x] && !!p.capabilities?.includes(CAPABILITY_FOR[x]!)));
}

/** A customer message: to the consignee on an import, or the shipper on an export. Unknown direction: not a customer message. */
export function isCustomerRecipient(direction: string | null | undefined, partyRole: string | null | undefined): boolean {
  return (direction === 'import' && partyRole === 'consignee') || (direction === 'export' && partyRole === 'shipper');
}

/**
 * The shipment-file work: documents, problems, follow-up messages. A team member does it only in Documentation, Operations or Customs (the
 * functions that work the file); the older roles keep their grants. Owners and Managers are not team members, so unaffected.
 */
export const FILE_WORK_PERMISSIONS: readonly Permission[] = ['shipment.create', 'document.upload', 'finding.resolve', 'message.draft', 'assignment.manage'];

export function mayDoFileWork(p: Principal | null | undefined): boolean {
  if (!p || p.kind !== 'user' || p.role !== 'staff') return true;
  const fs = p.functions ?? (p.department ? [p.department] : []);
  return fs.some((f) => f === 'documentation' || f === 'operations' || f === 'customs');
}
