---
type: reference
status: stale
summary: "Project overview: what MARSA does, repo layout, how to run and test."
known-issues:
  - "Title and status still say \"Module 3\" and \"Phase 1\""
  - "Layout leaves out packages/agent and packages/channels; module-tracking and mail/ descriptions predate the Manual provider, live AIS, Outlook and IMAP"
  - "web/ page list is incomplete (jobs, partners, tracking, messages, settings, /decisions, /sim/whatsapp)"
  - "Describes test:golden as proving the Argus lifecycle; it is skipped since D-33"
aliases: ["MARSA", "Project README"]
tags: [marsa/spec, marsa/setup]
---
# MARSA — Module 3: Document Consistency & Chase Engine

> [!tip] Start with [[docs/README|docs/README.md]]
> It says which one to three notes to read for your task. This page's layout section is partly out of date; see `known-issues` above.

Reads every document on a sea-freight shipment, builds one canonical record, cross-checks each document against the others and against offline validators, and turns each confirmed discrepancy into a finding with an owner, a deadline and an estimated cost. It never issues, releases or files anything (SPEC C1).

**Status: Phase 1** (vertical slice, single tenant). See [[docs/reference/SPEC]] §11 and [[docs/reference/DECISIONS]] for every deviation and judgment call. All docs: [[docs/README|Docs index]].

## Layout

```
apps/
  api/          NestJS REST API: sign-in sessions (people) or service tokens; every route declares its permission
                src/common/ guards, visibility, HTTP helpers · src/modules/<area>/ one thin controller per area
                (SQL lives in the packages, except modules/send/outbound.ts, kept next to the only Send route)
  worker/       BullMQ consumers (extract, reconcile) + mailbox reading on a timer when Google is set up
  web/          Next.js: Today · Review · All shipments · shipment file · Guided first shipment · Team · Account
packages/
  access/               roles, can(), Argon2id sign-in, sessions, invites, service logins, participants
  mail/                 .eml/.msg parsing, mail→shipment linking, Gmail (read-only + Send), Sandbox-safe sending helpers
  kernel/               domain model, field catalogue, normalisation profiles, rule schema,
                        ports, reference data, audit, entitlements, outbound policy gate
  db/                   SQL migrations (RLS, grants, append-only audit), withTenant()
  module-requirements/  Module 1 public API (Qatar import rules; pluggable jurisdictions)
  module-tracking/      Module 2 public API (interface only in Phase 1)
  module-workflow/      departments, jobs, hand-off between departments, and the Sales workflow (docs/reference/DEPARTMENTS-AND-SALES.md)
  platform/             adapters behind the kernel ports: S3, BullMQ, LLM (+ cassettes), OCR, malware scan
  module-consistency/   ingest -> extract -> verify -> reconcile -> findings (this build); rules/ holds R1–R8 + P1 as versioned YAML
fixtures/golden/        expected findings for the golden-corpus gate
fixtures/llm-cassettes/ recorded model output replayed in CI
fixtures/pdf/            packing list the DB tests upload (not in git; see docs/guides/running-locally.md)
fixtures/corpora/argus/  primary acceptance corpus (Argus, 14 documents; not in git)
fixtures/corpora/synthetic/ secondary corpus (8 shipments; not in git)
fixtures/corpora/qa/     scoring copy of the synthetic corpus + KAPAS B/L (not in git)
```

Module boundaries are enforced by ESLint `no-restricted-imports` and by `tools/dev/check-boundaries.mjs` in CI.

## Run it

Requirements: Node 22, pnpm 9, Docker.

