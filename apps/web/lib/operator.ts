import { uiText } from './tr';

// The operator console's types (round 7.1). They mirror what the API returns: counts, dates, and the names of companies and countries. Nothing of a company's content exists in them.
export type AccessState = 'active' | 'not_started' | 'read_only' | 'suspended' | 'closed';
export interface OperatorCompany {
  companyId: string; name: string; country: string; adminEmail: string | null;
  accessStart: string | null; accessEnd: string | null; suspended: boolean; state: AccessState; closesOn: string | null;
  users: number; mailboxesConnected: number;
  /** A sample company (made-up data, nothing leaves it): the flag only. */
  isSample: boolean;
  rfqs: { open: number; paused: number; won: number; lost: number; expired: number; cancelled: number };
  lastActivity: string | null; spend30d: number; spendTotal: number;
}
export interface OperatorAction { id: number; at: string; operator: string; action: string; companyName: string | null; detail: Record<string, unknown> }

/** The plain name of each state (the words are in the Arabic list). */
export const STATE_LABEL: Record<AccessState, string> = { active: uiText('Active'), not_started: uiText('Not started'), read_only: uiText('Ended (read only)'), suspended: uiText('Suspended'), closed: uiText('Closed') };
export const STATE_TONE: Record<AccessState, 'ok' | 'wait' | 'need' | 'neutral'> = { active: 'ok', not_started: 'wait', read_only: 'need', suspended: 'need', closed: 'neutral' };
export const ACTION_LABEL: Record<string, string> = {
  'company.added': uiText('Company added'), 'company.sample_marked': uiText('Made a sample company'), 'access.extend': uiText('Access extended'), 'access.suspend': uiText('Access suspended'), 'access.lift': uiText('Suspension lifted'), 'access.end': uiText('Access ended'),
  'admin_link.sent': uiText('Sign-up link emailed to the Admin'), 'operator.signed_in': uiText('Operator signed in'), 'operator.created': uiText('Operator account created'), 'operator.reset': uiText('Operator account reset'),
};
export const day = (v: string | null): string => (v ? v.slice(0, 10) : '');
export const moment = (v: string | null): string => { const d = v ? new Date(v) : null; return d && !Number.isNaN(d.getTime()) ? d.toISOString().slice(0, 16).replace('T', ' ') : ''; };
