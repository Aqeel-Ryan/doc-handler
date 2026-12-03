/** Shapes of the Round 1 API (docs/records/API-ROUND1.md). */
export type Role = 'owner' | 'coordinator';

export interface Me {
  user: { id: string; email: string; displayName: string; handle: string | null; role: Role; language: 'en' | 'ar'; sanctionsReviewer: boolean };
  company: { id: string; name: string; country: string };
  csrf: string;
  settings: { rfqVisibility: string; commonMailbox: string | null };
  mfa: { enabled: boolean; pending: boolean; recoveryLeft: number; requiredByCompany: boolean };
}

export interface TeamUser { id: string; email: string; displayName: string; handle: string | null; role: Role; status: string; sanctionsReviewer: boolean; createdAt: string }
export interface TeamInvite { id: string; email: string; role: Role; expiresAt: string }
export interface Team { users: TeamUser[]; invites: TeamInvite[] }

export interface Settings {
  company: { name: string; country: string };
  rfqVisibility: string;
  commonMailboxAddress: string | null;
  unclaimedAlertHours: number;
  workingDays: number[];
  workingStart: string;
  workingEnd: string;
  timezone: string;
  defaultMarginPct: number;
  rfqWaitHours: number;
  quoteCurrency: string;
  quoteValidDays: number;
  paymentTermsEnabled: boolean;
  sanctionsMaxAgeDays: number;
  coordinatorsMayClear: boolean;
  blockedCountries: string[];
  mfaRequired: boolean;
  mailViaGateway: boolean;
  domains: Array<{ id: string; domain: string }>;
  holidays: Array<{ day: string; note: string | null }>;
}

export interface Mailbox {
  id: string; kind: 'personal' | 'common'; provider: string; address: string; status: string; statusReason: string | null;
  userId: string | null; ownerName: string | null; sendAllowed: boolean; paused: boolean; lastSyncAt: string | null; connectedAt: string | null;
}

export interface RfqList {
  items: Array<{ id: string; reference?: string; customer?: string | null; lane?: string | null; status?: string; statusTone?: 'need' | 'wait' | 'ok' | 'neutral'; assignee?: string | null; updatedAt?: string }>;
  counts: { mine: number; unassigned: number; all: number; todo: number };
  banners: { unassigned: number; needPerson: number };
}

export interface AuditEntry { id: string; at: string; actor?: string | null; action?: string; summary?: string; what?: string; [k: string]: unknown }
