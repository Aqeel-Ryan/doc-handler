---
type: record
status: current
summary: "21 Nov 2026: a dump and restore of the development database into a copy, compared table by table, then migrated forward. Passed. The object store and a production backup mechanism were not drilled."
tags: [marsa/ops]
---
# Restore drill, 21 Nov 2026

`tools/dev/restore-drill.sh marsa` against the development database (Docker Postgres 16.6; a real database with the development company's data, 1.7 MB dump). **Verified by running it here.**

| Check | Result |
|---|---|
| Dump and restore into `marsa_drill` | 1 s (2 s with the checks) |
| Row count of every public table | 149 tables, identical |
| Row-level security on the same tables | same 123 tables |
| Migration history (count, last, checksums) | 96 applied, all with a checksum, same in the copy |
| The application role with no tenant set | sees 0 rows of `job` |
| `pnpm db:migrate` on the restored copy | applied the two newer migrations (0092, 0093) cleanly: 98 applied |

**Not drilled (unverified):** restoring the object store (documents); a production backup mechanism (hosting is not chosen); restore time at pilot size (this database is 26 MB; the test database is 633 MB and was not dumped); point-in-time recovery. The drill proves the procedure and that nothing is lost in a logical dump and restore, not that a backup exists in production.
