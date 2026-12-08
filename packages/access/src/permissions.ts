/**
 * Roles and permissions: one table, one function. Deny by default: anything not granted here is refused.
 * The server checks every route with can(); the web only hides controls.
 *
 * Four roles (docs/DECISIONS.md 3 and 17), one role per login:
 *   coordinator  all RFQ work, partners, rate sheets, customers; sees own and unassigned RFQs (never "all")
 *   manager      optional (the Admin's Managers switch); reads the RFQs of their coordinators, with cost and markup; changes nothing
 *   owner        company policy and aggregate reports; does not work RFQs and sees none
 *   admin        users, mailboxes, domains, security, integrations, caps; sees no RFQ, price, markup or report
 * The one exception to "one role": the Admin may mark an Owner as also a coordinator (app_user.also_coordinator). That Owner works RFQs under
 * the coordinator rules (own and unassigned) and has every coordinator permission besides the Owner's own.
 * Which RFQs a person sees is separate (packages/kernel/src/visibility.ts): can() says what a person may do.
 */

export const ROLES = ['coordinator', 'manager', 'owner', 'admin'] as const;
export type Role = (typeof ROLES)[number];
export const isRole = (r: unknown): r is Role => typeof r === 'string' && (ROLES as readonly string[]).includes(r);

export const ROLE_LABEL: Record<Role, string> = { coordinator: 'Coordinator', manager: 'Manager', owner: 'Owner', admin: 'Admin' };

export const PERMISSIONS = [
  // RFQ work
  'rfq.view',           // see own and unassigned RFQs
  'rfq.view_managed',   // read-only: the RFQs of the coordinators this manager manages, with cost and markup (Managers switch on)
  'rfq.work',           // edit, claim, pass on, quote, source, outcome
  'rfq.send',           // press Send on a draft (the one Send route)
  'rfq.approve',        // a manager approves or declines the markup, the credit terms or a skipped protection document of their coordinators' RFQs (and nothing else)
  'aqeel.use',          // ask Aqeel, as the person (in the app)
  'aqeel.whatsapp',     // link one's own number to the WhatsApp staff line and use Aqeel there (decision 67; round 4.4): a coordinator or a Manager. The Manager's Aqeel is on the staff line only
  'partner.manage',     // freight partners and their routes
  'rates.manage',       // rate sheets and exchange rates
  'alias.manage',       // the company's place aliases (confirm one on an RFQ is rfq.work)
  'customer.work',      // create and edit customers and contacts (rules: canEditCustomer)
  'mailbox.own',        // connect and manage a personal mailbox; see its cards and its "Not read as RFQs" rows
  'mail.read',          // the inbox: read the person's own mailbox and the common mailbox, live from the provider (nothing is stored). Never the Admin, the Manager, or an Owner who is not also a coordinator
  'footer.own',         // the person's OWN email footer (set up on /account/footer; DECISIONS 36): only a coordinator, and only their own. Never the Admin, the Owner (unless also a coordinator) or a manager
  'mail.manage',        // in the inbox: mark read or unread, flag, archive on the person's OWN mailbox, when it was connected with the manage tier (the common mailbox is never changed)
  // Owner: policy and reports
  'policy.company',     // the company's policy settings (markup, approval, payment terms, quote, working hours, blocked countries)
  'margin.manage',      // markup rules and the minimum-markup warning
  'policy.manage',      // customers' standing terms and credit terms
  'tariff.manage',      // destination tariff
  'templates.manage',   // wording of the emails Spot writes
  'protection.document', // the company's partner protection document: upload once, replace when needed (DECISIONS 16); the Owner only
  'sanctions.name',     // name who reviews sanctions matches
  'audit.business',     // the audit log: business events
  'report.view',        // aggregate reports (built in a later round)
  // Admin: the system
  'team.manage',        // users, invitations, role, deactivation, "also a coordinator"
  'team.managers',      // the Managers switch and the manager-to-coordinator assignments
  'settings.system',    // domains, security, integrations, caps, the protection switches, Aqeel on or off
  'mailbox.admin',      // the list of mailboxes (address and status only), the common mailbox, pause and disconnect
  'sanctions.manage',   // import the sanctions list files
  'sanctions.review',   // clear a match: see canReviewSanctions
  'audit.security',     // the audit log: security and setup events
  'aqeel.usage',        // Aqeel usage counts (counts only)
] as const;
export type Permission = (typeof PERMISSIONS)[number];

/** yes / no. sanctions.review is 'conditional': the person must also have been named a reviewer by the Owner (canReviewSanctions). */
export type Grant = 'yes' | 'no' | 'conditional';

const g = (coordinator: Grant, manager: Grant, owner: Grant, admin: Grant): Record<Role, Grant> => ({ coordinator, manager, owner, admin });

