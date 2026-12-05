# Backup and restore rehearsal, 5 Dec 2026 (local development, on copies)

Run: `bash tools/ops/rehearse.sh <work-dir>` on the developer machine, 5 Dec 2026 02:54-02:56 local (23:54-23:56 UTC on 4 Dec; the log stamps are UTC). Procedure and what to change for a real host: `docs/ops/BACKUP-RESTORE.md`.

**Result: every database check passed, twice** (restore into the same server, and restore onto a fresh throwaway Postgres server with the roles taken from the globals file). Object store: 103 of 103 objects restored byte for byte.

What was touched: the developer database `spot` and the bucket `spot-files` were only READ (one `pg_dump`, one `mc mirror` from them). Everything written was a copy: databases `spot_rehearsal_src` and `spot_rehearsal_restored`, buckets `spot-rehearsal-src` and `spot-rehearsal-restored`, a throwaway container `spot-rehearsal-pg`, files in a scratch folder. All were removed at the end (checked afterwards: no `spot_rehearsal*` database, no `rehearsal` bucket, no `spot-rehearsal-pg` container; `spot` still has 21 migrations, `spot-files` still 103 objects).

## Numbers

| | |
|---|---|
| Source (copy of `spot`) | 45 MB on disk (the developer database itself is 58 MB: dead rows the copy does not carry), 63 tables, 159,473 rows, 21 migrations (latest `0025_rfq_parties.sql`), 49 tables with RLS ENABLE + FORCE, 49 policies |
| Dump file (custom format, compression 6) | 5.0 MB (5,212,937 bytes), plus roles file 622 bytes and table of contents 46 KB |
| Copy `spot` -> `spot_rehearsal_src` | 1 s |
| Backup | under 1 s (dump), 1 s for the whole step |
| Restore (same server) | 1 s |
| Restore onto a fresh server, roles applied first | 1 s |
| Verify (9 checks) | 1 s |
| Object store: 103 objects, 3.9 MB | copy, mirror to disk and back each under 1 s |

At this size every step is about a second. Times grow roughly with data: plan for minutes at a few GB.

## Findings

1. **A dump as the table owner fails, by design.** `pg_dump -U spot_owner` stops with "query would be affected by row-level security policy for table alert", because every tenant table FORCEs RLS (the owner is filtered too). Backups must run as a superuser or a role with `BYPASSRLS`. On a managed host this decides which account the backup job uses (BACKUP-RESTORE.md, "Real host").
2. **Roles are not in a database dump.** The `.globals.sql` beside each dump holds `spot_owner` and `spot_app` with their attributes (NOBYPASSRLS, no superuser) and no passwords; the fresh-server restore proved it is enough. Passwords are set again from the secret store.
3. **Database-level grants are not in the dump** either; `db-restore.sh` recreates them (`CREATE DATABASE ... OWNER spot_owner`, CONNECT/TEMPORARY to PUBLIC) as `packages/db/bootstrap/roles.sql` does. The schema-only dumps of source and restore are identical line for line (5,596 lines).
4. **The object store keeps only current versions through `mc mirror`.** The bucket is versioned; the app reads by key only (`store.get(key)`, no version id in any table), so current versions are enough for the app. Older versions are lost by a mirror; keep them with the provider's bucket replication or versioned backup if wanted.
5. **Developer data drift (not a backup fault):** the developer database refers to 164 quotation PDF keys (`customer_quote.pdf_key`) and none of them is in `spot-files` or `spot-e2e` (checked by listing both buckets). None of the 164 keys is among the 103 objects in `spot-files`. So in development, database and bucket are out of step (test runs that reset one but not the other). On a real host the same key check is the test that a database backup and a bucket backup belong together.
6. The developer database has 21 migrations applied while the repo has 24 files (latest `0028_mail_visibility.sql`): the developer database is behind. Not changed by this rehearsal.

## Real output (unedited)

