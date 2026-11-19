---
type: reference
status: current
summary: "Project overview: what MARSA does, repo layout, how to run, test and deploy it."
known-issues:
  - "The Argus golden test (test:golden) is skipped since D-33; see docs/reference/DECISIONS"
  - "packages/agent, packages/channels and main's chat screens are still in the tree but unwired: docs/plans/STALE-CHAT-CODE"
aliases: ["MARSA", "Project README"]
tags: [marsa/spec, marsa/setup]
---
# MARSA: reads every shipping document, checks them against each other, and runs the work that follows

> [!tip] Start with [[docs/README|docs/README.md]]
> It says which one to three notes to read for your task. This page's layout section is partly out of date; see `known-issues` above.

Reads every document on a sea-freight shipment, builds one canonical record, cross-checks each document against the others and against offline validators, and turns each confirmed discrepancy into a finding with an owner, a deadline and an estimated cost. Around that core it runs a freight forwarder's workflow: a customer enquiry arrives by email and is carried through quoting, booking, documents, customs, trucking and invoicing, department by department, with a person approving anything that leaves the building. It never issues, releases or files anything (SPEC C1).

**What is built (19 Nov 2026).**

- **Documents:** extraction (v1, and v2 behind a switch), per-container review, reconciliation rules R1–R8 and P1, findings with owner, deadline and cost, drafted follow-up messages.
- **Mail:** Outlook / Microsoft 365 (Graph), Gmail and IMAP mailboxes, read-only by default, sending only with a separate consent. A ledger records what became of every mail.
- **Departments and jobs** (`module-workflow`): Sales, Documentation, Operations, Customs, Transport and Accounts. Partner and haulier rate requests, quote reading by rules and a model, comparison by Incoterm, the customer quotation with a margin Sales confirms, late changes, "Mail that needs a person" (show, merge, make a job, ignore), destination tariff, the job page with the original enquiry and a per-day timeline. See [[docs/reference/DEPARTMENTS-AND-SALES]].
- **WhatsApp for staff:** link a number with a one-time code, then ask for shipment and job status. See [[docs/reference/WHATSAPP-CHAT]].
- **Companies:** register, invite people, leave, close, platform operator, purge ([[docs/reference/COMPANY-LIFECYCLE]]).
- **Deployment:** Docker images, Cloud Build and Cloud Run on Google Cloud with Cloud Storage ([[docs/guides/DEPLOY-GCP]]).

Every deviation and judgment call: [[docs/reference/DECISIONS]]. The founding spec ([[docs/reference/SPEC]]) predates most of this; its constraints C1–C8 still bind. All docs: [[docs/README|Docs index]].

## Layout

```
apps/
  api/          NestJS REST API: sign-in sessions (people) or service tokens; every route declares its permission
                src/common/ guards, visibility, HTTP helpers · src/modules/<area>/ one thin controller per area
                (jobs, shipments, documents, findings, mailbox, send, whatsapp, operator, lifecycle, tracking, ...)
                (SQL lives in the packages, except modules/send/outbound.ts, kept next to the only Send route)
  worker/       BullMQ consumers (extract, reconcile) and timers: mailbox reading (Google, Outlook, IMAP), comparing quotes,
                department ticks, the read-again sweep, the deleted-file purge
  web/          Next.js: Today · Review · All shipments · shipment file · Jobs (job page, triage) · Partners · Hauliers ·
                Destination tariff · Receivables · Tracking · Alerts · Messages · Team · Settings · Account · Guided first
                shipment · Help · /operator (platform console)
packages/
  access/               roles, can(), Argon2id sign-in, sessions, invites, service logins, participants, WhatsApp links
  mail/                 .eml/.msg parsing, mail→shipment linking, Gmail, Outlook (Graph) and IMAP connectors, find-a-mail, send door
  kernel/               domain model, field catalogue, normalisation profiles, rule schema,
                        ports, reference data, audit, entitlements, outbound policy gate
  db/                   SQL migrations (RLS, grants, append-only audit), withTenant(), purge
  module-requirements/  Module 1 public API (Qatar import rules; pluggable jurisdictions)
  module-tracking/      Module 2: legs, change history, arrival alerts, Manual and Fake providers, an aisstream live-AIS prototype
  module-workflow/      departments, jobs, hand-off, the Sales workflow and the other departments' automation
  platform/             adapters behind the kernel ports: S3 and Google Cloud Storage, BullMQ, LLM (+ cassettes), OCR, malware scan
  module-consistency/   ingest -> extract -> verify -> reconcile -> findings; rules/ holds R1–R8 + P1 as versioned YAML
  agent/, channels/     main's agentic chat and Telegram adapter: unwired on this branch (docs/plans/STALE-CHAT-CODE)
deploy/                 Dockerfile (api, worker, web, migrate), cloudbuild.yaml, Cloud Run YAML generator (docs/guides/DEPLOY-GCP.md)
services/ocr/           Tesseract and PaddleOCR sidecars
tools/                  dev/ (checks, e2e, mail test module), scripts/ (seed, purge, evals), customs-lookup/
fixtures/golden/        expected findings for the golden-corpus gate
fixtures/llm-cassettes/ recorded model output replayed in CI
fixtures/pdf/           packing list the DB tests upload (not in git; see docs/guides/running-locally.md)
fixtures/corpora/argus/ primary acceptance corpus (Argus, 14 documents; not in git)
fixtures/corpora/synthetic/ secondary corpus (8 shipments; not in git)
fixtures/corpora/qa/    scoring copy of the synthetic corpus + KAPAS B/L (not in git)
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

Dev servers listen on 127.0.0.1 (`HOST=0.0.0.0` to open them to your network). Sign-in, roles, shipment visibility, email and sending: [[docs/archive/BUILD-PROGRESS]]. Mailboxes: [[docs/guides/GOOGLE-SETUP]], [[docs/guides/MICROSOFT-SETUP]], [[docs/guides/ZOHO-AND-IMAP-SETUP]]. WhatsApp: [[docs/reference/WHATSAPP-CHAT]]. Google Cloud: [[docs/guides/DEPLOY-GCP]]. Before customers: [[docs/reference/PRE-DEPLOY-CHECKLIST]].

Process the Argus corpus end to end from the command line:

```bash
pnpm corpus:argus                     # replays recorded model output (no API key needed)
pnpm llm:record                       # calls Claude and records new cassettes (synthetic documents only, D-33)
```

## Tests

`pnpm test` = lint + typecheck + unit + db, against the separate `marsa_test` database (`pnpm test:db:create` once). Tests refuse live network calls unless `MARSA_RECORD=1`. `pnpm test:golden` runs only on request.

| Command | What it proves |
|---|---|
| `pnpm test:unit` | normalisation profiles (W.L.L = WLL = ذ.م.م), Arabic-Indic numerals, date order, check digits (ISO 6346, IMO, IBAN), reference-table honesty, engine semantics, fingerprint stability, classification of all 127 corpus documents, outbound policy gate |
| `pnpm test:db` | RLS fails closed, tenant isolation on every query path, append-only audit, constraint-level dedupe, delta reconciliation, cadence cancellation in the same transaction, retrospective isolation, calibration auto-disable |
| `pnpm test:golden` | Argus lifecycle through the real pipeline: exactly the four planted findings, the WLL variant evaluated as *agreeing*, cut-offs in Busan time. **Skipped since D-33** (no model output may be recorded from the real Argus documents) |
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
