# Restore drill, 9 Dec 2026 (round 5.4)

The owner's order: "Restore drill: the latest backup restored into an empty database, then the database tests. Record the steps and the time taken."

**Result: passed.** Code restored from the newest bundle, a database restored from a dump into an empty database, migrated forward, verified, and the whole database test project run on the restored code: 153 files, 1633 tests, all passed. No live model call; nothing outside this machine was touched; the live `spot` database was only read (a fresh dump).

## What "the backup" is: there are two, and they hold different things

| Backup | Made by | What it holds | What it does NOT hold |
|---|---|---|---|
| **Daily bundle**, `pnpm backup` -> `~/Library/Mobile Documents/com~apple~CloudDocs/MARSA-backups/marsa-spot-<date>-<commit>.bundle` (keeps the newest 10) | `tools/dev/backup-bundle.sh` | **Code and documents only**: a `git bundle` of every branch (the whole history: source, docs, prompts, fixtures, recorded answers, evals). Newest at drill time: `marsa-spot-2026-12-09-b677c23.bundle`, 59 MB, taken 16:08. | **No database, no object store (files), no keys, no `.env`.** Uncommitted work (249 changed or new paths in the tree at drill time) is not in it either. |
| **Database dump**, `bash tools/ops/db-backup.sh [db] [out-dir]` | by hand today (no job runs it) | One Postgres database in custom format, the roles file, the table of contents, sha256 | The object store (quotation PDFs, logos, replies: `docs/ops/BACKUP-RESTORE.md`), the keys (`MFA_KEY`, `MAIL_TOKEN_KEY`, `LEARNING_KEY`, `WA_TOKEN_KEY`, `WA_PHONE_KEY`, `FILE_KEY`), Redis |

So "the latest backup restored into an empty database" cannot be done from the bundle alone: the bundle gives the code and the migrations; the database comes from a dump. The drill did both, in that order.

## Steps, commands and times (wall clock, this machine, loaded)

| # | Step | Command | Time | Result |
|---|---|---|---|---|
| 1 | Verify the newest bundle | `git bundle verify <bundle>` | under 1 s | exit 0, "complete history" |
| 2 | Restore the code into an empty directory | `git clone <bundle> /private/tmp/marsa-drill/repo` | 1 s | HEAD `b677c23`; its tree hash equals the main repo's HEAD tree (`0d30d2d5...`): identical |
| 3 | Make it runnable (no install) | symlink the main repo's `node_modules` into the root and each `apps/*`, `packages/*`; copy `.env.example` to `.env` (the template: no secret) | seconds | ok |
| 4 | Restore the newest dump on disk (5 Dec, `spot-20261205T020044Z.dump`, 46 MB) into a NEW empty database | `bash tools/ops/db-restore.sh <dump> spot_drill_restored` | 2 s | "checksum ok", restored (all or nothing) |
| 5 | Apply the migrations newer than that dump, with the restored code | `DATABASE_OWNER_URL=<...spot_drill_restored> pnpm db:migrate` | 1 s | applied 0035 to 0074 (the dump held up to 0034); 68 migrations recorded |
| 6 | Take a fresh dump of the live dev database (read only) | `bash tools/ops/db-backup.sh spot /private/tmp/marsa-drill/dbbak` | under 1 s | 3.9 MB, 105 tables, 80 policies, table of contents read back |
| 7 | Restore the fresh dump into a second empty database | `bash tools/ops/db-restore.sh <dump> spot_drill_fresh` | 1 s | ok |
| 8 | Compare it with the live database | `bash tools/ops/db-verify.sh spot spot_drill_fresh` | 2 s | **ALL CHECKS PASSED**: 105 tables, 136,542 rows, 62 migrations, 79 tables with RLS FORCE, 82 policies, schema-only dump (19,108 lines) equal, md5 of every table equal, sequences equal, tenant isolation as `spot_app` (no tenant: 0 rows; one tenant: 114 of 655 RFQs, 0 of another's) |
| 9 | The database tests on the restored code | `pnpm vitest run --project db` in the restored directory (its own global setup makes an empty database `spot_run<time>_test`, applies all 68 migrations, drops it afterwards) | **237 s** (4 min) | 153 files, **1633 tests passed**, exit 0 |
| 10 | Clean up | dropped `spot_drill_restored` and `spot_drill_fresh`; removed the clone; the throwaway test files used for the header and 429 probes were never in the main repo | seconds | no `spot_drill*` or `spot_run*` database left |

Total: about 5 minutes, of which 4 are the test run. The documented database steps took 1 to 2 s each at development size (45 MB). Real recovery time on a real host is not measured here (the drill says nothing about a 10 GB database).

No port 5432, 6379 or 4566 was used. The scratch databases lived on the existing Spot stack (5442) under new names; the live database `spot` was only read.

## What the drill found

1. **The step 5 path works**: an old dump (3 days, 34 migrations) restored and then brought up to date by the current code's `pnpm db:migrate` with no error. This is the real recovery path (restore, then migrate), and it is now written in `docs/ops/BACKUP-RESTORE.md`.
2. **The live dev database `spot` has 62 migrations; the code has 68.** Run `pnpm db:migrate` against it when convenient (not done: the order says never touch the live database's data). Tests are not affected (each run builds its own).
3. **No job takes database dumps.** The newest dump on disk is from 5 Dec (4 days old); only the code bundle is made after each round. Fine for development; before go-live the daily dump and the object-store mirror are a manual item (already in `BACKUP-RESTORE.md` "What to change for the real host"; listed again for the owner in `docs/records/SECURITY-PASS.md`).
4. **`BACKUP-RESTORE.md` was out of date** in three places (what the daily bundle holds was not said; the verified counts "49 RLS, 49 policies, 21 migrations, 63 tables" are now 79 / 82 / 62 / 105; the restore-then-migrate order was only in step 4). Fixed (docs only).
5. The bundle restores the committed tree only. Work that is not committed is lost if the machine is lost: the bundle is taken after each commit (`close-round`), so the exposure is the work since the last round.

## NOT covered by this drill (said plainly)

- **The object store**: not restored or compared (no bucket backup exists in this setup; the bucket on 4576 holds test files). The earlier rehearsal (`BACKUP-REHEARSAL-2026-12-05.md`) covered `mc mirror` and sha256 of 103 objects; not repeated.
- **Keys held outside the backup**: `.env` and the six keys are in no backup. A restored database without `MFA_KEY` and `MAIL_TOKEN_KEY` cannot open sealed TOTP secrets and mailbox tokens; without `FILE_KEY` no stored file opens. The drill used the `.env.example` template (no keys), so sealed content was not opened. Where the offline copy lives is the owner's (END-CHECKLIST).
- **Database content of a real company**: the only data is development and test data. Redis (the job queue) is not backed up by design.
- **A managed host**: provider snapshots, point-in-time recovery, a BYPASSRLS backup role, encryption of dump files and off-site copies are described in `BACKUP-RESTORE.md` and not exercised.
- **The browser suite** and a real sign-in on the restored copy (step 4 of the documented restore: start the API, sign in, open an RFQ, open a quotation PDF) were not run; the database tests start the real API in-process against the restored schema, which covers the sign-in and RFQ routes but not the web app or a PDF from the bucket.
- **The iCloud copy itself**: the drill read the bundle from the iCloud folder on this Mac; it did not test that iCloud has uploaded it (a second machine or icloud.com would show that).

Checked against DECISIONS.md: no decision touched (documentation and evidence only; no product code changed).
