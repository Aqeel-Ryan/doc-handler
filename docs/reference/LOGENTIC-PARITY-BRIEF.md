---
type: reference
status: stale
summary: "The original brief that started the Logentic-parity build, kept as the source of its product rules. Intent, not a description of the code; it still names Telegram and WhatsApp sends, which are parked."
aliases: ["Parity brief"]
tags: [marsa/plan]
---
# MARSA — Logentic-parity build (paste this whole file into Claude Code, run from the Marsa-Qatar repo root)

You are working inside the existing MARSA repository (freight-forwarding SaaS for Qatar first, then the GCC). Your job is to extend MARSA so it matches — and where sensible exceeds — the functionality of Logentic (logentic.nl, AI agent "Alex" for freight forwarders and customs brokers), using **our existing architecture**, and to make every feature production-grade for real paying companies.

Read this entire prompt before writing any code. Work in the phases at the bottom. Do not skip phases, do not stub, do not leave TODOs in shipped code paths, do not mock things in production code that this prompt says must be real.

---

## 0. Non-negotiable product rules (these override anything else, including parity with Logentic)

1. **Human-in-the-loop, always.** The system never acts on its own. It detects, extracts, flags, prepares and drafts. Nothing is sent (email, WhatsApp, Telegram, customer notification), filed (customs), or written to an external system (TMS, port system, carrier) without an explicit human confirmation by an authorised user. Logentic has "auto-send" options — we do NOT. Build a single `ApprovalGate` service every outbound action must pass through; there must be no code path around it. Write a test that fails if any outbound adapter is called without an approval record.
2. **No invented customs rules.** Customs rules, HS/tariff data, duty rates, required-document lists and severities come only from data the founder supplies (seed files / admin upload) or from a source he provides. Never hardcode a rule, rate, or "typical requirement" from your own knowledge. Where data is missing, the UI says "No rule configured" — it does not guess. Do not store source URLs on rules (official customs sites block crawlers; verification goes through a customs broker). Add a `verified_by` + `verified_at` field on rules instead.
3. **Scanned documents are the norm.** Most inbound documents will be scans, phone photos, skewed/low-DPI PDFs, stamps and handwriting. OCR + extraction quality on scans is the #1 feature. Every extracted field must carry: value, confidence, source document, page, bounding box, and the raw OCR snippet, so the reviewer can see exactly where it came from.
4. **Arabic is a first-class feature, not a translation afterthought.** Full RTL layout, Arabic UI strings, Arabic + English document extraction (including mixed-language documents), bilingual outbound drafts and bilingual PDFs (quotes, notices). Dates, numbers and currency formatted per locale. QAR default currency, multi-currency supported.
5. **Every solution is a separately sellable module** (see §3). A company that bought one module must get a complete, polished product for that module alone.
6. **Production grade.** Multi-tenant, secure, observable, tested, migratable, backed up. No "demo-only" shortcuts. If something genuinely needs a third-party contract or credentials we don't have (e.g. a port-system API), build the full adapter interface, the admin config screen, the sandbox/test harness and a file/manual-entry fallback that works today — and list it in `docs/reference/EXTERNAL_DEPENDENCIES.md`. Do not fake live data.

---

## 1. Phase 0 — audit the current architecture first (no feature code in this phase)

Before changing anything, read the repo and write `docs/ARCHITECTURE_AUDIT.md` covering:

- Stack: languages, frameworks, DB, ORM, migrations tool, job queue, cache, file storage, auth, hosting/deploy config, CI, test setup.
- Existing modules and their maturity: customs document-requirement lookup, vessel tracking, document consistency checking + chase follow-up, the mail-handling design (one-owner items, Today "Needs you", Hand over / Take it / Mark as handled, Unmatched list, close reasons incl. "Not something MARSA does"), user login + RBAC, shipment-to-sales-manager assignment and participant visibility.
- Existing integrations: Outlook / Microsoft Graph, Zoho Mail & generic IMAP, Gmail (already built, not to be developed further), **WhatsApp Business API, Telegram bot**, OCR/LLM providers, anything else.
- Data model: list every table/entity and relationship.
- Gaps, risks and tech debt you see, ranked.
- A mapping table: each Logentic capability in §2 → "exists / partial / missing" in MARSA → which existing code it builds on.

