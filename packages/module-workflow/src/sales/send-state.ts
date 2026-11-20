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
export const jobMessageHash = (m: { to_addrs: string[]; cc_addrs: string[]; subject: string; body: string; channel?: string | null; to_whatsapp?: string | null }) =>
  createHash('sha256').update(JSON.stringify(m.channel === 'whatsapp' ? ['whatsapp', m.to_whatsapp ?? null, m.body] : [m.to_addrs, m.cc_addrs, m.subject, m.body])).digest('hex');

/**
 * A person approved this draft: lock it for sending. Only the Sales department (or an Owner / Manager) may. The hash must
 * match what is stored now, so the person sends exactly what they read. Refuses a message with no usable recipient.
 */
export async function claimJobMessage(
  tx: Tx, actor: Actor, id: string, a: { contentHash: string; mailboxId: string; hourlyCap: number; sandbox: boolean; ownerAddress: string | null },
): Promise<JobMessageToSend & { delivered_to: string[]; delivered_subject: string; sandbox: boolean }> {
  const m = (await tx.query(
    `SELECT m.id, m.job_id, m.kind, m.status, m.partner_id, p.name AS partner_name, m.to_addrs, m.cc_addrs, m.subject, m.body, m.channel, m.to_whatsapp
     FROM job_message m LEFT JOIN freight_partner p ON p.id = m.partner_id WHERE m.id = $1 FOR UPDATE OF m`, [id])).rows[0];
  if (!m) throw new WorkflowError('not_found', 'Not found.');
  await lockJob(tx, actor, m.job_id);
  if (m.channel === 'whatsapp') throw new WorkflowError('conflict', 'This is a WhatsApp message: it is sent through WhatsApp, not by email.');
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

/**
 * A person approved a WhatsApp draft to a customer: lock it for sending. The same rules as email where they apply (a person, the Sales department or an Owner/Manager, the hash of
 * what they read, one claim so a double click cannot send twice). WhatsApp has no Sandbox redirect, so it is refused while Sandbox is on. Returns what to send.
 */
export async function claimWhatsAppMessage(tx: Tx, actor: Actor, id: string, a: { contentHash: string; sandbox: boolean }): Promise<{ id: string; job_id: string; kind: string; to_whatsapp: string; body: string }> {
  const m = (await tx.query(`SELECT m.id, m.job_id, m.kind, m.status, m.body, m.channel, m.to_whatsapp, m.to_addrs, m.cc_addrs, m.subject FROM job_message m WHERE m.id = $1 FOR UPDATE OF m`, [id])).rows[0];
  if (!m) throw new WorkflowError('not_found', 'Not found.');
  await lockJob(tx, actor, m.job_id);
  if (m.channel !== 'whatsapp') throw new WorkflowError('conflict', 'This is an email message: send it by email.');
  if (!['draft', 'failed'].includes(m.status)) throw new WorkflowError('conflict', m.status === 'sent' ? 'This message has already been sent.' : 'This message is not ready to send.');
  if (jobMessageHash(m) !== a.contentHash) throw new WorkflowError('conflict', 'The message changed after you opened it. Read it again before sending.');
  if (!m.to_whatsapp || !/^\+[1-9][0-9]{6,14}$/.test(m.to_whatsapp)) throw new WorkflowError('invalid', 'This customer has no valid WhatsApp number on file (international format, like +97455512345).');
  if (a.sandbox) throw new WorkflowError('conflict', 'Sandbox is on. WhatsApp has no Sandbox redirect, so it cannot be tried with a real customer number. Turn Sandbox off in Settings when you are ready to send to customers.');
  const claimed = await tx.query(`UPDATE job_message SET status = 'sending', approved_by = $2, sent_at = now(), error = NULL WHERE id = $1 AND status IN ('draft', 'failed') RETURNING id`, [id, actor.label]);
  if (!claimed.rowCount) throw new WorkflowError('conflict', 'This message is already being sent.');
  return { id: m.id, job_id: m.job_id, kind: m.kind, to_whatsapp: m.to_whatsapp, body: m.body };
}

export async function markWhatsAppSent(tx: Tx, actor: Actor, m: { id: string; job_id: string; kind: string; to_whatsapp: string }, sent: { providerMessageId?: string; template: boolean }): Promise<void> {
  await tx.query(`UPDATE job_message SET status = 'sent', wa_provider_id = $2, wa_template = $3 WHERE id = $1`, [m.id, sent.providerMessageId ?? null, sent.template]);
  await audit(tx, { actor: actor.label, action: 'message.sent', entity: 'job', entityId: m.job_id, data: { job_message_id: m.id, kind: m.kind, channel: 'whatsapp', to: m.to_whatsapp, template: sent.template, provider_message_id: sent.providerMessageId ?? null } });
}
