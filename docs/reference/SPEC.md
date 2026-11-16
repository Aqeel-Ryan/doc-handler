---
type: reference
status: stale
summary: "Founding Module 3 build spec: constraints C1-C8 (still binding), modules, pipeline, phases, what not to build."
known-issues:
  - "Scope predates module-workflow, agent and channels"
  - "Departures recorded in DECISIONS override it (e.g. D-02, D-07, D-33)"
aliases: ["Spec", "Module 3 spec"]
tags: [marsa/spec]
---
# MODULE 3 — Document Consistency & Chase Engine
## Production build specification for Claude Code

**Paste this entire file as your first message in Claude Code, or save it as `docs/reference/SPEC.md` in the repo root and open with: `claude "Read SPEC.md and build Phase 1. Ask me anything ambiguous before you start writing code."`**

---

## 0. What you are building

A production SaaS module for sea freight forwarding companies in Qatar. It ingests every document on a shipment as it arrives, builds one canonical record of that shipment, continuously cross-checks every document against every other document and against external validators, and chases the responsible party until each discrepancy is closed.

This is commercial software sold to companies. It is not a prototype. Every decision below assumes paying tenants, real cargo, and real money at stake when it gets something wrong.

**Read `docs/design/marsa-demo.html` in the repo before writing any code.** It is a 20-second animated mock of the core flow and it defines the product's intent: booking confirmation arrives → reference summary derived from it → every later document checked against that reference → mismatch becomes a finding with a named owner and a deadline → chase drafted → human approves. Build the real thing to that shape.

---

## 1. Non-negotiable constraints

Violating any of these is a bug, not a trade-off.

| # | Constraint | Why |
|---|---|---|
| C1 | **The system never issues, releases, or files anything.** No bills of lading, no delivery orders, no customs filings. It reads, compares, flags, and messages. | A B/L is a document of title. Issuing one wrongly is an uninsurable liability event. |
| C2 | **No WhatsApp scraping, ever.** Outbound and inbound WhatsApp go through the WhatsApp Business Platform via a BSP, on the tenant's own number, with approved templates and recorded opt-in. | Scraping violates ToS and gets numbers banned. Unsellable. |
| C3 | **No client-facing message sends without human approval** for the first 90 days of any tenant. Autonomy is granted per action, per tenant, on evidence. | One wrong message to a customer costs more trust than fifty correct ones earn. |
| C4 | **Precision over recall.** A finding below the confidence threshold is suppressed entirely, never surfaced hedged. | False positives kill adoption faster than missed findings. |
| C5 | **Deterministic code owns the clock. The LLM owns the words.** No model decides whether a deadline has passed or when to escalate. | Arithmetic must not be probabilistic or unexplainable. |
| C6 | **Every verifier must be able to return `cannot_verify`** and route to a human. Never guess. | Explicitly requested, and it is the honest behaviour. |
| C7 | **Tenant isolation enforced in the database**, not only in application code. | A cross-tenant leak of commercial pricing ends the company. |
| C8 | **Data residency in Qatar or the Gulf.** | Qatar PDPL (Law 13 of 2016) and buyer expectation. |

---

## 2. Module boundaries — this must stay sellable separately

Three products share one codebase and one deployment. Each must be independently licensable.

```
packages/
  kernel/            ← shared domain. Depended on by all modules. Sells to nobody.
    shipment model · party model · document model · reference data
    requirement matrix engine · audit · tenancy · entitlements

  module-requirements/   ← MODULE 1: customs requirement lookup
    jurisdiction rules · document requirement resolution
    public API: resolveRequirements(shipmentContext) -> Requirement[]

  module-tracking/       ← MODULE 2: vessel tracking
    provider adapters · milestone normalisation · ETA/exception detection
    public API: track(vesselOrContainer) -> Milestone[]

  module-consistency/    ← MODULE 3: THIS BUILD
    ingestion · extraction · verification · reconciliation
    findings · chase cadence · CRM integration
```

**Rules of engagement between modules:**