**Rules for using the existing architecture:**
- Extend, don't rewrite. Keep the existing stack, conventions, folder structure, naming and patterns. Only introduce a new dependency when the existing stack genuinely can't do the job, and justify it in the audit.
- Anything MARSA has that Logentic doesn't (WhatsApp, Telegram, Zoho/IMAP, the one-owner mail design, sales-manager visibility, Arabic, customs requirement lookup) is kept and wired into the new build properly (§5), not bolted on.
- Do not change the repo's git/remote setup. Code is copied from Marsa-Qatar into a separate doc-handler checkout for pushing — leave that workflow alone.

Stop after Phase 0 and show me the audit + mapping table + a proposed phase plan before writing feature code.

---

## 2. What Logentic does (full feature inventory to reach parity with)

Researched from logentic.nl (home, all solution pages, integrations, CargoWise & Scope guides, customs guide, booking-email guide, free tools, workspace screenshots). Localise every EU-specific item to Qatar/GCC as described in §4.

### 2.1 Positioning & core loop
- An AI agent layer **on top of** the forwarder's existing TMS — no migration. Reads the mailbox and documents, prepares the work, the team approves, then it's pushed into the TMS/customs system.
- Five-stage pipeline per email: **classify intent → extract (body + all attachments) → validate (mandatory fields, client master match, rate agreement) → prepare record → confirm & route exceptions to a human with summary + urgency.**
- Hard cases they explicitly handle: mixed-language threads, forwarded chains (isolate the current request, ignore stale data further down), data split between body and attachments with conflicts.
- Claims: ~80% of emails handled end-to-end, <30s average processing, 99.2% extraction accuracy, 15+ document types. Treat these as targets we measure with our own eval set, not marketing copy.

### 2.2 Logged-in workspace (from their real screenshots)
- Left icon rail: **Search, Tasks (badge count), Inbox (badge), Bookings, Quotes, Customs, Invoices, Insights**; bottom: help, language switch, menu. Floating **Alex chat** button bottom-right.
- **Tasks page** with three tabs: **To review (n) · Waiting on client (n) · Ready to book (n)**.
- Each task row: type icon (email-originated vs. check), **file reference with module prefix** (booking `LG-26-40522`, quote `QR-26-0931`, customs declaration `CD-26-7721`, invoice `INV-26-11482`), client name, task title (e.g. "Request missing data", "Check extracted data", "Copy dimensions from packing list", "Fill in HS code", "Remove import duties and GST from the declaration", "Remove customs costs from the invoice"), one-line specific explanation ("Booking says 9,640 kg gross, packing list totals 9,880 kg. Which weight is right?"), route with country flags (Shanghai → Rotterdam), assignee avatar.
- Right panel: **Latest activity** feed in plain language ("Alex read the email from X and created booking LG-26-40522 (2 lines, 2 tasks)", "Alex drafted invoice INV-26-11488 from file CD-26-7719", "Alex asked Westland Greenhouse for the pickup address").
- So: **one workspace, separate module pages, one cross-module task queue.** Not separate logins per solution.

