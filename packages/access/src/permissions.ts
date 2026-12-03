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
  'settings.manage', 'team.manage', 'rfq.work', 'rfq.view', 'partner.manage', 'rates.manage',
  'sanctions.manage',   // import the sanctions lists
  'sanctions.review',   // clear a hit: see canReviewSanctions
] as const;
export type Permission = (typeof PERMISSIONS)[number];

/** yes / no. sanctions.review is 'conditional': it also needs the Owner's naming or the company setting (canReviewSanctions). */
export type Grant = 'yes' | 'no' | 'conditional';

export const MATRIX: Record<Permission, Record<Role, Grant>> = {
  'settings.manage':   { owner: 'yes', coordinator: 'no' },
  'team.manage':       { owner: 'yes', coordinator: 'no' },
  'rfq.work':          { owner: 'yes', coordinator: 'yes' },
  'rfq.view':          { owner: 'yes', coordinator: 'yes' },
  'partner.manage':    { owner: 'yes', coordinator: 'no' },
  'rates.manage':      { owner: 'yes', coordinator: 'no' },
  'sanctions.manage':  { owner: 'yes', coordinator: 'no' },
  'sanctions.review':  { owner: 'yes', coordinator: 'conditional' },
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

export const permissionsFor = (user: Person, settings: SanctionsSettings = {}): Permission[] => PERMISSIONS.filter((p) => can(user, p, settings));
