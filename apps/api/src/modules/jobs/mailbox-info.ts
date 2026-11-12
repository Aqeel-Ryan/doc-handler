import { withTenant, type Db } from '@marsa/db';
import { listMailboxes } from '@marsa/mail';

/** What the person's mailbox can do for the Send button, and whether Sandbox is on. Used by the Sales panel and the Operations panel. */
export async function sendingInfo(db: Db, tenantId: string, userId: string | null) {
  const mailbox = await withTenant(db, tenantId, async (tx) => {
    const m = (await listMailboxes(tx, false, userId))[0] as { id: string; address: string; provider: string; status: string; send_allowed: boolean; send_paused: boolean } | undefined;
    if (!m) return { connected: false as const };
    return { connected: true as const, id: m.id, address: m.address, provider: m.provider, can_send: m.status === 'connected' && m.send_allowed && !m.send_paused };
  });
  const sandbox = await withTenant(db, tenantId, async (tx) => (await tx.query(`SELECT sandbox_mode FROM company_setting`)).rows[0]?.sandbox_mode !== false);
  return { mailbox, sandbox };
}
