---
type: record
status: archived
summary: "29 Oct 2026 check of the dev schema against the migrations. Current reset steps are in running-locally section 7."
aliases: ["Dev DB reset"]
tags: [marsa/ops]
---
# Is the dev database in line with the migrations? (checked 29 Oct 2026)

> [!note] Record of one check
> The current backup, reset and test-database steps are in [[docs/guides/running-locally#7. Stop, reset, clean up]]. Option B below is out of date: `pnpm db:reset` now needs `--yes` and reseeds by itself.

**How it was checked (read only):** a throwaway database was built from the migration files alone, and its schema was compared with the dev database's (`pg_dump --schema-only`). The throwaway database was dropped. Nothing in the dev database was changed.

## Result

- **Migrations 0018 to 0022 (this build): the dev database matches the final files exactly.** 0018 and 0019 were edited after they were first applied, but they were applied to the dev database *after* the edits, so dev has the final text (`pairing_decision` exists, and the app role can DELETE from `replacement_proposal`). The *test* database (`marsa_test`) had the old text and was put right by hand at the time (the rollback script, then re-applying).
- **Older drift, not from this build:** the dev database differs from a fresh build in two places that come from a much earlier version of migration 0003 (and an unrelated `tenant_setting` table that migration 0006's comment mentions):
  1. `rule_override` has extra columns (`enabled`, `severity`, `min_field_confidence`, `lead_hours`, `cost_amount_qar`, nullable tolerance columns) that a fresh build does not have.
  2. A table `tenant_setting` exists (empty, unused; replaced by `company_setting`).
  3. Environment-level differences from how the database was first created (`REVOKE USAGE ON SCHEMA public FROM PUBLIC`, the schema comment).
  Nothing in the app reads those extras. They are harmless today, but a database built fresh from the files is the reference.
- After this fix the migration runner adds a `checksum` column to `schema_migration` the next time `pnpm db:migrate` runs on a database, and records each applied migration's checksum (older ones are adopted with the file's current text).

## If you want the dev database to match a fresh build exactly

Only if you want to; nothing needs it. Two safe ways:

**A. Keep your dev data (recommended if you want to keep shipments and users).** Do nothing to the schema: the extras are harmless. Run `pnpm db:migrate` once so the checksums are recorded. If you want the extras gone anyway, after a backup:

```
mkdir -p backups && docker compose exec -T postgres pg_dump -U postgres -d marsa -Fc > backups/marsa-before-tidy-$(date +%Y%m%d).dump
docker compose exec -T postgres psql -U postgres -d marsa -c "DROP TABLE IF EXISTS tenant_setting;"
docker compose exec -T postgres psql -U postgres -d marsa -c "ALTER TABLE rule_override DROP COLUMN IF EXISTS enabled, DROP COLUMN IF EXISTS severity, DROP COLUMN IF EXISTS min_field_confidence, DROP COLUMN IF EXISTS lead_hours, DROP COLUMN IF EXISTS cost_amount_qar;"
```

(Check `rule_override` is empty or that you do not need those columns first: `select count(*) from rule_override;`.) Restore if anything looks wrong: `docker compose exec -T postgres pg_restore -U postgres -d marsa --clean < backups/<file>.dump`.

**B. Start clean and re-seed (loses dev data: shipments, users, mailboxes).**

```
pnpm db:reset     # drops and re-creates the dev database from the migration files
pnpm db:seed      # the dev tenant, the owner, Sales A and B (writes .local-credentials)
```

Back up first if there is anything you might want (`pg_dump` as above). Mail accounts connected in the app must be connected again.

## The test database

`marsa_test` is rebuilt by the tests and can be reset freely: `docker compose exec -T postgres psql -U postgres -c "DROP DATABASE marsa_test" -c "CREATE DATABASE marsa_test OWNER marsa_owner"`; the next test run applies every migration.
