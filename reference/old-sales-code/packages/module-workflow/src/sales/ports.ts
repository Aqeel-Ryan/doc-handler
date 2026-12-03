
/**
 * What the Sales automation needs from outside, as small interfaces: a reader that turns free text into JSON (a
 * language model, or nothing: every reader has a deterministic fallback), and the mail it is given.
 */
export interface JsonReader {
  readonly id: string;
  /** Free text -> an object matching `schema`, or null when the model declined or answered badly. Never throws for a bad answer. */
  readJson(task: { name: string; instructions: string; schema: Record<string, unknown>; text: string }): Promise<unknown | null>;
  /** Calls that FAILED (an API error). A failure is not the model's opinion; see inbox.ts. */
  failures?: number;
}

/** The parts of an inbound mail the automation reads. The body is read in memory and never stored. */
export interface MailText {
  messageId: string | null;
  from: string | null;
  fromName?: string | null;
  to: string[];
  /** Copied recipients. A mail that only copies our mailbox (not addressed to it) is not an enquiry to us. */
  cc?: string[];
  subject: string;
  body: string;
  date: Date | null;
  inReplyTo: string[];
  references: string[];
  /** The text of the attachments (PDF, CSV, a photo), read only when a reader needs it. */
  attachmentsText?: () => Promise<string>;
  /** The file names of the attachments (cheap: no reading), to tell a document submission from a question. */
  attachmentNames?: string[];
  /** The attached files themselves (not inline images), for the one case they are kept: a partner's reply to a rate request. */
  attachmentFiles?: () => Array<{ filename: string; mimeType: string; bytes: Uint8Array }>;
  /** The sender's address failed SPF / DKIM / DMARC, or a Reply-To points somewhere else: not trusted to change a job. */
  senderUnverified?: boolean;
  /** Why: "authentication failed" or "Reply-To is another address". */
  senderNote?: string | null;
  /** Where the mail lives, kept with anything put in front of a person so it can be fetched again directly (never its text). */
  origin?: { mailboxId: string; providerId: string | null };
}

export { PortIndex, loadPortIndex, type PortPlace as Place } from '@marsa/kernel';
