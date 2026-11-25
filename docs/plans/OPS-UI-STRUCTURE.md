---
type: plan
status: current
summary: "Step 0 of the Operations and Documentation UI round: what Alerts really do, how jobs, shipment files and bookings relate, and the recommendation (decision is the owner's; nothing merged or renamed)."
known-issues:
  - "Written before the changes of the round; the 'Alerts' findings describe the product as it was on 25 Nov 2026 (the round folds Alerts into Tasks)."
  - "Every claim is tagged [verified] (read in the code, line given) or [unverified] (inferred or not run)."
aliases: ["Ops UI structure"]
tags: [marsa/workflow, marsa/ui]
---
# Operations and Documentation: UI and structure (Step 0)

Nothing in this note was changed in the product to write it.

## A. Alerts

**What an alert is.** One row in `user_alert` for one person: kind, optional shipment and job, a JSON `data`, `created_at`, `read_at`. Read state is per person on the server. [verified: `apps/api/src/modules/lifecycle/lifecycle.controller.ts:126-168`; table `packages/db/migrations/0083_phase8.sql:234-235`, `0085_notice_delivery.sql:10`]

**Everything that creates one (14 kinds, 17 code sites).** [verified: `git grep "INSERT INTO user_alert"`]

| Kind | Created by | Who gets it |
|---|---|---|
| `shipment_deleted` | `lifecycle.controller.ts:67` (a shipment file deleted) | seniors of the deleter's role |
| `arrival_moved` | `module-tracking/src/legs.ts:156`, `transshipment.ts:146` | people on the shipment, else Owners |
| `milestone`, `customs_hold` | `module-tracking/src/milestones.ts:120` | people on the shipment, else Owner/Manager |
| `bonded_due` | `module-workflow/src/bonded.ts:20` | the job's people |
| `mail_handed_over` | `module-workflow/src/inbox/items.ts:121,136` | the person a mail was handed to (and back) |
| `chase_escalated` | `sales/chase.ts:70` | the job's owner |
| `late_change`, `late_change_escalated` | `sales/late-routing.ts:62` | the department that holds the job |
| `sanctions_hit` | `sanctions/screen.ts:96` | sanctions people |
| `rate_expiring` | `rates/lifecycle.ts:33` | rate-sheet managers |
| `rule_alert`, `report_ready` | `phase8/config.ts:287,312` | the person who made the rule or report |
| `task_assigned` | `phase8/notices.ts:183` (`alertTask`) | the person a task was made for |
| `draft_ready` | `phase8/notices.ts:188` (`alertDraft`) | the job's assignee |

**Who sees them.** The signed-in person's own rows only (`WHERE n.user_id = $1`), with `shipment.view`. [verified: `lifecycle.controller.ts:128-141`] The sidebar shows the page to Operations/Documentation/Customs and to anyone with an unread alert, with an unread badge. [verified: `apps/web/components/layout/Sidebar.tsx:112`]

**What the user can do with one.** Open its link (job, inbox, shipment), mark it read, mark all read, and for `shipment_deleted` **restore the deleted shipment** (`can_restore`, from `canRestoreDeleted`: the deleter, or a more senior role). [verified: `Alerts.tsx:20-35`, `lifecycle.controller.ts:136-139,152-167`]

**What Alerts can do that Tasks cannot.** [verified by reading `tasks.controller.ts:1-168`]
1. *Restore a deleted shipment file.* Tasks has no action buttons of that kind. (It can be added to a Tasks row.)
2. *Keep history.* A read alert stays listed (`filter=all`); a finished task disappears. (Tasks can show read alerts under "Everything else".)
3. *Reach the person outside the app.* A person's Telegram/email preferences deliver from `user_alert` rows (`notice_delivery`, `phase8/notices.ts:97-106`). This is independent of the Alerts page: folding the page into Tasks keeps every row and every delivery.
4. *Events that are not to-dos* (`arrival_moved`, `milestone`) have no open/closed state, so they are not Tasks today.

Two kinds are pure duplicates of Tasks rows: `task_assigned` (the `user_task` row is already in Tasks, `tasks.controller.ts:131-139`) and `draft_ready` (the job is already "A message is ready to send", `tasks.controller.ts:117-125`).

**Conclusion for the round.** Everything Alerts does can be done in Tasks if a Tasks row can carry (a) a Restore button and (b) read/unread. So Alerts is folded into Tasks, the sidebar entry is hidden, `/alerts` redirects, and no `user_alert` row is deleted.

## B. Jobs versus shipment files

**A job** is the *commercial* case from enquiry to payment: one per customer enquiry; moves Sales → Documentation → Operations → Customs/Transport → Accounts; holds the quote, margin, charges, invoices. Table `job` (`0026_departments.sql`), created by `createJob` (`packages/module-workflow/src/jobs.ts:104-120`) from an enquiry mail or "New enquiry"; reference `JOB-2026-0001` (`jobs.ts:82`). Routes `/jobs`, `/jobs/new`, `/jobs/[id]`. [verified]

