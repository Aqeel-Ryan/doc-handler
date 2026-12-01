---
type: record
status: current
summary: "Phase 0 audit (19 Nov 2026): stack, modules, integrations, data model, ranked gaps, Logentic-parity mapping and a proposed phase plan."
known-issues:
  - "Written from reading the repo, not from running it: nothing here was executed. Items marked 'not verified' need a check before relying on them"
  - "Table list is taken from CREATE TABLE statements in migrations 0001-0048, so tables later dropped or renamed may appear"
aliases: ["Architecture audit", "Phase 0 audit"]
tags: [marsa/ops, marsa/plan]
---
# MARSA architecture audit (Phase 0)

19 Nov 2026. Branch `outlook-connector`, commit `51a6cb6`. Read-only audit for the Logentic-parity brief. No feature code was written. Sources: the code, `docs/reference/DECISIONS.md` headers, `docs/records/MARSA-BUILD-OVERVIEW.md`, migrations, `.github/workflows/ci.yml`, `deploy/`.

> [!note] Where the brief and the repo differ
> - The brief says "Marsa-Qatar repo root". This checkout is `NewGenOS`. `marsa-qatar/` inside it holds only `fixtures/llm-cassettes`. I have not touched git remotes or the copy-to-doc-handler workflow.
> - The brief says Telegram is an existing integration. It is **not wired**: main's Telegram/WhatsApp chat code is unwired after the merge and queued for deletion ([[docs/archive/STALE-CHAT-CODE]]). Only the outlook-connector WhatsApp code is live, and it is blocked on Meta business verification (`docs/WHATSAPP-PLAN.md`, since deleted).
> - The brief's Section 5 lists "four open decisions". The audit could not find them in one place; the five I can identify are in Section 8.

## 1. Stack

| Concern | What exists |
|---|---|
| Language / repo | TypeScript, pnpm 9 workspace, Node 22. `apps/{api,web,worker}`, `packages/*` (12), `services/ocr`, `tools/*` |
| API | NestJS 10 on Express; one thin controller per area (30 controllers); every route declares a permission (`@Need`, `@AnyUser`) |
| Web | Next.js 15 (React 19), App Router, route groups `(app) (auth) (guided) (agent) operator`. Proxy route with CSRF. Leaflet map |
| DB | PostgreSQL 16, raw SQL via `pg` (no ORM). Migrations `0001`-`0048` in `packages/db/migrations`, rollbacks in `packages/db/rollback`, checksum guard ([[docs/reference/MIGRATIONS-RULE]]) |
| Tenancy | `tenant_id` on every table, `FORCE ROW LEVEL SECURITY`, policy `tenant_id = app_current_tenant()`, set per transaction by `withTenant()`. Second layer: per-person shipment visibility via `app.user_id` / `app.shipment_scope`. App and owner DB roles are separate |
| Queue | BullMQ on Redis 7. Worker app consumes extract, reconcile, mailbox sync, sales follow-ups |
| Storage | S3 / MinIO, plus a GCS adapter |
| LLM | `@anthropic-ai/sdk` only. Cassette record/replay for CI (`LLM_MODE`). Separate models for extract, classify, vision. No second provider |
| OCR | `OcrProvider` interface (kernel). `RoutingOcr`: PDF text layer first, image OCR for scans. Sidecars: Tesseract and PaddleOCR in docker. Preprocess, raster, crop helpers. Bake-off note: [[docs/plans/OCR-BAKEOFF]] |
| Auth | Argon2id passwords, sessions, invites, service tokens, forgot-password, separate operator console with its own session and audit. Rate limiting present in auth. CSRF on the web proxy |
| Hosting | `deploy/Dockerfile` (4 targets), `cloudbuild.yaml` pushing to `me-central1` Artifact Registry, Cloud Run service YAML generator. Last commit is "gcp deployment code" |
| CI | `.github/workflows/ci.yml`: boundaries, eslint, typecheck, migrate, unit, db. Golden suite skipped since D-33 |
| Tests | 139 test files: unit, db (real Postgres), golden (skipped), browser checks in `tools/dev` |

## 2. Modules and maturity

