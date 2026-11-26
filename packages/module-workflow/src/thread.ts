import type { Tx } from '@marsa/db';

/**
 * The customer thread of a job: one record per job that says where the conversation with the customer lives, so that every later email on the job
 * (handover introduction, follow-up, status update, quotation) is a reply INSIDE it and never a new conversation.
 *
 * What is stored: the mailbox that holds the thread, the provider's thread / conversation id (valid only inside that mailbox), the latest Message-ID,
 * the References chain (what we sent and what the customer answered, root first), the subject, the CC list and everyone who has appeared on it.
 * `planThreadedSend` is the one place that decides how a message is threaded; the send route only carries the plan out. Nothing here sends anything.
 */

export interface JobThread {
  job_id: string; owner_mailbox_id: string | null; owner_user_id: string | null; provider: string | null; provider_thread_id: string | null;
  latest_message_id: string | null; latest_provider_message_id: string | null; refs: string[]; subject: string | null; cc_addrs: string[]; participants: string[];
}

/** Message-IDs kept in a chain: the root and the most recent ones (mail servers cap References, and the tail is what matters for threading). */
export const MAX_REFS = 20;
const uniq = <T>(xs: T[]) => [...new Set(xs.filter(Boolean))];
const lower = (xs: string[]) => uniq(xs.map((x) => x.trim().toLowerCase()).filter(Boolean));
export const stripRe = (s: string) => s.replace(/^(\s*(re|رد|fw|fwd)\s*:\s*)+/i, '').trim();

/** Root first, then the newest: the chain never grows without bound and never loses the message every reply descends from. */
export function clampRefs(refs: string[]): string[] {
  const all = uniq(refs);
  return all.length <= MAX_REFS ? all : [all[0]!, ...all.slice(-(MAX_REFS - 1))];
}

export async function getThread(tx: Tx, jobId: string): Promise<JobThread | null> {
  return ((await tx.query(`SELECT * FROM job_thread WHERE job_id = $1`, [jobId])).rows[0] as JobThread | undefined) ?? null;
}

/**
 * An email of ours went out (or one of the customer's came in) on this job: extend the thread, or start it when there is none yet. `holder` is the mailbox
 * the message is in; after a send that is the sender's, and from then on that mailbox holds the thread. The CC list is only SET when the thread starts;
 * a handover changes it on purpose with `setThreadCc`.
 */
/** What the send route records when the provider did not say what Message-ID the reply got: kept on the message, never put in the thread's chain. */
export const UNRESOLVED = '<unresolved-';

