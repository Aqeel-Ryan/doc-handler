import type { Tx } from '@spot/db';
import { addTimeline, audit, assertNoPlaceholder } from '@spot/kernel';
import { stampFooter, ccCommonByDefault, replyRecipients, replySubject } from '@spot/mail';
import { assertNoCustomer } from './customer-guard.ts';

/**
 * Step 3c: a reply to a freight PARTNER's mail, made from the inbox, is a partner_followup draft on the RFQ (it goes through the one Send route, never the plain path). The guards of every partner
 * writer apply: the subject and the addresses are checked for the customer's name, address and reference BEFORE anything is written (assertNoCustomer), and the Send route checks again.
 * The body is empty (the person writes it, under Partner prices); NO text of the partner's mail is copied. To = the partner's address from the mail; the common mailbox is never put in Cc of a partner message.
 */
export async function draftPartnerThreadReply(tx: Tx, a: {
  rfqId: string; userId: string; actor: string; partnerId: string; senderMailboxId: string; senderAddress: string;
  source: { from: { name: string | null; address: string } | null; to: Array<{ name: string | null; address: string }>; cc: Array<{ name: string | null; address: string }>; subject: string; messageIdHeader: string | null; references: string[] };
  kind: 'reply' | 'replyAll';
}): Promise<{ messageId: string }> {
  const plan = replyRecipients(a.kind, { from: a.source.from, to: a.source.to, cc: a.source.cc }, { own: a.senderAddress, common: null, fromCommon: false, ccCommon: await ccCommonByDefault(a.userId, { tx }) });
  const subject = replySubject(a.source.subject).slice(0, 300);
  await assertNoCustomer(tx, a.rfqId, [subject], [...plan.to, ...plan.cc]);
  const refs = [...a.source.references, ...(a.source.messageIdHeader && !a.source.references.includes(a.source.messageIdHeader) ? [a.source.messageIdHeader] : [])].slice(-20);
  assertNoPlaceholder('a draft', [subject]);   // name shield (decision 28)
  const id = (await tx.query(
    `INSERT INTO rfq_message (tenant_id, rfq_id, kind, status, recipient_basis, to_addrs, cc_addrs, subject, body, language, in_reply_to, references_ids, mailbox_id, partner_id, created_by)
     VALUES (app_current_tenant(), $1, 'partner_followup', 'draft', 'partner', $2, $3, $4, $5, 'en', $6, $7, $8, $9, $10) RETURNING id`,
    [a.rfqId, plan.to, plan.cc, subject, '', a.source.messageIdHeader, refs, a.senderMailboxId, a.partnerId, a.actor])).rows[0].id as string;
  await stampFooter(tx, id, 'rfq.partner_followup', a.userId);   // the user's own footer (their details and the company's), stored beside the empty body
  await addTimeline(tx, { rfqId: a.rfqId, actor: a.actor, kind: 'draft.created', data: { kind: 'partner_followup', via: 'inbox', partner_id: a.partnerId } });
  await audit(tx, { actor: a.actor, action: 'message.drafted_from_inbox', entity: 'rfq_message', entityId: id, data: { kind: 'partner_followup', how: a.kind, mailbox: a.senderMailboxId } });
  return { messageId: id };
}
