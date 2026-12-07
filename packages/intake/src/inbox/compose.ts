import type { Tx } from '@spot/db';
import { rfqVisibleSql, addTimeline, audit, type Viewer, assertNoPlaceholder } from '@spot/kernel';
import { stampFooter, ccCommonByDefault, forwardSubject, hashMessageId, replyRecipients, replySubject, normaliseAddress, type FooterDraftKind } from '@spot/mail';
import { hashThreadKey } from '../read/link.ts';
import { intakeIdOf } from './marks.ts';

/**
 * Step 3c, RFQ mail in the inbox. Ordinary mail is composed in the provider's Drafts (the plain path); a mail that belongs to an RFQ is NEVER sent that way: a reply, reply all or forward of it makes
 * an rfq_message DRAFT that goes through the ONE Send route with all its checks (docs/records/INBOX-3C.md). This file decides which mail is RFQ mail (`rfqLinkOf`) and makes the draft (`makeRfqMailDraft`).
 * No text of the mail answered is stored: the row holds the recipients, the subject, the threading headers and the words the person writes.
 */

export interface MailLinkQuery {
  mailboxId: string; provider: 'google' | 'microsoft' | 'imap';
  /** The id the inbox shows for the mail, and its thread id (as the port gives it). */
  portId: string | null; threadId: string | null;
  /** Message-ID, In-Reply-To and References of the mail or draft. */
  headerIds: string[];
}
export interface RfqLink { rfqId: string; reference: string; status: string; role: string | null; visible: boolean; customerEmail: string | null; requesterEmail: string | null }

/**
 * The RFQ a mail, or a draft that answers a mail, belongs to; null for ordinary mail. Found by any of: the mail's own id in rfq_mail_ref for this mailbox, a Message-ID header of the mail or its
 * thread (In-Reply-To, References) in rfq_mail_ref or in rfq_mail_link (the hashes the intake and the Send route write), the thread id in either table. `visible`: this person may see that RFQ
 * (own and unassigned; a mail on an RFQ they may not see is still RFQ mail, and is refused the plain path too).
 */
export async function rfqLinkOf(tx: Tx, q: MailLinkQuery, viewer: Viewer): Promise<RfqLink | null> {
  const ids = [...new Set(q.headerIds.map((x) => x.trim()).filter(Boolean))].slice(0, 60);
  const intake = q.portId ? intakeIdOf(q.provider, q.portId) : null;
  const threadStored = q.threadId ? (q.provider === 'imap' ? Buffer.from(q.threadId, 'base64url').toString('utf8') : q.threadId) : null;
  const msgHashes = ids.map(hashMessageId);
  const rows = (await tx.query(
    `WITH hits AS (
       SELECT x.rfq_id, x.role, 1 AS rank FROM rfq_mail_ref x WHERE x.mailbox_id = $1 AND ($2::text IS NOT NULL AND x.provider_id = $2)
       UNION ALL SELECT x.rfq_id, x.role, 2 FROM rfq_mail_ref x WHERE x.mailbox_id = $1 AND x.message_id_header = ANY($3::text[])
       UNION ALL SELECT x.rfq_id, x.role, 3 FROM rfq_mail_ref x WHERE x.mailbox_id = $1 AND $4::text IS NOT NULL AND x.thread_id = $4
       UNION ALL SELECT k.rfq_id, k.role, 4 FROM rfq_mail_link k WHERE (k.kind = 'message_id' AND k.key_hash = ANY($5::text[])) OR (k.kind = 'thread' AND $6::text IS NOT NULL AND k.key_hash = $6)
     )
     SELECT r.id, r.reference, r.status, r.customer_email, r.requested_by_email, h.role, (${rfqVisibleSql(viewer, 7)}) AS visible
       FROM hits h JOIN rfq r ON r.id = h.rfq_id ORDER BY h.rank LIMIT 1`,
    [q.mailboxId, intake, ids, threadStored, msgHashes, threadStored ? hashThreadKey(threadStored) : null, viewer.userId])).rows[0];
  return rows ? { rfqId: rows.id, reference: rows.reference, status: rows.status, role: rows.role ?? null, visible: !!rows.visible, customerEmail: rows.customer_email ?? null, requesterEmail: rows.requested_by_email ?? null } : null;
}

export type RfqMailKind = 'reply' | 'replyAll' | 'forward';
export interface RfqMailSource {
  from: { name: string | null; address: string } | null; to: Array<{ name: string | null; address: string }>; cc: Array<{ name: string | null; address: string }>;
  subject: string; messageIdHeader: string | null; references: string[];
  /** The mail sits in the company's common mailbox. */
  fromCommon: boolean;
}

