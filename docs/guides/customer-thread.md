---
type: guide
status: current
summary: "The customer thread of a job: every email on a job is a reply inside one conversation, even from another person's mailbox; how each provider does it and when a send is stopped."
known-issues:
  - "A department's shared mailbox is not offered in the handover CC picker: no setting for one exists yet."
  - "Only emails to the CUSTOMER use it. Partner messages (rate requests, bookings) and finding-based messages to carriers keep their own per-mailbox chains."
  - "Outlook's native reply-all, with new CC recipients added through the message override, is proven against the fake Graph only; it has not been tried on a real Microsoft 365 mailbox (see END-CHECKLIST F15)."
tags: [marsa/workflow, marsa/mail]
---
# The customer thread

One record per job (`job_thread`, migration 0107): the mailbox that holds the conversation, the provider's thread id (valid only inside that mailbox), the latest Message-ID, the References chain (ours and the customer's, root first, at most 20), the subject, the CC list and everyone who has been on it. Code: `packages/module-workflow/src/thread.ts` (the decision, pure) and `apps/api/src/modules/send/thread-send.ts` (asks the provider whether a mailbox holds it; read-only).

How a message to the customer is sent (`POST /job-messages/:id/send`):

| Situation | What happens |
|---|---|
| No thread yet | The first email starts it and is recorded (`thread_mode = new`). A customer's own enquiry also starts it, in the mailbox that received it. |
| Sending mailbox holds the thread | Outlook: Outlook's own reply-all on the latest message (`/replyAll`, needs only Mail.Send; recipients and CC are set by the message override). Gmail: `threadId` looked up in THAT mailbox, plus In-Reply-To / References. IMAP/SMTP: In-Reply-To + References + `Re:` subject. |
| Job changed owner | The new owner's mailbox is asked whether it holds the latest message (they hold it if they were on the thread). If so the reply goes from it, with the stored chain. |
| It does not | Same person's other mailbox that holds it: used. Otherwise the send is **stopped** with the reason; nothing is claimed. MARSA never sends from a colleague's mailbox. |
| A person chose "start a new thread" (`start_new_thread: true`) | A new thread, and the record is replaced (the CC list stays). Never done silently. |

Every message records how it was threaded (`job_message.thread_mode`, `thread_note`) and the audit entry `message.sent` carries it.

## Handing a job over with an introduction to the customer

The hand-over dialog (`POST /jobs/:id/handoff` with `introduction: true`) copies chosen people on the customer thread and drafts a short introduction as a reply on it, in the customer's language (a `handover_intro` job message; migration 0108). The Owner's internal note is on the job's history only, never in the email. Code: `packages/module-workflow/src/handover.ts`.

- **Who can be copied:** active people of the next department who may see the job; the person the job is handed to by name is pre-ticked. People already copied, and the person handing over, stay copied unless removed.
- **Pre-checks (`handover-check`, and again on confirm):** deactivated, no email, not in that department, cannot see the job, mailbox not connected or expired (for each person picked), the sending mailbox not connected, expired, not allowed to send or paused, no customer email, a sanctions block, and **no customer thread** (the person must choose "Start a new thread"; it is never done silently). Each is shown in plain words with the fix, and nothing changes until the list is empty.
- **The email** goes through the normal Send route and the ApprovalGate. The person who handed over may send and retry it although the job has moved on. The handover is `pending_email` until it has gone; if it fails (send error, expired sign-in, not approved) it becomes `email_failed` with the reason, a task is made for the person who handed over, and **Retry** (`POST /job-handovers/:id/retry`) checks the sending mailbox again and re-sends the same message. It is `complete` only when the email went.
- **Stored CC list:** the thread's CC list is updated at the handover, and any later email to the customer that has no CC of its own starts with it (database trigger on `job_message`).
- **Audit:** `job.handover_email_drafted` (CC before and after), `job.handover_email_failed`, `job.handover_email_retry`, `job.handover_email_sent`.
- Callers that do not send `introduction` keep the earlier behaviour (department change only). The web dialog sends it whenever the job has a customer email; unticking it hands over without an email (recorded as `no_email`).

Not built: a **department shared mailbox** in the CC picker. Nothing in MARSA configures one yet (only the company flag `shared_mailboxes_enabled` exists), so there is nothing to list.

