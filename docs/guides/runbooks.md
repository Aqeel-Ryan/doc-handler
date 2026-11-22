---
type: guide
status: current
summary: "Runbooks for the people who run MARSA: restore a backup (with a drill script), roll back a migration, rotate a key, a stuck queue, OCR or model outage, the cost alert, a suspected exposure. Commands are for a Mac; hosting is not chosen yet."
known-issues:
  - "Production hosting is not decided (D-08, END-CHECKLIST), so the production backup MECHANISM (managed database snapshots, point-in-time recovery, object-store versioning) is not set up or tested. What is tested is the restore procedure on a copy of a Docker Postgres (docs/records/RESTORE-DRILL.md)"
  - "The object store (documents) has no restore drill: only the database was drilled"
  - "There is no pager or error tracker: the observability interface exists (packages/platform/src/observability.ts) but only the JSON-lines output is implemented"
aliases: ["Runbooks"]
tags: [marsa/ops]
---
# Runbooks

For whoever runs the platform. Nothing here sends anything to a customer. Run each command from the repository root on a Mac. `docker compose` is the local stack ([[docs/guides/running-locally]]).

## 1. Restore a backup (and prove the backup is good)

**Drill, on a copy (safe; run it monthly and before every pilot change):**

```
tools/dev/restore-drill.sh marsa          # dumps, restores into marsa_drill, compares, drops the copy (KEEP=1 keeps it)
```

It checks, and fails loudly on any difference: every public table has the same row count; row-level security is on for the same tables; the migration history (count, last name, checksums) is the same; the application role sees no company's rows when no tenant is set. Last result and timings: [[docs/records/RESTORE-DRILL]].

**A real restore** (the copy is the new database; never restore over the live one):

1. Stop the API and worker. `docker exec newgenos-postgres-1 psql -U postgres -c "CREATE DATABASE marsa_restored OWNER marsa_owner"`.
2. `docker exec <db> pg_restore -U postgres --no-owner --role=marsa_owner -d marsa_restored /path/in/container/dump` (roles `marsa_owner`, `marsa_app` must exist: `packages/db/bootstrap/roles.sql`).
3. Point `DATABASE_OWNER_URL` and `DATABASE_URL` at it, run `pnpm db:migrate` (applies any migration newer than the dump; verified on a restored copy), start the worker, then the API.
4. Documents live in the object store, not the database: restore the bucket version that matches the dump time (S3 versioning is on for the store; `ObjectStore.get(key, versionId)`). A document row whose file is missing shows an error on open, never silently empty.
5. Tell people which hour of data was lost. Mail that arrived since is fetched again by the mailbox sync (the sync is idempotent: a mail is one ledger row).

Source code is backed up separately: `pnpm backup` writes a verified git bundle to iCloud Drive (END-CHECKLIST F8).

## 2. Roll back a migration

Every migration has `packages/db/rollback/<name>.down.sql`. An applied migration file is never edited ([[docs/reference/MIGRATIONS-RULE]]); a mistake is a new migration. To roll back the last one: stop the API and worker, take a dump (section 1), run the down file with the owner connection (`docker exec -i <db> psql -U postgres -d marsa -v ON_ERROR_STOP=1 < packages/db/rollback/0093_air_road_rates.down.sql`), then delete its row from `schema_migration` **only if you also remove the file from the deployed code**. Some down files refuse while data uses the new shape (0093 refuses while any row has mode AIR, FTL or LTL); read the file first.

## 3. Rotate a key or secret

| Secret | Where | Rotation |
|---|---|---|
| `ANTHROPIC_API_KEY` | environment | Create the new key in the Anthropic console, set it, restart worker and API, revoke the old one. Set a monthly spend limit there too |
| `INBOUND_WEBHOOK_SECRET`, `TELEGRAM_BOT_TOKEN` and its webhook secret, the mail provider client secrets | environment | Set the new value in the provider and in the environment together; restart. Telegram: re-run the webhook registration |
| `SYSTEM_MAIL_URL`, `NOTICE_MAIL_URL` | environment | Replace the SMTP credential; restart worker and API |
| `MFA_KEY` (two-step sign-in secrets), `MAIL_TOKEN_KEY` (mailbox tokens, IMAP passwords) | environment | **Versioned, with a re-encrypt job (D-57): no one signs in again and no mailbox reconnects.** Steps in "Rotating the encryption keys" below |
| Database passwords (`marsa_owner`, `marsa_app`) | `packages/db/bootstrap/roles.sql`, environment | `ALTER ROLE ... PASSWORD`, update both URLs, restart |

### Rotating the encryption keys (MFA_KEY, MAIL_TOKEN_KEY)

Every encrypted value names the key that sealed it (`v2.<keyId>....`), several keys can be loaded at once, and a job moves values to the active key. Do this for each purpose; commands are for a Mac, from the repository root with the production environment loaded. Nothing is sent anywhere; the job writes one audit row per company with counts only.

1. **Make the new key:** `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`. Keep it in the secret manager, never in a file in the repository.
2. **Add it next to the old one** (keep the old `MFA_KEY` / `MAIL_TOKEN_KEY` set, it stays readable as id `default`) and make it active, then restart API and worker:
   `MFA_KEYS=2027a=<new key>` (and/or `MAIL_TOKEN_KEYS=2027a=<new key>`). The first id listed seals new values; to say so explicitly set `MFA_KEY_ACTIVE=2027a` (`MAIL_TOKEN_KEY_ACTIVE`). The ids are yours (letters, digits, `_`, `-`). From now on new values use the new key and old values still open.
