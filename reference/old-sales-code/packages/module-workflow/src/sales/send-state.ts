import { pendingRecharges } from '../charges.ts';
import { emptyFieldLabel } from '../email-templates/render.ts';
import { createHash } from 'node:crypto';
import type { Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { lockJob, WorkflowError, type Actor } from '../jobs.ts';
import { afterSent } from './customer.ts';
import { EMAIL_RE } from './text.ts';
import { getThread, recordThreadMessage } from '../thread.ts';
import { handoverEmailFailed, handoverEmailSent } from '../handover.ts';
import { onCustomerMessageSent, onDocMessageSent } from '../followups/engine.ts';

/**
 * The state changes around sending a Sales message: claiming a draft for sending, and recording the outcome.
 *
 * ONLY THE SEND ROUTE (apps/api/src/modules/send/send.controller.ts) CALLS THESE. A draft becomes 'sending' only
 * when a person has pressed Send; nothing in the worker or in the automation calls claimJobMessage or
 * markJobMessageSent (apps/api/test/no-auto-send.unit.test.ts checks that no other file does).
 */

export interface JobMessageToSend {
  id: string; job_id: string; kind: 'rfq' | 'doc_followup' | 'handover_intro' | 'customer_quote' | 'booking_confirmation' | 'document_request' | 'arrival_notice' | 'delivery_request' | 'truck_request' | 'truck_booking' | 'invoice' | 'payment_reminder' | 'enquiry_clarification' | 'status_update' | 'amendment_request' | 'late_fee_notice' | 'quote_followup'; partner_id: string | null; partner_name: string | null;
  to_addrs: string[]; cc_addrs: string[]; subject: string; body: string;
  /** The language the draft was written in ('en', 'ar', 'both'); an Arabic or two-language email goes out as text and HTML. */
  language?: 'en' | 'ar' | 'both' | null;
}

/** What the person saw and approved. Any edit afterwards changes it, so the approval no longer applies. */
export const jobMessageHash = (m: { to_addrs: string[]; cc_addrs: string[]; subject: string; body: string; channel?: string | null; to_whatsapp?: string | null }) =>
  createHash('sha256').update(JSON.stringify(m.channel === 'whatsapp' ? ['whatsapp', m.to_whatsapp ?? null, m.body] : [m.to_addrs, m.cc_addrs, m.subject, m.body])).digest('hex');

/** The conversation a message to the CUSTOMER continues: what we already sent them on this job (from this mailbox) and their replies, oldest first. Empty when there is none. */
export interface CustomerThread { references: string[]; threadId: string | null; subject: string | null }

export async function customerThread(tx: Tx, jobId: string, mailboxId: string, excludeId: string): Promise<CustomerThread> {
  // The job's own thread record first: it follows the conversation across mailboxes (a job that changed owner still replies inside it).
  const rec = await getThread(tx, jobId);
  if (rec?.latest_message_id) return { references: rec.refs, threadId: rec.owner_mailbox_id === mailboxId ? rec.provider_thread_id : null, subject: rec.subject };
  // Jobs from before the record existed: rebuild it from what was sent on the job, from ANY mailbox (the mailbox is no longer part of the question).
  const sent = (await tx.query(
    `SELECT id, subject, thread_id, mailbox_id, rfc_message_id, reply_message_id_hash, sent_at FROM job_message
      WHERE job_id = $1 AND id <> $2 AND status = 'sent' AND partner_id IS NULL AND coalesce(channel, 'email') = 'email' AND rfc_message_id IS NOT NULL
      ORDER BY sent_at`, [jobId, excludeId])).rows;
  if (!sent.length) return { references: [], threadId: null, subject: null };
  const replies = (await tx.query(
    `SELECT message_id, created_at FROM mail_message WHERE message_id IS NOT NULL AND message_id_hash = ANY($1)`, [sent.map((r) => r.reply_message_id_hash).filter(Boolean)])).rows;
  const chain = [...sent.map((r) => ({ id: r.rfc_message_id as string, at: new Date(r.sent_at).getTime() })), ...replies.map((r) => ({ id: r.message_id as string, at: new Date(r.created_at).getTime() }))].sort((a, b) => a.at - b.at);
  return {
    references: [...new Set(chain.map((c) => c.id))].slice(-20),
    threadId: [...sent].reverse().find((r) => r.thread_id && r.mailbox_id === mailboxId)?.thread_id ?? null,
    subject: String(sent[0].subject).replace(/^(\s*re:\s*)+/i, ''),
  };
}

/**
 * A person approved this draft: lock it for sending. Only the Sales department (or an Owner / Manager) may. The hash must
 * match what is stored now, so the person sends exactly what they read. Refuses a message with no usable recipient.
 */
export async function claimJobMessage(
  tx: Tx, actor: Actor, id: string, a: { contentHash: string; mailboxId: string; hourlyCap: number },
): Promise<JobMessageToSend & { delivered_to: string[]; delivered_subject: string; thread: CustomerThread }> {
  const m = (await tx.query(
    `SELECT m.id, m.job_id, m.kind, m.status, m.partner_id, p.name AS partner_name, m.to_addrs, m.cc_addrs, m.subject, m.body, m.channel, m.to_whatsapp, m.spec, m.language
     FROM job_message m LEFT JOIN freight_partner p ON p.id = m.partner_id WHERE m.id = $1 FOR UPDATE OF m`, [id])).rows[0];
  if (!m) throw new WorkflowError('not_found', 'Not found.');
  // The introduction of a handover may also be sent (and retried) by the person who handed the job over, although the job is no longer in their department.
  try { await lockJob(tx, actor, m.job_id); } catch (e) {
    const mine = m.kind === 'handover_intro' && actor.userId && (await tx.query(`SELECT 1 FROM job_handover WHERE message_id = $1 AND handed_by_user_id = $2`, [id, actor.userId])).rows[0];
    if (!mine) throw e;
    await tx.query(`SELECT id FROM job WHERE id = $1 FOR UPDATE`, [m.job_id]);
  }
  if (m.channel === 'whatsapp') throw new WorkflowError('conflict', 'This is a WhatsApp message: it is sent through WhatsApp, not by email.');
  if (m.kind === 'invoice' && (await pendingRecharges(tx, m.job_id))) throw new WorkflowError('conflict', 'A diversion surcharge is waiting for approval. Approve recharging it to the customer, or decline it, before the invoice goes.');
  if (!['draft', 'failed'].includes(m.status)) throw new WorkflowError('conflict', m.status === 'sent' ? 'This message has already been sent.' : 'This message is not ready to send.');
  if (jobMessageHash(m) !== a.contentHash) throw new WorkflowError('conflict', 'The message changed after you opened it. Read it again before sending.');
  // A template that used a required field with no value (for example a job with no number) made the draft, but it is not sent half blank: the person fills the text in (editing the draft clears this) or fixes the job.
  const blocked = (m.spec as { blocked_fields?: string[] } | null)?.blocked_fields;
  if (blocked?.length) { const names = blocked.map((f) => `“${emptyFieldLabel(f)}”`).join(', '); throw new WorkflowError('invalid', `This email cannot be sent yet: a field its template needs is empty (${names}). Fill it in on the draft, or correct the job, then send.`); }
  const bad = (m.to_addrs as string[]).find((x) => !EMAIL_RE.test(x));
  if (!m.to_addrs.length || bad) throw new WorkflowError('invalid', bad ? `“${bad}” is not an email address.` : 'Add an address to send this to.');
  const lastHour = (await tx.query(
    `SELECT (SELECT count(*) FROM job_message WHERE mailbox_id = $1 AND status IN ('sent', 'sending') AND sent_at > now() - interval '1 hour')
          + (SELECT count(*) FROM outbound_message WHERE mailbox_id = $1 AND status IN ('sent', 'sending') AND sent_at > now() - interval '1 hour') AS n`, [a.mailboxId])).rows[0].n;
  if (Number(lastHour) >= a.hourlyCap) throw new WorkflowError('conflict', `This mailbox already sent ${a.hourlyCap} messages in the last hour. Try again later.`);
  const deliveredTo = m.to_addrs as string[];
  // A message to the customer continues the conversation the first one started: same thread, "Re:" the subject that thread already has.
  const thread = m.partner_id ? { references: [], threadId: null, subject: null } : await customerThread(tx, m.job_id, a.mailboxId, id);
  const deliveredSubject = thread.subject && !/^\s*re:/i.test(m.subject) ? `Re: ${thread.subject}` : m.subject as string;
  const claimed = await tx.query(
    `UPDATE job_message SET status = 'sending', approved_by = $2, mailbox_id = $3, sandbox = false, delivered_to = $4, delivered_subject = $5, sent_at = now(), error = NULL
     WHERE id = $1 AND status IN ('draft', 'failed') RETURNING id`, [id, actor.label, a.mailboxId, deliveredTo, deliveredSubject]);
  if (!claimed.rowCount) throw new WorkflowError('conflict', 'This message is already being sent.');
  return { ...m, delivered_to: deliveredTo, delivered_subject: deliveredSubject, thread };
}

/**
 * The sender's own signature goes on EVERY email they send, written from a template or not. It is put on the draft when the draft is made (the trigger job_message_sign_draft, migration 0137, and
 * signDraft below when the Template dropdown writes a draft again), so the person who approves reads the text that will go. A draft is approved as the person read it, so Send never changes it unnoticed:
 * it asks the person to read it again only when the signature on the draft is not the sender's signature as it is NOW (they changed it in Settings since, or somebody other than the person it was
 * written for is sending), and then it swaps the one it added for theirs. A template that already decided the signature (the person's own, a locked company one, the template's own block) is left as it is.
 * Returns true when it changed the draft.
 */
export async function signForSend(tx: Tx, actor: Actor, id: string, contentHash: string): Promise<boolean> {
  if (!actor.userId) return false;
  const m = (await tx.query(`SELECT m.id, m.job_id, m.status, m.channel, m.to_addrs, m.cc_addrs, m.subject, m.body, m.to_whatsapp, m.spec FROM job_message m WHERE m.id = $1 FOR UPDATE OF m`, [id])).rows[0];
  if (!m || m.channel === 'whatsapp' || !['draft', 'failed'].includes(m.status) || jobMessageHash(m) !== contentHash) return false;   // the claim says what is wrong with it
  try { await lockJob(tx, actor, m.job_id); } catch { return false; }
  const spec = (m.spec ?? {}) as { template?: Array<{ signature?: string }>; signed?: { user_id: string; text: string } };
  if ((spec.template ?? []).some((u) => u.signature === 'user' || u.signature === 'company' || u.signature === 'template')) return false;   // a template already decided it
  const sig = ((await tx.query(`SELECT signature FROM user_email_signature WHERE user_id = $1`, [actor.userId])).rows[0]?.signature as string | undefined)?.trim() || null;
  const body = String(m.body).trimEnd();
  const added = spec.signed?.text && body.endsWith(spec.signed.text) ? spec.signed.text : null;   // what the draft got when it was made
  if (sig ? body.endsWith(sig) : !added) return false;
  const base = added ? body.slice(0, body.length - added.length).trimEnd() : body;
  const { signed: _old, ...rest } = spec;
  await tx.query(`UPDATE job_message SET body = $2, spec = $3 WHERE id = $1`,
    [id, sig ? `${base}\n\n${sig}` : base, JSON.stringify(sig ? { ...rest, signed: { user_id: actor.userId, text: sig } } : rest)]);
  await audit(tx, { actor: actor.label, action: 'email_template.signature_added', entity: 'job_message', entityId: id, data: { replaced: !!added } });
  return true;
}

/**
 * The same rule as the trigger that signs a new draft, for a draft written again (the Template dropdown): the signature of the person who asked (or the job's assignee when nobody did),
 * unless the template that wrote it decided the signature or the text already ends with it. Whatever signature the earlier text carried is gone with that text.
 */
export async function signDraft(tx: Tx, id: string, userId: string | null): Promise<void> {
  const m = (await tx.query(`SELECT m.body, m.spec, j.assignee_user_id FROM job_message m JOIN job j ON j.id = m.job_id WHERE m.id = $1 AND m.status = 'draft' AND m.channel = 'email' FOR UPDATE OF m`, [id])).rows[0];
  if (!m) return;
  const spec = (m.spec ?? {}) as { template?: Array<{ signature?: string }> };
  if ((spec.template ?? []).some((u) => u.signature === 'user' || u.signature === 'company' || u.signature === 'template')) return;
  const uid = userId ?? (m.assignee_user_id as string | null);
  if (!uid) return;
  const sig = ((await tx.query(`SELECT signature FROM user_email_signature WHERE user_id = $1`, [uid])).rows[0]?.signature as string | undefined)?.trim();
  if (!sig || String(m.body).trimEnd().endsWith(sig)) return;
  await tx.query(`UPDATE job_message SET body = $2, spec = coalesce(spec, '{}'::jsonb) || $3::jsonb WHERE id = $1`, [id, `${String(m.body).trimEnd()}\n\n${sig}`, JSON.stringify({ signed: { user_id: uid, text: sig } })]);
}

/** The mail server accepted it: record the ids that let a reply be matched, and what it means for the job. */
export interface ThreadRecord {
  mode: 'reply_all' | 'reply_headers' | 'new'; note?: string | null; subject: string; from: string; restart?: boolean;
  holder: { mailboxId: string; userId: string | null; provider: string };
}

export async function markJobMessageSent(
  tx: Tx, actor: Actor, m: JobMessageToSend & { delivered_to: string[] }, sent: { providerMessageId: string; threadId?: string | null; rfcId: string; rfcIdHash: string; thread?: ThreadRecord },
): Promise<void> {
  await tx.query(
    `UPDATE job_message SET status = 'sent', provider_message_id = $2, thread_id = $3, rfc_message_id = $4, rfc_message_id_hash = $5, thread_mode = $6, thread_note = $7 WHERE id = $1`,
    [m.id, sent.providerMessageId, sent.threadId ?? null, sent.rfcId, sent.rfcIdHash, sent.thread?.mode ?? null, sent.thread?.note ?? null]);
  // A message to the CUSTOMER starts the job's thread (when there is none yet) or extends it, and the sending mailbox now holds it.
  if (sent.thread && !m.partner_id) {
    await recordThreadMessage(tx, m.job_id, {
      rfcId: sent.rfcId, subject: sent.thread.subject, from: sent.thread.from, to: m.delivered_to, cc: m.cc_addrs, restart: sent.thread.mode === 'new' && sent.thread.restart === true,
      holder: { mailboxId: sent.thread.holder.mailboxId, userId: sent.thread.holder.userId, provider: sent.thread.holder.provider, providerThreadId: sent.threadId ?? null, providerMessageId: sent.providerMessageId },
    });
  }
  await afterSent(tx, actor, m);
  if (m.kind === 'handover_intro') await handoverEmailSent(tx, actor, m.id, m.cc_addrs);
  if (!m.partner_id) await onCustomerMessageSent(tx, m.job_id);
  if (m.kind === 'document_request' || m.kind === 'doc_followup') await onDocMessageSent(tx, m.id);
  await audit(tx, {
    actor: actor.label, action: 'message.sent', entity: 'job', entityId: m.job_id,
    data: { job_message_id: m.id, kind: m.kind, to: m.to_addrs, delivered_to: m.delivered_to, cc: m.cc_addrs, subject: m.subject, provider_message_id: sent.providerMessageId, thread_mode: sent.thread?.mode ?? null, thread_note: sent.thread?.note ?? null },
  });
}

export async function markJobMessageFailed(tx: Tx, id: string, error: string): Promise<void> {
  await tx.query(`UPDATE job_message SET status = 'failed', error = $2 WHERE id = $1`, [id, error]);
  const kind = (await tx.query(`SELECT kind FROM job_message WHERE id = $1`, [id])).rows[0]?.kind;
  if (kind === 'handover_intro') await handoverEmailFailed(tx, { label: 'service:send', userId: null, role: 'staff', functions: [] }, id, error);
}

/**
 * A person approved a WhatsApp draft to a customer: lock it for sending. The same rules as email where they apply (a person, the Sales department or an Owner/Manager, the hash of
 * what they read, one claim so a double click cannot send twice). Returns what to send.
 */
export async function claimWhatsAppMessage(tx: Tx, actor: Actor, id: string, a: { contentHash: string }): Promise<{ id: string; job_id: string; kind: string; to_whatsapp: string; body: string }> {
  const m = (await tx.query(`SELECT m.id, m.job_id, m.kind, m.status, m.body, m.channel, m.to_whatsapp, m.to_addrs, m.cc_addrs, m.subject FROM job_message m WHERE m.id = $1 FOR UPDATE OF m`, [id])).rows[0];
  if (!m) throw new WorkflowError('not_found', 'Not found.');
  await lockJob(tx, actor, m.job_id);
  if (m.channel !== 'whatsapp') throw new WorkflowError('conflict', 'This is an email message: send it by email.');
  if (!['draft', 'failed'].includes(m.status)) throw new WorkflowError('conflict', m.status === 'sent' ? 'This message has already been sent.' : 'This message is not ready to send.');
  if (jobMessageHash(m) !== a.contentHash) throw new WorkflowError('conflict', 'The message changed after you opened it. Read it again before sending.');
  if (!m.to_whatsapp || !/^\+[1-9][0-9]{6,14}$/.test(m.to_whatsapp)) throw new WorkflowError('invalid', 'This customer has no valid WhatsApp number on file (international format, like +97455512345).');
  const claimed = await tx.query(`UPDATE job_message SET status = 'sending', approved_by = $2, sent_at = now(), error = NULL WHERE id = $1 AND status IN ('draft', 'failed') RETURNING id`, [id, actor.label]);
  if (!claimed.rowCount) throw new WorkflowError('conflict', 'This message is already being sent.');
  return { id: m.id, job_id: m.job_id, kind: m.kind, to_whatsapp: m.to_whatsapp, body: m.body };
}

export async function markWhatsAppSent(tx: Tx, actor: Actor, m: { id: string; job_id: string; kind: string; to_whatsapp: string }, sent: { providerMessageId?: string; template: boolean }): Promise<void> {
  await tx.query(`UPDATE job_message SET status = 'sent', sent_at = COALESCE(sent_at, now()), wa_provider_id = $2, wa_template = $3 WHERE id = $1`, [m.id, sent.providerMessageId ?? null, sent.template]);
  await audit(tx, { actor: actor.label, action: 'message.sent', entity: 'job', entityId: m.job_id, data: { job_message_id: m.id, kind: m.kind, channel: 'whatsapp', to: m.to_whatsapp, template: sent.template, provider_message_id: sent.providerMessageId ?? null } });
}
