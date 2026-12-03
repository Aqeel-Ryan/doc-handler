import type { MailKind } from '../../packages/intake/src/read/classify.ts';

/** Synthetic mail for the model recording run. Every name, address and figure is invented; nothing here came from a customer. */
export const TODAY = new Date('2026-12-01T00:00:00Z');
export const INSIDE_DOMAIN = 'marsa.example';
export const isInsideAddress = (a: string): boolean => a.toLowerCase().endsWith(`@${INSIDE_DOMAIN}`);

export interface Truth {
  /** What a person would do with it: make an RFQ, drop it as automatic mail, or keep a card for a person (labelled "probably not an RFQ" when `label` is set). */
  outcome: 'rfq' | 'noise' | 'card';
  label?: 'probably_not_rfq';
  kind?: MailKind;
  /** Values a person reads in the mail (compared with what the rules and the model read; only the keys given are compared). */
  mode?: string; origin?: string; dest?: string; count?: number; kg?: number; cbm?: number; incoterm?: string; ready?: string;
  customer?: string; contactEmail?: string;
  /** Inside mail only. */
  shape?: 'forward' | 'plain_request' | 'other';
}
export interface Case {
  id: string;
  /** Which reader the product uses for it. `classify`: not an enquiry, or one the rules cannot decide: the classifier's case. */
  reader: 'enquiry' | 'plain' | 'forward';
  group: string;
  from: string; fromName?: string; subject: string; body: string;
  /** Where it arrived (default: a personal mailbox) and whether the sender is a known customer contact or partner. Decides what mail with no shipping words becomes. */
  mailbox?: 'common' | 'personal'; senderKnown?: boolean;
  truth: Truth;
}