3. **See what is where:** `pnpm keys:status` (how many values each key seals; `unversioned` = written before key ids).
4. **Dry run, then move everything:** `pnpm keys:reencrypt`, then `pnpm keys:reencrypt --yes` (add `--tenant <id>` for one company). Exit code 1 and a list of table and id means some value could not be opened (usually its key is not loaded); the value is left as it was. Run it again after fixing; it is safe to repeat and safe while people are using the app.
5. **Check:** `pnpm keys:status` shows only the new key id.
6. **Drop the old key:** remove `MFA_KEY` / `MAIL_TOKEN_KEY` (the old one) from the environment, restart. Keep a copy of the old key in the secret manager for as long as an **old database backup** might be restored: a restored backup holds values sealed with the key of that day.
7. **A suspected leak of a key:** do steps 1 to 6 at once, then rotate whatever the old key protected: have people re-enrol two-step sign-in only if the *database* was also exposed, and disconnect and reconnect mailboxes (their provider tokens were readable with that key).

Tested end to end (`apps/api/test/key-rotation.db.test.ts`): values written under the old key, a legacy value from before key ids, add the new key, job, drop the old key, everything still opens and two-step sign-in still verifies; dropping a key before the job runs is reported and nothing is destroyed.

### The audit log fails verification

The worker verifies every company's audit log once a day (`pnpm audit:verify` does it by hand: the whole chain, exit code 1 on a break, link number and kind of each break, never the content of an entry). A break alert goes to `OPERATOR_ALERT_EMAIL` and `OPERATOR_ALERT_TELEGRAM_CHAT`, is an `audit_chain.break` row in the operator audit, and repeats every day until dealt with. The app never repairs a chain.

1. **Do not run anything that changes the database.** Take a dump now (section 1) and keep it as evidence.
2. Read the break: `entry_changed` (an entry's content differs from its hash), `entry_missing` or `link_broken` (an entry or link was deleted or the order was disturbed), `unchained_entry` (a row was written around the trigger), `head_mismatch` (the newest links were cut off), `checkpoint_changed` (history that an earlier verification saw was rewritten, even with every hash recomputed).
3. Compare with the newest backup that still verifies (restore it to a scratch database, `pnpm audit:verify` there): the first backup that verifies and the next one that does not bracket the time of the change. The head hashes in the daily `audit_chain.run` operator-audit rows (and the daily log lines) say how far each chain had got.
4. Find who could write to the database in that window (the owner and `marsa_app` credentials, section 3 to rotate them) and treat it as an exposure (section 6).
5. **`anchor_mismatch`** means a link an anchor in the locked bucket named is gone or has another hash: the database was rewritten after that day, even if every hash inside it is consistent. It is the strongest signal this system gives. The anchors cannot be changed (retention lock), so the day on the anchor is the last day the database was known good. **`anchor_unreadable`** means the bucket could not be read or holds an object that is not an anchor: check the worker's service account and the bucket first; do not treat it as tampering until you have.
6. **Limit of the chain without anchors:** someone who can rewrite the whole database, chain, head and checkpoints together, is not detected by the database alone. Keep the daily head hashes somewhere that person cannot reach (the alert email and the log line already carry them).

After any suspected leak also run `node tools/dev/secret-scan.mjs` (it checks tracked files) and look at the Model cost screen for unexplained spend.

## 4. Documents stay on "Checking..." or the queue is backed up

1. Is the worker running? `pnpm --filter @marsa/worker start` logs `[extract] job ... failed` with the reason; the JSON log line `kind=span name=job.extract ok=false` carries the request-less job context (tenant, job).
2. Redis up? `docker compose ps`; queue names are in `QUEUE_NAMES` (`packages/platform`). A job out of attempts marks its document failed with the reason (a person can retry from the document), so a backlog is rarely lost work.
3. OCR sidecar down (`OCR_URL`, health at `/health`): scans fall to manual review with the reason "extraction unavailable"; PDFs with a text layer are unaffected. `docker compose up -d ocr-paddle`, then retry the waiting documents (the worker requeues documents waiting on OCR itself).
4. Model provider outage or rate limit: extraction retries with backoff; a refusal is `status: refused` and goes to a person. There is no automatic fallback to a more expensive model (no Opus in the live pipeline, D-54).

## 5. The model cost alert fired

Operator console, **Model cost**: which company, which task and model. A company over `LLM_COST_CEILING_PER_REQUEST` usually has a loop (a mailbox forwarding itself) or a very large scanned file. The alert goes to `OPERATOR_ALERT_EMAIL` and `OPERATOR_ALERT_TELEGRAM_CHAT` once a day per company; the delivery attempt is an `llm_cost.alert_delivery` row. To stop the spend now: end the company's trial or change its plan on the operator screens, or remove the mailbox connection.

## 6. A suspected exposure of customer data

1. Contain: revoke the credential involved (section 3); sign everyone out (`UPDATE auth_session SET revoked_at = now()` as the owner role, audited by running it through `psql` and writing it in the incident note); take the web app off the network if it is a code flaw.
2. Establish what was reachable: the audit log (`audit_entry`, append-only to the application; platform actions in `platform_audit`) shows every view of sensitive data and every outbound action.
3. Tenant isolation is enforced by row-level security; a cross-tenant read would be a database finding: run `vitest run --project db tenancy` and the isolation tests against the affected build.
4. Notify the affected customers; the legal basis and timing depend on their contracts and Qatar law, **which this repository does not state** (an item for the founder and counsel).
5. Write the incident note: time, cause, data, fix; add the test that would have caught it.

## 7. Sending is stopped and nothing arrives

Nothing is sent without a person's approval (ApprovalGate). A company in **sandbox mode** sends only to its Owner's address (PRE-DEPLOY-CHECKLIST item 3). A draft that is "sending" for long means the send claim was taken and the provider call failed: open the message, it shows the provider error, and a person decides to retry.