- `module-consistency` may import from `kernel` and may call `module-requirements` and `module-tracking` **only through their published interfaces**, never by reaching into their internals.
- Enforce this with ESLint `no-restricted-imports` and a CI check that fails on any cross-module deep import.
- Every module reads its availability from an **entitlement flag** on the tenant record. If a tenant has not licensed Module 2, consistency rules that depend on tracking data degrade gracefully — they skip, they do not error, and the UI says why.
- Module 3 needs the requirement matrix. It gets it from `module-requirements`. If that module is not licensed, Module 3 falls back to a tenant-configured static document checklist per trade lane. Build both paths.

---

## 3. Qatar-first domain model

Build for Qatar properly before generalising. The jurisdiction layer must be pluggable so UAE and Saudi are configuration, not a rewrite.

**Qatar specifics to encode:**

| Area | Detail |
|---|---|
| Customs | Al Nadeeb single window, General Authority of Customs. Hamad Port, Doha Port, Abu Samra land crossing. |
| Free zones | Ras Bufontas, Umm Alhoul (QFZ). Different document set and declaration type from mainland. |
| Attestation | Commercial invoice and certificate of origin require Chamber of Commerce certification and embassy legalisation for many origins. Model it as a requirement with its own lifecycle. |
| Tax | **No VAT in force in Qatar.** Forwarder invoices carry no VAT line. Do not copy a UAE invoice model. |
| Currency | QAR. Pegged at 3.64 to USD — store the rate, do not hardcode it. |
| Calendar | **Weekend is Friday–Saturday.** Suppress sends during Friday prayer, roughly 11:30–13:30 local. Ramadan compresses working hours. Maintain a holiday table. |
| Language | Arabic and English. Customs filings, CR extracts, chamber attestations and permits are Arabic or bilingual; transport documents are English. |
| Entity ID | Qatari Commercial Registration (CR) number. Validate format; full verification may not be publicly available — treat as `cannot_verify` until proven otherwise. |
| Data law | Qatar PDPL, Law 13 of 2016. |

**Counterparty origins that matter for Qatar imports:** China, Korea, Japan, India, Turkey, UAE (re-export), Germany, Italy. Build extraction tuning around documents from these origins.

---

## 4. Architecture

**Stack — use exactly this unless you have a concrete reason and you tell me first:**

- TypeScript end to end. NestJS for API and workers. Next.js App Router for web.
- PostgreSQL 16 as the only transactional store. Row-level security for tenancy.
- Redis + BullMQ as queue transport. **Durable timers live in Postgres**, not Redis — a `scheduled_action` table claimed with `SELECT … FOR UPDATE SKIP LOCKED` on a 60-second tick. Redis is transport; Postgres is truth.
- S3-compatible object store, versioned, for raw documents and evidence.
- Zod schemas defined once in `kernel` and reused for API validation, extraction schemas, OpenAPI generation and DB types.
- Deploy in-region. Azure Qatar Central and Google Cloud's Doha region are the candidates for Qatar residency; AWS has no Qatar region, so `me-central-1` (UAE) or `me-south-1` (Bahrain) are the fallbacks. **Confirm current availability before committing — do not assume.**

**Deliverable shape:** modular monolith. One API service, one worker image with queue selection by env var, one web app. Module boundaries enforced in code so extraction is possible later without a rewrite.

---

## 5. Core pipeline

```
INGEST → EXTRACT → MATCH → VERIFY → RECONCILE → CHASE
```

### 5.1 Ingest

Sources, in build order:
1. **Manual upload** — drag and drop, pick shipment and document type. Build first; it unblocks everything else.
2. **Email** — Microsoft Graph (most Qatari forwarders are on M365), Gmail API, IMAP fallback. Plus a per-tenant forwarding address (`{tenant}@in.<domain>`) for clients who won't grant mailbox scope on day one. Offer folder-scoped access as the middle option.
3. **WhatsApp** — WhatsApp Business Platform via BSP. Tenant's own number and WABA. Inbound media through the same pipeline. Never a shared number.

Requirements:
- Persist the raw MIME or webhook envelope to object storage **before** any processing.
- Dedupe on `(tenant_id, provider_message_id)` and `(tenant_id, attachment_sha256)` with unique database constraints, not application checks.
- Virus scan, MIME sniff, extension allowlist. Page-count guard: refuse to OCR beyond N pages without confirmation.

### 5.2 Extract

