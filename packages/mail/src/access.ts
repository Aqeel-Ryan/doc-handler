import { withTenant, type Db, type Tx } from '@spot/db';
import { accessState, dayOf, mayReadMail, readAccessPeriod, type AccessState } from '@spot/kernel';

/**
 * Decision 74: MARSA stops reading a company's mailboxes at the end date, while it is suspended and before it starts. This is the one check every read from a provider passes
 * (the live inbox port, a mail fetched again, an attachment, Aqeel's fetch): the API turns it into 403 `access_read_only`. Stored RFQ data is not a mailbox read and is not stopped.
 */
export class MailAccessEnded extends Error { constructor(readonly state: AccessState) { super('The company\'s access does not allow reading its mailboxes.'); } }

const isTx = (x: Db | Tx): x is Tx => typeof (x as Tx).release === 'function';

export async function assertMailReadable(db: Db | Tx, mailboxId: string, now = new Date()): Promise<void> {
  const state = await (async (): Promise<AccessState> => {
    if (isTx(db)) return accessState(await readAccessPeriod(db), dayOf(now));
    const t = (await db.query(`SELECT tenant_id FROM mailbox_registry WHERE mailbox_id = $1`, [mailboxId])).rows[0]?.tenant_id as string | undefined;
    if (!t) return 'active';   // an unknown mailbox is answered as "no such mailbox" by the caller
    return withTenant(db, t, async (tx) => accessState(await readAccessPeriod(tx), dayOf(now)));
  })();
  if (!mayReadMail(state)) throw new MailAccessEnded(state);
}
