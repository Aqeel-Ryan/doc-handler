// Intake passes. The worker READS mail and writes drafts, cards, alerts and timeline entries. It never sends: it cannot reach the send door
// (apps/api/test/no-auto-send.unit.test.ts proves it).
import { withoutTenant, withTenant, type Db } from '@spot/db';
import { pollMailbox, type PollOptions } from '@spot/mail';
import type { JsonReader } from '@spot/kernel';
import { alertUnclaimedAll, handleInbound, sweepAll, toInbound } from '@spot/intake/service';
import { runWithUsage } from '@spot/llm';

/** The mailboxes that are connected, switched on for reading and not paused, company by company. */
export async function readableMailboxes(db: Db): Promise<Array<{ tenantId: string; mailboxId: string }>> {
  const tenants = await withoutTenant(db, async (tx) => (await tx.query(`SELECT tenant_id FROM company_directory`)).rows.map((r) => r.tenant_id as string));
  const out: Array<{ tenantId: string; mailboxId: string }> = [];
  for (const t of tenants) {
    const ids = await withTenant(db, t, async (tx) => (await tx.query(`SELECT id FROM mailbox WHERE status = 'connected' AND sync_state = 'active' AND NOT paused`)).rows.map((r) => r.id as string));
    for (const mailboxId of ids) out.push({ tenantId: t, mailboxId });
  }
  return out;
}

export interface PollAllOptions { reader: JsonReader | null; poll?: PollOptions; now?: Date }

/** One pass over every readable mailbox. A failure in one mailbox never stops the others. Returns how many mails were handed to the intake. */
export async function pollAll(db: Db, o: PollAllOptions): Promise<number> {
  let delivered = 0;
  for (const { tenantId, mailboxId } of await readableMailboxes(db)) {
    try {
      const res = await pollMailbox(db, mailboxId, async (item) => {
        const mail = await toInbound(item);
        // handleInbound catches its own failures and turns them into a card for a person; only a database outage reaches here, and then the mail is read again.
        await runWithUsage({ tenantId }, () => handleInbound(db, tenantId, mail, { reader: o.reader, now: o.now }));
      }, o.poll);
      delivered += res.delivered;
    } catch (e) {
      console.error(`[worker] mailbox ${mailboxId}: ${e instanceof Error ? e.message : 'failed'}`);
    }
  }
  return delivered;
}

export { alertUnclaimedAll, sweepAll, toInbound };
