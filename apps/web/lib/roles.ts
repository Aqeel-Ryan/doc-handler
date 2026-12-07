import type { Me, Role } from './types';
import { uiText } from './tr';

/** The four roles by name, as the screens say them. */
export const ROLE_NAME: Record<Role, string> = { coordinator: uiText('Coordinator'), manager: uiText('Manager'), owner: uiText('Owner'), admin: uiText('Admin') };

type Who = Pick<Me['user'], 'role' | 'alsoCoordinator'>;
/** Works RFQs under the coordinator rules (own and unassigned): a coordinator, or an Owner the Admin marked also a coordinator. */
export const worksRfqs = (u: Who): boolean => u.role === 'coordinator' || (u.role === 'owner' && u.alsoCoordinator === true);
/** Reads the RFQs of their coordinators, never changes one. */
export const isManager = (u: Who): boolean => u.role === 'manager';
/** Sees RFQs at all (works them, or a manager reads them). The Owner and the Admin see none. */
export const seesRfqs = (u: Who): boolean => worksRfqs(u) || isManager(u);

/** Reads mail in MARSA's own inbox: those who work RFQs (a coordinator, an Owner marked also a coordinator). A manager, a plain Owner and the Admin have no inbox. */
export const readsMail = worksRfqs;

/** Where a person lands: the inbox for those who work RFQs (decision 25: the product lives in the user's mail; decisions 60 and 63: all RFQ work is in its pane, the board became its smart folders), the approvals page for a manager (no inbox), their own page otherwise. */
export function homeFor(u: Who): string {
  if (readsMail(u)) return '/inbox';
  if (seesRfqs(u)) return '/approvals';
  return u.role === 'admin' ? '/team' : '/reports';
}