### 2.3 The solutions (each becomes a MARSA module — see §3)
1. **Inbox / email automation** — connect Outlook, Gmail, shared mailboxes (multiple per tenant); triage every mail into: pre-alert, booking request, rate request, status enquiry, B/L instruction, booking confirmation, complaint, internal, document delivery, not-shipment-mail; priority; routing to the right workflow/person with summary + urgency indicator; extraction of references, container numbers (ISO 6346 with check-digit validation), vessel, voyage, ETA, Incoterms, parties.
2. **Bookings (email → booking)** — recognise new booking, match client against client master (fuzzy on name + tax/CR number), parse consignee from free text (match or propose new party), read packing list XLS/PDF (packages, weights, dimensions, HS codes), prepare booking with parties, route, cargo, Incoterm, documents attached; missing info → a task + drafted client email; "Ready to book" queue; push to TMS after approval.
3. **Quotes (RFQ automation)** — detect RFQs in mail/WhatsApp/manual entry; extract origin, destination, commodity, weight, volume, container type, Incoterm; apply the tenant's own rates (contract rate sheets imported from Excel/TMS), surcharges (BAF, CAF, THC, ISPS, docs, peak season, port), FCL (20/40/40HC/45HC) and LCL (W/M, minimums, CFS); Incoterm-aware cost building EXW→DDP incl. insurance premium for CIF/CIP; margin rules per customer / lane / line; branded PDF quote with breakdown, validity, payment terms, T&Cs; follow-up draft if no reply after configurable interval; archive with outcome (won/lost/expired) and win-rate by lane/customer/carrier; alerts on expiring contract rates. On acceptance, convert quote → booking.
4. **Documents (B/L, CMR, AWB, invoices…)** — extract every field from B/L (MBL+HBL), sea waybill, CMR, AWB (MAWB/HAWB), commercial invoice, packing list, certificate of origin, EUR.1/ATR-equivalents, phyto/health certs, DG declaration (IMO class, UN number), VGM, delivery order, arrival notice, proof of delivery; cross-check against the order and against each other (weights, packages, container/seal numbers, parties, Incoterm consistency across B/L, invoice and quote); validate container numbers and vessel/voyage against tracking data; variance breakdown on discrepancies; store every document on the file with audit trail.
5. **Customs (declaration preparation)** — HS code suggestion from invoice description + tenant tariff data + the tenant's own historical declarations, top-3 candidates with reasoning and duty-rate difference when confidence is low; customs value (transaction value, freight/insurance adjustments by Incoterm, FX on declaration date); party details and importer/exporter codes; origin certificates linked and preferential-origin claims pre-filled where a valid certificate exists; missing certificate → flag which preference can't be applied; sanctions screening of parties; dual-use / controlled goods flag; declaration staged for the licensed declarant to review and file; declaration number / status fed back to the file; full per-declaration audit trail exportable for customs audits.
6. **Import clearance & bonded warehouse** — import declarations and bonded storage in/out prepared from incoming documents; stock/bond status per file.
7. **Track & trace** — monitor every container/booking/B/L from creation; milestones (sea: booking confirmed → gate-in → departed → transshipment → arrived → discharged → customs cleared → gate-out → delivered; air and road equivalents incl. border crossing); ETA deviation detection (default threshold 12h, configurable); delay cause where known; customs status tracking (released / held / inspection) with instant alerts; customer milestone notifications by email/WhatsApp in the tenant's name.
8. **Client contact** — when something is missing or plans change, draft the client email ("Hi Jan, the packing list for DEMO-1042 is still missing…"); track which notifications were sent, prevent duplicates, escalate when a client doesn't respond to a document request; answer "where is my container?" from live file data (as a draft).
9. **Invoices** — purchase invoices (carrier, terminal, trucker, warehouse) matched to the file by reference and compared with the agreed rate/quote line by line; differences highlighted; draft sales invoice from the file (e.g. "INV-26-11488 drafted from CD-26-7719"); catches cost lines that don't belong (duties/taxes, customs costs that should be at cost price).
10. **Port systems** — events from the port community system (vessel arrival, discharge, customs hold, release, gate-out) linked to the right file; pre-notification for container pickup/delivery prepared (container, PIN, truck plate, slot, terminal) and updated when transport changes.
11. **Your own workspace + Alex** — all files, emails, documents in one place; ask Alex questions about your data and get reports; **"Build with Alex"**: user describes a change in plain language (add a column, new report, alert me when…) → Alex shows a preview → user sees the price → approves. New integrations scoped separately.
12. **Integrations** — CargoWise (via eAdaptor / XML), Scope/Riege (module-aware: forwarding shipment + parallel customs draft + invoice matching, linked by reference), Boltrics (Dynamics 365 BC API), Softpak, Descartes, SAP TM and others via API / XML / EDI / file import / browser entry as last resort; Outlook, Gmail, M365, Excel, SharePoint; carrier portals (MSC, Maersk, CMA CGM, Hapag-Lloyd) for booking/B/L/tracking. A visual "flow builder" on the marketing site: pick sources (Outlook, Excel…) → Alex → target system, see what happens at each step.

