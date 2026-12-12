import type { Db } from '@spot/db';
import type { JsonReader, SystemMailer } from '@spot/kernel';
import type { MailItem } from '@spot/mail';
import type { FolderOp, InboxFolder, InboxOptions, ManageOp, ManageResult, ManyResult, withMailPort } from '@spot/mail/inbox';
import type { withComposePort, ComposeOptions } from '@spot/mail/compose';

export const DEPS = Symbol('DEPS');
/** Round 4.3: the WhatsApp door (unit and db tests give an in-memory fake; otherwise Meta's Graph API, or the Meta stand-in outside production: round 4.5). See modules/send/wa-door.ts. */
export interface WhatsAppDeps { transport?: import('@spot/intake/whatsapp').WaTransport }
/** `reader`: the model, or null (the rules read everything). `fetchOriginal`: fetches one mail again from its mailbox (replaced in tests). */
/** `files`: where a partner's attachments are kept and the scan they pass first; null when no store is set up (replies can still be pasted). */
export interface Files { store: import('@spot/kernel').SealedObjectStore; scanner: import('@spot/storage').MalwareScanner }   // round 5.2: only a SEALED store can be given (packages/kernel/src/sealed-files.ts)
/** `scanner`: the malware scan a mail attachment passes before it is shown; none: it is not shown. */
/**
 * `inbox`: the live inbox's seams (tests replace them; production leaves it out). `options`: provider settings and the IMAP certificate for the fakes. `withPort`: opens a mailbox's read port
 * (default: the real one). `manage`, `manageMany`, `manageFolder`: the person's explicit changes (default: the real ones, '@spot/mail/manage', imported only by the inbox controller).
 */
/** `compose`: the seams of composing ordinary mail (tests replace them; production leaves it out). `withPort`: opens the person's own compose port (default: the real one, '@spot/mail/compose'). */
export interface ComposeDeps { options?: ComposeOptions; withPort?: typeof withComposePort }
export interface InboxDeps {
  options?: InboxOptions;
  withPort?: typeof withMailPort;
  manage?: (db: Db, mailboxId: string, messageId: string, op: ManageOp, userId: string, o: InboxOptions) => Promise<ManageResult | void>;
  /** The same change to several mails (default: the real one; a seam with only `manage` is called once per mail). */
  manageMany?: (db: Db, mailboxId: string, ids: string[], op: ManageOp, userId: string, o: InboxOptions) => Promise<ManyResult[]>;
  /** Make, rename or delete one of the person's own folders (default: the real one). */
  manageFolder?: (db: Db, mailboxId: string, op: FolderOp, userId: string, o: InboxOptions) => Promise<InboxFolder | null>;
}
/**
 * `readAttachment` and `imageReader`: what "Make an RFQ from it" reads a mail's attachments with (the text layer of a PDF, Word or Excel file; a scan or a photo through the image reader). Absent in a test that does not
 * need them; main.ts supplies the real text reader and (when a model is switched on) the model as the image reader.
 */
export interface Deps { db: Db; /** Round 7.5: makes a sample company's made-up data (the start-up gives it; the operator's "Add a sample company" uses it). Absent: a sample company cannot be made on this server. */ sampleSeed?: import('@spot/access').SampleSeeder; /** Round 7.2: MARSA's own account-mail sender (sign-up link, password-reset link). null or absent: none is set up, and the product says so. Tests give a fake. */ systemMailer?: SystemMailer | null; /** Round 7.1: the operator console's own database connection (role spot_operator). Absent: the /operator routes are not registered. */ operatorDb?: import('@spot/access').OperatorDb; scanner?: { scan(bytes: Uint8Array): Promise<{ clean: boolean }> } | null; files?: Files | null; now: () => Date; reader?: JsonReader | null; fetchOriginal?: (db: Db, mailboxId: string, providerId: string) => Promise<MailItem | null>; readAttachment?: (a: { filename: string; mime: string; bytes: Uint8Array }) => Promise<{ text: string; scanned: boolean }>; imageReader?: JsonReader | null; inbox?: InboxDeps; compose?: ComposeDeps; whatsapp?: WhatsAppDeps }
