---
type: record
status: current
summary: "The 35 tests that were skipped on 21 Nov 2026, each with the reason and what was done: 34 now run (they need a sample PDF, and the Argus set in test-corpus/ is the same file), 1 stays skipped (needs a corpus that is not in the repository)."
tags: [marsa/tests]
---
# Skipped tests (21 Nov 2026)

Before this change the full suite ran **2,660 passed, 35 skipped**. All 35 were skipped for one kind of reason: a test looks for sample data that is kept out of git (`fixtures/pdf/…`, `fixtures/corpora/…`, fetched by data-sync) and skips without it. On a laptop that has the data they run; on CI and on this machine they did not.

The sample PDF those tests use, `05_packing_list.pdf`, is the **same file** as `test-corpus/documents/05_packing_list.pdf`, which **is** in the repository (the Argus set). So the tests now read the synced folder if it is there and otherwise the tracked copy. Result: **2,694 passed, 1 skipped**.

| File | Tests (block) | Count | Why skipped | Now |
|---|---|---|---|---|
| `apps/api/test/sending.db.test.ts` | reply detection | 2 | needs `fixtures/pdf/05_packing_list.pdf` | runs, passes |
| `apps/api/test/google.db.test.ts` | dry run | 1 | same | runs, passes |
| | reading after Start | 7 | same | runs, passes |
| | write whitelist | 2 | same | runs, passes |
| | expired or revoked token | 1 | same | runs, passes |
| `apps/api/test/duplicates.db.test.ts` | duplicate upload warning | 1 | same | runs, passes |
| `packages/module-consistency/test/reconcile.db.test.ts` | ingest | 4 | same | runs, passes |
| `…/retry.db.test.ts` | retry extraction | 5 | needs the Argus documents folder `fixtures/corpora/argus/documents` | runs (reads `test-corpus/documents`), passes |
| `…/requeue.db.test.ts` | documents stuck "being read" | 7 | needs `fixtures/pdf/05_packing_list.pdf` | runs, passes |
| `…/duplicates.db.test.ts` | a file uploaded before | 4 | same | runs, passes |
| `…/classify.unit.test.ts` | heuristic classification over both corpora (the 127-document count and one test per file) | 1 | needs **both** corpora, `fixtures/corpora/argus` and `fixtures/corpora/synthetic`; the synthetic one (the made-up MRS shipments) is not in the repository | **still skipped** |

`tariff-lookup.unit.test.ts` (7 tests) also skips without the customs lookup database, but that file is present on this machine, so it was not among the 35; on a machine without it, those 7 skip too.

## What would unskip the last one
Fetch both corpora with data-sync (`fixtures/corpora/...`). Nothing in the code needs changing. It is not worth faking: the test's whole point is the 127 real and made-up documents.