### 2.4 Commercial & onboarding
- Free trial: 3 days after email confirmation, up to 25 requests from the user's own email, no card, data visible only to the trial user and erased after the trial.
- Plans metered by **requests** (1 request = 1 email processed): Starter (100 incl., 1 mailbox, 3 users), Inbox (350 incl., 2 mailboxes), Team (750 incl., cap 1,500), Connected (TMS + customs, SLA, SSO, set up together). Per-request overage. Monthly cancellable. Invoice after trial.
- Onboarding journey: forward an email (minute 1, or pick an example) → review in own workspace (same day) → choose plan (day 3) → optional TMS connection (~2 weeks).
- Demo workspace with realistic fictional data; interactive "click a scenario and watch Alex process it" (booking email, urgent air, road FTL, reefer import, quote, export declaration, import, status update, missing VGM).
- Implementation playbook: discovery → mailbox + TMS test-environment setup + client-master cleanup (dedupe organisations) → shadow run (team reviews every record) → tuning on the tenant's own formats → live with approval on everything, automation widened only where proven.
- Free public tools (lead-gen): Incoterms 2020 reference, CMR/consignment-note template generator, demurrage & detention calculator (tiered, bring-your-own rates), back-office ROI calculator (shareable URL).
- Booking a call: date/time picker with timezone display, confirmation reference.

---

## 3. Module architecture — separate modules, tailored pages, one shared core

Logentic is one workspace with module pages and a shared task queue. MARSA must do the same **but with hard module entitlements**, because each module is sold separately.

**Modules (each independently sellable, each its own route tree and home page):**
| Code | Module | Builds on existing MARSA |
|---|---|---|
| `inbox` | Inbox & triage (one-owner mail items) | existing mail-handling design + Outlook/Zoho/IMAP/Gmail connectors |
| `documents` | Document check (extraction + cross-document consistency + chase) | existing consistency checker |
| `bookings` | Bookings (email → booking, ready-to-book) | new |
| `quotes` | Quotes (RFQ → priced draft → PDF → follow-up) | new |
| `customs` | Customs (requirement lookup + declaration prep + import/bonded) | existing requirement lookup |
| `tracking` | Track & trace (vessel/container tracking, milestones, ETA deviation) | existing vessel tracking |
| `invoices` | Invoice check & draft sales invoices | new |
| `insights` | Insights & reports | new |

Platform (always present, not sold separately): tenants, users & roles, shipment **File** (the single record a shipment lives in), parties/client master, documents store, tasks, activity feed, channels (email/WhatsApp/Telegram), approvals, audit log, search, Alex assistant, integrations hub, billing/metering, admin.

