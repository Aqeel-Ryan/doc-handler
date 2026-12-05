import type { Db } from '@spot/db';
import type { JsonReader } from '@spot/kernel';
import type { MailItem } from '@spot/mail';
import type { InboxOptions, ManageOp, withMailPort } from '@spot/mail/inbox';

export const DEPS = Symbol('DEPS');
/** `reader`: the model, or null (the rules read everything). `fetchOriginal`: fetches one mail again from its mailbox (replaced in tests). */
/** `files`: where a partner's attachments are kept and the scan they pass first; null when no store is set up (replies can still be pasted). */
export interface Files { store: import('@spot/storage').ObjectStore; scanner: import('@spot/storage').MalwareScanner }
/** `scanner`: the malware scan a mail attachment passes before it is shown; none: it is not shown. */
/**
 * `inbox`: the live inbox's seams (tests replace them; production leaves it out). `options`: provider settings and the IMAP certificate for the fakes. `withPort`: opens a mailbox's read port
 * (default: the real one). `manage`: the person's explicit change (default: the real one, '@spot/mail/manage', imported only by the inbox controller).
 */
export interface InboxDeps {
  options?: InboxOptions;
  withPort?: typeof withMailPort;
  manage?: (db: Db, mailboxId: string, messageId: string, op: ManageOp, userId: string, o: InboxOptions) => Promise<void>;
}
export interface Deps { db: Db; scanner?: { scan(bytes: Uint8Array): Promise<{ clean: boolean }> } | null; files?: Files | null; now: () => Date; reader?: JsonReader | null; fetchOriginal?: (db: Db, mailboxId: string, providerId: string) => Promise<MailItem | null>; inbox?: InboxDeps }
