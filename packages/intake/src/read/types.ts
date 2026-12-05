import type { PortResolution } from '@spot/kernel';

/** The five modes of an RFQ lane. */
export type Mode = 'FCL' | 'LCL' | 'AIR' | 'FTL' | 'LTL';
export const MODES: readonly Mode[] = ['FCL', 'LCL', 'AIR', 'FTL', 'LTL'];

export interface Party { address: string; name: string | null }

/**
 * What a mailbox read hands over for one mail. In memory only: never stored, never logged.
 * `senderCheck.verified` is the result of the provider-authentication check (packages/mail senderCheck, inverted).
 */
export interface InboundMail {
  mailboxId: string;
  providerId: string;
  messageId: string | null;
  inReplyTo: string[];
  references: string[];
  /** The provider's conversation id, when it has one. */
  threadKey: string | null;
  from: Party;
  replyTo: string | null;
  to: string[];
  cc: string[];
  subject: string;
  receivedAt: Date;
  text: string;
  attachments: Array<{ filename: string; mime: string; bytes: Uint8Array }>;
  senderCheck: { verified: boolean; note?: string };
  /** What the headers say about automatic mail (never a sign of an RFQ by itself): a List-Unsubscribe header, Precedence bulk or list, an Auto-Submitted header. Absent: unknown. */
  headers?: { listUnsubscribe?: boolean; listId?: boolean; precedenceBulk?: boolean; autoSubmitted?: boolean };
}

/** A place as the resolver read it, with the text as the customer wrote it (kept so a person can confirm it later). */
export type ReadPlace = PortResolution & { text: string };

/** The parts of a mail the text readers need. */
export interface MailText { from: string | null; fromName?: string | null; subject: string; body: string }

/** A reading taken and stated: the customer sees it and can correct it. */
export interface Assumption { field: string; said: string; text: string; taken: { value: string; label: string }; alternatives: Array<{ value: string; label: string }>; note?: string }
/** A question for the customer, only for what decides the partners' price. */
export interface Question { field: string; said: string; text: string; options: Array<{ value: string; label: string }>; note?: string }

export type FlagKind = 'dangerous_goods' | 'reefer' | 'out_of_gauge' | 'multiple_container_sizes' | 'multiple_routes';
export interface Flag { kind: FlagKind; text: string }

export interface Piece { qty: number; length_cm: number; width_cm: number; height_cm: number; weight_kg: number | null }

/** The mode's equipment, only the keys the mode has and the mail stated: FCL {container_type,count}; LCL {cbm,kg}; AIR {pieces,chargeable_kg}; FTL {trucks,truck_type}; LTL {pallets,kg,cbm}. */
export type Equipment = Partial<{ container_type: string; count: number; cbm: number; kg: number; pieces: number; chargeable_kg: number; trucks: number; truck_type: string; pallets: number }>;

/** The customer's own words about a second leg. Reported only: the reader never creates a second lane. */
export interface PossibleSecondLeg { kind: 'two_modes' | 'inland_beyond_port'; evidence: string }

export interface UnwrappedMail { from: string | null; fromName: string | null; subject: string | null; body: string; messageId: string | null; via: 'outer' | 'inline' | 'attached' }