**Requirements:**
- Entitlements stored per tenant (`tenant_modules` with plan, limits, start/end). Enforced **server-side** on every API route and job (middleware/guard), not just by hiding nav. Test: a tenant without `quotes` gets 403 on every quotes endpoint and its jobs never run.
- **Each module has its own tailored home page** at `/app/<module>` — its own KPIs, queues, filters and primary actions (e.g. Quotes home: open RFQs, drafts awaiting approval, sent awaiting reply, expiring rates, win rate; Customs home: declarations to prepare, awaiting declarant, held/inspection, missing certificates; Tracking home: active shipments map/list, ETA deviations, holds, arrivals this week). Do not cram modules into one page.
- **Post-login landing:** user's default module = per-user setting → else role default → else the tenant's single module if it only has one. A single-module customer should never see empty pages or nav for modules they don't own (no "upgrade" clutter in the main nav; a discreet "More modules" entry in settings only, visible to tenant admins).
- Left rail like Logentic: Search, Today/Tasks, then only the entitled modules, then Insights; bottom: help, language (EN/AR), user menu. Module switcher keyboard shortcut.
- **Tasks / Today** is cross-module but filtered to entitled modules and to what the user is allowed to see. Tabs: **Needs you / To review · Waiting on client · Ready to send/book**. Row design as in §2.2 (reference with module prefix, client, specific task title, one-line explanation with the actual conflicting values, route with flags, owner avatar, age/SLA). Merge with the existing MARSA "Needs you" one-owner items rather than building a parallel list.
- **The File page** (`/app/files/:id`) shows tabs only for entitled modules (Overview, Emails, Documents, Booking, Quote, Customs, Tracking, Invoices, Activity, Participants).
- Reference numbering per module and tenant, configurable prefix/format (e.g. `BK-26-00001`, `QT-…`, `CD-…`, `INV-…`), gap-free, concurrency-safe.
- Modules communicate through the shared File + domain events (e.g. `booking.created`, `document.extracted`, `quote.accepted`, `declaration.status_changed`), never by importing each other's internals, so any module can be absent.

---

## 4. Localisation of EU-specific Logentic features to Qatar / GCC