```
classify (cheap model + filename/sender/layout heuristics)
  → confidence < 0.80 → human triage queue, pipeline pauses
OCR / layout (pluggable OcrProvider)
  → must support Arabic and bilingual documents with RTL text blocks
structure (LLM, temperature 0, strict JSON Schema per document type)
  → model must return a bounding box reference for every extracted value
  → schema violation: one repair retry, then human queue
validate deterministically  (see §5.3)
  → any failure drives that field's confidence to 0
gate: all critical fields ≥ 0.95 → auto-apply, else ReviewTask
```

Cache extraction results on `document_version.content_sha256` with a **globally unique index**. The same booking confirmation forwarded three times must be extracted once. In a mailbox-ingestion product duplicates are the norm, and extraction is the dominant variable cost.

**Document types for Qatar v1:** booking confirmation, commercial invoice, packing list, shipping instruction, draft B/L, final B/L, certificate of origin, CFS cargo receipt, VGM declaration, arrival notice, delivery order, customs declaration, forwarder invoice, proof of delivery.

### 5.3 Verify — the external validation layer

Every verifier implements one interface and must be able to say it doesn't know.

```ts
interface Verifier {
  id: string;
  field: string;
  verify(value: string, ctx: ShipmentContext): Promise<{
    status: 'verified' | 'failed' | 'cannot_verify';
    detail?: string;
    source: 'offline_algorithm' | 'reference_table' | 'external_api';
    checkedAt: Date;
    evidence?: unknown;
  }>;
}
```

**Tier A — deterministic, offline, free. Build all of these.**

| Verifier | Method |
|---|---|
| Container number | ISO 6346 check digit |
| IMO vessel number | 7-digit check digit algorithm |
| IBAN | ISO 13616 mod-97 checksum. Qatar IBANs begin `QA`, 29 characters |
| UN/LOCODE | Reference table lookup (UNECE, biannual) |
| SCAC | Reference table lookup |
| ISO 4217 currency | Reference table |
| HS code format | Digit count per jurisdiction |
| Date sanity | ETD < ETA, cut-offs before ETD, nothing more than 2 years out |
| Weight plausibility | VGM ≥ tare, gross ≥ net, density within range |
| Arithmetic | Invoice total = Σ lines; package counts consistent |

**Tier B — reference data, needs a licensed or maintained dataset.**

| Verifier | Source | Note |
|---|---|---|
| HS code validity | Qatar / GCC Unified Tariff | Validates the code exists. Does **not** validate it's the right code for the goods — that's classification, and out of scope. Say so in the UI. |
| Vessel name ↔ IMO | Vessel database or Module 2's provider | Catches a vessel name that doesn't match the IMO |
| Port ↔ country | UN/LOCODE | Catches POD in the wrong country |

**Tier C — external APIs where they exist. Build the adapter, accept `cannot_verify` where they don't.**

| Verifier | Reality |
|---|---|
| Qatar CR number | Format validation only unless a verified MOCI lookup is confirmed available. **Default to `cannot_verify`.** |
| UAE TRN | FTA offers TRN verification — build the adapter for the UAE expansion |
| Saudi VAT number | ZATCA offers lookup — same |
| India IEC / GST | Public endpoints exist — relevant since many Qatar imports originate in India |
| EU EORI | Public validator |

**The hard rule:** a verifier that cannot reach its source returns `cannot_verify`, never `verified`. `cannot_verify` on a critical field creates a manual verification task. This is the explicitly requested behaviour and it is also what keeps the product honest.

### 5.4 Reconcile — the rules engine

**Rules are versioned YAML data, not TypeScript branches.** The person who knows whether a tolerance should be 0.5% or 2% is a documentation coordinator, not an engineer, and the rules will change weekly for the first year.

```yaml
id: R2.package_count_invoice_vs_packing_list
version: "1.0.0"
severity: blocking
applies_when:
  all:
    - documents_present: [commercial_invoice, packing_list]
compare:
  left:  { document: commercial_invoice, field: totals.package_count }
  right: { document: packing_list,       field: totals.package_count }
  operator: equals
  tolerance: { type: absolute, value: 0 }
confidence:
  min_field_confidence: 0.95     # below this: suppress entirely, no finding
  combine: min
owner:
  party_role: shipper
  contact_role: docs
deadline:
  from_cutoff: si
  lead_hours: 6
cost_if_unresolved:
  amount_qar: 1100
  note: "B/L amendment ~USD 75 plus manifest correction ~USD 40 plus internal handling."
message:
  template_key: mismatch_package_count_v1
```

