---
type: record
status: current
summary: "21 Nov 2026: one company, 20 mailboxes, a day of mail (6,000) and 100 documents through the real pipeline on Postgres with row-level security: 0 failures, mail p95 39 ms, all documents applied. Model, OCR, mailbox-provider and network time are NOT in these numbers."
known-issues:
  - "Model and OCR service time is not measured: recorded answers replay instantly. The capacity estimate below uses the recorded live latency per call and an ASSUMED share of mails with a document"
  - "Mail arrives all at once here (concurrency 8), not spread over a day or in a morning burst: a burst test against a live mailbox sync was not run"
  - "One Postgres on one laptop; a managed database with a network hop between app and database will be slower per query. Nothing was measured at 10x this size"
tags: [marsa/ops]
---
# Load test: 1 company, 20 mailboxes x 300 mails a day

`apps/api/test/load.db.test.ts` (a smoke size runs with every commit; the full day: `LOAD_MAILS=6000 LOAD_DOCS=100 pnpm exec vitest run --project db load`). Synthetic mail text and the made-up corpus. Real Postgres 16.6 in Docker with row-level security on, the real inbound pipeline (rules-first sorting, jobs, drafts, ledger) and the real document pipeline (upload, malware-scan port, store, read, apply), concurrency 8, one company with 20 mailbox owners. **Verified by running it here.**

| | Result |
|---|---|
| Mails | 6,000 handled in 8.8 s (679/s), 0 failed, p50 6 ms, p95 39 ms, p99 66 ms, max 165 ms |
| What they became | 6,000 ledger rows (one each, no duplicate), 2,400 jobs from the booking and rate requests, 0 messages sent |
| Documents | 100 digital PDFs: all applied, 0 failed, p50 8 ms, p95 159 ms, max 2.25 s (the first one) |
| Isolation at this size | a second company sees 0 of the first company's rows |

**What this does and does not say.** Our own processing and the database are nowhere near a limit at a day's mail for the biggest tenant the brief describes (6,000 mails a day is about 4 a minute averaged over 24 hours). What decides capacity is the model and the OCR service, which are not in these numbers.

**Capacity estimate (ESTIMATED, assumptions stated):** the recorded live latency of the model calls is about 6 s a document for a scan read by Haiku and about 9 to 13 s for a supplier-invoice scan with escalation ([[docs/EVAL_REPORT]]); assume 40% of mails carry one document (a guess: the real share is unmeasured), so about 2,400 documents a day; at the default extract concurrency of 4, 2,400 x 9 s / 4 is about 1.5 hours of worker time a day, with the queue absorbing any burst. A morning burst of 1,500 documents would clear in about 55 minutes. Provider rate limits on the Anthropic account (not known here) and the OCR sidecar's single-process speed are the first things to check in the pilot.

**Next:** run it again against the pilot hosting, with the OCR sidecar and the model live on a sample of 200 scans, and with a mailbox sync, before the pilot.