Build these as **country-configurable** so Qatar ships first and other GCC states are config + data, not code:
- **Port community system (Portbase equivalent):** adapter interface `PortSystemAdapter` (events in: arrival, discharge, hold, release, gate-out; actions out: pre-notification create/update). Qatar first (Hamad Port). We may not have API access yet → implement the interface, an admin credentials screen, a sandbox harness, and a working fallback (email/CSV/manual event entry that drives the same pipeline). List exact access needed in `docs/reference/EXTERNAL_DEPENDENCIES.md`. No scraping of port or customs portals.
- **Customs system (DMS/AGS equivalent):** adapter `CustomsSystemAdapter` per country; v1 output = a declaration pack the declarant enters/uploads into the national system (structured export + printable sheet), plus manual entry of the returned declaration number and status. Direct submission only behind the ApprovalGate and only once a real integration path exists.
- **Terminology mapping:** EORI → importer/exporter customs code / CR number (configurable per country); MRN → declaration number; T1/NCTS → GCC transit declaration; EU TARIC → the tariff file the founder uploads per country (HS length configurable — never assume digit count); VAT/GST handling per country config (some GCC states have VAT, some don't — config, not code); excise per country config. EU-only regimes (ICS2, EMCS, CBAM, UK CDS) are **not** built; keep the declaration model extensible.
- **Sanctions screening:** pluggable list sources (UN consolidated list and others the founder selects), list version + date stored with every screening result; fuzzy name matching with Arabic transliteration variants; hit → file blocked from outbound actions and compliance owner notified (blocking is a flag; release requires a named user).
- **Data residency:** deploy in a GCC cloud region (prefer in-country Qatar where available); document where data and LLM processing happen; DPA-ready.
- Business week Sun–Thu and Qatar public holidays in SLA/ageing calculations (configurable calendar per tenant). Times displayed in tenant timezone (default Asia/Qatar).

---

## 5. Channels: integrate our extras (WhatsApp, Telegram, Zoho/IMAP) properly

Create one **Channels layer** that email, WhatsApp and Telegram all plug into, so every module gets every channel for free:
- **Inbound:** any message/attachment from any channel becomes a `Message` linked to a File (or to Unmatched) and goes through the same classify → extract → validate pipeline. Photos of documents sent on WhatsApp/Telegram go through the scan-grade OCR pipeline.
- **Ask your data (existing WhatsApp plan):** linked users can text MARSA ("status of BK-26-00123?", "which shipments have missing documents?") and get answers from their account data. Enforce exactly the same RBAC as the web app (a sales manager only gets their own shipments). Phone/Telegram ID linked to a user via in-app verification code; unlinking; per-tenant enable/disable.
- **Outbound (customer notifications, chase messages, quote follow-ups):** always drafts → ApprovalGate → send. WhatsApp: use approved message templates, respect the 24-hour customer-service window, template management screen, delivery/read receipts stored. Email: send from the connected Outlook mailbox in the user's thread so the conversation stays in Outlook.
- **Telegram:** internal team channel — alerts (holds, ETA deviations, sanctions hits, tasks assigned to me), daily digest, and approve/reject of drafts with an explicit confirm step (two-tap: preview → "Confirm send"), recorded in the audit log with the user identity.
- **Mail connectors:** Outlook / Microsoft Graph first-class (shared mailboxes, delegated + application permissions, webhook subscriptions with renewal, delta sync, Sent-folder reading for auto-close when a teammate replies); Zoho/IMAP second (IDLE + polling fallback); Gmail left as already built — keep working, don't extend.
- Per-tenant channel preferences per customer (email / WhatsApp / both) and per notification type; duplicate-send prevention (idempotency key per file+event+recipient); escalation rules when a client doesn't respond.
- Honour the existing mail design exactly: every mail needing a person becomes an item with exactly one owner until a person closes it; Hand over (person/team + internal note), Take it, hand back, receiver auto-added as participant, in-app notice; Unmatched limited to known contacts or shipment-like numbers; close reasons incl. "Not something MARSA does" with category → monthly unmet-requests report. The four open decisions recorded in the audit (save mail text only on hand-over vs never; Operations vs Documentation role; Sales coordinator vs Sales manager; rules-first vs AI-first sorting; shared mailboxes for pilots) must be **tenant settings with a safe default**, not hardcoded — and list them for me to decide.

---

## 6. AI / extraction engine (the core — build it properly)

- **Pipeline:** ingest → file-type detection → pre-processing for scans (deskew, denoise, rotation, contrast, page split, handwriting/stamp tolerant) → OCR (choose a provider strong on Arabic + English scans; abstract behind `OcrProvider` so it can be swapped; store per-word boxes) → layout + LLM structured extraction against strict JSON schemas per document type → normalisation (units, dates, Incoterms, ports to UN/LOCODE, currencies, container check digit) → validation rules → cross-document consistency → tasks.
- Every field: value, normalised value, confidence, evidence (doc, page, bbox, snippet), extractor + model version.
- **Forwarded threads:** isolate the newest actionable request; mark older-chain data as context-only; never pull superseded values.
- **Conflicts** between body and attachments or between documents → a task with both values shown side by side and one-click choose.
- **Learning from corrections:** reviewer edits are stored as labelled examples per tenant / per client format and used as few-shot context next time (tenant-isolated — never leak one tenant's data into another's prompts).
- **Client-master matching:** fuzzy match on name variants (incl. Arabic/English, "W.L.L.", "LLC", "B.V." noise), CR/tax number, domain, address; dedupe tool for the client master (Logentic does an org cleanup in week 2 — give admins a merge-duplicates screen).
- **Eval harness (mandatory):** `evals/` with a golden set of real-world-style documents (scans, photos, bilingual, forwarded chains), per-field precision/recall, per-document-type accuracy, and a CI job that fails if accuracy regresses beyond a threshold. Report published in `docs/EVAL_REPORT.md`. Seed it with synthetic but realistic fixtures; the founder will add real anonymised samples.
- Cost & latency budgets per request, tracked per tenant; LLM provider abstraction with retries, timeouts, fallbacks; prompt/version registry; PII redaction in logs.
- **Alex assistant:** chat over the tenant's data with tool-calls into read APIs that enforce RBAC (no raw SQL from the model); answers cite the files/records used; can create drafts and tasks but never send. **"Build with Alex"** = config-level customisation only (custom columns/fields on lists, saved views, scheduled reports, alert rules, notification templates) → preview → shows price/plan impact → tenant admin approves. Anything needing code is logged as a change request for us, not executed.

---

## 7. Integrations hub (TMS & systems)

- `TmsAdapter` interface: read parties/organisations, read shipments/bookings, create/update booking/shipment, attach documents, read status. Implement: **CargoWise via eAdaptor XML** (most GCC forwarders run CargoWise — first priority; test-environment first, customer's CW admin enables it), generic **REST/webhook**, **XML/EDI** (IFTMIN/IFTSTA where relevant), **CSV/Excel export-import**, and a **MARSA-native mode** for customers with no TMS (MARSA is the system of record for the file).
- Every push to a TMS goes through ApprovalGate, is idempotent, retried with backoff, dead-lettered on failure with a visible "Sync failed — retry" task, and logged with request/response payloads (secrets redacted).
- Carrier tracking adapters behind `TrackingProvider` (carrier APIs / DCSA-standard track & trace where credentials exist, aggregator option, manual/email-status fallback). Respect each provider's rate limits.
- Rates: import contract rate sheets from Excel with a mapping wizard + validation report; optional spot-rate provider adapter later. Do not claim live multi-carrier comparison unless a real rate source is connected.
- Integrations page in the app: connect/disconnect, health status, last sync, error log, test connection.
- Marketing-site **flow builder** (sources → MARSA → target system, per-step explanation) generated from the real adapter registry.

---

## 8. Platform: production-grade requirements

- **Multi-tenancy:** tenant_id on every row + enforced at the DB layer (row-level security or equivalent in our stack) and in the repository layer; tests proving cross-tenant reads/writes fail.
- **Auth:** email+password with strong hashing, email verification, MFA (TOTP), password reset, session management/revocation; **Microsoft Entra ID SSO** (OIDC/SAML) for the Connected plan; optional Google SSO.
- **Roles (freight-sensible, keep/merge with what exists):** Owner/Admin, Operations manager, Operations/Documentation, Sales manager (sees only own shipments + those where they're a participant), Sales coordinator, Customs declarant (only role that can mark a declaration as filed), Finance (invoices), Read-only/Auditor. Permission matrix in code + docs; field-level restrictions where needed (e.g. margins hidden from ops). Participants added from email addresses on mails received for the file, or manually.
- **Audit log:** append-only, tamper-evident (hash chain), every view of sensitive data, every AI suggestion (input refs, model version, confidence) and every human decision, every approval and outbound action. Export per file / per declaration for audits.
- **Jobs:** durable queue, idempotent handlers, retries with backoff, DLQ, scheduled jobs (rate expiry, follow-ups, ETA polling, webhook renewal, trial expiry/erasure, metering rollups).
- **Security:** encryption at rest and in transit, secrets in a secret manager, signed URLs for documents, virus scanning of uploads, upload size/type limits, CSRF/XSS/SSRF protections, rate limiting, dependency scanning, security headers, OWASP ASVS L2 as the checklist.
- **Observability:** structured logs with request/tenant IDs, metrics, traces, error tracking, alerting; an internal ops dashboard (queue depth, extraction latency, failure rates, per-tenant usage).
- **Billing & metering:** plans and limits as data (QAR + EUR/USD display), request metering (1 processed inbound email/message = 1 request; define and document what counts), included quota + overage, mailboxes/users limits, module add-ons, trial (3 days, 25 requests, no card, data erased after trial with confirmation email), usage page for tenant admins, invoices. Payment provider behind an interface.
- **Data lifecycle:** retention policies per tenant, export-all-my-data, hard delete on contract end, backups + tested restore runbook.
- **i18n:** EN + AR complete, RTL-safe components, no hardcoded strings (lint rule), Arabic font with good numerals, bilingual PDF generation.
- **UX:** simple enough for non-technical first-time users — plain-language labels, empty states that teach, keyboard shortcuts for power users, every AI value clickable to its source, side-by-side document viewer with highlighted boxes, undo where possible. Accessibility WCAG 2.1 AA. Responsive; the Tasks and File views must work on a phone.
- **Testing:** unit, integration (real DB), contract tests for each adapter, end-to-end (Playwright) for each module's main journey in EN and AR, permission tests, tenant-isolation tests, the extraction eval suite, load test for a 300-emails/day/mailbox tenant with 20 mailboxes. CI must run all of it.
- **Docs:** `docs/` with architecture, module boundaries, permission matrix, adapter guides, runbooks (incidents, restore, key rotation), `EXTERNAL_DEPENDENCIES.md`, and a customer-facing implementation playbook (discovery → setup → shadow run → tuning → live).

---

## 9. Demo, onboarding and public tools

- **Demo tenant** with realistic fictional Qatar/GCC data (Hamad Port, Jebel Ali, Dammam, Shanghai, Nhava Sheva, Rotterdam lanes; Arabic and English client names) and the scenario player: click a scenario (sea FCL booking email, urgent air, road FTL GCC cross-border, reefer import, RFQ, export declaration, import, status update, missing VGM, scanned B/L photo via WhatsApp) and watch each pipeline step populate the file. Clearly labelled "fictional data". Uses the real pipeline, not canned animations.
- **Self-serve trial:** sign up → verify email → connect Outlook or forward an email to a unique tenant inbound address → see it processed within a minute → guided review.
- **Public tools** (no login, run client-side): Incoterms 2020 reference (EN/AR, printable), demurrage & detention calculator (tiered, BYO rates), ROI calculator (shareable URL), consignment-note/CMR template generator — each linking to the relevant module.

---

## 10. Phased delivery (gate each phase: all tests green, migrations reversible, demo of the journey, short changelog)

0. Architecture audit + mapping + plan (stop for my review).
1. Platform foundations: tenancy hardening, entitlements + module routing + per-module home shells + post-login landing, roles/permission matrix, ApprovalGate, audit log, File model, references, tasks/activity merged with existing "Needs you", i18n/RTL baseline.
2. Ingestion & extraction engine: channels layer (Outlook first, IMAP, existing Gmail, WhatsApp, Telegram inbound), scan pre-processing, OCR abstraction, schemas for all document types, evidence/bboxes, review UI, eval harness in CI.
3. Modules `inbox` + `documents` to full parity (these already partly exist — finish them first; they're the first sellable modules).
4. `bookings` + TMS adapter framework + CargoWise eAdaptor (test env) + MARSA-native mode.
5. `tracking` (extend existing vessel tracking) + port-system adapter + customer notifications via channels.
6. `customs` (extend requirement lookup) + declaration prep + sanctions + import/bonded.
7. `quotes` + rate-sheet import + PDF + follow-ups.
8. `invoices` + `insights` + Alex assistant + Build-with-Alex.
9. Billing/metering/trial, demo tenant + scenario player, public tools, marketing flow builder.
10. Hardening: security review, load test, restore drill, accessibility audit, full EN/AR E2E pass, docs.

**Working rules for you (Claude Code):**
- Ask me before: destructive migrations, adding a paid third-party service, changing auth, or any decision listed as open in §5.
- When a fact about a customs rule, tariff, port process or partner API is unknown, stop and ask or add it to `EXTERNAL_DEPENDENCIES.md` — never invent it.
- Commit in small, reviewable steps with clear messages; keep a running `docs/plans/PROGRESS.md` (done / in progress / blocked / decisions needed).
- Use Mac-specific commands when giving me terminal instructions.

Start now with Phase 0.
