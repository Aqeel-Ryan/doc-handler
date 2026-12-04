import type { Db } from '@spot/db';
import type { JsonReader } from '@spot/kernel';
import type { MailItem } from '@spot/mail';

export const DEPS = Symbol('DEPS');
/** `reader`: the model, or null (the rules read everything). `fetchOriginal`: fetches one mail again from its mailbox (replaced in tests). */
/** `files`: where a partner's attachments are kept and the scan they pass first; null when no store is set up (replies can still be pasted). */
export interface Files { store: import('@spot/storage').ObjectStore; scanner: import('@spot/storage').MalwareScanner }
/** `scanner`: the malware scan a mail attachment passes before it is shown; none: it is not shown. */
export interface Deps { db: Db; scanner?: { scan(bytes: Uint8Array): Promise<{ clean: boolean }> } | null; files?: Files | null; now: () => Date; reader?: JsonReader | null; fetchOriginal?: (db: Db, mailboxId: string, providerId: string) => Promise<MailItem | null> }