> [!warning] Data files are not in git
> After a fresh clone (or a pull that removed them), copy the sample and reference data in by hand from a teammate: the test corpora, the packing list the DB tests upload, the GCC tariff database, the tariff source PDFs and the scanned B/Ls. Without them the tariff panel errors and the DB, tariff and classification tests fail. The full list and where each file goes: [[docs/guides/running-locally#Data files (not in git)|docs/guides/running-locally.md → Data files]].

```bash
cp .env.example .env              # add ANTHROPIC_API_KEY to call the model (synthetic data only — D-08)
pnpm install
pnpm dev                          # infra + OCR sidecars, migrate, seed, then api :4000, worker, web :3000
```

`pnpm dev` runs `pnpm setup:dev` (`dev:infra` with the `ocr` profile: postgres 16, redis, S3/MinIO, Tesseract, PaddleOCR; then `db:migrate` and `db:seed`) and starts the api, worker and web together with prefixed logs. Every step is safe to re-run. The first run builds the OCR images, which takes a while. Sign in with an account from `.local-credentials`. To run the pieces separately: `pnpm dev:infra`, `pnpm db:migrate && pnpm db:seed`, then `pnpm dev:api`, `pnpm dev:worker`, `pnpm dev:web`. The sidecars are only called when `OCR_MODE=live` in `.env`.

Detached, like `docker compose up`: `pnpm stack:up` starts everything in the background (app processes under pm2), `pnpm stack:status` shows containers and app processes, `pnpm stack:logs` tails the app logs, `pnpm stack:down` stops it all.

Dev servers listen on 127.0.0.1 (`HOST=0.0.0.0` to open them to your network). Sign-in, roles, shipment visibility, email and sending: [[docs/archive/BUILD-PROGRESS]]. Google mailboxes: [[docs/guides/GOOGLE-SETUP]]. Before customers: [[docs/reference/PRE-DEPLOY-CHECKLIST]].

Process the Argus corpus end to end from the command line:

```bash
pnpm corpus:argus                     # replays recorded model output (no API key needed)
LLM_MODE=record pnpm corpus:argus     # calls Claude and records new cassettes
```

## Tests

`pnpm test` = lint + typecheck + unit + db, against the separate `marsa_test` database (`pnpm test:db:create` once). Tests refuse live network calls unless `MARSA_RECORD=1`. `pnpm test:golden` runs only on request.

| Command | What it proves |
|---|---|
| `pnpm test:unit` | normalisation profiles (W.L.L = WLL = ذ.م.م), Arabic-Indic numerals, date order, check digits (ISO 6346, IMO, IBAN), reference-table honesty, engine semantics, fingerprint stability, classification of all 127 corpus documents, outbound policy gate |
| `pnpm test:db` | RLS fails closed, tenant isolation on every query path, append-only audit, constraint-level dedupe, delta reconciliation, cadence cancellation in the same transaction, retrospective isolation, calibration auto-disable |
| `pnpm test:golden` | Argus lifecycle through the real pipeline: exactly the four planted findings, the WLL variant evaluated as *agreeing*, cut-offs in Busan time |
| `pnpm lint` | module boundaries + ESLint |
| `pnpm exec tsx tools/dev/e2e.ts` | in Chrome against the running app: screenshots at 1360/390 px, design tokens, keyboard-only sign-in and add-a-shipment, Finance sees "Open" only |

The DB and golden suites need the docker-compose Postgres, migrated.

## About the two corpora

**`fixtures/corpora/argus/` is the one that matters.** It is a complete lifecycle reconstructed around a genuine Globelink bill of lading — KAPAS Korea to Argus Middle East, Doha. LCL, CFS/CFS, freight collect, telex released. Every document agrees with that real B/L: same vessel, container, seal, marks, weights, routing.

Four planted discrepancies, plus one deliberate trap. **Phase 1 is not done until the trap is correctly suppressed** — the certificate of origin reads `ARGUS MIDDLE EAST WLL` where the B/L reads `ARGUS MIDDLE EAST W.L.L`. That must not raise a finding. It is a legal-form punctuation variant, it appears constantly in real Gulf documents, and a system that flags it will drown coordinators in false positives.

**`fixtures/corpora/synthetic/` is for rule fixture regression.** Eight shipments across three layout families and three date formats, including export FCL, reefer, dangerous goods, a letter-of-credit shipment and an import. Ten planted errors and one fully clean control shipment (MRS-4468) where any finding is a false positive. Use it for the golden-corpus CI gate in SPEC §12.

## Caveat on both

These are clean digital PDFs with selectable text. Real booking confirmations arrive as crooked phone photos with stamps across the fields you need.

They measure whether your rules, field mapping and normalisation are right. They do not measure whether your OCR survives contact with reality. Re-run the same scoring over real documents from a Doha forwarder once you have one — the gap between the two scores is your actual OCR problem.

## Not yet in the spec

The HS plausibility rule type we discussed — density bands, unit-value benchmarking against UN Comtrade, chapter-level semantic matching, equipment consistency — is **not** in SPEC.md §5.3 yet. Ask me to fold it in if you want it in Phase 1 rather than bolted on later.

Migrations: applied migrations are never edited, only added to ([[docs/reference/MIGRATIONS-RULE]]); the runner checks a checksum per migration. Dev database state: [[docs/archive/DEV-DB-RESET]].
