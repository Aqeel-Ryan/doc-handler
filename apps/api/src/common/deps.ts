import type { Db } from '@spot/db';
import type { JsonReader } from '@spot/kernel';
import type { MailItem } from '@spot/mail';

export const DEPS = Symbol('DEPS');
/** `reader`: the model, or null (the rules read everything). `fetchOriginal`: fetches one mail again from its mailbox (replaced in tests). */
export interface Deps { db: Db; now: () => Date; reader?: JsonReader | null; fetchOriginal?: (db: Db, mailboxId: string, providerId: string) => Promise<MailItem | null> }
