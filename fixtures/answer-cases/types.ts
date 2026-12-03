import type { Intent, ProposedValues } from '../../packages/answers/src/index.ts';

export const TODAY = new Date('2026-11-12T00:00:00Z');
export type Group = 'plain_yes' | 'yes_condition' | 'counter' | 'too_expensive' | 'question' | 'change' | 'cancel' | 'other';
/** What a person reads in the mail. `values` = the new values a change asks for (only those the mail states). */
export interface AnswerCase { id: string; group: Group; lang: 'en' | 'ar'; subject: string; body: string; truth: { intent: Intent; plainYes: boolean; values?: ProposedValues } }
