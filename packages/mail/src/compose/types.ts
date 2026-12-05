import type { InboxMessage } from '../inbox/types.ts';

/**
 * Composing ordinary mail (step 3c): drafts live in the PROVIDER's Drafts folder, never in MARSA's database; MARSA keeps nothing about an ordinary mail (DECISIONS 13).
 * A draft's id is the provider's own message id (Graph: the message; Gmail: the message of the draft; IMAP: `<folder>.<UIDVALIDITY>.<UID>` of the Drafts folder). Saving a draft on Gmail or
 * IMAP replaces the message, so the answer to every save carries the (new) id: the screen must use the latest one.
 */
export type ComposeKind = 'new' | 'reply' | 'replyAll' | 'forward';

export interface ComposeAttachment { id: string; name: string; type: string; size: number; inline: boolean }

export interface ComposeDraft {
  id: string;
  mailboxId: string;
  /** The mailbox it is sent from (its own address). */
  from: string;
  to: string[]; cc: string[]; bcc: string[];
  subject: string;
  /** Sanitised HTML (what the editor shows) and the plain-text part of the same words. */
  html: string; text: string;
  attachments: ComposeAttachment[];
  attachmentBytes: number;
  /** The draft's own threading headers and thread id: what ties it to the mail it answers. */
  inReplyTo: string | null; references: string[]; threadId: string | null;
  messageIdHeader: string | null;
}

export interface DraftPatch { to?: string[]; cc?: string[]; bcc?: string[]; subject?: string; html?: string; text?: string }

/** The mail being answered or forwarded, fetched live for this one request. `sameMailbox`: it sits in the mailbox the draft is made in. */
export interface SourceMail {
  id: string;
  sameMailbox: boolean;
  /** The source is in the company's common mailbox: the reply goes from the person's own mailbox, with the common mailbox's address in Cc. */
  fromCommon: boolean;
  message: InboxMessage;
  fetchAttachment(attachmentId: string): Promise<{ name: string; type: string; bytes: Uint8Array }>;
}

export type StartArgs =
  | { kind: 'new'; /** The words already written (send-new): the footer goes after them. */ initial?: { text: string; html: string } }
  | { kind: 'reply' | 'replyAll' | 'forward'; source: SourceMail; /** The common mailbox's address, to put in Cc (null: none). */ commonAddress: string | null; ccCommon: boolean };

/** What the draft ops can say no to. The API maps each to a plain answer (en + ar). */
export class ComposeGone extends Error {}
export class ComposeInvalid extends Error { constructor(readonly code: 'too_big' | 'too_many' | 'bad_address' | 'no_recipient' | 'bad_id', message: string) { super(message); } }

export interface ComposePort {
  readonly provider: 'google' | 'microsoft' | 'imap';
  readonly mailboxId: string;
  readonly address: string;
  start(a: StartArgs): Promise<ComposeDraft>;
  get(id: string): Promise<ComposeDraft>;
  save(id: string, patch: DraftPatch): Promise<ComposeDraft>;
  addAttachment(id: string, file: { name: string; type: string; bytes: Uint8Array }): Promise<ComposeDraft>;
  removeAttachment(id: string, attachmentId: string): Promise<ComposeDraft>;
  remove(id: string): Promise<void>;
  /** Hands the draft to the provider to send (this CONSUMES the draft). Called only by the send route, after a person's click. Throws ComposeGone when the draft is not there any more (already sent). */
  sendDraft(id: string): Promise<void>;
}

export const LIMIT = { fileBytes: 20 * 1024 * 1024, totalBytes: 25 * 1024 * 1024, recipients: 100, subjectChars: 300, bodyChars: 400_000 } as const;
