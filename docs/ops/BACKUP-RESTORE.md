# Backup and restore: database and object store

Written 5 Dec 2026. Rehearsed the same day on copies in local development: `docs/records/BACKUP-REHEARSAL-2026-12-05.md` (every check passed; real output there). Nothing here has been run against a real host yet.

**Two different backups exist; do not mix them up.** `pnpm backup` (`tools/dev/backup-bundle.sh`) writes a git bundle of the repository to iCloud `MARSA-backups/` after each round: **code and documents only, no database, no files, no keys, no `.env`, nothing uncommitted**. The database and the bucket are backed up by the scripts below, by hand today (no job runs them). The restore drill of 9 Dec 2026 restored both and ran the database tests on the restored code: `docs/records/RESTORE-DRILL.md`.

Spot keeps its data in two places, and a backup is only complete with both:
- **Postgres** (one database, `spot` in development): every company's records, the audit chain, settings, sealed mailbox tokens (sealed with `MAIL_TOKEN_KEY`), TOTP secrets (sealed with `MFA_KEY`), Aqeel conversations (kept 30 days by default).
- **The object store** (S3-compatible bucket, `spot-files` in development, `S3_BUCKET`): quotation PDFs (`customer_quote.pdf_key`), partner reply files (`partner_reply_file.object_key`), company logos (`company_branding.logo_key`). The database holds only the keys.

