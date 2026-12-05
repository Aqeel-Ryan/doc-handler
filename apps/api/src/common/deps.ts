import type { Db } from '@spot/db';
import type { JsonReader } from '@spot/kernel';
import type { MailItem } from '@spot/mail';
import type { InboxOptions, ManageOp, withMailPort } from '@spot/mail/inbox';
import type { withComposePort, ComposeOptions } from '@spot/mail/compose';

export const DEPS = Symbol('DEPS');
/** `reader`: the model, or null (the rules read everything). `fetchOriginal`: fetches one mail again from its mailbox (replaced in tests). */
/** `files`: where a partner's attachments are kept and the scan they pass first; null when no store is set up (replies can still be pasted). */
export interface Files { store: import('@spot/storage').ObjectStore; scanner: import('@spot/storage').MalwareScanner }
/** `scanner`: the malware scan a mail attachment passes before it is shown; none: it is not shown. */
/**
 * `inbox`: the live inbox's seams (tests replace them; production leaves it out). `options`: provider settings and the IMAP certificate for the fakes. `withPort`: opens a mailbox's read port
 * (default: the real one). `manage`: the person's explicit change (default: the real one, '@spot/mail/manage', imported only by the inbox controller).
 */
/** `compose`: the seams of composing ordinary mail (tests replace them; production leaves it out). `withPort`: opens the person's own compose port (default: the real one, '@spot/mail/compose'). */
export interface ComposeDeps { options?: ComposeOptions; withPort?: typeof withComposePort }
export interface InboxDeps {
  options?: InboxOptions;
  withPort?: typeof withMailPort;
  manage?: (db: Db, mailboxId: string, messageId: string, op: ManageOp, userId: string, o: InboxOptions) => Promise<void>;
}
/**
 * `readAttachment` and `imageReader`: what "Make an RFQ from it" reads a mail's attachments with (the text layer of a PDF, Word or Excel file; a scan or a photo through the image reader). Absent in a test that does not
 * need them; main.ts supplies the real text reader and (when a model is switched on) the model as the image reader.
 */
export interface Deps { db: Db; scanner?: { scan(bytes: Uint8Array): Promise<{ clean: boolean }> } | null; files?: Files | null; now: () => Date; reader?: JsonReader | null; fetchOriginal?: (db: Db, mailboxId: string, providerId: string) => Promise<MailItem | null>; readAttachment?: (a: { filename: string; mime: string; bytes: Uint8Array }) => Promise<{ text: string; scanned: boolean }>; imageReader?: JsonReader | null; inbox?: InboxDeps; compose?: ComposeDeps }
