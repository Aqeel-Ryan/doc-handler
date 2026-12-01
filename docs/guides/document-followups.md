---
type: guide
status: current
summary: "The job's document checklist and the follow-up rules: working days, promises, cut-offs, escalation, and how a customer's answer (English or Arabic) is read."
known-issues:
  - "One PDF holding several documents ticks several items only when a person (or later a classifier) says so with \"this file also holds…\" (document_also). The reading pipeline gives one file one type today."
  - "The model that reads an answer the rules cannot decide is tested with a stub; no recording with the usage log has been made against the real model yet."
  - "'The customer is on hold' has no meaning in MARSA today (there is no customer hold), so only a cancelled / closed / paused job, or a person's pause, stops chasing."
  - "Staff mail written by hand is seen only if the mailbox sync delivers the Sent folder (Outlook, IMAP) to the inbound path; Gmail's own copies are recognised by their Message-ID."
tags: [marsa/workflow, marsa/documents]
---
# Document checklist and follow-ups

Code: `packages/module-workflow/src/followups/` (`calendar.ts` working days, `reply.ts` reading answers, `checklist.ts` items and settings, `engine.ts` the pass and the events, `inbound.ts` mail on the customer thread). Migration 0109. Worker pass: every minute, with the other passes.

**The checklist.** Each job in Documentation or later starts from the company's template for its mode / direction / service (Owner-editable, `settings/followups`); with no template, from the types of the enabled expected-document rules ([[docs/guides/expected-documents]]); with neither it starts empty. Nothing is invented. A person can add or remove documents on the job. Item states: not requested, requested, promised, received, received with a problem, not needed. "Request these documents" drafts one message listing what has not been asked for (a person sends it). A job with a checklist is chased by this engine; the older calendar-day reminder (`chaseTick` / `chaseIfDue`) steps aside for it.

**Receiving.** Documents on the job's file tick items, from any channel (email, WhatsApp, upload). A file that failed reading or has a problem is *received with a problem*: it does not count as received and is still chased, saying so. A file matching no item is attached and noted (and a task tells the operator); one that cannot be classified becomes a task, never a guess.

**The rules (company settings, Owner).** First reminder 2 working days after the request, then every 2, at most 3, then a task for the job's owner and every active Owner and Manager, and chasing stops until a person resumes. Weekend: days of the week (default Friday + Saturday); public holidays: a list the Owner enters (starts empty); business hours default 09:00–17:00 in the **customer's** time zone (the customer's More details; empty = the company's). A reminder is due only on a working day inside those hours.

**Cut-offs.** A cut-off on the job (SI, VGM, gate-in / CY, CFS, documents) inside the next interval brings the reminder forward; at the cut-off a task is raised and chasing holds until a person decides. Nothing is chased past it.

**The reminder** is a draft reply in the customer thread (same path and ApprovalGate as every message), listing only the documents still missing plus the job, booking and B/L references, with the thread's CC list. It waits in Tasks under "Needs permission to send". A reminder a person writes by hand on the thread, once seen, counts as one and resets the clock.

**Reading the customer's answer** (rules first, English and Arabic; a model only when the rules cannot decide, returning a label and the exact words, with the usage log on):

| The customer says | What happens |
|---|---|
| A date ("in 2 days", "by Sunday", "tomorrow", "بعد يومين", "29 Nov") | The date is worked out from when the mail arrived, in the customer's zone, stored with the quoted words, for the documents named (all outstanding if none). No reminder until the next working morning after it. A date after a cut-off raises a task now. |
| "Soon", "next week" | A task to confirm a date (a date is suggested); reminders pause 2 working days. |
| "Already sent" | The job's file and mails are searched: found, it is linked and marked received; not found, a task and a pause. |
| "Don't have it", "not applicable", "the supplier will send it", "contact X" | A task: mark not needed, change the contact, or keep waiting. Paused until a person decides. |
| A question | A task; reminders hold until someone replies. |
| An out-of-office reply | Not a reply. With a return date, reminders wait until then (a task if that is after a cut-off). |

A person can always change a promised date, mark received or not needed, pause (with an optional resume date), resume, or "Chase now". Each is audit-logged (`checklist.*`, `followup.*`).