/** The freight partner whose address this is, or null: a reply to a PARTNER's mail is drafted by the sourcing writer (@spot/sourcing/service draftPartnerThreadReply: the partner-facing guards live there). */
export async function partnerOfSender(tx: Tx, address: string | null): Promise<string | null> {
  const a = address ? normaliseAddress(address) : null;
  return a ? ((await tx.query(`SELECT id FROM freight_partner WHERE emails @> ARRAY[$1]::text[] LIMIT 1`, [a])).rows[0]?.id ?? null) : null;
}

/**
 * Makes the rfq_message draft for a reply, reply all or forward of an RFQ's mail that is NOT a partner's (a partner's reply is drafted by draftPartnerThreadReply, which refuses to name the customer):
 *   anyone else on a reply / reply all (the customer, the person inside)  -> customer_reply, recipient_basis 'customer' / 'requester' / 'manual' by who the To is
 *   a forward                                                             -> rfq_forward, recipient_basis 'manual', no recipient yet (the person types them)
 * The common mailbox's address goes in Cc of a customer_reply (the same Cc rule as the plain path). `mailbox_id` is the SENDING mailbox (the person's own).
 * The body starts empty and is written by the person; the footer is stored beside it (stampFooter); NO text of the mail answered is copied. Threading goes in In-Reply-To and References headers (a forward has none).
 * It REFUSES a partner kind: it writes customer-side text only.
 */
export async function makeRfqMailDraft(tx: Tx, a: { rfqId: string; userId: string; actor: string; kind: RfqMailKind; source: RfqMailSource; senderMailboxId: string; senderAddress: string; commonAddress: string | null }): Promise<{ messageId: string; kind: string; rfqKind: string }> {
  const rfq = (await tx.query(`SELECT reference, customer_email, requested_by_email, status FROM rfq WHERE id = $1`, [a.rfqId])).rows[0];
  const own = a.senderAddress.toLowerCase();
  const src = a.source;
  if (a.kind !== 'forward' && (await partnerOfSender(tx, src.from?.address ?? null))) throw new Error('a reply to a partner\'s mail is made by draftPartnerThreadReply');
  let rfqKind: 'customer_reply' | 'rfq_forward';
  let basis: 'customer' | 'requester' | 'manual';
  let to: string[] = [], cc: string[] = [];
  let subject: string;
  let inReplyTo: string | null = null, refs: string[] = [];
  if (a.kind === 'forward') {
    rfqKind = 'rfq_forward'; basis = 'manual'; subject = forwardSubject(src.subject);
  } else {
    const plan = replyRecipients(a.kind, { from: src.from, to: src.to, cc: src.cc }, { own, common: a.commonAddress, fromCommon: src.fromCommon, ccCommon: await ccCommonByDefault(a.userId, { tx }) });
    subject = replySubject(src.subject);
    inReplyTo = src.messageIdHeader;
    refs = [...src.references, ...(src.messageIdHeader && !src.references.includes(src.messageIdHeader) ? [src.messageIdHeader] : [])].slice(-20);
    to = plan.to; cc = plan.cc;
    rfqKind = 'customer_reply';
    const toLower = to.map((x) => x.toLowerCase());
    basis = rfq.customer_email && toLower.includes(String(rfq.customer_email).toLowerCase()) ? 'customer' : rfq.requested_by_email && toLower.includes(String(rfq.requested_by_email).toLowerCase()) ? 'requester' : 'manual';
  }
  const footerKind: FooterDraftKind = `rfq.${rfqKind}`;
  assertNoPlaceholder('a draft', [subject]);   // name shield (decision 28)
  const made = (await tx.query(
    `INSERT INTO rfq_message (tenant_id, rfq_id, kind, status, recipient_basis, to_addrs, cc_addrs, subject, body, language, in_reply_to, references_ids, mailbox_id, created_by)
     VALUES (app_current_tenant(), $1, $2, 'draft', $3, $4, $5, $6, $7, 'en', $8, $9, $10, $11) RETURNING id`,
    [a.rfqId, rfqKind, basis, to, cc, subject.slice(0, 300), '', inReplyTo, refs, a.senderMailboxId, a.actor])).rows[0];
  await stampFooter(tx, made.id, footerKind, a.userId);   // the sender's own footer is stored WITH the draft (migration 0043); the hash covers it
  await addTimeline(tx, { rfqId: a.rfqId, actor: a.actor, kind: 'draft.created', data: { kind: rfqKind, via: 'inbox', messageId: made.id } });
  await audit(tx, { actor: a.actor, action: 'message.drafted_from_inbox', entity: 'rfq_message', entityId: made.id, data: { kind: rfqKind, how: a.kind, mailbox: a.senderMailboxId } });
  return { messageId: made.id, kind: rfqKind, rfqKind };
}