| Area | Where | Maturity |
|---|---|---|
| Document check (ingest, extract v1/v2, verify, reconcile, findings, chase) | `packages/module-consistency` | **Solid.** Rules R1-R9 + P1 as YAML, ISO 6346 check digit, Arabic-Indic numerals, W.L.L. normalisation, review queue, calibration auto-disable, retrospective isolation |
| Customs requirement lookup | `packages/module-requirements`, `tools/customs-lookup`, SQLite tariff file | **Partial.** Pluggable by jurisdiction, GCC tariff DB (not in git). No `verified_by` / `verified_at` on rules (rule 2 of the brief) |
| Vessel tracking | `packages/module-tracking` | **Thin.** `TrackingProvider` interface, Manual and Fake providers, AISstream adapter. No carrier or container events, no milestones beyond legs. [[docs/records/TRACKING-OPTIONS]] says the owner has not chosen a vendor |
| Departments, jobs, Sales, Ops, Customs, Transport, Accounts | `packages/module-workflow` | **Broad, uneven.** Enquiry to quote (`quote-model`, `quote-charges`, `partner-quotes`), freight partners, customs declaration draft (0029), invoices and payments, late requests, triage. See [[docs/reference/DEPARTMENTS-AND-SALES]] |
| Mail handling | `packages/mail`, `module-workflow/sales/{inbox,triage,inbound,late*}` | Connectors for Google, IMAP/SMTP, Microsoft (Outlook) behind one `MailConnector` contract. Sending is isolated in `@marsa/mail/send` and a test (`no-auto-send`) guards it. Unmatched list, hand-over, jobs exist (0034-0045). Whether every "one-owner" behaviour in the brief matches is not verified |
| Login and RBAC | `packages/access` | Roles: owner, manager, documentation, sales_manager, finance, viewer, staff (department). `can()` matrix, participants, per-shipment visibility. No declarant, coordinator, or ops-manager role |
| Agent / chat | `packages/agent`, `packages/channels`, `apps/api/.../whatsapp` | Cards, intake, snapshot, push, policy gate. WhatsApp wired but unverifiable on a phone. Telegram code present, unwired |
| Operator console | `apps/web/app/operator`, `platform_operator` | Company lifecycle (close, 30-day purge), platform audit |

## 3. Integrations

| Integration | State |
|---|---|
| Microsoft Graph / Outlook | Built (`microsoft.ts`, `outlook-sync.ts`, migration 0025). Not verified: webhook subscriptions and renewal, delta sync, shared mailboxes, Sent-folder auto-close. Reading `partner_reply` suggests some reply capture exists |
| Zoho / generic IMAP + SMTP | Built (`imap*.ts`, `smtp.ts`, autoconfig, net-guard for SSRF). IDLE vs polling not verified |
| Gmail | Built, read-only plus Send. Leave as is |
| WhatsApp Cloud | Webhook, link-by-code, commands, 24h-window template fallback in `whatsapp-cloud.ts`. Blocked on Meta verification. No template management screen |
| Telegram | Adapter and long-poll code exist, unwired. Docs say it was the working channel before the merge |
| Anthropic | Sole LLM |
| AISstream | Live AIS for vessels |
| OCR | Tesseract, PaddleOCR (self-hosted) |
| Malware scan | ClamAV or noop |
| TMS, port system, carrier APIs, payments, SSO | None |

## 4. Data model (from migrations)

- **Tenancy and people:** `tenant`, `tenant_directory`, `tenant_counter`, `tenant_entitlement`, `company_setting`, `company_department`, `app_user`, `auth_credential`, `auth_session`, `auth_token`, `service_account`, `shipment_participant`, `user_notice`, `platform_operator`, `platform_session`, `platform_audit`
- **Shipment and documents:** `shipment`, `shipment_leg`, `shipment_contact`, `shipment_expected_document`, `document`, `document_version`, `extraction`, `extracted_field` (has value_raw, value_norm, confidence, page, bbox, block_ids, source), `ingest_envelope`, `replacement_proposal`, `review_task`
- **Checks:** `finding`, `verification_result`, `deadline`, `rule_override`, `rule_tenant_state`, `calibration_event`, `pairing_decision`, `suppressed_candidate`, `entity_alias`, `party`, `contact`, `scheduled_action`, `lane_checklist`, `leg_time_history`
- **Mail and channels:** `mailbox`, `mailbox_registry`, `mail_message`, `mail_link`, `mail_unmatched`, `inbound_mail`, `inbound_triage`, `message_draft`, `outbound_message`, `channel_registry`, `channel_message`, `channel_link_token`, `person_channel`, `whatsapp_link`, `whatsapp_link_code`, `whatsapp_seen`, `chat_intake`, `agent_case`, `agent_decision`
- **Workflow and money:** `job`, `job_event`, `job_handoff`, `job_mail`, `job_message`, `job_charge`, `late_request`, `freight_partner`, `partner_lane`, `partner_quote`, `partner_reply`, `partner_reply_attachment`, `customer_quote`, `customer_invoice`, `invoice_payment`, `customs_declaration`, `transport_order`, `haulier_area`, `destination_tariff`
- **Reference and housekeeping:** `ref_currency`, `ref_dataset`, `ref_fx_rate`, `ref_scac`, `ref_unlocode`, `audit_entry`, `purge_record`, `document_family` (0005)

