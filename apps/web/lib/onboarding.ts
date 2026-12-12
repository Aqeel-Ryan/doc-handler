import { uiText } from './tr';

/**
 * The words of the onboarding interview (round 6.3, decision 71). The questions, their answers and the settings each answer sets are in packages/kernel/src/onboarding.ts (the server builds the settings change
 * from the answer ids; this file only has the words, in both languages). apps/web/test/onboarding.unit.test.ts keeps the two lists the same. Every question has "Not sure, leave it off": it saves nothing.
 */
export type OnboardingRole = 'admin' | 'owner';
/** A person holding both permissions gets both sets (round 7.3): the Admin's, then the Owner's. */
export type OnboardingWho = OnboardingRole | 'both';
export interface OnboardingText { id: string; text: string; /** 'choice' shows the answers; 'text' a field (the typed value is read by the server). */ kind: 'choice' | 'text'; options: { id: string; label: string }[]; placeholder?: string; hint?: string }

const YES_NO = (yes: string, no: string) => [{ id: 'yes', label: yes }, { id: 'no', label: no }];

const SETS: Record<OnboardingRole, OnboardingText[]> = {
  admin: [
    { id: 'admin.common_mailbox', kind: 'text', text: uiText('Does your team share one mailbox for incoming requests? Type its address.'), options: [], placeholder: 'rfq@yourcompany.com', hint: uiText('Leave it empty if there is none. You can connect mailboxes after these questions.') },
    { id: 'admin.managers', kind: 'choice', text: uiText('Will managers use MARSA to read their coordinators’ RFQs and approve prices?'), options: YES_NO(uiText('Yes, switch managers on'), uiText('No, there are no managers')) },
    { id: 'admin.protection', kind: 'choice', text: uiText('Before a booking confirmation goes to a partner, should the coordinator be asked whether to send the company’s protection document first?'), options: YES_NO(uiText('Yes, ask the coordinator'), uiText('No, do not ask')) },
  ],
  owner: [
    { id: 'owner.days', kind: 'choice', text: uiText('Which days does your team work?'), options: [{ id: 'sun_thu', label: uiText('Sunday to Thursday') }, { id: 'mon_fri', label: uiText('Monday to Friday') }] },
    { id: 'owner.currency', kind: 'choice', text: uiText('Which currency do your quotations use?'), options: [{ id: 'usd', label: uiText('US dollar (USD)') }, { id: 'eur', label: uiText('Euro (EUR)') }, { id: 'aed', label: uiText('UAE dirham (AED)') }, { id: 'qar', label: uiText('Qatari riyal (QAR)') }, { id: 'sar', label: uiText('Saudi riyal (SAR)') }] },
    { id: 'owner.markup', kind: 'text', text: uiText('What default markup on cost, in percent, should MARSA start from?'), options: [], placeholder: '12', hint: uiText('A number from 0 up to (not including) 100. Leave it empty to set no default markup.') },
    { id: 'owner.terms', kind: 'choice', text: uiText('Do you offer payment terms on quotations?'), options: YES_NO(uiText('Yes, offer payment terms'), uiText('No, quotations carry no payment terms')) },
    { id: 'owner.wait', kind: 'choice', text: uiText('How long should MARSA wait for partner replies?'), options: [{ id: 'h24', label: uiText('1 day (24 hours)') }, { id: 'h48', label: uiText('2 days (48 hours)') }, { id: 'h72', label: uiText('3 days (72 hours)') }] },
  ],
};

export const ONBOARDING_TEXT: Record<OnboardingWho, OnboardingText[]> = { ...SETS, both: [...SETS.admin, ...SETS.owner] };

/** The answer that saves nothing. Its words are the same for every question. */
export const UNSURE_LABEL = uiText('Not sure, leave it off');
export const UNSURE_ID = 'unsure';
