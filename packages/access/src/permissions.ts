/**
 * Roles and permissions: one table, one function. Deny by default: anything not granted here is refused.
 * The server checks every route with can(); the web only hides controls.
 * Which RFQs a person sees is separate (company_setting.rfq_visibility and the Owner sees all): can() says what a person may do.
 */

export const ROLES = ['owner', 'coordinator'] as const;
export type Role = (typeof ROLES)[number];
export const isRole = (r: unknown): r is Role => typeof r === 'string' && (ROLES as readonly string[]).includes(r);

export const ROLE_LABEL: Record<Role, string> = { owner: 'Owner', coordinator: 'Coordinator' };

export const PERMISSIONS = [
  'settings.manage', 'team.manage', 'rfq.work', 'rfq.view',
  'partner.manage',     // freight partners and their routes (coordinators too)
  'rates.manage',       // rate sheets (coordinators too)
  'tariff.manage',      // destination tariff (Owner)
  'margin.manage',      // margin rules and the minimum-margin warning (Owner)
  'policy.manage',      // payment and credit policy, per-customer credit terms (Owner)
  'alias.manage',       // the company's place aliases in Settings (Owner); a coordinator still confirms one on an RFQ (rfq.work)
  'sanctions.manage',   // import the sanctions lists
  'sanctions.review',   // clear a hit: see canReviewSanctions
  'rfq.send',           // press Send on a draft (the one Send route); owner and coordinator
] as const;
export type Permission = (typeof PERMISSIONS)[number];

/** yes / no. sanctions.review is 'conditional': it also needs the Owner's naming or the company setting (canReviewSanctions). */
export type Grant = 'yes' | 'no' | 'conditional';

export const MATRIX: Record<Permission, Record<Role, Grant>> = {
  'settings.manage':   { owner: 'yes', coordinator: 'no' },
  'team.manage':       { owner: 'yes', coordinator: 'no' },
  'rfq.work':          { owner: 'yes', coordinator: 'yes' },
  'rfq.view':          { owner: 'yes', coordinator: 'yes' },
  'partner.manage':    { owner: 'yes', coordinator: 'yes' },
  'rates.manage':      { owner: 'yes', coordinator: 'yes' },
  'tariff.manage':     { owner: 'yes', coordinator: 'no' },
  'margin.manage':     { owner: 'yes', coordinator: 'no' },
  'policy.manage':     { owner: 'yes', coordinator: 'no' },
  'alias.manage':      { owner: 'yes', coordinator: 'no' },
  'sanctions.manage':  { owner: 'yes', coordinator: 'no' },
  'sanctions.review':  { owner: 'yes', coordinator: 'conditional' },
  'rfq.send':          { owner: 'yes', coordinator: 'yes' },
};

export interface Person { role: Role; sanctionsReviewer?: boolean }
export interface SanctionsSettings { coordinatorsMayClear?: boolean }

/** May this person clear a sanctions hit? The Owner; a person the Owner named; any coordinator when the company setting allows it. */
export function canReviewSanctions(user: Person, settings: SanctionsSettings): boolean {
  if (user.role === 'owner') return true;
  if (user.role !== 'coordinator') return false;
  return user.sanctionsReviewer === true || settings.coordinatorsMayClear === true;
}

/**
 * May this person do this? Deny by default (unknown role or permission: no). For 'sanctions.review' pass the company settings,
 * otherwise only the Owner and a named reviewer pass.
 */
export function can(user: Person, permission: Permission, settings: SanctionsSettings = {}): boolean {
  if (!isRole(user?.role)) return false;
  const grant = MATRIX[permission]?.[user.role];
  if (grant === 'yes') return true;
  if (grant === 'conditional' && permission === 'sanctions.review') return canReviewSanctions(user, settings);
  return false;
}

/**
 * Customers and contacts (product owner, 5 Dec 2026): every sales user reads them and anyone may create one; only the customer's account owner and the Owner change it.
 * A customer with no account owner is changed by any coordinator until one is set.
 */
export function canEditCustomer(user: { id: string; role: string }, accountOwnerId: string | null | undefined): boolean {
  if (!isRole(user?.role)) return false;
  if (user.role === 'owner') return true;
  return accountOwnerId ? accountOwnerId === user.id : true;
}

/** Who sets the account owner: the Owner sets, changes or clears it on any customer; a coordinator may only make themselves the account owner of a customer that has none. */
export function canSetAccountOwner(user: { id: string; role: string }, current: string | null | undefined, next: string | null): boolean {
  if (!isRole(user?.role)) return false;
  if (user.role === 'owner') return true;
  return !current && next === user.id;
}

export const permissionsFor =(user: Person, settings: SanctionsSettings = {}): Permission[] => PERMISSIONS.filter((p) => can(user, p, settings));
