---
type: guide
status: current
summary: "The trial: 3 days from email confirmation, 25 requests, no card, one user (so its data is visible to the trial user alone), then erased after a grace period with a confirmation email; the operator can extend it."
known-issues:
  - "The numbers 3 days and 25 requests are yours; the single user and single mailbox, and the 24-hour grace before erasure (TRIAL_ERASE_GRACE_HOURS), are my assumptions: confirm or change them (END-CHECKLIST F13)."
  - "Erasure runs from a scheduled script that needs the OWNER database connection (pnpm trials:erase --execute, a Cloud Run job); it is not in the worker. Nothing schedules it until you do (END-CHECKLIST F13)."
  - "No warning email goes out before the erasure (only the confirmation after it). The trial page tells the user when it ends."
  - "The operator extends a trial through the API (POST /operator/companies/:id/trial/extend); there is no operator screen for it yet."
---
# The trial

- **Starts when the owner confirms their email address** (not at sign-up): 3 days from then. Until then the company is on the trial plan with its clock not started; a confirmed address is what starts it, once.
- **25 requests** (see [[docs/guides/billing]] for what a request is). The 26th is **held, not read**, and recorded; the usage page says so. The modules end with the trial.
- **No card**, no price, no invoice. The trial plan has no price.
- **One user and one mailbox.** Nobody else can be invited and a second mailbox is refused, so the trial's data is visible to **the trial user alone**. The platform operator sees that the company exists, its status and its usage, **not who is in it** (`people_hidden`).
- **The operator can extend it** (days and/or requests, with a reason, audited): `POST /operator/companies/:id/trial/extend`. An extended trial is not erased while it runs.
- **After it ends** and a grace period (24 hours, `TRIAL_ERASE_GRACE_HOURS`) with no upgrade or extension, `pnpm trials:erase --execute` (owner database connection, on a schedule) erases it: the stored document files first, then every row; only the audit trail and a blanked company record remain. A failure to remove a file stops it with every row still in place, so it can be run again.
- **The account holder gets a confirmation email** (English and Arabic) saying it was erased and when, with no company data in it, through the notice mailer to their own address. The address is read before the erasure and kept nowhere afterwards; if the mail fails it is tried three times and the failure is recorded.
- An **upgrade** (the operator assigns a paid plan) ends the trial: nothing is erased.
