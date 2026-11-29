---
type: reference
status: current
summary: "Applied migrations are never edited, only added to; a checksum per migration enforces it."
tags: [marsa/ops]
---
# Migrations rule

**An applied migration is never edited. It is only added to.**

- Once a migration file in `packages/db/migrations/` has run anywhere (your dev database, the test database, a customer's), its text is frozen. If you find a mistake in it, or want a change, write a **new** migration (the next number) that fixes it, with its own rollback in `packages/db/rollback/`.
- The runner enforces this. Every applied migration is recorded with the SHA-256 of its exact text (`schema_migration.checksum`). When `pnpm db:migrate` starts, and in the test `packages/db/test/migrate-checksum.db.test.ts`, a recorded checksum that no longer matches the file stops the run and names the file. Even a whitespace change counts.
- A migration applied before checksums existed has none recorded. The runner adopts it with the file's current text. That cannot prove it was never edited (this is how the older drift in [[docs/archive/DEV-DB-RESET]] went unnoticed), but from then on it is guarded.
- Fixing a mistake in a migration that has not run anywhere yet is fine; check first (`select name from schema_migration`) on every database you care about.

Why: during the documents build, 0018 and 0019 were edited after they were applied to the test database, and the test database had to be put right by hand. This rule and the checksum make that impossible to do quietly.

## Rollbacks never delete what people made

Every rollback from 0121 on that drops a table or a column, or deletes rows, starts with a guard: it counts what a person made or confirmed (any row in a table it drops, any value in a column it drops, a country profile version a person built on, a declaration pinned to a version) and raises `Cannot roll back NNNN: ...` with the reason, deleting nothing. It looks at every company's rows (it takes row-level security off for the count and puts it back), and it is meant to run inside a transaction. To go back anyway, export what the message names and remove it deliberately, then roll back. Three tests keep this true: `apps/api/test/rollback-guards.db.test.ts` runs the guarded rollbacks against data they must protect, runs every rollback from 0121 on against whatever the other tests left (it must refuse or delete no row), and fails any rollback file that drops or deletes without a guard. A new migration's rollback needs its guard in the same commit.

**Proven against data, not an empty table (29 Nov 2026).** For migrations 0121 to 0127, `rollback-guards.db.test.ts` part 4 puts one row a person could have made in every table those migrations created and every column they added (31 cases, inside a transaction that is rolled back), runs the rollback on it, and requires a refusal that names that table or column and leaves the data as it was. It found that 0122 was not guarded at all (it dropped five columns holding values and turned free-zone and temporary-admission declarations into imports, and its test exemption said "nothing is deleted"): the guard is now in `packages/db/rollback/0122_regimes.down.sql`, the exemption is gone, and the nine 0122 cases fail against the old file. A guard that counts only what a migration's own columns hold still refuses on data the migration itself filled in (0126 sets `trial_used_at` for trials, 0127 sets `regime_confirmed_*` for filed declarations): that is deliberate, the rollback would lose it.

