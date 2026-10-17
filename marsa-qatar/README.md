# MARSA — Module 3: Document Consistency & Chase Engine

Reads every document on a sea-freight shipment, builds one canonical record, cross-checks each document against the others and against offline validators, and turns each confirmed discrepancy into a finding with an owner, a deadline and an estimated cost. It never issues, releases or files anything (SPEC C1).

**Status: Phase 1** (vertical slice, single tenant). See `SPEC.md` §11 and `docs/DECISIONS.md` for every deviation and judgment call.

## Layout

```
apps/
  api/          NestJS REST API (bearer token -> tenant), OpenAPI at /openapi.json
  worker/       BullMQ consumers; WORKER_QUEUES=extract,reconcile selects work
  web/          Next.js: Today · Shipment file · Review queue (Arabic/RTL toggle)
packages/
  kernel/               domain model, field catalogue, normalisation profiles, rule schema,
                        ports, reference data, audit, entitlements, outbound policy gate
  db/                   SQL migrations (RLS, grants, append-only audit), withTenant()
  module-requirements/  Module 1 public API (Qatar import rules; pluggable jurisdictions)
  module-tracking/      Module 2 public API (interface only in Phase 1)
  module-consistency/   ingest -> extract -> verify -> reconcile -> findings (this build)
rules/                  R1–R8 + P1 as versioned YAML
fixtures/golden/        expected findings for the golden-corpus gate
fixtures/llm-cassettes/ recorded model output replayed in CI
test-corpus/            primary acceptance corpus (Argus, 14 documents)
test-corpus-synthetic/  secondary corpus (8 shipments)
```

Module boundaries are enforced by ESLint `no-restricted-imports` and by `tooling/check-boundaries.mjs` in CI.

## Run it

Requirements: Node 22, pnpm 9, Docker.

```bash
cp .env.example .env              # add ANTHROPIC_API_KEY to call the model (synthetic data only — D-08)
pnpm install
pnpm dev:infra                    # postgres 16, redis, S3 (LocalStack)
pnpm db:migrate && pnpm db:seed   # schema, reference data, dev tenant
pnpm dev:api                      # :4000
pnpm dev:worker
pnpm dev:web                      # :3000
```

Process the Argus corpus end to end from the command line:

```bash
pnpm corpus:argus                     # replays recorded model output (no API key needed)
LLM_MODE=record pnpm corpus:argus     # calls Claude and records new cassettes
```

## Tests

| Command | What it proves |
|---|---|
| `pnpm test:unit` | normalisation profiles (W.L.L = WLL = ذ.م.م), Arabic-Indic numerals, date order, check digits (ISO 6346, IMO, IBAN), reference-table honesty, engine semantics, fingerprint stability, classification of all 127 corpus documents, outbound policy gate |
| `pnpm test:db` | RLS fails closed, tenant isolation on every query path, append-only audit, constraint-level dedupe, delta reconciliation, cadence cancellation in the same transaction, retrospective isolation, calibration auto-disable |
| `pnpm test:golden` | Argus lifecycle through the real pipeline: exactly the four planted findings, the WLL variant evaluated as *agreeing*, cut-offs in Busan time |
| `pnpm lint` | module boundaries + ESLint |

The DB and golden suites need the docker-compose Postgres, migrated.

## About the two corpora

**`test-corpus/` is the one that matters.** It is a complete lifecycle reconstructed around a genuine Globelink bill of lading — KAPAS Korea to Argus Middle East, Doha. LCL, CFS/CFS, freight collect, telex released. Every document agrees with that real B/L: same vessel, container, seal, marks, weights, routing.

Four planted discrepancies, plus one deliberate trap. **Phase 1 is not done until the trap is correctly suppressed** — the certificate of origin reads `ARGUS MIDDLE EAST WLL` where the B/L reads `ARGUS MIDDLE EAST W.L.L`. That must not raise a finding. It is a legal-form punctuation variant, it appears constantly in real Gulf documents, and a system that flags it will drown coordinators in false positives.

**`test-corpus-synthetic/` is for rule fixture regression.** Eight shipments across three layout families and three date formats, including export FCL, reefer, dangerous goods, a letter-of-credit shipment and an import. Ten planted errors and one fully clean control shipment (MRS-4468) where any finding is a false positive. Use it for the golden-corpus CI gate in SPEC §12.

## Caveat on both

These are clean digital PDFs with selectable text. Real booking confirmations arrive as crooked phone photos with stamps across the fields you need.

They measure whether your rules, field mapping and normalisation are right. They do not measure whether your OCR survives contact with reality. Re-run the same scoring over real documents from a Doha forwarder once you have one — the gap between the two scores is your actual OCR problem.

## Not yet in the spec

The HS plausibility rule type we discussed — density bands, unit-value benchmarking against UN Comtrade, chapter-level semantic matching, equipment consistency — is **not** in SPEC.md §5.3 yet. Ask me to fold it in if you want it in Phase 1 rather than bolted on later.
