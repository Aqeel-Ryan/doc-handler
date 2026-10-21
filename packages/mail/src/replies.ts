import { withTenant } from '@marsa/db';
import { audit } from '@marsa/kernel';
import type { Deps } from '@marsa/module-consistency';
import { hashMessageId, type ParsedMail } from './parse.ts';
import type { MailboxRow, SyncHooks } from './sync.ts';

/**
 * Reply detection for messages sent through MARSA: a mail whose In-Reply-To / References names one of
 * them (or that arrives in the same thread from someone else) marks that chase as replied. Its
 * attachments then go through the normal path, because the reply chain links the mail to the shipment.
 * Read-only: this never sends.
 */
export function replyDetector(deps: Deps): SyncHooks {
  return {
    async beforeIngest(tenantId: string, mb: MailboxRow, mail: ParsedMail, threadId: string) {
      if (mail.from && mail.from === mb.address) return; // our own copy, not a reply
      const chain = [...mail.inReplyTo, ...mail.references].map(hashMessageId);
      await withTenant(deps.db, tenantId, async (tx) => {
        const hits = (await tx.query(
          `UPDATE outbound_message SET replied_at = now(), reply_message_id_hash = $3
           WHERE status = 'sent' AND replied_at IS NULL AND (rfc_message_id_hash = ANY($1) OR (thread_id = $2 AND mailbox_id = $4))
           RETURNING id, finding_id, shipment_id`, [chain, threadId, mail.messageId ? hashMessageId(mail.messageId) : null, mb.id])).rows;
        for (const h of hits) {
          await audit(tx, {
            actor: 'service:mail-worker', action: 'message.reply_received', entity: h.finding_id ? 'finding' : 'shipment', entityId: h.finding_id ?? h.shipment_id,
            data: { outbound_id: h.id, from: mail.from, subject: mail.subject.slice(0, 200) },
          });
        }
      });
    },
  };
}
