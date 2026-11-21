---
type: plan
status: current
summary: "Running log of the Logentic-parity build: done, in progress, blocked, decisions needed."
aliases: ["Progress"]
tags: [marsa/plan]
---
# Progress

> **Where I am (21 Nov 2026, end of session):** Part A (model routing) of the resume brief is built and committed; **Parts B (air and road quotes) and C (Phase 10 hardening) are not started**. Restart me for them. Details below.

## Part A: model routing (21 Nov 2026; migration 0092; D-54)

[[docs/guides/model-routing]]. Tags: verified = run and passed here; estimated = computed, not read from a console; unverified = not run.

1. **Routing table** (verified by unit tests): task, primary, escalation, triggers for 13 tasks (your 12 plus the existing partner-quote on Sonnet). Haiku 5.5 primary everywhere except HS suggestion and declaration draft (Sonnet 5.5). Sonnet escalation for structure (scan), vision, supplier invoice (scan), hard forwarded threads, ambiguous line match. **Opus is refused** unless `LLM_ALLOW_OPUS=1`; the Sonnet-to-Opus server-side refusal fallback in `claude.ts` is removed. **HS suggestion, declaration draft and invoice-line match have no model call site yet** (configured only).
2. **Per-field escalation** (verified on synthetic): triggers low confidence, OCR-vision conflict, noisy page (`LayoutDoc.noisyPages`), and a completeness check (a critical field a scan's first read left empty). `failed_check` on stored values and `arabic_handwriting` are **not detected** (no classifier). The model is logged per field (`extracted_field.read_model`, `escalated_because`). Escalation can now replace a disagreeing first read, always held for a person (changes D-43, recorded in D-54).
3. **Prices** (built in, overridable, verified by tests; **unverified against the pricing page**: they are the numbers in your brief): Haiku 0.10/0.50 up to 100k prompt tokens and 0.50/2.50 above, Sonnet 2/10, batch half price. `LLM_PRICES`, `LLM_BATCH_DISCOUNT`, `.env.example`.
4. **Eval** ([[docs/EVAL_REPORT]], routing section; gate `routing.golden.test.ts`): 50 synthetic documents in Haiku-only, Sonnet-only and routed modes, accuracy, tokens, cost and latency per task. **Result, not good news:** supplier-invoice scans 133/152 Haiku, 138/152 Sonnet, **134/152 routed**; the 18/190 target is **not met** (routing recovers 1 of 19; the rest are OCR text errors on low-resolution scans and a wrong value Haiku was certain about). Digital documents and classification: 100% in every mode. Routing costs about 2x Haiku on scans, Sonnet alone about 17x (estimated). Recorded Sonnet paths: **489 live calls on synthetic data, Haiku 793,954 in / 179,712 out, Sonnet 965,520 in / 141,932 out, about $3.52 estimated** ([[docs/records/RECORDING-USAGE]]; check the console). Thresholds are marked uncalibrated: synthetic; calibration is END-CHECKLIST F14. **Not done:** a Sonnet or routed run for mail sort, status mail, Alex and Build with Alex.
5. **Batch API** (verified against a fake client only; **unverified live**): `runBatch`, `readMany`, recorded with `batch = true` at half price, refused without a usage sink; wired into the sorter eval (`LLM_BATCH=on`). Other eval scripts, backfills and scheduled reports are not switched over (reports make no model calls today).
6. **Ops dashboard** (verified: DB test, typecheck): operator console **Model cost** per company, task and model, cost per request, ceiling `LLM_COST_CEILING_PER_REQUEST`, hourly worker check writing a platform-audit row and a log line. The alert reaches no person: END-CHECKLIST F14. No browser test of the new page yet.

**Next, in order:** (a) vision escalation: page image to Sonnet for the fields a trigger names, and a same-value-in-two-fields check, to actually move the 18/190; (b) Sonnet/routed runs for the four JSON-reader tasks (use `LLM_BATCH=on`); (c) Part B air and road quotes; (d) Part C Phase 10 hardening.

**Brief gap:** `docs/reference/LOGENTIC-PARITY-BRIEF.md` is not in the repository (nor anywhere on this machine); I worked from your pasted summary and this file. If it exists elsewhere, put it back before Parts B and C, which cite its §3 and §10.


> **Phase 1 is DONE (19 Nov 2026).** 1,904 unit + database tests pass, 0 fail; eslint 0 errors; typecheck, module boundaries and the web build are clean; accuracy gate armed (120/120 on 10 synthetic shipments, 12/12 on the scanned one). Next: Phase 2.

Phase plan and audit: [[docs/records/ARCHITECTURE-AUDIT]]. Updated at the end of each step.

## Decisions recorded (19 Nov 2026)

- Root repo is NewGenOS. Mail text: always keep extracted fields + source snippets; full body only for shipment mail that becomes an item; never non-shipment mail. Documentation merges into Operations. Sales coordinator is a separate role (margins hidden unless a tenant setting allows). Rules-first sorting with AI in shadow mode and an agreement report. Shared mailboxes on for pilots (document the Exchange Online application access policy). Auth: TOTP MFA + email verification in Phase 1, remove dev shortcuts; Entra SSO later. Old Telegram code deleted, rebuilt internal-only in Phase 2 on `packages/channels` through ApprovalGate. Tracking: Manual + email-status parsing + AISstream; vendor deferred. Stop for a pilot review after Phase 3.

## Phase 1 order

1. ApprovalGate — **done** (code + tests; db test not run, see blocked)
2. 8-module entitlements enforced on every route and job, with 403 tests — **done** (migration 0050; `ModuleGuard`; every route declares a module or `@Platform()`; worker passes, mail sync and extract/reconcile jobs check the module; `/me` returns `modules`, the sidebar hides the rest). 403 and job tests are written but need a database to run. Not done: per-module home pages and the post-login landing rule
3. Roles — **done** except the UI: Documentation role renamed Operations (migration 0051 moves users, invites and the deleted-by note; the six department *functions* are untouched); Sales coordinator added (assignment table, visibility through the shipment RLS function, `margin.view` permission, tenant setting `coordinator_sees_margins`, margins stripped from the Sales panel response); API: `/team/coordinators`. **Not done:** Team page UI to assign coordinators and the margin toggle; Customs declarant role (you did not mention it; the brief wants only a declarant to mark a declaration filed. Tell me if you want it)
4. Task view — **done**: `GET /tasks` merges problems, review items, mail items and jobs into Needs you / Waiting on others / Ready to send, filtered by module and by the person's visibility; page at `/tasks`. Rows have module, reference, client, specific title, one-line explanation, route, age. It reads the owning tables; nothing new is stored. Not done: owner avatars and names, bookings/quotes-specific titles, merging the old Today screen into it
5. MFA + email verification; remove dev shortcuts — **done in code, needs a database run**: migration 0052; TOTP (checked against the RFC 4226/6238 vectors) with encrypted secrets, recovery codes, a 5-attempt challenge, optional company-wide requirement; emailed confirm-your-address and password-reset links (single-use, hashed); dev password reset, `API_TOKENS` removed; production start refused with any dev setting (`assertSafeAuthConfig`). Sign-in and Account pages updated. **Needs you:** an SMTP service for the emails (`SYSTEM_MAIL_URL`) and a generated `MFA_KEY` ([[docs/EXTERNAL_DEPENDENCIES]]); SSO later as agreed. Existing people are exempt from email confirmation; new ones must confirm before they can sign in again.
6. Golden/eval gate in CI — **armed (19 Nov 2026), with a hole**. D-33 blocked the Argus gate (real bill of lading, so no cassettes, test skipped); D-50 replaces it with a gate on the synthetic corpus. Baseline committed: 24/24 fields found on the 2 shipments that have recorded model output. **8 of 10 shipments, including the scanned one, have no cassettes**, so they read nothing in replay and are listed as unmeasured; the scan gate currently measures nothing (0/0). Recording them calls the Anthropic API (paid, synthetic data only, allowed by D-33): `LLM_MODE=record pnpm llm:record`, then refresh the baseline. Your say-so needed for the spend
7. Tariff DB, corpora, PDFs to a private GCS bucket in me-central1 + fetch script — **tooling done, bucket is yours to create**: `pnpm data:fetch | data:manifest | data:push` (SHA-256 checked, path-safe, `push` refuses a bucket outside me-central1; planning code unit-tested). `tools/data/manifest.json` lists only the one file this machine holds (the tariff database). **You (or whoever holds the Argus/qa corpora, `fixtures/pdf/05_packing_list.pdf`, the tariff PDFs and the scanned B/Ls) run `pnpm data:manifest` then `pnpm data:push`**, after creating the bucket with the commands in [[docs/guides/running-locally]]. CI does not fetch yet: it needs a Google service account or workload identity you set up; say so and I will add the step
8. Delete dead chat code (STALE-CHAT-CODE) — **done**: `packages/agent` and `packages/channels`, the unwired controller, worker loops, web screens, tests, scripts, fixtures and chat docs are gone; unit tests are now all green (1265 pass; the 4 that failed before were these). Left, because they need your yes or a check: migrations 0032 to 0036 (tables nothing uses; a drop migration is destructive), shared files that may hold chat-only code, and cassettes only the agent tests used. [[docs/plans/STALE-CHAT-CODE]] lists them. `crop.ts` kept (reusable for showing where a value was read). A new `packages/channels` is created in Phase 2

## Also done in Phase 1

- Your five decisions as company settings (migration 0053, `GET/POST /settings/policies`, Owner only): mail text kept (`items_only` default / `on_handover_only` / `never`), AI sorting (`shadow` default / `off` / `active`), shared mailboxes (on). **Stored only**: they take effect when the Inbox work (Phase 3) reads them; the shadow-mode logging and the agreement-rate report are built then. Operations/Documentation merge and the Sales coordinator are done (step 3). The Exchange Online application access policy steps are in [[docs/guides/MICROSOFT-SETUP]] §4b, flagged for the customer's administrator to confirm against Microsoft's current guidance.

## Phase 2 (started 19 Nov 2026)

Design: [[docs/plans/PHASE-2-DESIGN]]. 1. Real-scan intake — **done and run end to end** (`pnpm real:intake | real:check | real:eval`; lossless removal of photo location, redaction checklist, answer-key format, OCR-only scoring on the local sidecar, privacy guard tests). Tried on made-up files (a skewed scan and a photo with fake GPS and a rotation flag): location removed, rotation kept, both read 100% by the local OCR. 2. Channels layer, 3. Telegram internal, 4. scan pre-processing, 5. evidence boxes, 6. review UI — **designed, not built**. Waiting on you: the 0032–0036 table decision (one proposed drop migration, not run), a Telegram bot token, and your ~50 real scans.

### Phase 2, step 2: Channels layer (done 19 Nov 2026)

[[docs/guides/channels]], D-51. Migrations 0058 (drop of the agent prototype tables, after row counts: all zero everywhere), 0059 (channels), 0060 (grants). `packages/channels`: Telegram and WhatsApp adapters (transport only), identity binding, fixed tools, 24-hour rule and template path, files held then filed, polling worker (`apps/worker/src/telegram-poll.ts`), Account cards. Not built: Telegram alerts/digest/approve-by-two-taps, customer WhatsApp sends, template screen. The old WhatsApp-only tables (0048) are unread and kept; dropping them needs a yes.

### Phase 2, steps 1 and 3 to 5 (done 19 Nov 2026)

- **Telegram:** webhook mode in production (secret-token header check, same duplicate guard, handled before the reply because Cloud Run may stop the instance); long polling for local dev only. Both described in [[docs/guides/channels]]. Migration 0061 dropped `whatsapp_link`, `whatsapp_link_code`, `whatsapp_seen` (pre-approved, rollback and test like 0058 to 0060).
- **Labelling:** every accuracy report says SYNTHETIC ONLY (`corpus` is in the baseline; comparing different corpora is refused); real-scan reports say REAL SCANS.
- **Pre-processing:** every page is read both ways, cleaned (smooth if the file measures noisy, flatten the light, straighten) and as it arrived, and the reading with the higher mean word confidence is kept; which one won is recorded per page ([[docs/records/OCR-PATH-CHOICE]], `OCR_PATH_LOG`). The rule "never below no clean-up on any case" holds on all 40 synthetic cases ([[docs/records/OCR-PREPROCESS-AB]]): 100% everywhere, including the speckle cases the clean-up alone lost (69% and 76% for the earlier clean-up, 93% for the cleaned reading alone on moderate speckle). It holds as far as the engine's confidence tracks correctness, which is only shown on made-up pages. `NOISY_ABOVE` = 6 ([[docs/records/OCR-NOISE-CALIBRATION]]). Faults found on the way and fixed: the noise check ran after the light step, which hides speckle; the first threshold sat on the fixtures' own noise. Recordings of the scanned shipment redone twice; the accuracy gate passes. Real photos: [[docs/END-CHECKLIST]] F2.
- **Evidence and review:** a source snippet per field (`extracted_field.snippet`, migration 0062), boxes drawn on the page, the reviewer's corrections stored as company-scoped examples (`extraction_example`).

### Phase 3 (done 19 Nov 2026; reopened for six fixes the same day and closed again; Phase 4 follows)

- **Inbox:** an item is an `inbound_triage` row with exactly one owner (migration 0063). It starts with the mailbox owner (else the company Owner). Take it, hand over (to a person, or to a team: the member with the fewest open items), hand back, close with a reason (handled, not shipment mail, duplicate, or not something MARSA does with a category; only the owner or an Owner/Manager closes). Every step is an event. The person handed an item gets an Alert and becomes a participant of its shipment. Pages `/inbox` and `/inbox/unmet` (monthly report of "not something MARSA does" by kind).
- **Sorting:** ten kinds and a priority, rules first (English and Arabic), written to the `inbound_mail` ledger. A model sorts in shadow mode (`mail_sort_shadow`, `GET /inbox/agreement`) and only replaces the rules when the owner sets the policy to `active`. The mail-text policy is now enforced at item creation (`items_only` keeps up to 20,000 characters, never for non-shipment mail; `on_handover_only` fetches it at hand-over; `never`).
- **Documents:** six new types, `cmr`, `air_waybill`, `sea_waybill`, `dg_declaration`, `phytosanitary_certificate`, `health_certificate`: labels, issuer, deadline anchor, title classification, field lists from existing field paths only, marked not reviewed (nothing is called missing on them until reviewed). Type-specific facts (UN number, class, treatment) are not catalogue paths yet and land in other_details.
- Not done: a live model sorter is not wired to the API (the port and the shadow logging are tested with fake models); the Inbox does not yet include shared-mailbox application access (needs the customer's Entra app, END-CHECKLIST section G).

### Parity report: brief §2.3 items 1 (Inbox), 4 (Documents), 8 (Client contact)

Status is **done** (built and tested), **partial** (built, with a stated gap) or **not done**. "Test" names the test that shows it; a gap says what is missing and why. Every number below is from synthetic data unless it says otherwise.

| # | Capability | Status | Test or evidence | Gap or note |
|---|---|---|---|---|
| **1. Inbox** | | | | |
| 1.1 | Ten intent classes and a priority, English and Arabic, rules first | done | `packages/module-workflow/test/inbox-intent.unit.test.ts` | Rules score 95% (40/42) against the authors' labels on the 42 synthetic mails ([[docs/records/MAIL-SORTING-EVAL]]). |
| 1.2 | A model sorts beside the rules (shadow), owner can switch it on, agreement report | done | `apps/api/test/inbox-sorting-cassettes.db.test.ts` (42 recorded Haiku answers, real agreement 95%); `inbox-items.db.test.ts` (shadow / off / active, failures change nothing) | The model scored 100% on mails the authors labelled and wrote: that says the set is easy, not that real mail is. Real numbers come from `GET /inbox/agreement` on real mail. |
| 1.3 | Numbers quoted in the body: job reference, containers, B/L, booking | done | `inbound.unit.test.ts` ("the numbers a customer quotes"), `inbox-facts.unit.test.ts` | |
| 1.4 | Vessel, voyage, ETD and ETA from the body | partial | `inbox-facts.unit.test.ts`, `inbox-items.db.test.ts` (facts stored, quoted history not read) | English wording only; an Arabic mail gives its numbers but not vessel or dates. Rules, no model: a value not clearly there is left out. |
| 1.5 | Pre-alert handling | done | `inbox-items.db.test.ts` ("a pre-alert on a job we hold goes on its timeline", "summary, facts and routing") | A pre-alert on a held job is written on its timeline for Operations and never changes the job (by design: a person confirms a changed date). An unmatched one becomes an item. |
| 1.6 | Shipment mail the Sales flow sets aside is not dropped | done | `inbox-items.db.test.ts` (an unmatched pre-alert becomes an item) | Found by this audit: it was logged as noise. A request for a price or booking that Sales judged not to be one stays set aside: that is Sales' own call. |
| 1.7 | Routing: one-line summary, urgency, suggested team | done | `inbox-facts.unit.test.ts`, `inbox-items.db.test.ts`, e2e hand-over to a team (preselected) | The item starts with the mailbox's owner; the team is a suggestion a person confirms (no automatic assignment, by design). |
| 1.8 | One owner; take, hand over (person or team with the fewest open items), hand back, close with a reason | done | `inbox-items.db.test.ts`; e2e `inbox.spec.ts` in English and Arabic | |
| 1.9 | Item metadata follows shipment scope (sender, subject, job) | done | `apps/api/test/inbox-visibility.db.test.ts` (list, search, counts, module home, unmet report, by id, older routes) | Mail linked to a shipment through a document upload rather than a job counts as unmatched (Owner, Manager, Operations only). |
| 1.10 | Mail text kept only as the company policy says | done | `inbox-items.db.test.ts` | `on_handover_only` fetches the text at hand-over through the mailbox (not covered by a test: needs a live mailbox, see END-CHECKLIST). |
| 1.11 | Unmet-requests monthly report | done | `inbox-items.db.test.ts`, `inbox-visibility.db.test.ts`, e2e | |
| 1.12 | Forwarded-chain isolation: a forward keeps its content, quoted history is never read as new | done | `inbound.db.test.ts` ("quoted history is not read as new", "a customer forwarding an enquiry keeps its content"), `inbox-items.db.test.ts` (facts ignore the quoted part) | |
| 1.13 | Shared mailboxes | partial | policy stored; [[docs/guides/MICROSOFT-SETUP]] §4b | The Exchange application access policy and a live test need the customer's Entra app (END-CHECKLIST G). |
| **4. Documents** | | | | |
| 4.1 | Types: CMR, air waybill (MAWB/HAWB, airports, flights, pieces, chargeable weight, handling codes), sea waybill, DG declaration (UN no., class, packing group, proper shipping name, flash point), phytosanitary and health certificates, VGM | done | `packages/module-consistency/test/parity-docs.unit.test.ts` (schema, parsing, validators) | Marked reviewed against hand-written synthetic responses. |
| 4.2 | Cross-checks against the B/L, invoice and packing list: parties, weights, packages, containers, seals | done | `parity-docs.unit.test.ts` (consistent sets raise nothing; planted differences found on the right rule); rule R10 seals new; R1 to R9 widened | |
| 4.3 | Air pieces against packages, chargeable weight never below gross, DG fields in the standard form | done | `parity-docs.unit.test.ts` | The DG checks are about the form of the entry (four-digit UN number, packing group I to III, class 1 to 9), not about what may be shipped. |
| 4.4 | A model reading these types | done on synthetic | `parity.golden.test.ts` ([[docs/records/PARITY-EVAL]]): 7 types, 35 files (a PDF and four degraded scans each), Haiku recorded: 96% of values found overall, PDFs 100%, scans 91% to 97%; misses are packing groups and seals on the worst scans | Made-up documents only. Real documents of these types are unmeasured. Tokens: [[docs/records/RECORDING-USAGE]]. Finding on the way: the recording wrapper had no v2 path, so the first recording was discarded and redone. |
| 4.5 | Evidence per field and boxes on the page; corrections kept as examples | done | `evidence.unit.test.ts`, `evidence.db.test.ts`; e2e (open a document, click a value, see where it was read, boxes drawn) | |
| 4.6 | Scans: clean-up before OCR, Arabic | partial | [[docs/records/OCR-PREPROCESS-AB]], [[docs/records/OCR-NOISE-CALIBRATION]], `preprocess-steps.unit.test.ts` | Synthetic pages only. Real phone photos are the open question (END-CHECKLIST F, F2). |
| **8. Client contact** | | | | |
| 8.1 | Status question answered with a draft from live data | done | `status-reply.db.test.ts` | Vessel, voyage, ports, dates (and that one moved), last update and its source; nothing made up where nothing is held. |
| 8.2 | Duplicate-send prevention | done | `send-claim.db.test.ts` (Sales messages), `apps/api/test/sending.db.test.ts` ("a double click or a retry cannot send twice"), `compose.db.test.ts` | |
| 8.3 | Nothing sends itself | done | `apps/api/test/no-auto-send.unit.test.ts` | |
| 8.4 | Chase escalation: reminder drafted after 48 hours, a second after 48 more, then the people with the job are told, once | done | `chase.db.test.ts` | Also done earlier: payment reminders then "please call" (`accounts.db.test.ts`), late-change escalation (`inbound.db.test.ts`). |
| 8.5 | Draft the client email when something is missing or does not agree | done | `correction.unit.test.ts` (a correction request to the party that issued the document, one message per party), `bookings.unit.test.ts` (the booking questions) | Drafts only; sending is `send-claim.db.test.ts` above. |
| 8.6 | Customer on WhatsApp | partial | `apps/api/test/channels.db.test.ts` | Needs Meta setup (END-CHECKLIST C). |

## Phase 9: billing, trial, demo, public tools, onboarding (21 Nov 2026; migrations 0086 to 0088)

- **Billing and metering** ([[docs/guides/billing]]): plans and limits as data with no price invented (only the technical trial and an internal plan come with the system); one request defined and its edge cases tested (threads, duplicates, forwards, attachments, auto-replies, bounces, chat); the meter is at the mailbox sync, the dropped .eml, chat and the forwarded address; quota with overage billed or blocked, held requests recorded and not read; user and mailbox limits; usage page (EN/AR); operator API for plans, assignment, trial extension and manual invoices from plan rows only; a payment provider interface with only "manual".
- **Trial** ([[docs/guides/trials]]): starts at email confirmation, 3 days, 25 requests, one user, erased after a grace period by a scheduled owner-connection script with a confirmation email.
- **Onboarding** ([[docs/guides/onboarding]]): a unique inbound address, a secret-protected endpoint, a first shipment made for a first forwarded document, and a guided /start page.
- **Public tools** ([[docs/guides/public-tools]]): Incoterms 2020, demurrage and detention, ROI with a shareable link, consignment note template; no sign-in, nothing calls the API.
- **Demo company and scenario player** ([[docs/guides/demo]]): ten scenarios through the real pipeline, fictional data, banner.
- **Not built:** a payment provider (card or debit); the inbound mail provider and domain for forwarding; scheduling of the trial erasure; a "missing VGM" alert (no such rule exists); the export declaration inside the demo scenario.

## Before Phase 9 (21 Nov 2026; migrations 0084, 0085)

1. **Supplier invoices from email:** a new `supplier_invoice` document type (schema, evidence boxes, title cues), 3 made-up carrier/terminal/haulier invoices as PDF and 4 scans each in `test-corpus-parity` with Haiku and OCR recordings (usage in [[docs/records/RECORDING-USAGE]]), in the parity golden gate (PDFs 100%, scans lower; see [[docs/records/PARITY-EVAL]]). The worker, or a button, makes one purchase invoice per applied document, matches it, compares the lines and raises tasks; unusable documents are shown to Accounts. The mail is also filed by the reference of a job on a shipment. Form and CSV stay. Tests: `supplier-invoice-email.db.test.ts` (email through the real mail and document pipeline to tasks), a unit test of the title cues, and an EN+AR E2E journey. [[docs/guides/invoices-insights-alex]]
2. **Alex picks its tool with the model** (Haiku, validated, rules as fallback): 71 made-up EN/AR questions, [[docs/records/ALEX-TOOL-CHOICE-EVAL]].
3. **Build with Alex reads the request with the model** against a strict schema for the 5 setting types; invalid or out-of-scope becomes a change request; Owner approval unchanged. 44 + 18 held-out requests, [[docs/records/ALEX-BUILD-EVAL]].
4. **Alert delivery** to a person's own Telegram and/or email, per user and per kind, with a daily digest; **Telegram two-step approval** of the two customer drafts through the Send route and ApprovalGate (D-52).
5. **Chromium in the production image** and a CI job that renders a bilingual quote inside it (`tools/scripts/pdf-smoke.ts`).
6. **Skipped tests:** 35 listed with reasons in [[docs/records/SKIPPED-TESTS]]; 34 now run.

## Phase 8: Invoices, Insights, Alex, Build with Alex (21 Nov 2026; migration 0083)

[[docs/guides/invoices-insights-alex]]. Nothing is posted or sent without the ApprovalGate.

- **Supplier invoices:** recorded by form/CSV, matched to the job by reference, compared line by line with agreed costs, differences as tasks, duty/tax lines flagged and re-billed at cost, posting through `purchase_invoice_post`.
- **Insights:** seven per-module reports, visibility and `margin.view` respected, scheduled snapshots.
- **Alex:** eleven fixed tools, run as the person, citations, drafts and own tasks only, never sends.
- **Build with Alex:** custom columns, saved views, scheduled reports, alert rules, message templates; preview, plan impact, Owner approval (`config_change`); code requests logged only. Approved templates are used by the payment reminder and status update drafts.
- Tests: purchase, insights and Alex DB suites, EN+AR E2E (`e2e/specs/phase8.spec.ts`).

## Before Phase 8 (20 Nov 2026; migrations 0081, 0082)

- **Ports by UN/LOCODE** on rate-sheet import, jobs and margin rules, with the company's own aliases; uncertain names are suggestions a person confirms (wizard and job), saved as aliases; lanes match by code only. Quote tests re-run with mixed name/code sheets (23 + 2 PDF tests).
- **Quotation PDF from HTML** in headless Chromium: Arabic and Latin mix on one line (40HC, QAHMD, references, amounts, Latin company names inside Arabic), an Arabic summary table runs right to left; still sell price only.
- **AIS:** a discovered MMSI is a suggestion until a person confirms it on the leg; an IMO from the documents is preferred; no cross-check problem on an unconfirmed vessel.

## Phase 7: Quotes (20 Nov 2026; migrations 0077 to 0079)

[[docs/guides/quotes]]. No live carrier rates, none claimed.

- **Rate sheets from the company's own Excel/CSV** through a wizard (sheet pick, column mapping, per-row validation report, import), FCL and LCL, surcharges, validity dates, versioning.
- **Cost build** from the sheets only: FCL per container, LCL per W/M with the sheet's minimum, surcharges by basis, Incoterm-aware, missing rates reported not filled in; each number points at its sheet line. Built quotes are partner quotes, so the existing compare, choose, customer quotation and Accounts flow works.
- **Margin rules** (customer / lane / line / mode), most specific wins, suggested not applied, hidden from roles without margin.view; **bilingual branded PDF** (Noto Sans + Naskh, branding settings, company-written terms only; no cost, margin or partner on it).
- **Contract-rate expiry alerts** (setting), **expired** quotations, **archive and win rate**, and the **booking made on acceptance** (draft, once). Follow-up drafts were already ApprovalGate-gated (chase); tested.
- **Screens in English and Arabic**: Rate sheets, Margin rules, Quote archive, Quotation branding; Sales panel gets Build from sheets, margin suggestion, PDF.
- **Not built:** live or multi-carrier rates (by decision), UN/LOCODE port matching, mixed-script lines in the PDF, rate sheets in other formats than xlsx/csv.

## Before Phase 7 (20 Nov 2026; migrations 0075, 0076)

- **Backups:** `pnpm backup` writes a verified git bundle of all branches to iCloud Drive (`MARSA-backups`, newest 10 kept); END-CHECKLIST F8 covers iCloud being unavailable.
- **Qatar rules:** the hard-coded `jurisdictions.ts` is deleted. Its four rules are rows in the rules store (migration 0075), UNVERIFIED until a person confirms them ([[docs/records/QATAR-RULES-PROVENANCE]]); document requirements are now read from the store; new companies start with none. The CSV format gained country, free_zone, key, label, satisfied_by, basis.
- **Status mails:** the one wrong fact in the first 21 was an inferred "discharged" (the mail said the box was on the quay). Sanity checks (ISO 6346, no future actuals, ETA not before ETD, nothing a year off) now run before anything is offered; the prompt now forbids inferring a later step. Re-scored: rules + model 19/21, **0 wrong**; the 2 misses are one mail ("put on board") that the model declines to call a departure and that goes to a person. Several fixture container numbers had invalid check digits and were corrected.
- **Sanctions XML:** UN consolidated list and OFAC SDN importers (own safe XML reader), preview with the date the file states, per-row report, versioning; synthetic fixtures only. IMO matches with or without the prefix.
- **AIS:** automatic watching of every active leg, with MMSI typed or learned, bounded discovery, reconnect backoff and a cap; provider limits documented in [[docs/guides/tracking]] (several unverified).

## Phase 6: Customs, sanctions, bonded (20 Nov 2026; migrations 0073, 0074)

[[docs/guides/customs-sanctions]]. No list and no customs rule is shipped.

- **Rules only from the company.** `customs_rule_set`/`customs_rule` uploads (HS prefix, direction, procedure, documents, permits); the Customs screen shows them with their source line, or **No rule configured**. Duty comes from the tariff database; no line: the same words.
- **Sanctions.** Importer (CSV/JSON, preview, per-row report, version/date, supersede, duplicate-file guard); Arabic/English matching (normalisation, consonant skeleton, word-order-free, identifier match, vessel by IMO); every screening stores the list versions and dates; hits with decisions (false positive / released, a reason in words, the person's name); the **ApprovalGate refuses every outbound approval on a shipment with an open hit**, and a structural test fails if a gate is built without the guard; only the Owner or a named *sanctions officer* decides. Worker timer + rescreen on every import. Tests on synthetic data: 23 API tests, 10 matcher tests.
- **Customs procedure and bonded cargo**: procedure, warehouse and the date the person was given; one reminder alert per job and date (window is a company setting). Declaration kind (import, bonded entry/release, transit, re-export).
- **Declaration pack** (text + CSV) for the declarant to enter by hand; refused while a hit is open; audited. Only the declarant records it as filed (already so; re-tested). MARSA submits nothing.
- **Screens**: `/sanctions`, `/customs-rules` (English and Arabic), a Sanctions panel on the shipment file, procedure/rules/pack on the Customs panels, Team toggle for the sanctions officer; alerts `sanctions_hit` and `bonded_due` in both languages.
- **Not built**: publishers' own list formats (XML/SDN), a calibration of the matcher on real names, electronic filing (by decision), duty calculation beyond the printed rate.

## Phase 5 follow-ups (20 Nov 2026; migrations 0071, 0072)

- **Actual against estimated.** Actuals (departed, arrived, discharged, gate-out, delivered): the first report is kept, a contradiction is flagged (conflict), never overwritten. Estimates (ETD/ETA): every report is kept in `eta_report`; the current one is the newest from the most trusted source, order set by the company (default manual > carrier > port > ais, Owner changes it, `/tracking/source-trust`); a change goes through the leg history and fires the ETA-deviation alert. Once the actual is known estimates no longer move the leg. Tests: `tracking-estimates.db.test.ts`.
- **Removing a milestone recalculates the leg times** from what remains (another actual, else the current estimate; with neither the times stay).
- **Status mails: rules first, then Haiku** through the same JSON reader as the mail sorter (`status-mail-ai.ts`); the model's answer is validated (kind, date, every number must be in the mail). 29 synthetic EN/AR mails, recorded: [[docs/records/STATUS-MAIL-EVAL]]; replay gate `status-mail.golden.test.ts`. A status mail with no usable reference becomes an Inbox item (`statusMailToInbox`), never dropped.
- **Every alert kind is translated** (Alerts screen rewritten onto the dictionary; customs_hold and milestone rows now render properly); `apps/web/test/alert-kinds.unit.test.ts` fails if a kind in the database constraint lacks English or Arabic.
- **Customer notices by channel.** Client preference email / WhatsApp / both (Clients page); drafts follow it. WhatsApp to a customer: sending is OFF (`WA_CUSTOMER_SENDING`, Meta verification), needs the ApprovalGate (`customer_notification`), Sandbox off, and WhatsApp's 24-hour rule (text inside the window, the approved template outside, nothing with neither). Telegram is never a customer channel. Tests: `customer-whatsapp.db.test.ts`, structural test updated.
- **AIS cross-check.** The existing AISstream messages are kept (declared ETA, position); a disagreement beyond the company's alert hours opens a problem on the shipment (TRACKING.ais_eta_disagreement), closes itself when AIS agrees again, and never touches the ETA. AIS can never become an estimate source. Only vessels watched on the Tracking page feed it (no standing subscription yet).

## Phase 5: Tracking and the port adapter (20 Nov 2026)

[[docs/guides/tracking]]. Migration 0070 (additive): milestones, the port-event queue, port settings, pre-notifications.

- **Milestones** with the facts the brief lists (booking confirmed to delivered, customs held / inspection / released): one row per fact, duplicates ignored, conflicts (different time by more than 12 h) reported and never overwritten, out-of-order warned. Departed and arrived move the leg's times through the same history and ETA-deviation alert. A hold or inspection alerts the people on the shipment at once. Tests: `tracking-port.db.test.ts`.
- **Port events from four sources, one queue:** status mails (read by rules, only facts kept), a CSV with a per-row report, a person, a sandbox script; proposed events wait for a person to confirm, dismiss or tie to a shipment. A shipment matches only when exactly one holds the number. Tests: `port.unit.test.ts` (mail reading, dates, CSV), the API test above.
- **Customer notices:** an arrival, discharge, release or delivery makes one draft status update (nothing sent), with the journey data we hold.
- **Port adapter interface** (`PortSystemAdapter`): manual, csv, sandbox work; `pcs` refuses plainly until the company has access ([[docs/EXTERNAL_DEPENDENCIES]]). Settings screen holds only the names of environment variables. Pre-notifications (container, PIN, plate, slot, terminal) are versioned and exported as a pack through the ApprovalGate; the adapters are in the structural approval test.
- **Screens in English and Arabic:** `/tracking/events`, `/tracking/shipments/:id`; 6 more browser steps.
- **Not built:** a live port system (needs access); carrier tracking APIs (no vendor, by decision); customer notifications by WhatsApp (drafts go through the same approval rules as email, not wired to the chat channel); email-status parsing is rules only (no model).

## Phase 4: Bookings (started 19 Nov 2026; first cut, see "not built yet")

[[docs/guides/bookings]]. Migration 0068 (additive): client master, gap-free references, bookings, TMS push log and settings.

- **Email to booking:** from an Inbox item (or by hand) a booking is made in the same step as its shipment file (native mode: the booking IS the file). The cargo and route are read by the same reader Sales uses, the parties (shipper, consignee, notify; English and Arabic labels) and CR/tax numbers from the text, the packages from "460 cartons". Tests: `bookings.unit.test.ts`, `bookings.db.test.ts`.
- **Client master:** matched on CR/tax number (certain), a known address or mail domain, and the name with legal-form noise removed (W.L.L., LLC, Ltd, ذ.م.م); a similar name is only ever a candidate and a person chooses. Duplicates are listed for an admin to merge (the loser keeps its row and points at the winner). Arabic and English spellings of one client are joined through aliases: there is no guessing between scripts.
- **What is missing:** a list that says whose answer it is (the client's, or a person's here), one drafted email asking only for what the client owes, three tabs: To review, Waiting on client (after "I sent it"), Ready to book. Nothing is sent.
- **Push:** `native` (booked; the file is its own), `file` (JSON and CSV), `rest` (JSON, Idempotency-Key, https only), `cargowise` (XML message template supplied by the customer). Only Owner, Manager and Operations (`booking.push`); the person pressing Book is the ApprovalGate approval for the exact content; one push per booking and content; three attempts with a short backoff on that approval, then "Sync failed" and Retry (a new approval). Secrets are never stored: settings name an environment variable. The adapters are in the structural approval test.
- **References:** `BK-26-00001`, gap-free and concurrency-safe per company, module and year (eight at once: no gaps; a rollback gives the number back).
- Tests: DB (`bookings.db.test.ts`, 22), API (`apps/api/test/bookings.db.test.ts`: visibility, permissions, the exact-content approval), browser (`inbox.spec.ts`: start from an Inbox item, choose the client, book; a booking with gaps waits on the client; English and Arabic).
- **Not built yet:** reading a packing list's lines into the booking is code and tested only at the schema level (needs a packing list read on the file); a client-master CSV import; booking from WhatsApp and Telegram; a booking-to-quote link (Quotes is Phase 7); the CargoWise XML itself (EXTERNAL_DEPENDENCIES); domain events (`booking.created`) are written as booking events, not yet published to other modules.

## Phase 1 follow-ups (done 19 Nov 2026)

- **Tests isolated:** db/unit tests read only `.env.test` (or the committed `.env.test.example`), never `.env` (`loadEnv` under vitest). `pnpm test:unit` + `pnpm test:db`: **1891 pass, 0 fail**; eslint 0 errors; typecheck and boundaries clean.
- **MFA** code and tests kept; company requirement stays OFF; `MFA_KEY` optional while off (a production start no longer needs it; turning the requirement on without it is refused).
- **Customs declarant** role (migration 0054): `declaration.file` is theirs alone (not the Owner's). A Customs team member still prepares and records inspection/duty/release. A declarant must be put in the Customs department to work a job.
- **Jobs need Quotes or Bookings, not Inbox:** with neither, a shipment-looking mail becomes an item for a person, other mail is ignored and not stored, and a person cannot turn the item into a job (`job-modules.db.test.ts`).
- **Module home pages** at `/modules/<code>` (own numbers, queue, actions; 403 for a module the company lacks), sidebar lists only the company's modules, **post-login landing** rule (own choice, else role, else the only module, else Tasks; migration 0055; `/` redirects there; "Where you start" on Account). The URL is `/modules/<code>`, not `/app/<code>`: the app has no `/app` prefix and moving every page under one is a separate job.
- **Tasks** show an owner avatar (initials) for jobs that have an assignee; **Team page** has a Sales coordinators section (tick the managers each works for; margin toggle).
- **Deletion check:** nothing imports `@marsa/agent` or `@marsa/channels`; the live WhatsApp path (controller registered, `packages/access/src/whatsapp.ts`, `Whatsapp.tsx`, migration 0048, `WA_*`) is intact and its 10 db + unit tests pass.
- **Every task has an owner** (migration 0056). Default order: the person assigned by hand, else the shipment's operations owner (`POST /shipments/:id/ops-owner`), else the assignee of a job on it, else its first participant, else the company Owner; a deactivated person falls through to the next. Problems, review items, mail items and jobs all follow it; reassign with `POST /tasks/:id/assign` (Owner, Manager, Operations, team members) or the owner dropdown on Tasks; avatar always shown.
- **Customs declarant is a capability as well as a role** (migration 0057): roles are single-choice, so an Owner, Manager or anyone can be *granted* "Can record declarations as filed" on the Team page, keeping their own role. Tested: an Owner granted it records a filing (and is refused again once revoked).
- Still open: the `insights` module has no pages.

## Recording (19 Nov 2026), for the Anthropic console

- Scanned shipment: 30 calls, 112,046 in / 31,576 out. Other 7 shipments: 98 calls (all text extraction on `claude-haiku-5-5`), 469,804 in / 192,963 out. **Total 128 calls, 581,850 in / 224,539 out.** 327 model + 19 OCR cassettes now committed.
- Caveat on the 100%: the metric is "is the right value among those read from any document", on clean synthetic documents and one synthetic scan. It guards against regression; it does not predict real phone photos. Real scans: the intake path in Phase 2.

## Pre-pilot checklist

- [ ] **Turn on the MFA requirement and set `MFA_KEY` in Secret Manager before any real customer data.** Until then the company-wide requirement stays OFF and `MFA_KEY` is optional, so development and review run without it. The code and tests are kept.

## Blocked / needs attention

- **Database run done (19 Nov 2026):** migrations 0049–0053 apply; `pnpm test:db` 558 pass, 3 fail. The 3 are local `.env` settings, not code: `google.db` x2 (fails identically on the previous commit; `.env` has `GOOGLE_*`/`MAIL_TOKEN_KEY` set) and `login.db` cookie `Secure` (passes with `COOKIE_INSECURE_DEV` unset). The 1 earlier-named "missing" items are fixed.

- This machine has no Docker or Postgres running and `pnpm install` is incomplete (`@google-cloud/storage`, `@marsa/agent` links missing), so **db tests and a full typecheck have not been run here**. Unit tests and typechecks of the packages I touched pass.

## Notes

- Module mapping used: inbox = mailboxes, triage, late requests; documents = review, findings, shipment file checks, extract and reconcile jobs; quotes = Sales flow (partners, sourcing, customer quote); bookings = transport/haulage; customs = HS code, declaration, tariff, requirement lookup; invoices = accounts; tracking; insights has no routes yet. Platform = sign-in, team, shipments, jobs list, send, channels, audit.
- Known limit: inbound mail triage and enquiry-to-job creation are one code path (`handleInboundMail`). A company with Inbox but not Quotes still gets enquiries turned into jobs. Splitting that is part of making Inbox standalone (Phase 3).
- New companies get all eight modules until billing (Phase 9) decides. Existing companies were given all eight by migration 0050, so nothing they use stops working.
- 4 unit tests fail before and after this work (`wa-no-auto-send` x2, `tunnel`, `unfiled`): they are the dead-chat-code items in [[docs/plans/STALE-CHAT-CODE]].

- ApprovalGate covers the three mail adapters (compile-time grant argument + runtime check + structural test). Chat sends to a signed-in member of staff's own linked chat (alerts, replies) stay outside the gate for now; any send to a customer, TMS or customs system must take a grant. Telegram and customer WhatsApp are rebuilt behind the gate in Phase 2.
