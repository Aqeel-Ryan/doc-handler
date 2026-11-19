---
type: reference
status: current
summary: "How a person leaves, how a company closes, what the platform operator can do, and what the purge deletes (migration 0033_company_lifecycle)."
aliases: ["Company lifecycle", "Leaving and closing"]
tags: [marsa/ops]
---
# Leaving, closing and the platform operator

Migration 0033. Nothing here deletes data at the moment it is asked for; deletion is a separate, later, scripted step.

## For a person or a company Owner

| What | Where | What happens |
|---|---|---|
| Delete my own account | Account > Delete my account (`POST /account/leave`, password) | Account deactivated (`deactivated_reason = 'left'`), signed out everywhere. History stays. An Owner can reactivate them. The **only** Owner is refused and told to make someone else an Owner or close the company. |
| Close the company | Account > Close the company (`POST /company/close`; Owner; type the company name + password) | Every account deactivated (`company_closed`), every session revoked, sign-in / invites / service logins blocked. `tenant_directory.status = 'closed'`, `purge_after = now + 30 days`. |

## For the app owner (platform operator)

A separate sign-in at `/operator/sign-in`, outside every company: own cookie, own session (8 h, 1 h idle), own CSRF token, own audit trail (`platform_audit`, append-only). Create one from the command line (never from the web):

    pnpm operator:create you@example.com "Your Name"      # prints a generated password once

The console lists every company with status, people and Owners, and for one company can: **suspend** (sign everyone out, block sign-in, nothing deleted), **close**, **reopen**, and **deactivate or reactivate any person, including a company's last Owner**. Each action needs a written reason; it is recorded in `platform_audit` and in the company's own audit log as actor `operator:<id>`, so a company can see who did what.

Reopening restores exactly the people a closure deactivated; people who left on their own, or were deactivated by an Owner, stay as they were.

## Deleting the data

`pnpm companies:purge` lists closed companies past their retention (dry run). `--yes` deletes their data. `--tenant <id> --now --yes` purges one closed company early. It deletes everything with a `tenant_id` except the audit log, and keeps a blanked company record (`Closed company xxxxxxxx`, status `purged`) so the audit trail still has a home. Emails are freed for reuse. A purged company cannot be reopened. Needs `DATABASE_OWNER_URL`. All or nothing per company.

Files in object storage: the partner rate-sheet attachments kept with partner replies (migration 0041) are removed from the store in the same run, and the run is refused if the store is not reachable. Shipment document files are **not** removed (keyed by content hash, possibly shared); remove those separately if required. The script uses the configured store: MinIO or S3 locally, Google Cloud Storage when `STORAGE_BACKEND=gcs` ([[docs/guides/DEPLOY-GCP]]); on a versioned bucket every version of the object is deleted.

## Rules the code keeps

- Only an `active` company can sign in, hold a session, use a service login, accept an invite, or be worked by the timers and mailbox sync.
- The last-Owner database rule still holds for everyone except inside a transaction that sets `marsa.closing_company` (closing a company; the operator removing an Owner).