export const MATRIX: Record<Permission, Record<Role, Grant>> = {
  'rfq.view':          g('yes', 'no', 'no', 'no'),
  'rfq.view_managed':  g('no', 'yes', 'no', 'no'),
  'rfq.work':          g('yes', 'no', 'no', 'no'),
  'rfq.send':          g('yes', 'no', 'no', 'no'),
  'rfq.approve':       g('no', 'yes', 'no', 'no'),
  'aqeel.use':         g('yes', 'no', 'no', 'no'),
  'aqeel.whatsapp':    g('yes', 'yes', 'no', 'no'),
  'partner.manage':    g('yes', 'no', 'no', 'no'),
  'rates.manage':      g('yes', 'no', 'no', 'no'),
  'alias.manage':      g('yes', 'no', 'no', 'no'),
  'customer.work':     g('yes', 'no', 'no', 'no'),
  'mailbox.own':       g('yes', 'no', 'no', 'no'),
  'mail.read':         g('yes', 'no', 'no', 'no'),
  'mail.manage':       g('yes', 'no', 'no', 'no'),
  'footer.own':        g('yes', 'no', 'no', 'no'),
  'policy.company':    g('no', 'no', 'yes', 'no'),
  'margin.manage':     g('no', 'no', 'yes', 'no'),
  'policy.manage':     g('no', 'no', 'yes', 'no'),
  'tariff.manage':     g('no', 'no', 'yes', 'no'),
  'templates.manage':  g('no', 'no', 'yes', 'no'),
  'protection.document': g('no', 'no', 'yes', 'no'),
  'sanctions.name':    g('no', 'no', 'yes', 'no'),
  'audit.business':    g('no', 'no', 'yes', 'no'),
  'report.view':       g('no', 'no', 'yes', 'no'),
  'team.manage':       g('no', 'no', 'no', 'yes'),
  'team.managers':     g('no', 'no', 'no', 'yes'),
  'settings.system':   g('no', 'no', 'no', 'yes'),
  'mailbox.admin':     g('no', 'no', 'no', 'yes'),
  'sanctions.manage':  g('no', 'no', 'no', 'yes'),
  'sanctions.review':  g('conditional', 'no', 'no', 'no'),
  'audit.security':    g('no', 'no', 'no', 'yes'),
  'aqeel.usage':       g('no', 'no', 'no', 'yes'),
};

export interface Person { role: Role; sanctionsReviewer?: boolean; alsoCoordinator?: boolean }

/** Does this person work RFQs under the coordinator rules (own and unassigned)? A coordinator, or an Owner the Admin marked as also a coordinator. */
export const worksRfqs = (user: { role: string; alsoCoordinator?: boolean } | null | undefined): boolean =>
  !!user && (user.role === 'coordinator' || (user.role === 'owner' && user.alsoCoordinator === true));

/** May this person clear a sanctions match? Only a person the Owner named a reviewer, and only a coordinator or an Owner who is also a coordinator. Managers and the Admin never. */
export function canReviewSanctions(user: Person | null | undefined): boolean {
  return !!user && user.sanctionsReviewer === true && worksRfqs(user);
}

/**
 * May this person do this? Deny by default (unknown role or permission: no). An Owner who is also a coordinator holds the coordinator's permissions as well.
 * 'sanctions.review' also needs the Owner's naming (canReviewSanctions).
 */
export function can(user: Person | null | undefined, permission: Permission): boolean {
  if (!user || !isRole(user.role)) return false;
  const row = MATRIX[permission];
  if (!row) return false;
  const grants: Grant[] = [row[user.role]];
  if (user.role === 'owner' && user.alsoCoordinator === true) grants.push(row.coordinator);
  if (grants.includes('yes')) return true;
  if (grants.includes('conditional') && permission === 'sanctions.review') return canReviewSanctions(user);
  return false;
}

/**
 * Customers and contacts (product owner, 5 Dec 2026): coordinators read and create them; only the customer's account owner changes one. A customer with no account owner
 * (or whose account owner has left) is changed by any coordinator until one is set. The Owner, Manager and Admin change no customer (the Owner sets standing terms through policy.manage).
 */
export function canEditCustomer(user: { id: string; role: string; alsoCoordinator?: boolean }, accountOwnerId: string | null | undefined): boolean {
  if (!isRole(user?.role) || !worksRfqs(user)) return false;
  return accountOwnerId ? accountOwnerId === user.id : true;
}

/**
 * Who sets the account owner: the current account owner may hand it to another coordinator or clear it; a coordinator may make themselves the account owner of a customer that has none
 * (the route also checks the target is an active coordinator). Nobody else, including the Owner.
 */
export function canSetAccountOwner(user: { id: string; role: string; alsoCoordinator?: boolean }, current: string | null | undefined, next: string | null): boolean {
  if (!isRole(user?.role) || !worksRfqs(user)) return false;
  if (current === user.id) return true;
  return !current && next === user.id;
}

/** Nobody approves their own work: the function lives in the kernel (the approval engine in packages/quoting uses it too); re-exported here with the rest of the rules. */
export { isOwnWork } from '@spot/kernel';

export const permissionsFor = (user: Person): Permission[] => PERMISSIONS.filter((p) => can(user, p));