Missing for the brief: file as an abstraction over modules (today `shipment` plays that role), reference-number sequences per module (only `tenant_counter`), module entitlements beyond three flags, tasks table separate from `job`/`review_task`/`finding`, rate sheets, surcharges, sanctions, billing, rule verification fields, learning examples, tenant calendars.

## 5. Gaps, risks and tech debt (ranked)

1. **No MFA, no SSO, no email verification flow found** (grep). Brief requires TOTP and Entra SSO. Auth changes need your approval.
2. **Audit log is append-only but not tamper-evident.** No hash chain found. Reads of sensitive data are not audited.
3. **Entitlements are three flags** (`consistency`, `requirements`, `tracking`) via `dbEntitlements`. Whether every route/job enforces them is not verified. The brief needs eight modules, plan, limits and dates.
4. **ApprovalGate does not exist as one service.** What exists: `assertMayMessage` (policy.ts, finding-based), a send isolation test, `humanApproved`. Needs generalising to all outbound types before any new channel is added.
5. **i18n is a hand-rolled dictionary** in `apps/web/lib/i18n.ts` with `Lang = 'en' | 'ar'`. No RTL (`dir`) handling found, no lint rule against hard-coded strings, no bilingual PDFs.
6. **No observability stack** (no logger, tracing, metrics, error tracking found). No ops dashboard. No backups or restore runbook in the repo.
7. **CI is thin**: golden suite skipped (D-33), no Playwright run in CI, no eval regression gate, no dependency or security scanning, no load test.
8. **Stale docs and dead code:** `README.md` and `DECISIONS.md` have known-issues; main's chat code is dead until deleted; `PRE-DEPLOY-CHECKLIST` lists dev shortcuts that must go (for example `ALLOW_DEV_PASSWORD_RESET`).
9. **Single LLM vendor and single-region assumption.** Data residency for LLM processing is undocumented.
10. **Tracking has no real data source** and no container/milestone model.
11. **Tariff DB, test corpora and PDFs are not in git**, so a fresh clone fails DB tests.
12. **Role model mismatch** with the brief (no declarant who alone can mark a declaration filed; no coordinator).

## 6. Mapping: Logentic capability to MARSA

