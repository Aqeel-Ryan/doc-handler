import type { Tx } from '@spot/db';

/** The role a mail has inside an RFQ's bunch (rfq_mail_ref.role). 'draft' is reserved: the product keeps no provider drafts in step 3b. */
export type RefRole = 'customer' | 'partner' | 'inside' | 'sent' | 'draft';
export interface MailRef {
  rfqId: string; mailboxId: string;
  /** The provider's own id for a live fetch, or null when only the Message-ID is known (a mail sent through SMTP). */
  providerId: string | null;
  messageId: string | null; threadId: string | null; role: RefRole; direction: 'in' | 'out'; receivedAt: Date | null;
}

/**
 * Remembers the identifiers of one mail of an RFQ, so the bunch can be fetched live from the provider (docs/records/INBOX-3B.md). Identifiers and a time only:
 * never a subject, a sender or text. The same mail twice is one row (a unique index per mailbox on the provider id, or on the Message-ID when there is no provider id).
 */
export async function writeMailRef(tx: Tx, r: MailRef): Promise<string | null> {
  if (!r.mailboxId || (!r.providerId && !r.messageId)) return null;
  const made = await tx.query(
    `INSERT INTO rfq_mail_ref (tenant_id, rfq_id, mailbox_id, provider_id, message_id_header, thread_id, role, direction, received_at)
     VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT DO NOTHING RETURNING id`,
    [r.rfqId, r.mailboxId, r.providerId?.slice(0, 400) ?? null, r.messageId?.slice(0, 300) ?? null, r.threadId?.slice(0, 400) ?? null, r.role, r.direction, r.receivedAt]);
  return (made.rows[0]?.id as string | undefined) ?? null;   // null: this mail was already linked (nothing new was written)
}