**A shipment file** is the *documentary* case: the documents, their extracted fields, the problems between them, the legs and milestones, the deadlines. Table `shipment` (`0001_core.sql`); created by uploading or "New shipment" (`module-consistency/src/shipments/manage.ts:39`), by a booking (`bookings/booking.ts:158,176,293`), or **when Sales hands a job to Documentation** (`jobs.ts:248,265` `openShipmentFile`, which sets `job.shipment_id`). Routes `/shipments`, `/shipments/new`, `/shipments/[id]`, `/review/*`, `/tracking/*`. [verified]

**What one can do that the other cannot.** A job has stages, drafts to customers and partners, quotes, margin, charges, invoices (none exist on a shipment). A shipment file has documents, extraction review, findings (problems), voyage legs, milestones, pre-notifications (none exist on a job). Row-level visibility differs: a job is scoped by department (404 for others, `jobs.ts` `visibleDepartments`), a shipment by the person's shipment scope (`app_shipment_visible`). [verified]

**Overlap and duplication.** Both hold origin, destination, containers, weight, incoterm and a customer reference; the job carries its own copy (`job.origin_port`, `container_count`) beside the shipment's; the two are reconciled only by `file-match.ts` (documents against the job). A shipment can exist with no job (an upload) and a job with no shipment (Sales stage). [verified]

**One real shipment, start to finish (where the user meets which word).**
1. An enquiry mail arrives in Sales' Inbox → `handleInboundMail` → a **job** `JOB-2026-0019` (Quotes, My jobs). 
2. Partners quoted, customer quoted, customer accepts → "Booking confirmed". A **booking** `BK-26-00001` is made from the accepted quotation (`booking.ts:293`, only when the Bookings module is on), reusing the job's shipment if one exists.
3. Sales presses **Hand to Documentation** → the **shipment file** opens (`openShipmentFile`) with a third reference. The user now sees "JOB-…" on /jobs and the file reference on /shipments for the same cargo.
4. Documents arrive (mail or upload) → they attach to the **shipment file**; the review and problems screens are file screens; the job page shows a summary card ("Documents") and "Open the shipment file".
5. Tracking, legs and milestones are on the **shipment file** (`/tracking/shipments/[id]`).
6. Customs, Transport and Accounts work on the **job** (declaration, trucks, charges, invoice); the shipment file is read-only context for them.
7. Delivery and payment close the **job**; the shipment file is archived separately (`shipment.archived_at`).

So the user meets "job" in Sales, Customs, Transport, Accounts and the Tasks list, and "shipment file" in Documentation/Operations, Review and Tracking, with the same cargo carrying up to three references (job, booking, file). [verified from the code paths above; the three-reference outcome checked on the seeded demo]

## C. Bookings (sidebar)

**What it is.** A *client's request to book* cargo, read from a mail into a structured booking (client matched against the client master, what is missing listed, a drafted question to the client), then **pushed** to a TMS (`native`, `file`, `rest`, `cargowise` adapters) after a person's approval. [verified: `docs/guides/bookings.md:13-34`] Module `bookings` (entitlement), sidebar "Bookings" under Operations (`Sidebar.tsx:57`), route `/modules/bookings`, `/bookings/[id]`.

**Who creates one.** (1) A person presses "Start a booking" on an Inbox item or "New booking" on `/bookings` (`booking.ts:158-176`); (2) automatically when a customer accepts a quotation on a job (`createFromQuote`, `booking.ts:293`). Native mode: *a booking is a shipment file* (`shipment_id`), the comment in `0068_bookings.sql:7` says so. [verified]

**Dependencies.** Tracking's bookings stage (`bookings.controller.ts:81-85`), the Insights "in transit" figure (`insights.controller.ts:80`), client notices preference (`client` table), the TMS push (ApprovalGate), Transport's module (`DEPT_MODULE` in `tasks.controller.ts:13` maps Transport to `bookings`). [verified]

## Recommendation (nothing implemented; your decision)

**Keep jobs and shipment files as two things, make the link visible, and rename Bookings.**

- *Jobs vs shipment files — keep both.* They answer different questions (the money and the customer vs the paper and the cargo), they have different visibility rules and different owners, and merging the tables would mean rewriting both permission models. What hurts is not the two records but that the user cannot tell they are one cargo: three references, two lists, and the same fields typed twice. Cheapest real fix: show the other record's reference and a link on both pages everywhere (job ↔ file), and one search that finds either by any of the three references. No migration.
- *If you still want one word:* call the shipment file "Documents" in the UI (it is what Operations does there) and keep "Job" for the commercial case. A rename is label-only (`ar-strings`, `i18n.ts`, sidebar) and reversible.
- *Bookings — rename, do not merge.* In native mode it is a booking *intake and push* screen that duplicates the job's "Booking" step for accepted quotes and the shipment file for new ones. Rename it **"Booking requests"** (what it is: client requests waiting to be read and pushed) and hide the entry unless a TMS adapter other than `native` is on or a booking request exists. Do not remove it: the intake-from-mail and TMS push exist only there.
- *If you choose to merge jobs and shipment files later (not recommended):* additive plan: (1) add `shipment.job_id` and back-fill from `job.shipment_id`; (2) a view `case` joining both, read-only; (3) switch lists to the view; (4) one reference shown (job's) with the file reference as a sub-line; (5) only after a release of parallel running, consider dropping the duplicated job columns. Every step is additive until step 5, which needs your approval.
