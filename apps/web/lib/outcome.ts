import { uiText } from './tr';

/** What GET /rfqs/:id/outcome and GET /archive send. */
export interface OutcomeRow { id: string; outcome: Outcome; reasonCode: string | null; reasonNote: string | null; how: 'hand' | 'mail' | 'system' | 'whatsapp'; recordedByName: string | null; recordedAt: string; reopenedAt: string | null; reopenedByName: string | null }
export type Outcome = 'won' | 'lost' | 'expired' | 'cancelled';
export interface ReasonItem { code: string; en: string; ar: string }
export interface OutcomeData {
  status: string; stage: string; closedAt: string | null; pausedAt: string | null; pauseReason: string | null; pausedByName: string | null; pausedBySystem: boolean;
  current: OutcomeRow | null; history: OutcomeRow[]; partnersStillHolding: Array<{ partner_id: string; name: string; sent_at: string | null }>;
  quote: { id: string; version: number; status: string; currency: string; sell: number; validUntil: string; sentAt: string | null; remindersSent: number } | null;
  handoverAvailable: boolean; canEdit: boolean; reasons: ReasonItem[];
}
export interface ArchiveItem { id: string; reference: string; customer: string | null; lane: string | null; mode: string | null; outcome: Outcome; closedAt: string; reasonCode: string | null; reasonNote: string | null; sell: { amount: number; currency: string } | null; assignee: string | null; canEdit: boolean }
export interface ArchiveList { items: ArchiveItem[]; next: string | null; reasons: ReasonItem[] }
export interface ArchiveStats {
  period: { from: string | null; to: string | null };
  winRate: { won: number; lost: number; expired: number; cancelled: number; decided: number; rate: number | null; ratePct: number | null };
  lostReasons: Array<{ code: string; count: number }>;
  timeToQuote: { count: number; avgHours: number | null; medianHours: number | null; avgWorkingHours: number | null };
  partnerResponseTimes: Array<{ partnerId: string; name: string; asked: number; answered: number; avgHours: number | null; medianHours: number | null }>;
}
export const OUTCOME_LABEL: Record<string, string> = { won: uiText('Won'), lost: uiText('Lost'), expired: uiText('Expired'), cancelled: uiText('Cancelled'), paused: uiText('Paused'), open: uiText('Open') };
export const OUTCOME_FILTERS = [{ v: '', label: uiText('All outcomes') }, { v: 'won', label: uiText('Won') }, { v: 'lost', label: uiText('Lost') }, { v: 'expired', label: uiText('Expired') }, { v: 'cancelled', label: uiText('Cancelled') }];
export const reasonText = (reasons: ReasonItem[], code: string | null, lang: 'en' | 'ar'): string | null => { if (!code) return null; const r = reasons.find((x) => x.code === code); return r ? r[lang] : code; };
export const money = (n: number, currency: string): string => `${currency} ${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
