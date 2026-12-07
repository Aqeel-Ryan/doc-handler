import { uiText } from '@/lib/tr';

/** What the API sends for the Customer answer card. No mail text exists: only what the answer was read as. */
export interface AnswerItem { id: string; intent: string; plainYes: boolean; readBy: string; at: string; needsPerson: boolean; handledBy: string | null; answersVersion?: number | null; latestVersion?: number | null }
export interface ProposalItem { id: string; kind: 'change' | 'cancel'; changes: Record<string, { from: string | number | null; to: string | number }>; answerId: string | null; at: string }
export interface AnswersData { answers: AnswerItem[]; proposals: ProposalItem[]; paused: boolean; revised: { at: string; needsNewComparison: boolean } | null; revision?: { standingVersion: number } | null }

/** The plain sentence for each reading (shown through <TD> / tr). */
export const INTENT_LINE: Record<string, string> = {
  accept: uiText('The customer said yes'),
  reject: uiText('The customer turned the quotation down'),
  question: uiText('The customer asked a question: read it in the mailbox'),
  conditional: uiText('The customer said yes with a condition: read it in the mailbox'),
  counter: uiText('The customer wants a lower price or made an offer: read it in the mailbox'),
  change: uiText('The customer asks for a change'),
  cancel: uiText('The customer asked to cancel'),
  other: uiText('The customer wrote something Spot could not read as an answer: open the mail in the mailbox'),
};

export const FIELD_LABEL: Record<string, string> = {
  containers: uiText('Containers'), trucks: uiText('Trucks'), pallets: uiText('Pallets'), weight_kg: uiText('Weight (kg)'), volume_cbm: uiText('Volume (cbm)'), goods: uiText('Goods'),
  incoterm: uiText('Incoterm'), ready_date: uiText('Cargo ready'), needed_by: uiText('Needed by'), origin: uiText('From'), destination: uiText('To'), transshipment: uiText('Transshipment'),
};