```

== 23:56:34 environment
postgres: 16.6 (Debian 16.6-1.pgdg120+1), pg_dump: pg_dump (PostgreSQL) 16.6 (Debian 16.6-1.pgdg120+1)
source database spot: 58 MB, 21 migrations applied, latest 0025_rfq_parties.sql

== 23:56:34 1 copy spot -> spot_rehearsal_src (pg_dump | pg_restore; CREATE DATABASE ... TEMPLATE needs no other connections)
copy took 1 s; spot_rehearsal_src is 45 MB

== 23:56:35 2 back up spot_rehearsal_src
backup: /private/tmp/claude-501/-Users-saisrinath-Documents-Marsa-Spot/27531c16-4b44-4581-a33e-3fc40e1d50b3/scratchpad/reh/work/spot_rehearsal_src-20261204T235635Z.dump
  size: 5.0M  dump seconds: 1
  toc: 63 table-data entries, 49 policies, 49 row-security entries
  sha256: 8df9a37b694320872f1c6fe601f2ce04b9edaf1c54d6801e5e9e43004156ae76
backup step took 1 s
  total 10296
  -rw-r--r--  1 saisrinath  wheel  5212937  5 Dec 02:56 spot_rehearsal_src-20261204T235635Z.dump
  -rw-r--r--  1 saisrinath  wheel      622  5 Dec 02:56 spot_rehearsal_src-20261204T235635Z.globals.sql
  -rw-r--r--  1 saisrinath  wheel      327  5 Dec 02:56 spot_rehearsal_src-20261204T235635Z.sha256
  -rw-r--r--  1 saisrinath  wheel    46381  5 Dec 02:56 spot_rehearsal_src-20261204T235635Z.toc

== 23:56:36 3 restore into spot_rehearsal_restored
checksum ok
restored /private/tmp/claude-501/-Users-saisrinath-Documents-Marsa-Spot/27531c16-4b44-4581-a33e-3fc40e1d50b3/scratchpad/reh/work/spot_rehearsal_src-20261204T235635Z.dump into spot_rehearsal_restored in 1 s (45 MB)
next: bash tools/ops/db-verify.sh <source-db> spot_rehearsal_restored
restore step took 1 s

== 23:56:37 4 verify spot_rehearsal_src -> spot_rehearsal_restored
verify: spot_rehearsal_src -> spot_rehearsal_restored
PASS  1 row counts per table (63 lines equal)
PASS  2 schema_migration (21 lines equal)
PASS  3 RLS enable/force flags (63 lines equal)
PASS  4 policies (49 lines equal)
PASS  5 owners and grants (66 lines equal)
PASS  6 schema-only dump (5596 lines equal)
PASS  7 table contents md5 (63 lines equal)
PASS  8 sequence positions (3 lines equal)
summary: 63 tables, 159473 rows, 21 migrations, 49 tables with RLS FORCE, 49 policies
      tenant 9462837e-2040-4c38-9bfc-b1b78d2c15f3: rfq rows total 531, this tenant 19
      as spot_app, no tenant set: 0 rows; tenant set: rfq seen|other-tenant, then companies seen = 19|0 1 
PASS  9 tenant isolation as spot_app
ALL CHECKS PASSED
verify took 2 s

== 23:56:39 4b restore onto a FRESH Postgres server (a throwaway container, no published port): roles from the globals file
roles on the fresh server before: (none expected)
checksum ok
applying roles from /private/tmp/claude-501/-Users-saisrinath-Documents-Marsa-Spot/27531c16-4b44-4581-a33e-3fc40e1d50b3/scratchpad/reh/work/spot_rehearsal_src-20261204T235635Z.globals.sql (errors for roles that already exist are expected)
restored /private/tmp/claude-501/-Users-saisrinath-Documents-Marsa-Spot/27531c16-4b44-4581-a33e-3fc40e1d50b3/scratchpad/reh/work/spot_rehearsal_src-20261204T235635Z.dump into spot_rehearsal_restored in 1 s (45 MB)
next: bash tools/ops/db-verify.sh <source-db> spot_rehearsal_restored
fresh-server restore took 1 s
verify: spot_rehearsal_src -> spot_rehearsal_restored
PASS  1 row counts per table (63 lines equal)
PASS  2 schema_migration (21 lines equal)
PASS  3 RLS enable/force flags (63 lines equal)
PASS  4 policies (49 lines equal)
PASS  5 owners and grants (66 lines equal)
PASS  6 schema-only dump (5596 lines equal)
PASS  7 table contents md5 (63 lines equal)
PASS  8 sequence positions (3 lines equal)
summary: 63 tables, 159473 rows, 21 migrations, 49 tables with RLS FORCE, 49 policies
      tenant 9462837e-2040-4c38-9bfc-b1b78d2c15f3: rfq rows total 531, this tenant 19
      as spot_app, no tenant set: 0 rows; tenant set: rfq seen|other-tenant, then companies seen = 19|0 1 
PASS  9 tenant isolation as spot_app
ALL CHECKS PASSED

== 23:56:45 5 refusals (expected to refuse)
  refusing: spot is protected
  refusing: database spot_rehearsal_restored already exists (never overwritten)

== 23:56:45 6 dump as the table owner spot_owner (no BYPASSRLS) under FORCE RLS: expected to fail
  failed as expected: pg_dump: error: query failed: ERROR:  query would be affected by row-level security policy for table "alert" HINT:  To disable the policy for the table's owner, use ALTER TABLE NO FORCE ROW LEVEL SECURITY. 

== 23:56:45 7 object store: copy spot-files -> spot-rehearsal-src, mirror to disk, mirror into spot-rehearsal-restored, compare
copied: 103 objects
rh/spot-files versioning is enabled
backup on disk: 103 files, 3.9M
restored: 103 objects
objects compared: 103
PASS object bytes equal
  object keys referenced by the database: 164
database keys checked: 164, missing in restored bucket: 164
object store timings: copy 0 s, to disk 0 s, back to bucket 0 s

== 23:56:49 done

== 23:56:49 cleanup
dropped database spot_rehearsal_src
dropped database spot_rehearsal_restored
removed bucket spot-rehearsal-src
removed bucket spot-rehearsal-restored
removed throwaway server spot-rehearsal-pg
databases now: (none expected)
```
