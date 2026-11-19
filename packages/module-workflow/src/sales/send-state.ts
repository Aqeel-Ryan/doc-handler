import { createHash } from 'node:crypto';
import type { Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { lockJob, WorkflowError, type Actor } from '../jobs.ts';
import { afterSent } from './customer.ts';
import { EMAIL_RE } from './text.ts';

/**
 * The state changes around sending a Sales message: claiming a draft for sending, and recording the outcome.
 *
 * ONLY THE SEND ROUTE (apps/api/src/modules/send/send.controller.ts) CALLS THESE. A draft becomes 'sending' only
 * when a person has pressed Send; nothing in the worker or in the automation calls claimJobMessage or
 * markJobMessageSent (apps/api/test/no-auto-send.unit.test.ts checks that no other file does).
 */

export interface JobMessageToSend {
  id: string; job_id: string; kind: 'rfq' | 'customer_quote' | 'booking_confirmation' | 'document_request' | 'arrival_notice' | 'delivery_request' | 'truck_request' | 'truck_booking' | 'invoice' | 'payment_reminder' | 'enquiry_clarification' | 'status_update' | 'amendment_request' | 'late_fee_notice' | 'quote_followup'; partner_id: string | null; partner_name: string | null;
  to_addrs: string[]; cc_addrs: string[]; subject: string; body: string;
}

/** What the person saw and approved. Any edit afterwards changes it, so the approval no longer applies. */
export const jobMessageHash = (m: { to_addrs: string[]; cc_addrs: string[]; subject: string; body: string }) =>
  createHash('sha256').update(JSON.stringify([m.to_addrs, m.cc_addrs, m.subject, m.body])).digest('hex');

/**
 * A person approved this draft: lock it for sending. Only the Sales department (or an Owner / Manager) may. The hash must
 * match what is stored now, so the person sends exactly what they read. Refuses a message with no usable recipient.
 */
export async function claimJobMessage(
  tx: Tx, actor: Actor, id: string, a: { contentHash: string; mailboxId: string; hourlyCap: number; sandbox: boolean; ownerAddress: string | null },
): Promise<JobMessageToSend & { delivered_to: string[]; delivered_subject: string; sandbox: boolean }> {
  const m = (await tx.query(
    `SELECT m.id, m.job_id, m.kind, m.status, m.partner_id, p.name AS partner_name, m.to_addrs, m.cc_addrs, m.subject, m.body
     FROM job_message m LEFT JOIN freight_partner p ON p.id = m.partner_id WHERE m.id = $1 FOR UPDATE OF m`, [id])).rows[0];
  if (!m) throw new WorkflowError('not_found', 'Not found.');
  await lockJob(tx, actor, m.job_id);
  if (!['draft', 'failed'].includes(m.status)) throw new WorkflowError('conflict', m.status === 'sent' ? 'This message has already been sent.' : 'This message is not ready to send.');
  if (jobMessageHash(m) !== a.contentHash) throw new WorkflowError('conflict', 'The message changed after you opened it. Read it again before sending.');
  const bad = (m.to_addrs as string[]).find((x) => !EMAIL_RE.test(x));
  if (!m.to_addrs.length || bad) throw new WorkflowError('invalid', bad ? `“${bad}” is not an email address.` : 'Add an address to send this to.');
  if (a.sandbox && !a.ownerAddress) throw new WorkflowError('conflict', 'Sandbox needs an Owner address to deliver to.');
  const lastHour = (await tx.query(
    `SELECT (SELECT count(*) FROM job_message WHERE mailbox_id = $1 AND status IN ('sent', 'sending') AND sent_at > now() - interval '1 hour')
          + (SELECT count(*) FROM outbound_message WHERE mailbox_id = $1 AND status IN ('sent', 'sending') AND sent_at > now() - interval '1 hour') AS n`, [a.mailboxId])).rows[0].n;
  if (Number(lastHour) >= a.hourlyCap) throw new WorkflowError('conflict', `This mailbox already sent ${a.hourlyCap} messages in the last hour. Try again later.`);
  const deliveredTo = a.sandbox ? [a.ownerAddress!] : (m.to_addrs as string[]);
  const deliveredSubject = a.sandbox ? `[SANDBOX] ${m.subject}` : m.subject;
  const claimed = await tx.query(
    `UPDATE job_message SET status = 'sending', approved_by = $2, mailbox_id = $3, sandbox = $4, delivered_to = $5, delivered_subject = $6, sent_at = now(), error = NULL
     WHERE id = $1 AND status IN ('draft', 'failed') RETURNING id`, [id, actor.label, a.mailboxId, a.sandbox, deliveredTo, deliveredSubject]);
  if (!claimed.rowCount) throw new WorkflowError('conflict', 'This message is already being sent.');
  return { ...m, delivered_to: deliveredTo, delivered_subject: deliveredSubject, sandbox: a.sandbox };
}

/** The mail server accepted it: record the ids that let a reply be matched, and what it means for the job. */
export async function markJobMessageSent(
  tx: Tx, actor: Actor, m: JobMessageToSend & { delivered_to: string[] }, sent: { providerMessageId: string; threadId?: string | null; rfcId: string; rfcIdHash: string; sandbox: boolean },
): Promise<void> {
  await tx.query(
    `UPDATE job_message SET status = 'sent', provider_message_id = $2, thread_id = $3, rfc_message_id = $4, rfc_message_id_hash = $5 WHERE id = $1`,
    [m.id, sent.providerMessageId, sent.threadId ?? null, sent.rfcId, sent.rfcIdHash]);
  await afterSent(tx, actor, m);
  await audit(tx, {
    actor: actor.label, action: 'message.sent', entity: 'job', entityId: m.job_id,
    data: { job_message_id: m.id, kind: m.kind, to: m.to_addrs, delivered_to: m.delivered_to, subject: m.subject, sandbox: sent.sandbox, provider_message_id: sent.providerMessageId },
  });
}

export async function markJobMessageFailed(tx: Tx, id: string, error: string): Promise<void> {
  await tx.query(`UPDATE job_message SET status = 'failed', error = $2 WHERE id = $1`, [id, error]);
}