**Rule types to support:** `field_compare`, `set_compare`, `computed` (formula across documents), `tolerance_band`, `presence` (required document missing), `temporal` (document vs deadline), `format` (single field vs standard), `strict_text` (verbatim, for LC and attestation contexts).

**Text normalisation profiles** — declared per rule, because this is where false positives come from:

- `strict` — exact after whitespace collapse only. For attestation and LC comparisons.
- `commercial` — case-fold, collapse whitespace, strip punctuation, normalise legal forms (`W.L.L` = `WLL` = `ذ.م.م`; `LLC` = `L.L.C.`). Then exact. **This is the profile that decides whether coordinators trust the system.**
- `descriptive` — token-set similarity with a threshold, for goods descriptions.
- `numeric_text` — strip separators, validate format, exact.
- `cross_script` — Arabic ↔ English entity matching. See §6.

**Execution loop:**

```
reconcile(shipmentId):
  load shipment + all document versions + all extracted fields + deadlines
  for each applicable rule:
      resolve inputs
      if any input missing            → SKIP. Missing data is not a finding.
      if min(confidence) < threshold  → SUPPRESS, log for calibration
      if comparison passes            → satisfied
      else                            → candidate finding, compute fingerprint

  diff against existing open findings:
      new                → INSERT, assign owner, schedule cadence
      no longer present  → CLOSE as resolved, CANCEL cadence (same transaction)
      unchanged          → leave alone, DO NOT re-notify
```

Three points that separate a product from a nuisance:
1. **Missing data is not a finding.** A separate `presence` rule handles the missing document.
2. **Low confidence suppresses entirely**, never produces a hedged finding.
3. **Re-running produces a delta, never a fresh batch of notifications.** Enforce with a unique constraint on `(shipment_id, fingerprint)`.

**Calibration loop:** every finding dismissed as `false_positive` writes to a calibration set. Track a rolling false-positive rate per rule per tenant. Above a ceiling (default 15%), **auto-disable that rule for that tenant** and flag it. This is the mechanism that bounds the product's biggest risk without depending on human vigilance.

### 5.5 Chase — the cadence engine

Cadences are data, like rules:

```yaml
cadence: blocking_finding
anchor: finding.deadline
steps:
  - { at: due-120h, channel: whatsapp, template: docs_request_v1 }
  - { at: due-72h,  channel: whatsapp, template: docs_reminder_v1 }
  - { at: due-48h,  channel: email,    template: docs_reminder_v1, cc: [commercial_contact] }
  - { at: due-24h,  channel: whatsapp, template: docs_urgent_v1 }
  - { at: due-6h,   action: escalate,  to: file_owner, priority: urgent }
stop_when: finding.state in [resolved, accepted, waived]
max_messages_per_contact_per_day: 3
```

**Bundling is mandatory.** Three findings owed by the same contact is one message listing three items, not three messages. Compute at send time across all that contact's open findings within a window.

**Send-window resolution** — one heavily-tested function:

```ts
resolveSendWindow(contact, earliest, latest): Date | null
```

Resolves from the **contact's** country, never the tenant's. Qatar weekend Friday–Saturday; India and China Saturday–Sunday; UAE Saturday–Sunday. Friday prayer suppression. Quiet hours 20:00–07:30 recipient-local. Public holidays per country per year. Ramadan compressed hours from a maintained calendar, never hardcoded.

A `null` return means the message cannot be sent within the permitted window before the deadline → **escalate to a human immediately**, do not send at 02:00 and do not silently skip.

**Message generation:** the model returns **template variables, not prose**. A deterministic post-generation guard then rejects any output containing a date, amount, reference or URL not present in the input context, any commitment language outside an approved template, or any third-party name. That guard is roughly 120 lines and it is the highest-ROI safety component in the system.

**Reply handling:** closed-set classifier returning one of `sending_now`, `already_sent`, `will_send_later`, `cannot_provide`, `dispute`, `out_of_office`, `wrong_person`, `unclear`. `already_sent` searches the mailbox before replying. `dispute` or negative sentiment **stops all agents on that party immediately** and hands to the account owner. `unclear` escalates. Ambiguity always escalates.

