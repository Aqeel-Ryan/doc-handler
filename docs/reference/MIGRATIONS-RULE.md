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
