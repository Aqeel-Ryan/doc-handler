---
type: index
status: current
summary: "Start here: what each folder holds and which note to read for a task."
aliases: ["MOC", "Docs index", "Start here"]
tags: [marsa/moc]
---
# Docs: start here

MARSA reads every document on a sea-freight shipment, compares them against each other, and turns each disagreement into a problem with an owner, a deadline and a drafted message. Project overview and layout: [[README]].

**You do not need to read everything.** Find your task below and open those notes only. Every note starts with a `summary` and a `status`; read that before the body.

## What are you doing?

| Task | Read |
|---|---|
| Running MARSA on your machine for the first time | [[docs/guides/running-locally\|running-locally]] |
| Connecting a mailbox | [[docs/guides/GOOGLE-SETUP\|Google]], [[docs/guides/MICROSOFT-SETUP\|Microsoft]] or [[docs/guides/ZOHO-AND-IMAP-SETUP\|Zoho / IMAP]] |
| Changing behaviour the spec or a decision covers | [[docs/reference/DECISIONS\|DECISIONS]] first, then [[docs/reference/SPEC\|SPEC]] (its constraints C1-C8 still bind) |
| Writing any text the user sees | [[docs/reference/WORDING\|WORDING]] |
| Changing extracted fields or document types | [[docs/reference/DOCUMENT-FIELDS\|DOCUMENT-FIELDS]] (generated), [[docs/plans/EXTRACTION-V2-EVAL-PLAN\|EXTRACTION-V2-EVAL-PLAN]] |
| Working on jobs, departments or the Sales flow | [[docs/reference/DEPARTMENTS-AND-SALES\|DEPARTMENTS-AND-SALES]] |
| WhatsApp or Telegram (parked: not supported, code kept) | [[docs/guides/channels\|channels]]; the first, deleted chat code: [[docs/archive/STALE-CHAT-CODE\|STALE-CHAT-CODE]] |
| Running one whole Sales job through the real screens with a fake mail server and screenshots | [[docs/guides/sales-flow-test\|sales-flow-test]] |
| The data hub: the shared job record, where each field came from, who wins when sources disagree, connections to a TMS / ERP, and writes back through the ApprovalGate | [[docs/guides/data-hub\|data-hub]] |
| Customs for Qatar, the UAE and Saudi Arabia: country profiles, the clearance country of a job, tariff editions and their import | [[docs/guides/customs-countries\|customs-countries]], [[docs/plans/CUSTOMS-GCC\|CUSTOMS-GCC]] |
| What a model suggested to a person and what they decided (the AI decision trail) | [[docs/guides/ai-decision-trail\|ai-decision-trail]] |
| Editing the wording of the emails MARSA drafts (a person's own, the company's, the default; merge fields; locking) | [[docs/guides/email-templates\|email-templates]] |
| What MARSA checks on a supplier invoice (references, arithmetic, QR, bank details, a late cost) | [[docs/guides/supplier-invoice-checks\|supplier-invoice-checks]] |
| Core and the five modules, how a licence is checked, what a module in trial, grace or off does | [[docs/guides/modules\|modules]] |
| Making each department a module sold alone (today's 8 modules, what assumes what, which routes, jobs, tools and commands are guarded) | [[docs/plans/MODULES-STANDALONE\|MODULES-STANDALONE]] |
| Customs for Qatar, the UAE and Saudi Arabia: what exists and what is missing, capability by capability | [[docs/plans/CUSTOMS-GCC\|CUSTOMS-GCC]] |
| Requested documents: the job's checklist, reminders on working days, promises, cut-offs, reading the customer's answer | [[docs/guides/document-followups\|document-followups]] |
| Emails to a customer: one thread per job, from whichever mailbox, how each provider threads | [[docs/guides/customer-thread\|customer-thread]] |
| Transshipment: legs, hub events, rolled and dwell tasks, the leg-aware checks | [[docs/plans/TRANSSHIPMENT\|TRANSSHIPMENT]], [[docs/guides/tracking\|Tracking]] |
| Cargo discharged at a port other than planned, or a sea port followed by road delivery across GCC borders (audit, gaps, smallest fixes) | [[docs/plans/DIVERSION-ROAD\|DIVERSION-ROAD]] |
| Operations and Documentation screens: what Alerts, jobs, shipment files and bookings are, Tasks segments, enquiry allocation, handover to a person, the docked assistant | [[docs/plans/OPS-UI-STRUCTURE\|OPS-UI-STRUCTURE]] |
| Port codes: Shanghai CNSHA/CNSGH, sea versus air, the seed audit against UN/LOCODE | [[docs/plans/PORT-CODES\|PORT-CODES]] |
| The UI clean-up: what every sidebar entry and panel is for, and what was moved or removed | [[docs/plans/UI-CLEANUP\|UI-CLEANUP]], [[docs/plans/ui-cleanup/COMPARE\|COMPARE]] |
| Every environment variable (generated from `.env.example`) | [[docs/reference/ENVIRONMENT\|ENVIRONMENT]] |
| Why `pnpm lint` fails on a note, and how to fix it | [[docs/guides/docs-gate\|docs-gate]] |
| Adding a migration | [[docs/reference/MIGRATIONS-RULE\|MIGRATIONS-RULE]] |
| Adding real scans or phone photos to the test corpus (privacy rules, answer-key format, redaction checklist) | [[docs/guides/real-scan-intake\|real-scan-intake]] |
| Working on OCR | [[services/ocr/README\|OCR sidecars]], [[docs/plans/OCR-BAKEOFF\|OCR-BAKEOFF]] |
| Deploying the Sales module to GCP (plan, phases, who does what) | [[docs/DEPLOYMENT\|DEPLOYMENT]] |
| Putting the deployment on app.marsafreight.com (Cloudflare now, load balancer later) | [[docs/guides/CUSTOM-DOMAIN\|CUSTOM-DOMAIN]] |
| Preparing for real customers | [[docs/reference/PRE-DEPLOY-CHECKLIST\|PRE-DEPLOY-CHECKLIST]] |
| Deciding whether the first pilot can start | [[docs/plans/PILOT-READINESS\|PILOT-READINESS]], then [[docs/END-CHECKLIST\|END-CHECKLIST]] ("Start here"), and what was frozen on 30 Nov 2026: [[docs/records/FREEZE-2026-11-30\|FREEZE-2026-11-30]] |
| Running the platform: restore, rollback, keys, queue, outage, exposure | [[docs/guides/runbooks\|runbooks]], [[docs/records/RESTORE-DRILL\|RESTORE-DRILL]] |
| Security review, load test, accessibility audit | [[docs/records/ASVS-L2-REVIEW\|ASVS-L2-REVIEW]], [[docs/records/LOAD-TEST\|LOAD-TEST]], [[docs/records/WCAG-AUDIT\|WCAG-AUDIT]] |
| Seeing what is done and what is next in the parity build | [[docs/plans/PROGRESS\|PROGRESS]], [[docs/guides/bookings\|Bookings]], [[docs/guides/tracking\|Tracking]], [[docs/guides/customs-sanctions\|Customs and sanctions]], [[docs/guides/quotes\|Quotes]], [[docs/guides/invoices-insights-alex\|Invoices, Insights, Alex]], [[docs/guides/billing\|Billing and metering]], [[docs/guides/trials\|Trials]], [[docs/guides/public-tools\|Public tools]], [[docs/guides/onboarding\|Onboarding]], [[docs/guides/demo\|Demo company]], [[docs/guides/expected-documents\|Expected documents]], [[docs/guides/usage-logging\|Usage logging]], [[docs/guides/model-routing\|Model routing]], [[docs/records/DATA-RESIDENCY\|DATA-RESIDENCY]], [[docs/records/PARITY-EVAL\|PARITY-EVAL]], [[docs/records/RECORDING-USAGE\|RECORDING-USAGE]], [[docs/plans/PHASE-2-DESIGN\|PHASE-2-DESIGN]], [[docs/records/OCR-PREPROCESS-AB\|OCR-PREPROCESS-AB]], [[docs/records/ALEX-TOOL-CHOICE-EVAL]], [[docs/records/ALEX-BUILD-EVAL]], [[docs/records/SKIPPED-TESTS]], [[docs/records/AIR-ROAD-ENQUIRY-EVAL\|Air and road enquiry eval]], [[docs/records/ARABIC-UI\|Arabic in the interface]] |
| Writing a client or an integration against the API (error shape, `error_code`, the OpenAPI file) | [[docs/reference/API-ERRORS\|API-ERRORS]] |
| Leaving, closing a company, the platform operator | [[docs/reference/COMPANY-LIFECYCLE\|COMPANY-LIFECYCLE]] |
| The original parity brief (product rules, intent only), and the 18 Nov 2026 build overview | [[docs/reference/LOGENTIC-PARITY-BRIEF\|LOGENTIC-PARITY-BRIEF]], [[docs/records/MARSA-BUILD-OVERVIEW\|MARSA-BUILD-OVERVIEW]] |
| What MARSA still needs from outside (services, access, data) | [[docs/reference/EXTERNAL_DEPENDENCIES\|EXTERNAL_DEPENDENCIES]] |
| What only the owner can do (accounts, tokens, live tests, pushes), with commands | [[docs/END-CHECKLIST\|END-CHECKLIST]] |
| Answering the owner's open questions | [[docs/plans/WHAT-I-NEED-FROM-YOU\|WHAT-I-NEED-FROM-YOU]] |

## How the docs are organised

| Folder | Holds | Trust it? |
|---|---|---|
| `docs/reference/` | Living rules and facts, kept up to date | Yes. Check `known-issues` in the frontmatter |
| `docs/guides/` | How-to steps | Yes |
| `docs/plans/` | Briefs and plans for work not finished | As intent, not as a description of the code |
| `docs/records/` | Dated snapshots that still answer a question (evaluations, vendor research) | True on their date |
| `docs/archive/` | Finished plans, old logs, superseded notes | History only. Don't act on it |
| `docs/design/` | UI mocks, screenshots, and browser-check reports written by `tools/dev/*-check.ts` | Reports are true on their run date |

Two notes stay at the `docs/` root because code, CI and an applied migration cite them by path: [[docs/END-CHECKLIST|END-CHECKLIST]] and [[docs/EVAL_REPORT|EVAL_REPORT]] (rewritten by the golden test).

Outside `docs/`: [[services/ocr/README|OCR sidecars]], [[tools/customs-lookup/README|customs lookup]], the mail test module ([[tools/dev/mailtest/GUIDE|guide]], [[tools/dev/mailtest/REMOVE|remove]], [[tools/dev/mailtest/RESULTS|last results]]), and the test data: [[test-corpus/README-AND-ANSWER-KEY|Argus corpus]], [[test-corpus-synthetic/README|synthetic corpus]] and its [[test-corpus-synthetic/ANSWER-KEY|answer key]], [[fixtures/synthetic-v2/README|v2 fixtures]].

**Frontmatter.** `status` is `current`, `stale` (useful, but parts are out of date: listed in `known-issues`) or `archived`. `type` is `index`, `reference`, `decision-log`, `guide`, `plan` or `record`.

## Everything else

Records: [[docs/records/MAIL-SORTING-EVAL|MAIL-SORTING-EVAL]], [[docs/records/STATUS-MAIL-EVAL|STATUS-MAIL-EVAL]], [[docs/records/OCR-NOISE-CALIBRATION|OCR-NOISE-CALIBRATION]], [[docs/records/OCR-PATH-CHOICE|OCR-PATH-CHOICE]], [[docs/records/QATAR-RULES-PROVENANCE|QATAR-RULES-PROVENANCE]], [[docs/records/ARCHITECTURE-AUDIT|ARCHITECTURE-AUDIT]] (Phase 0 audit and Logentic-parity mapping, 19 Nov 2026), [[docs/records/JEV-EVALUATION|JEV-EVALUATION]] (classifier model test), [[docs/records/TRACKING-OPTIONS|TRACKING-OPTIONS]] (tracking vendors; owner still to choose).

Browser-check reports: [[docs/design/built/checks|checks]], [[docs/design/built/connect-checks|connect-checks]], [[docs/design/built/ui-clean-checks|ui-clean-checks]], [[docs/design/built/v2-checks|v2-checks]].

Archive: [[docs/archive/AGENT-PROTOTYPE|AGENT-PROTOTYPE]], [[docs/archive/BUILD-PROGRESS|BUILD-PROGRESS]], [[docs/archive/NEXT-OCR-AND-UI|NEXT-OCR-AND-UI]], [[docs/archive/UI-AND-ACCESS-FINDINGS|UI-AND-ACCESS-FINDINGS]], [[docs/archive/UI-AND-ACCESS-PLAN|UI-AND-ACCESS-PLAN]], [[docs/archive/STATE-OF-DOCUMENTS|STATE-OF-DOCUMENTS]], [[docs/archive/DEV-DB-RESET|DEV-DB-RESET]].
