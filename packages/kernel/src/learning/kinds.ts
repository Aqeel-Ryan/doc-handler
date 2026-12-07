import type { ReviewKind } from '../review-log.ts';

/**
 * WHAT MAY BE LEARNED (docs/plans/LEARNING.md 2, 3.4 and 3.6 as reconciled; decisions 15, 19 and 46). ONE table, in code, for every review kind.
 *   learnable   an entry may be made from a person's review of this kind (only when `wired`: the service passes the phrase and the value)
 *   wired       the suggested stage is built end to end for it (a suggestion can appear, be accepted and be corrected)
 *   threshold   the strict count (agreements that measured accuracy, in a row, from 2 different RFQs) that drops the "recommended" mark when the Owner has switched the kind on. null = NEVER graduates
 *   twoPerson   a higher-impact kind: with more than one active coordinator two different people must agree before it is shown
 *   display     what Settings may show of the key: 'partner' (partner text, up to 300), 'short' (a place word only, up to 120 and a few words), 'none' (hash only: the Settings list shows a short value label and the hash, never the words that were read; decisions 12 and 33)
 * NEVER a suggestion, never an entry: coverage, anything about price (markup, option choice, which price, a dotted figure, a row of a sheet, a tariff), a sanctions match, a manager's approval, Send,
 * the currency and unit of a partner's quote, a number read from an image (the customer's request or a partner's figures). They are `learnable: false`; the table-driven test fails if one of them is ever made learnable.
 */
export type LearnClass = 'recognition' | 'judgement' | 'never';
export interface KindRule { cls: LearnClass; learnable: boolean; wired: boolean; threshold: number | null; twoPerson: boolean; companyWide: boolean; display: 'partner' | 'short' | 'none'; why: string }

const never = (why: string, cls: LearnClass = 'never'): KindRule => ({ cls, learnable: false, wired: false, threshold: null, twoPerson: false, companyWide: false, display: 'none', why });

export const KIND_RULES: Record<ReviewKind, KindRule> = {
  place: { cls: 'recognition', learnable: true, wired: true, threshold: 20, twoPerson: false, companyWide: true, display: 'short', why: 'a written place means this LOCODE (company-wide: any person\'s confirmation counts)' },
  customer_name: { cls: 'recognition', learnable: true, wired: true, threshold: 30, twoPerson: true, companyWide: false, display: 'none', why: 'for this sender, the name as read is this confirmed name' },
  customer_pick: { cls: 'recognition', learnable: true, wired: true, threshold: 30, twoPerson: true, companyWide: false, display: 'none', why: 'for this sender, the customer written this way is this customer' },
  image_words: { cls: 'recognition', learnable: true, wired: true, threshold: 50, twoPerson: false, companyWide: false, display: 'none', why: "a word read from the customer's request image means this (never a figure)" },
  // currency and unit of a partner's quote change the total the person is pricing from: price-bearing (decision 19), log only, never learned, never suggested
  quote_words: never("currency and unit of a partner's quote: they change the total being priced (decision 19)", 'recognition'),
  second_lane: { cls: 'judgement', learnable: true, wired: false, threshold: 30, twoPerson: true, companyWide: false, display: 'short', why: 'not wired: the answer builds a second lane (mode and places); it stays log-only until that screen takes a suggestion' },
  quote_lanes: { cls: 'judgement', learnable: true, wired: false, threshold: 30, twoPerson: false, companyWide: false, display: 'none', why: 'not wired: which lane a price covers waits for a person' },
  // never learned, never suggested
  coverage: never("coverage: a rate that stops short taken as reaching is the dangerous one; always an explicit answer", 'recognition'),
  customer_address: never('the address of the customer: only the verified sender confirms it'),
  sanctions_decision: never('a sanctions match is cleared or confirmed by a named reviewer'),
  send: never('a person presses Send'),
  image_figures: never("a number read from an image: never from history"),
  quote_figures: never("a number in a partner's reply: never from history"),
  quote_by_hand: never('a price typed by a person'),
  reply_option: never('which price of several (decision 19)', 'judgement'),
  markup: never('markup (decision 19)', 'judgement'),
  option_choice: never('which option goes into the quotation (decision 19)', 'judgement'),
  incomplete_ack: never('what the option does not price (decision 19)'),
  duplicate_hold: never('log only until the report shows a safe rate', 'judgement'),
  possible_make_rfq: never('log only', 'judgement'),
  possible_not_for_us: never('log only (decision 13: nothing about mail that is not an RFQ is kept)', 'judgement'),
  partner_reply_link: never('log only', 'judgement'),
  assignment: never('a proposed rule only, accepted by the Owner', 'judgement'),
  customer_answer: never('log only', 'judgement'),
  outcome: never('log only', 'judgement'),
  parties: never('log only (a wrong name is a wrong screening)', 'recognition'),
  repeat_order: never('log only', 'judgement'),
  protection_choice: never('the protection-document policy is never a choice and never pre-filled (decision 2, second batch; decision 16)', 'judgement'),
  booking: never('log only: what a person did after the partner replied (a read tick, a decline, a booking sent by hand)', 'judgement'),
  cargo_fact: never('log only: a cargo fact the model and the rules did not agree on, confirmed or removed by a person (decision 49; a figure is never learned)', 'recognition'),
};

export const ALL_KINDS = Object.keys(KIND_RULES) as ReviewKind[];
export const WIRED_KINDS: ReviewKind[] = ALL_KINDS.filter((k) => KIND_RULES[k].learnable && KIND_RULES[k].wired);
export const isWired = (k: string): k is ReviewKind => (WIRED_KINDS as string[]).includes(k);
/** The kinds the Owner may switch the strict threshold on for: the wired kinds that have a threshold. */
export const SWITCHABLE_KINDS: ReviewKind[] = WIRED_KINDS.filter((k) => KIND_RULES[k].threshold !== null);

/** After this many agreeing reviews from at least SUGGEST_RFQS different RFQs, with no correction, the value is shown filled in, marked recommended (decision 46). */
export const SUGGEST_AFTER = 3;
export const SUGGEST_RFQS = 2;
/** One use in this many is the blind check: the field is left empty and the person answers; only those answers (and the unseen ones before the stage) measure accuracy. */
export const BLIND_ONE_IN = 10;
/** An entry not used for this long is demoted back to learning. */
export const IDLE_DEMOTE_DAYS = 180;