**The keys `MFA_KEY` and `MAIL_TOKEN_KEY` are not in any backup and must be kept separately** (the host's secret store, plus an offline copy the Owner controls). A restored database without them cannot open its sealed TOTP secrets or mailbox tokens: everyone would have to reset two-step sign-in and reconnect every mailbox.

## The scripts (`tools/ops/`)

| Script | What it does |
|---|---|
| `db-backup.sh [db] [out-dir]` | `pg_dump --format=custom --compress=6` of one database, plus the roles (`pg_dumpall --roles-only --no-role-passwords`), plus the dump's table of contents read back (proves the file is readable), plus sha256 of all three. Read only. Default out-dir `$SPOT_DB_BACKUP_DIR`, else `~/Documents/spot-db-backups`. |
| `db-restore.sh <file.dump> <new-db> [--globals <file>]` | Checks the sha256, applies the roles file if given, checks `spot_owner` and `spot_app` exist, creates the NEW database owned by `spot_owner` with the same database grants as `packages/db/bootstrap/roles.sql`, restores with `--exit-on-error --single-transaction` (all or nothing) as a superuser so owners, grants, RLS flags and policies come back as they were, then ANALYZE. **Refuses** an existing database and the names `spot`, `postgres`, `template0`, `template1`: it never overwrites. |
| `db-verify.sh <source-db> <restored-db>` | Nine checks (below). Read only. Exit 1 on any difference. `PG_CONTAINER_B` / `PG_ADMIN_URL_B` when the restored copy is on another server. |
| `rehearse.sh [work-dir]` | The whole rehearsal on copies (local development only); cleans up after itself (`KEEP=1` keeps the copies). |
| `lib.sh` | Shared helpers. |

How they reach Postgres: by default the tools inside the Spot postgres container (`PG_CONTAINER`, default `marsaspot-postgres-1`) as its superuser over the local socket; no password is read or printed and `.env` is not read. For a real host set `PG_ADMIN_URL=postgres://<admin-user>@<host>:5432` (no database name; password from `~/.pgpass` or `PGPASSWORD`, never on the command line) and install the Postgres 16 client tools.

## The steps

### Back up
```
bash tools/ops/db-backup.sh spot /path/to/backups
```
Then the object store (see below), as close in time as possible to the dump.

### Restore (never over the live database)
1. Restore beside the live database, under a new name:
   ```
   bash tools/ops/db-restore.sh /path/to/backups/spot-<stamp>.dump spot_restored_<date>
   ```
   On a fresh server first create the roles: add `--globals /path/to/backups/spot-<stamp>.globals.sql`, then set the two role passwords from the secret store (`ALTER ROLE spot_owner PASSWORD ...`, `ALTER ROLE spot_app PASSWORD ...`).
2. Verify: `bash tools/ops/db-verify.sh spot spot_restored_<date>` when the old one is still there to compare against; otherwise check the summary line (tables, rows, migrations, RLS FORCE count and policies: on 9 Dec 2026, 105 tables, 79 RLS FORCE, 82 policies at 62 migrations; these numbers grow with each migration, compare with the source's own) and check 9 by hand.
3. Restore the bucket (below) and run the key check (every key the database names exists in the bucket).
4. Stop the API and worker, point `DATABASE_URL` / `DATABASE_OWNER_URL` (and `S3_BUCKET` if it changed) at the restored copy, run `pnpm db:migrate` (applies only migrations newer than the backup), start the API and worker, sign in, open an RFQ, open a quotation PDF.
   If the dump is older than the code (the usual case), `pnpm db:migrate` is the step that brings it up to date; drilled on 9 Dec 2026 with a 3-day-old dump (migrations 0035 to 0074 applied in 1 s).
5. Keep the old database until the restored one has run for a while; drop it by hand, never by script.

### Object store
- Back up: `mc mirror <alias>/spot-files <backup-target>` (or `aws s3 sync s3://<bucket> <target>`). Mirror copies **current versions only**; the app reads by key only, so that is enough for the app.
- Restore: `mc mirror <backup-target> <alias>/<new-bucket>`, then let the API start once (it switches versioning on in `ensureReady`) or enable versioning by hand.
- Rehearsed with `mc` inside the MinIO container: copy bucket, mirror to disk, mirror into a new bucket, sha256 of every object in both buckets compared (103 of 103 equal).

## Code from the bundle, without a database (the order of a full recovery)

1. `git bundle verify <bundle>`, then `git clone <bundle> <empty-dir>` (1 s at 59 MB). Compare `git rev-parse HEAD^{tree}` with the source if it still exists.
2. `pnpm install` (the drill symlinked `node_modules` because install was not allowed that day), copy `.env.example` to `.env`, put the keys back from the secret store.
3. `pnpm infra:up`, then the database steps above (restore, `pnpm db:migrate`), then the bucket.
4. `pnpm vitest run --project db` proves the restored code against an empty migrated database (4 minutes, 153 files, 1633 tests on 9 Dec 2026).

## What was verified in the rehearsal (`db-verify.sh`)

1. Exact row count of every table (63 tables, 159,473 rows): equal.
2. `schema_migration` rows, name and checksum (21): equal.
3. RLS ENABLE and FORCE flags of every table (49 tables with both): equal.
4. Every policy: table, name, permissive, command, roles, USING and WITH CHECK (49): equal.
5. Owner and ACL of every table, sequence and view (66): equal.
6. Schema-only dump of both, byte for byte (5,596 lines): equal.
7. md5 of every table's full contents (all 63 tables, not a sample): equal.
8. Sequence positions: equal.
9. Tenant isolation as `spot_app` in the restored copy: with no tenant set it sees 0 RFQs; with one company's `app.tenant_id` it sees exactly that company's 19 of 531 RFQs, 0 of another company's, and 1 company row.

Run twice: restore into the same server, and restore onto a fresh throwaway Postgres 16.6 server whose only roles came from the `.globals.sql` file. Both passed. Also shown: the restore script refuses `spot` and an existing database; a dump as `spot_owner` fails under FORCE RLS (finding 1 below).

Timings at development size (45 MB database, 5.0 MB dump): about 1 second for each of copy, backup, restore and verify. File size: the dump is about a ninth of the database on disk.

## Findings that matter for the real host

1. **The backup account needs to read past RLS.** Every tenant table FORCEs row-level security, so even the owner `spot_owner` gets "query would be affected by row-level security policy" from `pg_dump`. Use a superuser, or a dedicated backup role with `BYPASSRLS` and read access (never the app's roles; `spot_app` must stay NOBYPASSRLS). Managed services differ in whether their admin role has or may grant `BYPASSRLS`: check this before choosing a provider. The provider's own snapshots and point-in-time recovery do not have this problem (they copy the files, not rows).
2. **Roles live outside the database.** Keep the `.globals.sql` beside every dump; on a managed host create `spot_owner` and `spot_app` the same way (NOSUPERUSER, NOBYPASSRLS; `spot_owner` CREATEDB is only needed for test databases).
3. **Keys outside the backup.** `MFA_KEY`, `MAIL_TOKEN_KEY`, `LEARNING_KEY`, `WA_TOKEN_KEY`, `WA_PHONE_KEY` and `FILE_KEY` (round 5.2: every stored file in the bucket is sealed with it; a retired key is kept until the backups it sealed have expired, `docs/records/SEALING.md`) are kept in the secret store with an offline copy. A backup without them is a partial restore.
4. **Database and bucket must match.** Take the bucket backup right after the dump and run the key check after a restore. In development they do not match today (164 PDF keys with no object: data drift from test runs, recorded in the rehearsal record).

## What to change for the real host

| Topic | Do this |
|---|---|
| **Database backups** | Use the managed provider's automatic backups with **point-in-time recovery** (continuous WAL archiving), retention at least 14 days. Keep `db-backup.sh` as a second, logical copy (daily), run by a backup role with BYPASSRLS from a machine with the Postgres 16 client. |
| **Restore of a point in time** | Provider PITR restores into a NEW instance: restore there, run `db-verify.sh` against a fresh logical dump of the same moment if one exists, otherwise the summary line and check 9, then switch the connection URLs (step 4 above). |
| **Region** | Backups in the same legal region as the database (see the residency item in END-CHECKLIST); the off-site copy in a second region or provider that the privacy text allows. |
| **Encryption** | At rest: the provider's encryption for the database, its snapshots and the bucket (KMS key owned by the company account). In transit: TLS to Postgres (`sslmode=verify-full`) and to S3. The logical dump files: encrypt before they leave the host (e.g. `age` or `gpg` to a public key whose private key the Owner holds offline). |
| **Off-site copy** | Daily: the encrypted logical dump, its `.globals.sql` and `.sha256`, and an `mc mirror`/`aws s3 sync` of the bucket, to a separate account or provider with **write-once (object lock) or versioned, delete-protected** storage, so a stolen production credential cannot delete the backups. |
| **Retention** | Suggested: PITR 14 days; daily logical dumps 30 days; monthly dumps 12 months; bucket versions 30 days. Aqeel conversations are purged after 30 days in the live database but stay inside older backups until those expire: say so in the privacy text, or keep backup retention no longer than the longest promised deletion time. |
| **Object store** | Turn on bucket versioning (the app does) and a lifecycle rule that expires non-current versions after 30 days; replicate to the off-site bucket (provider replication) or run the mirror daily. |
| **Monitoring** | Alert when a nightly dump is missing, smaller than half of the previous one, or its table of contents cannot be read (`db-backup.sh` already fails then). |
| **Rehearsal** | Before go-live, then **every quarter** and after any change of provider, Postgres major version or schema shape (a new role, RLS change): restore the latest backup and the PITR of a chosen minute into a new instance, run `db-verify.sh` and the key check, time it, and write `docs/records/BACKUP-REHEARSAL-<date>.md`. The time it takes is the real recovery time; agree with the Owner what is acceptable (for example: lose at most 5 minutes of data, back within 2 hours). |
| **Who** | The developer sets up the jobs; the Owner holds the offline keys and the off-site account; each rehearsal is signed off by the Owner in the record. |

## Not covered

- Redis (`REDIS_URL`) holds the job queue only; it is not backed up. After a restore the worker's periodic passes refill it.
- The 5 Dec rehearsal used the developer database as source (a copy of it) at 21 migrations; the 9 Dec drill repeated the restore and `db-verify.sh` at 62 migrations (105 tables, 136,542 rows): all nine checks passed. The checks do not depend on the migration count.
- The object store was not part of the 9 Dec drill (see `docs/records/RESTORE-DRILL.md`).
