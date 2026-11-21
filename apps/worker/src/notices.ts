import { withTenant, withoutTenant } from '@marsa/db';
import { deliver, logMessage, personByUser, type ChannelAdapter, type Out } from '@marsa/channels';
import type { NoticeMailer } from '@marsa/mail/notice';
import type { Deps } from '@marsa/module-consistency';
import { markDelivery, pendingDeliveries, queueDigests, queueNotices } from '@marsa/module-workflow';

/**
 * Alert delivery (INTERNAL ONLY, D-52). Queues what people asked to get (their alerts on the channels and kinds they chose, and their daily digest), then sends each to THAT person's own linked
 * Telegram chat or own verified email address. The address is read from the person's account by pendingDeliveries; nothing here takes an address from an alert or a document. A failure is
 * retried up to three times and then left as failed; it never blocks the next one. Telegram's own rule stands: the adapter sends only to the bound chat of a person (audience 'person').
 */
export interface NoticeIo { telegram: ChannelAdapter | null; mailer: NoticeMailer | null; base: string }

export async function noticesEverywhere(deps: Deps, io: NoticeIo, now = new Date(), log: (m: string) => void = console.log, only?: string[]): Promise<string[]> {
  const out: string[] = [];
  const tenants = only ?? await withoutTenant(deps.db, async (tx) => (await tx.query(`SELECT tenant_id FROM tenant_directory WHERE status = 'active'`)).rows.map((r) => r.tenant_id as string));
  for (const t of tenants) {
    try {
      // One cheap look first: a company where nobody asked for alerts costs a single query.
      if (!(await withTenant(deps.db, t, async (tx) => (await tx.query(`SELECT 1 FROM notice_pref WHERE telegram OR email LIMIT 1`)).rows[0]))) continue;
      const queued = await withTenant(deps.db, t, (tx) => queueNotices(tx, io.base));
      const digests = await queueDigests(deps.db, t, now, io.base);
      const pending = await withTenant(deps.db, t, (tx) => pendingDeliveries(tx, t));
      let sent = 0, failed = 0;
      for (const p of pending) {
        try {
          if (p.channel === 'email') {
            if (!io.mailer) { await withTenant(deps.db, t, (tx) => markDelivery(tx, p.id, 'skipped', 'Email alerts are not set up on this server.')); continue; }
            await io.mailer.send({ to: p.to!, subject: p.subject, text: p.body });
          } else {
            if (!io.telegram) { await withTenant(deps.db, t, (tx) => markDelivery(tx, p.id, 'skipped', 'Telegram is not set up on this server.')); continue; }
            const person = await personByUser(deps.db, t, p.userId, 'telegram');
            if (!person) { await withTenant(deps.db, t, (tx) => markDelivery(tx, p.id, 'skipped', 'No linked Telegram chat.')); continue; }
            const msg: Out = p.buttons?.length ? { kind: 'buttons', text: p.body.slice(0, 3500), buttons: p.buttons } : { kind: 'text', text: p.body.slice(0, 3500) };
            const d = await deliver(io.telegram, person.address, msg, { inWindow: true, template: null }, log);
            await logMessage(deps.db, person, 'out', d.sent ? d.providerMessageId ?? null : null, msg, d.sent ? 'sent' : 'failed', d.sent ? {} : { error: d.reason }).catch(() => undefined);
            if (!d.sent) throw new Error(d.error ?? d.reason);
          }
          await withTenant(deps.db, t, (tx) => markDelivery(tx, p.id, 'sent'));
          sent++;
        } catch (e) {
          failed++;
          await withTenant(deps.db, t, (tx) => markDelivery(tx, p.id, 'failed', (e as Error).message));
        }
      }
      if (queued || digests || sent || failed) out.push(`${queued} alert(s) queued, ${digests} digest(s), ${sent} sent, ${failed} failed`);
    } catch (e) { log(`[notices] pass failed: ${(e as Error).message}`); }
  }
  return out;
}
