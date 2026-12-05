import type { Tx } from '@spot/db';
import { rfqVisibleSql, type Viewer } from '@spot/kernel';

/**
 * The bunch of an RFQ: every mail the product has an identifier for, across threads and mailboxes (rfq_mail_ref). Identifiers only come from here; the mail itself is fetched live by the caller,
 * from the mailboxes THIS person may read. A mail in a mailbox they may not read is listed WITHOUT any content: not its sender, not its subject, not a preview. Decision taken (docs/records/INBOX-3B.md):
 * it is listed as "a mail in <that person's> mailbox is part of this RFQ", with only the role (customer, partner, colleague, sent), the direction, the time and the name of the mailbox's owner (a team member's name, not mail).
 */
export interface BunchRef {
  id: string; mailboxId: string; providerId: string | null; messageIdHeader: string | null; threadId: string | null;
  role: 'customer' | 'partner' | 'inside' | 'sent' | 'draft'; direction: 'in' | 'out'; receivedAt: string | null;
  readable: boolean; mailboxProvider: 'google' | 'microsoft' | 'imap'; mailboxKind: 'personal' | 'common'; mailboxOwner: string | null;
}
export interface BunchRefs { rfq: { id: string; reference: string; status: string } | null; refs: BunchRef[] }

/** Null `rfq` when this person may not see the RFQ (the caller answers 404). Oldest first; at most 60 refs. */
export async function loadBunchRefs(tx: Tx, viewer: Viewer, rfqId: string): Promise<BunchRefs> {
  const r = (await tx.query(`SELECT r.id, r.reference, r.status FROM rfq r WHERE r.id = $2 AND ${rfqVisibleSql(viewer, 1)}`, [viewer.userId, rfqId])).rows[0];
  if (!r) return { rfq: null, refs: [] };
  const rows = (await tx.query(
    `SELECT x.id, x.mailbox_id, x.provider_id, x.message_id_header, x.thread_id, x.role, x.direction, x.received_at, m.provider, m.kind, m.user_id, u.display_name,
            (m.kind = 'common' OR m.user_id = $2::uuid) AS readable
       FROM rfq_mail_ref x JOIN mailbox m ON m.id = x.mailbox_id AND m.tenant_id = x.tenant_id LEFT JOIN app_user u ON u.id = m.user_id AND u.tenant_id = m.tenant_id
      WHERE x.rfq_id = $1 ORDER BY x.received_at NULLS LAST, x.created_at LIMIT 60`, [rfqId, viewer.userId])).rows;
  return {
    rfq: r,
    refs: rows.map((x) => ({
      id: x.id, mailboxId: x.mailbox_id, providerId: x.provider_id, messageIdHeader: x.message_id_header, threadId: x.thread_id, role: x.role, direction: x.direction,
      receivedAt: x.received_at ? new Date(x.received_at).toISOString() : null, readable: x.readable, mailboxProvider: x.provider, mailboxKind: x.kind, mailboxOwner: x.readable ? null : (x.display_name ?? null),
    })),
  };
}
