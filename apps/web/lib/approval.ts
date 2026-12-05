import { uiText } from './tr';

/** A manager's approval of a quotation's markup or credit terms (the API's answer for GET /rfqs/:id/approvals). Decided on the RFQ page only. */
export type ApprovalStatus = 'none' | 'pending' | 'approved' | 'declined' | 'cancelled';
export interface ApprovalNeed { kind: 'markup' | 'credit'; code: string; params: Record<string, string | number>; text: string; status: ApprovalStatus; requestId: string | null }
export interface ApprovalRequest {
  id: string; subjectId: string; kind: 'markup' | 'credit' | 'protection_skip'; status: Exclude<ApprovalStatus, 'none'>; requestedAt: string; managerName: string | null; decidedAt: string | null; decidedByName: string | null;
  reason: string | null; cancelledWhy: string | null; reminded: boolean; current: boolean; canDecide: boolean;
  snapshot: { askNote?: string; askedAgainOf?: string; reasonCode?: string; reasonParams?: Record<string, string | number>; version?: number; cost?: number; currency?: string; markupPct?: number; sell?: number; validUntil?: string; paymentTerms?: { kind: string; days?: number } | null };
}
export interface ApprovalState {
  managersOn: boolean; manager: { id: string; name: string } | null; quotation: { id: string; version: number; status: string } | null;
  needs: ApprovalNeed[]; blocked: boolean; waitingFor: string | null; declined: boolean; requests: ApprovalRequest[];
}
/** What a draft says about approval (the draft view): the Send button is replaced by a waiting line while `blocked`. */
export interface DraftApproval { blocked: boolean; code: 'waiting_for_approval' | 'approval_declined' | 'approval_not_asked' | null; waitingFor: string | null; needs: Array<{ kind: string; code: string; params: Record<string, string | number>; status: string; text: string }> }

export const DECLINE_MIN = 10;
export const DECLINE_MAX = 500;
/** The note that goes with asking again after a decline (the server checks the same length). */
export const ASK_NOTE_MIN = 10;
export const ASK_NOTE_MAX = 500;

export const KIND_WORDS: Record<string, string> = { markup: uiText('The markup'), credit: uiText('The credit terms'), protection_skip: uiText('Skipping the protection document') };

/** The reason a kind was asked for, from its code and figures (written here so it reads in both languages). */
export const REASON_LINES: Record<string, string> = {
  markup_below_minimum: uiText('The markup on cost is {pct}%, below the company’s minimum of {minimum}%.'),
  markup_always: uiText('The company asks for a manager’s approval of every markup. This one is {pct}%.'),
  credit_beyond_allowance: uiText('Credit of {days|day} is beyond the {allowance|day} this customer may have.'),
  protection_skip: uiText('The protection document would be skipped for this partner.'),
};

/** Why a request was cancelled (the API's short English reason, as stored). */
export const CANCELLED_WORDS: Record<string, string> = {
  'terms changed': uiText('The terms changed, so this no longer applies.'),
  'quotation replaced': uiText('A new quotation replaced this one.'),
  'quotation withdrawn': uiText('The quotation was withdrawn.'),
  'no longer needed': uiText('Approval is no longer needed for this quotation.'),
  'managers switched off': uiText('Managers were switched off.'),
  'manager removed': uiText('The manager was removed.'),
  'passed on': uiText('The RFQ was passed on to someone else.'),
  'rfq unassigned': uiText('The RFQ is no longer assigned to anyone.'),
  withdrawn: uiText('The coordinator withdrew this request.'),
};
