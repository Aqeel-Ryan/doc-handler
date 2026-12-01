import type { Tx } from '@marsa/db';
import { decryptTokens, Gmail, googleConfig, microsoftConfig, Outlook, ReconnectNeeded, type Tokens } from '@marsa/mail';
import { getThread, planThreadedSend, type Holding, type JobThread, type ThreadPlan } from '@marsa/module-workflow';

/**
 * Which mailbox an email on a job is sent from, and how it is threaded (see packages/module-workflow/src/thread.ts). Read-only towards the mailbox: it only LOOKS for the
 * thread (Mail.Read, or Gmail read) and never sends. Imported only by send.controller.ts, like the other send helpers.
 */

export type SendMailbox = { id: string; user_id: string; provider: string; address: string; status: string; token_ciphertext: string | null; send_allowed: boolean; hourly_send_cap: number };
type SaveTokens = (t: Tokens) => Promise<void>;

/** Does this mailbox hold the conversation? Outlook and Gmail are asked (that also gives the id a native reply needs); IMAP is judged by the addresses that were on the thread. */
export async function holdingOf(mb: SendMailbox, thread: JobThread, saveTokens: SaveTokens): Promise<Holding> {
  const last = thread.latest_message_id;
  if (!last) return { holds: false };
  try {
    if (mb.provider === 'microsoft') {
      const cfg = microsoftConfig();
      if (!cfg || !mb.token_ciphertext) return { holds: false };
      const hit = await new Outlook(cfg, decryptTokens(mb.token_ciphertext), saveTokens).findByInternetId(last);
      // Not found by the provider but the thread was recorded in THIS mailbox: reply by headers (still threads), never block the person.
      return hit ? { holds: true, graphMessageId: hit.id, graphConversationId: hit.conversationId } : { holds: thread.owner_mailbox_id === mb.id };
    }
    if (mb.provider === 'google') {
      const cfg = googleConfig();
      if (!cfg || !mb.token_ciphertext) return { holds: false };
      const g = new Gmail(cfg, decryptTokens(mb.token_ciphertext), saveTokens);
      const id = await g.findByRfcId(last);
      return id ? { holds: true, gmailThreadId: await g.threadIdOf(id).catch(() => null) } : { holds: thread.owner_mailbox_id === mb.id };
    }
  } catch (e) {
    if (e instanceof ReconnectNeeded) return { holds: false };
    throw e;
  }
  // IMAP / SMTP: the mailbox that sent it, or one whose address was on the conversation (To / CC), has it in its own folders.
  return { holds: thread.owner_mailbox_id === mb.id || thread.participants.includes(mb.address.toLowerCase()) };
}

export async function usableMailbox(tx: Tx, mailboxId: string | null): Promise<{ mailboxId: string; userId: string | null; usable: boolean; address: string } | null> {
  if (!mailboxId) return null;
  const r = (await tx.query(`SELECT id, user_id, address, status, send_allowed, send_paused FROM mailbox WHERE id = $1`, [mailboxId])).rows[0];
  return r ? { mailboxId: r.id, userId: r.user_id, usable: r.status === 'connected' && r.send_allowed && !r.send_paused, address: r.address } : null;
}

/**
 * Decides how a message to the customer is threaded. `mb` is the mailbox the person chose. When the thread is in another of the same person's mailboxes the
 * plan names that one instead. Never starts a new thread unless `startNew` (a person said so).
 */
export async function planCustomerSend(tx: Tx, a: { jobId: string; userId: string; mb: SendMailbox; startNew: boolean; saveTokens: SaveTokens; loadMailbox: (mailboxId: string) => Promise<SendMailbox | undefined> }): Promise<{ plan: ThreadPlan; thread: JobThread | null; mb: SendMailbox }> {
  const thread = await getThread(tx, a.jobId);
  const sender = (m: SendMailbox) => ({ id: m.id, provider: m.provider, userId: a.userId });
  if (!thread?.latest_message_id) return { plan: planThreadedSend({ thread: null, sender: sender(a.mb), holding: { holds: false }, holder: null }), thread, mb: a.mb };
  const holder = await usableMailbox(tx, thread.owner_mailbox_id);
  const plan = planThreadedSend({ thread, sender: sender(a.mb), holding: await holdingOf(a.mb, thread, a.saveTokens), holder, startNew: a.startNew });
  if (plan.mode !== 'use_mailbox') return { plan, thread, mb: a.mb };
  const other = await a.loadMailbox(plan.mailboxId);
  if (!other || other.status !== 'connected') return { plan: { mode: 'blocked', code: 'thread_owner_unavailable', reason: 'The mailbox that holds the conversation is not connected.' }, thread, mb: a.mb };
  const again = planThreadedSend({ thread, sender: sender(other), holding: await holdingOf(other, thread, a.saveTokens), holder, startNew: false });
  return again.mode === 'use_mailbox' || again.mode === 'blocked'
    ? { plan: { mode: 'blocked', code: 'thread_not_in_mailbox', reason: 'The conversation could not be found in either of your mailboxes.' }, thread, mb: a.mb }
    : { plan: { ...again, note: plan.note }, thread, mb: other };
}