export async function recordThreadMessage(tx: Tx, jobId: string, m: {
  rfcId: string | null; subject: string | null; from: string | null; to: string[]; cc: string[];
  holder?: { mailboxId: string; userId: string | null; provider: string; providerThreadId: string | null; providerMessageId: string | null } | null;
  /** A person started a NEW thread on purpose: the old chain is replaced (the CC list stays). */
  restart?: boolean;
}): Promise<JobThread> {
  if (m.rfcId?.startsWith(UNRESOLVED)) m = { ...m, rfcId: null };
  const cur = await getThread(tx, jobId);
  const keepCc = cur?.cc_addrs ?? [];
  const people = lower([...(m.from ? [m.from] : []), ...m.to, ...m.cc]);
  if (!cur) {
    await tx.query(
      `INSERT INTO job_thread (tenant_id, job_id, owner_mailbox_id, owner_user_id, provider, provider_thread_id, latest_message_id, latest_provider_message_id, refs, subject, cc_addrs, participants)
       VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [jobId, m.holder?.mailboxId ?? null, m.holder?.userId ?? null, m.holder?.provider ?? null, m.holder?.providerThreadId ?? null, m.rfcId, m.holder?.providerMessageId ?? null,
        m.rfcId ? [m.rfcId] : [], m.subject ? stripRe(m.subject) : null, lower(m.cc), uniq([...people, ...keepCc])]);
  } else {
    const refs = clampRefs([...(m.restart ? [] : cur.refs), ...(m.rfcId ? [m.rfcId] : [])]);
    await tx.query(
      `UPDATE job_thread SET refs = $2, latest_message_id = COALESCE($3, latest_message_id), latest_provider_message_id = CASE WHEN $3::text IS NULL THEN latest_provider_message_id ELSE $4 END,
         participants = $5, subject = CASE WHEN $11::boolean THEN COALESCE($6, subject) ELSE COALESCE(subject, $6) END,
         owner_mailbox_id = COALESCE($7, owner_mailbox_id), owner_user_id = CASE WHEN $7::uuid IS NULL THEN owner_user_id ELSE $8 END,
         provider = COALESCE($9, provider), provider_thread_id = CASE WHEN $7::uuid IS NULL THEN provider_thread_id ELSE $10 END, updated_at = now()
       WHERE job_id = $1`,
      [jobId, refs, m.rfcId, m.holder?.providerMessageId ?? null, uniq([...cur.participants, ...people]), m.subject ? stripRe(m.subject) : null,
        m.holder?.mailboxId ?? null, m.holder?.userId ?? null, m.holder?.provider ?? null, m.holder?.providerThreadId ?? null, m.restart === true]);
  }
  return (await getThread(tx, jobId))!;
}

/** The CC list later emails on the job use (a handover sets it; the history of changes is in the audit log, written by the caller). */
export async function setThreadCc(tx: Tx, jobId: string, cc: string[]): Promise<void> {
  await tx.query(`UPDATE job_thread SET cc_addrs = $2, participants = (SELECT array_agg(DISTINCT x) FROM unnest(participants || $2::text[]) x), updated_at = now() WHERE job_id = $1`, [jobId, lower(cc)]);
}

/** What the sending mailbox can see of the thread (the route asks the provider; for IMAP it is the addresses that were on the thread). */
export interface Holding { holds: boolean; graphMessageId?: string | null; graphConversationId?: string | null; gmailThreadId?: string | null }

export type ThreadPlan =
  | { mode: 'new'; subject: null; inReplyTo: null; references: []; threadId: null; graphMessageId: null; note: string | null }
  | { mode: 'reply_all' | 'reply_headers'; subject: string; inReplyTo: string; references: string[]; threadId: string | null; graphMessageId: string | null; graphConversationId?: string | null; note: string | null }
  /** The thread is in another of the SAME person's mailboxes: send from there. */
  | { mode: 'use_mailbox'; mailboxId: string; note: string }
  /** Nothing is sent until a person decides (start a new thread on purpose, or ask the person whose mailbox holds it). */
  | { mode: 'blocked'; reason: string; code: 'thread_not_in_mailbox' | 'thread_owner_unavailable' };

/**
 * How one email is threaded. Pure.
 *  - no thread yet: the first email starts it (recorded afterwards);
 *  - the sending mailbox holds the thread: reply inside it (Outlook: native reply-all on the latest message; Gmail: threadId + headers; IMAP/SMTP: In-Reply-To + References + "Re:");
 *  - it does not (the job changed hands and the new owner was not on the thread): send from the mailbox that does, when that is the same person's; otherwise STOP and say so.
 *    A new thread is started only when a person asked for it on purpose (`startNew`), never silently.
 */
export function planThreadedSend(a: {
  thread: JobThread | null; sender: { id: string; provider: string; userId: string }; holding: Holding;
  holder: { mailboxId: string; userId: string | null; usable: boolean; address?: string } | null; startNew?: boolean;
}): ThreadPlan {
  const t = a.thread;
  if (!t || !t.latest_message_id) return { mode: 'new', subject: null, inReplyTo: null, references: [], threadId: null, graphMessageId: null, note: null };
  if (a.startNew) return { mode: 'new', subject: null, inReplyTo: null, references: [], threadId: null, graphMessageId: null, note: 'A new thread was started on purpose.' };
  if (a.holding.holds) {
    const native = a.sender.provider === 'microsoft' && !!a.holding.graphMessageId;
    return {
      mode: native ? 'reply_all' : 'reply_headers', subject: `Re: ${stripRe(t.subject ?? '')}`.trim(), inReplyTo: t.latest_message_id, references: clampRefs(t.refs.length ? t.refs : [t.latest_message_id]),
      threadId: a.sender.provider === 'google' ? a.holding.gmailThreadId ?? null : null, graphMessageId: native ? a.holding.graphMessageId! : null, graphConversationId: native ? a.holding.graphConversationId ?? null : null, note: null,
    };
  }
  // The thread's mailbox was never recorded (it began before mailboxes were tracked, or from an uploaded mail): nothing says the sender lacks it, so reply by headers, which still threads.
  if (!a.holder) {
    return { mode: 'reply_headers', subject: `Re: ${stripRe(t.subject ?? '')}`.trim(), inReplyTo: t.latest_message_id, references: clampRefs(t.refs.length ? t.refs : [t.latest_message_id]), threadId: null, graphMessageId: null, note: 'The mailbox that holds the conversation is not recorded, so this is a reply by headers.' };
  }
  if (a.holder.mailboxId !== a.sender.id && a.holder.usable && a.holder.userId === a.sender.userId) {
    return { mode: 'use_mailbox', mailboxId: a.holder.mailboxId, note: 'The conversation is in your other mailbox, so the message is sent from there to keep it in the same thread.' };
  }
  if (!a.holder.usable) {
    return { mode: 'blocked', code: 'thread_owner_unavailable', reason: `The conversation with the customer is in ${a.holder.address ?? 'another mailbox'}, which is not connected or has expired. Ask its owner to reconnect it, or start a new thread on purpose.` };
  }
  return { mode: 'blocked', code: 'thread_not_in_mailbox', reason: `Your mailbox does not hold the conversation with the customer${a.holder?.address ? ` (it is in ${a.holder.address})` : ''}. Ask to be added to the thread, ask its owner to send, or start a new thread on purpose.` };
}
