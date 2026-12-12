import { accessText } from '@spot/access';
import { assertMailReadable, MailAccessEnded } from '@spot/mail';
import { Coded } from './errors.ts';
import type { Deps } from './deps.ts';

/**
 * Decision 74: every path that reads a mailbox from the provider (the live inbox, a mail fetched again, an attachment, Aqeel's fetch) passes this first. After the end date, while suspended and before
 * the start, it answers 403 `access_read_only` with the plain sentence; stored RFQ data, RFQ pages, the Owner's export and the records are not mailbox reads and are not stopped.
 * (The same check is also inside withMailPort and fetchOriginal themselves, so a path added later cannot skip it.)
 */
export async function mailGate(deps: Pick<Deps, 'db' | 'now'>, mailboxId: string): Promise<void> {
  try { await assertMailReadable(deps.db, mailboxId, deps.now()); }
  catch (e) { if (e instanceof MailAccessEnded) throw new Coded(403, 'access_read_only', accessText(e.state) ?? e.message, { state: e.state }); throw e; }
}
