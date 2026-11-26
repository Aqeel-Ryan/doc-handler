---
type: guide
status: current
summary: "The customer thread of a job: every email on a job is a reply inside one conversation, even from another person's mailbox; how each provider does it and when a send is stopped."
known-issues:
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