| # | Logentic capability | MARSA today | Builds on |
|---|---|---|---|
| 2.1 | Five-stage pipeline per email | Partial | `inbound_triage`, `module-consistency/ingest`, `sales/inbound` |
| 2.2 | Cross-module Tasks with 3 tabs, activity feed | Partial | Today screen, `homeData` "needYou", `job`, `finding`, `review_task`, `audit_entry` |
| 1 | Inbox triage, multi-mailbox, intent classes | Partial | `triage.ts`, mail connectors; intent list narrower than brief |
| 1 | Container numbers ISO 6346 | Exists | `kernel/iso6346.ts` |
| 2 | Bookings from email | Partial | `sales/enquiry`, `sales/customer`, `chat_intake`; no booking record or ready-to-book queue |
| 2 | Client master match, dedupe tool | Partial | `party`, `entity_alias`, W.L.L. normalisation; no merge screen |
| 3 | Quotes: partner quotes, charges, basis | Partial | `quote-model`, `quote-charges`, `customer_quote`, `partner_quote`, `shipment_margin` (0047), `destination_tariff` |
| 3 | Rate sheets, surcharges, FCL/LCL tables, branded PDF, win-rate | Missing | |
| 3 | Quote follow-up | Partial | `sales/followups.ts` |
| 4 | Doc extraction, 15+ types, cross-check | Exists (strong) | `module-consistency`, [[docs/reference/DOCUMENT-FIELDS]]. Types missing from catalogue: CMR, AWB, sea waybill, DG declaration, phyto/health certs |
| 4 | Evidence per field (page, bbox, snippet) | Exists | `extracted_field`; snippet column not seen |
| 4 | Scan-grade pipeline (deskew etc.) | Partial | `image-preprocess.ts`, Paddle sidecar; quality on phone photos unmeasured |
| 4 | Forwarded-chain isolation | Partial | `sales/forward.ts` |
| 4 | Learning from corrections | Missing | review edits stored (`source='human'`) but not used as few-shot |
| 5 | HS suggestion, duty | Partial | `module-requirements`, `tariff-lookup`, `customs.ts` |
| 5 | Declaration draft | Partial | `customs_declaration` (0029), `declaration.ts` |
| 5 | Sanctions, dual-use, origin pref | Missing | |
| 6 | Import clearance, bonded warehouse | Missing | |
| 7 | Tracking: milestones, ETA deviation, hold alerts | Partial | `module-tracking`, `leg_time_history`, `alerts`; no container events or customs status |
| 7 | Customer milestone notifications | Missing | `outbound_message` can carry it |
| 8 | Client contact drafts, duplicate prevention | Partial | `message_draft`, `outbound_message`, `scheduled_action` (cadence) |
| 9 | Purchase invoice vs rate | Missing | `customer_invoice`, `invoice_payment`, `job_charge` are sales side only |
| 9 | Draft sales invoice from file | Partial | `accounts.ts`, `customer_invoice` |
| 10 | Port system adapter | Missing | |
| 11 | Alex chat over data | Partial | `packages/agent` + WhatsApp, RBAC via `can()` |
| 11 | Build with Alex | Missing | |
| 12 | TMS adapters (CargoWise etc.) | Missing | |
| 2.4 | Trial, metering, plans | Missing | `tenant_entitlement`, register flow |
| 2.4 | Demo tenant, scenario player | Partial | `db:seed:demo`, `seed:agent-demo`, `/sim/whatsapp` |
| 2.4 | Public tools | Missing | |
| 4 | Business week, holidays | Partial | `deadline`, `luxon`, session timezone; Sun-Thu calendar not found |
| 8 | Entitlements per module | Partial | `tenant_entitlement` |
| 8 | Tenant isolation | Exists | RLS + db tests |
| 8 | Audit export, hash chain | Partial | `audit_entry`, `/audit` page |

## 7. Extras kept and wired in

WhatsApp, Telegram (after re-wiring decision), Zoho/IMAP, Gmail, one-owner mail items, sales-manager visibility, Arabic, and requirement lookup are all kept. The Channels layer (Phase 2) would sit on `packages/channels` (`channel_message`, `person_channel`) and absorb the WhatsApp controller and the Telegram adapter.

## 8. Decisions you own (to become tenant settings with safe defaults)

1. Save mail text only on hand-over, or never.
2. Operations vs Documentation role (merge or keep both).
3. Sales coordinator vs Sales manager.
4. Rules-first vs AI-first mail sorting.
5. Shared mailboxes for pilots.

I need your answers, or I will ship the safest default for each (save text only on hand-over; keep both roles; coordinator added as a separate role; rules-first; shared mailboxes off).

## 9. Proposed phase plan

The brief's 10 phases stand, with these changes from the audit:

- **Phase 1 first step:** generalise `assertMayMessage` into `ApprovalGate` with the failing-without-approval test, then entitlements (8 modules), then roles. Reuse `job`/`finding`/`review_task` through a read-only `task` view instead of a new table.
- **Phase 1 also:** delete the dead chat code per [[docs/archive/STALE-CHAT-CODE]] and decide Telegram wiring.
- **Phase 2:** add audit hash chain, MFA and email verification here or in Phase 1 (needs your approval: auth change).
- **Phase 5 before 7:** tracking has no data source; the vendor choice in [[docs/records/TRACKING-OPTIONS]] blocks it.
- **Each phase** adds its CI gates (Playwright, eval) so CI grows with the code.
- **Reality check on scope:** 10 phases here is many months of work for one team. Phases 1-3 are the first sellable product (Inbox + Documents), as the brief says.

## 10. What I need before Phase 1

1. Confirm this repo (`NewGenOS`) is the right root.
2. Section 8 answers.
3. Approval to change auth (MFA, verification, later SSO).
4. Telegram: re-wire as the internal channel, or leave WhatsApp only until Meta verification clears?
5. Tracking vendor choice, or approval to ship manual and email-status fallback only.