---

## 6. Arabic — build it as cross-script entity resolution

Not an OCR toggle. The valuable problem is that `ARGUS MIDDLE EAST W.L.L` on a bill of lading and `أرغوس الشرق الأوسط` on the Qatari CR and the Al Nadeeb filing are the same company with zero characters in common.

Transliteration is not deterministic — `الشركة` appears as Al Sharika, Alsharika, El Sharika, Ash-Sharika across real documents. Consignee name is already among the most expensive fields to get wrong, because a wrong consignee means cargo that cannot be released.

**Build:**
- An `entity_alias` table per tenant: canonical party, plus every observed spelling in both scripts, confirmable by a coordinator in one click so it never flags again.
- A `cross_script` normalisation profile using transliteration candidates plus fuzzy matching, with a confidence score.
- Arabic-Indic numeral handling — `١٧١٫٠٠٠` and `171.000` are the same number.
- RTL-aware layout blocks from the OCR provider.
- Consider Fanar (QCRI/HBKU, Qatar's sovereign Arabic model, supports on-premise deployment) as the Arabic adapter behind the `LlmProvider` port. It is a genuine technical fit and a strong Qatar positioning asset. Keep it behind the port so it is swappable.

**Scope honestly:** Qatar's transport-document chain is English. The Arabic surface is customs declarations, chamber attestations, CR extracts and permits. Arabic matters at the customs reconciliation boundary and becomes unavoidable in Saudi. Build the interface in Phase 1, the full capability in Phase 3.

---

## 7. CRM and FMS integration

Build in this order. The last one works everywhere and ships first.

1. **Generic outbound** — webhooks on every domain event (`finding.opened`, `finding.resolved`, `document.received`, `requirement.satisfied`), plus CSV export in a tenant-configurable column mapping. Unglamorous; works with every system on the market.
2. **REST import** — authenticated endpoint to push shipments in from the tenant's FMS so Module 3 doesn't have to create them.
3. **Named connectors** — Logitude, Logistaas, Shipthis, Magaya, Logi-Sys. CargoWise last, as a project rather than a connector.
4. **Sales-side CRM** — HubSpot and Zoho, for pushing finding activity onto the customer record.

All behind an `IntegrationProvider` port. **No connector is ever required for the product to function.** The moment Module 3 depends on an FMS, onboarding goes from five days to five months.

---

## 8. Data model essentials

Full DDL is yours to write, but these are non-negotiable:

- `tenant_id UUID NOT NULL` on every domain table, with a Postgres RLS policy that **fails closed** when `app.tenant_id` is unset.
- `document_version.content_sha256` — globally unique index (extraction cache).
- `finding` — unique on `(shipment_id, fingerprint)`. Fingerprint = hash of rule id + compared field paths + compared values.
- `finding.state` must distinguish `resolved`, `accepted` (system right, human proceeded anyway), `waived`, and `false_positive` (system wrong). **Only `false_positive` feeds calibration.** Collapsing these destroys the signal that bounds your biggest risk.
- `finding.mode` — `live` or `retrospective`. See §9.
- `extracted_field` — one row per field per document version, carrying value, confidence, page, bbox, and validator status. This is what rules compare and what the UI shows as evidence.
- `scheduled_action` — unique on `(tenant_id, idempotency_key)`, indexed on `due_at` where state is scheduled.
- `audit_entry` — append-only. `REVOKE UPDATE, DELETE` at the grant level.
- `verification_result` — per field per verifier, with status, source, timestamp and evidence. Needed for "why do you think this is valid?"

---

## 9. Retrospective audit mode — build this in Phase 1

The single strongest sales motion: connect read-only to a prospect's mailbox, process 90 days of history, hand them a report showing discrepancies they missed and what they cost.

**Two hard safety requirements, both tested on every commit:**
- `shipment.is_retrospective` and `finding.mode = 'retrospective'` checked in the agent policy gate **and again** in the outbound worker. A historical finding must never be able to message a real client.
- The backfill runs throttled with its own spend budget so it cannot exhaust a tenant's AI ceiling in an hour.

Getting this wrong once — messaging a prospect's customer about a shipment from March — is unrecoverable. Write the test first.

---

## 10. Surfaces to build

**Today** — every finding due in the next 72 hours across all files, ranked by `(deadline proximity × severity × estimated cost)`, one-click chase or approve. This is the coordinator's home screen and the product's daily habit. If this screen isn't excellent, nothing else matters.

**Shipment file** — timeline of deadlines and milestones, document tray, reference summary with per-field tick or flag, findings panel. Every value shows its provenance on click: which document, which page, which region, what confidence, which verifier said what.

**Review queue** — extraction confirmation, keyboard-first, target under 40 seconds per document.

**Approval inbox** — agent-drafted messages awaiting human send, with inline edit.

Arabic RTL support in the interface, not only in documents.

---

## 11. Build order and acceptance criteria

**Phase 1 — vertical slice, single tenant (weeks 1–6)**

- Monorepo, CI, migrations, RLS, audit log, entitlements
- Manual upload → extraction → shipment file
- Tier A verifiers, all of them
- Rules R1–R4 plus `presence` rules
- Findings with evidence and provenance
- Today screen + shipment file + review queue

*Done when:* the 14-document Argus lifecycle corpus in `test-corpus/` is processed end to end, all four planted discrepancies are detected with the correct field named, and the deliberate certificate-of-origin name variant (`ARGUS MIDDLE EAST WLL` vs `W.L.L`) is **correctly suppressed**. That last one is the real test.

**Phase 2 — ingestion and chase (weeks 7–12)**

- Email ingestion, all three paths including the forwarding address
- WhatsApp via BSP, template registry with approval workflow
- Cadence engine, send-window resolution, policy gate, post-generation guard
- Approval inbox, autonomy matrix
- Retrospective audit mode

*Done when:* a booking confirmation arriving by email creates the shipment and its deadlines unaided, a mismatching packing list opens a finding, a chase drafts and sends on approval, and a corrected document closes the finding and cancels the cadence in one transaction.

**Phase 3 — production and depth (weeks 13–20)**

- Multi-tenancy hardening, billing, entitlements per module
- Rules R5–R15, Tier B and C verifiers
- Arabic cross-script entity resolution
- Module 1 and Module 2 interfaces wired
- CRM connectors, generic first
- Qatar customs reconciliation

---

## 12. Testing — this is where production differs from a prototype

| Layer | Requirement |
|---|---|
| **Rule fixture tests** | Every rule against a corpus of real document sets, expected findings asserted. A rule change that alters output on the golden corpus fails the build. **The most important tests in the repo.** |
| **Extraction accuracy** | Held-out labelled set per document type. Nightly. Field-level precision and recall. Regression on a critical field blocks any model or prompt change. |
| **Unit** | Send-window resolution with exhaustive fixtures for Qatar, UAE, Saudi, India, China. Deadline arithmetic. Check-digit algorithms. Normalisation profiles. Fingerprint stability. |
| **Retrospective isolation** | Assert no outbound message is reachable from `mode = 'retrospective'`. Every commit. |
| **Tenant isolation** | Every query path executed under tenant A, asserted zero tenant B rows. Every commit. |
| **Guard adversarial set** | Contexts engineered to induce a hallucinated date or amount. Must catch 100%. |
| **End to end** | Booking confirmation email → shipment created → deadlines set → invoice and packing list arrive → mismatch detected → chase drafted → approved → corrected document arrives → finding closes → cadence cancelled. |

---

## 13. Do not build

Stated so it doesn't creep in:

- Any document generation or issuance
- Customs filing of record
- WhatsApp scraping or any unofficial channel access
- An FMS, a TMS, or a system of record
- Container tracking from scratch — that's Module 2, behind an interface
- HS classification (determining the *correct* code for goods) — validate format and consistency only, and say so in the UI
- A vector database. The queries users actually ask are structured.
- Microservices

---

## 14. First message back to me

Before writing code, tell me:

1. Your proposed repository and package layout
2. The `kernel` ↔ module interface signatures
3. Which OCR and LLM providers you recommend for Arabic and bilingual freight documents, with reasoning
4. Any constraint above you think is wrong, and why

Then build Phase 1.
