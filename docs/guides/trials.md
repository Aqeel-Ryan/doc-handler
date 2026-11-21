---
type: guide
status: current
summary: "The trial: 3 days from email confirmation, 25 requests, no card, one user (so its data is visible to the trial user alone); warned on the last day and 48 hours before erasure; erased after a 7-day grace by a worker job that is OFF until you switch it on; the operator can extend it."
known-issues:
  - "The numbers 3 days and 25 requests are yours; the single user and mailbox are my assumption (END-CHECKLIST F13). The 7-day grace is configurable (TRIAL_ERASE_GRACE_HOURS)."
  - "Erasure does nothing until you set TRIAL_ERASE_ENABLED=on and give the worker DATABASE_OWNER_URL from a secret (END-CHECKLIST F13). The warning emails need a mailer (NOTICE_MAIL_URL) and are sent whether or not erasure is on."
  - "The operator extends or ends a trial from the company page in the operator console (or the API)."
---
# The trial

- **Starts when the owner confirms their email address** (not at sign-up): 3 days from then. Until then the company is on the trial plan with its clock not started; a confirmed address is what starts it, once.
- **25 requests** (see [[docs/guides/billing]] for what a request is). The 26th is **held, not read**, and recorded; the usage page says so. The modules end with the trial.
- **No card**, no price, no invoice. The trial plan has no price.
- **One user and one mailbox.** Nobody else can be invited and a second mailbox is refused, so the trial's data is visible to **the trial user alone**. The platform operator sees that the company exists, its status and its usage, **not who is in it** (`people_hidden`).
- **The operator can extend it** (days and/or requests, with a reason, audited): `POST /operator/companies/:id/trial/extend`. An extended trial is not erased while it runs.
- **Warnings** (to the account holder, English and Arabic, once each): on the **last trial day** (within 24 hours of the end) and **48 hours before erasure**. An extension clears them so they are sent again for the new end.
- **After it ends** and the grace period (**7 days**, `TRIAL_ERASE_GRACE_HOURS`) with no upgrade or extension, the worker job erases it (only when `TRIAL_ERASE_ENABLED=on`, using `DATABASE_OWNER_URL` from a secret; the script `pnpm trials:erase --execute` does the same by hand): the stored document files first, then every row; only the audit trail and a blanked company record remain. A failure to remove a file stops it with every row still in place, so it can be run again.
- **The account holder gets a confirmation email** (English and Arabic) saying it was erased and when, with no company data in it, through the notice mailer to their own address. The address is read before the erasure and kept nowhere afterwards; if the mail fails it is tried three times and the failure is recorded.
- An **upgrade** (the operator assigns a paid plan) ends the trial: nothing is erased.
