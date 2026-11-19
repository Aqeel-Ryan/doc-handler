---
type: plan
status: current
summary: "Running log of the Logentic-parity build: done, in progress, blocked, decisions needed."
aliases: ["Progress"]
tags: [marsa/plan]
---
# Progress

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
- **Pre-processing:** flatten light, denoise (always or `auto`) and page split exist behind switches, default OFF. Measured by `pnpm ocr:ab` on synthetic pages only ([[docs/records/OCR-PREPROCESS-AB]]): on the ordinary synthetic pages and the scanned shipment every setting reads 100%, so there is nothing to improve there. On pages degraded on purpose, today's clean-up fell to 80% on heavy speckle (as-it-arrived 100%); flatten + auto-denoise read 100% on all five hard cases. Unverified on real photos. Left off, because turning it on changes the OCR cache keys and forces re-recording; the decision is in [[docs/END-CHECKLIST]] section F.
- **Evidence and review:** a source snippet per field (`extracted_field.snippet`, migration 0062), boxes drawn on the page, the reviewer's corrections stored as company-scoped examples (`extraction_example`).

### Phase 3 (done 19 Nov 2026; stop here for your review before Bookings)

- **Inbox:** an item is an `inbound_triage` row with exactly one owner (migration 0063). It starts with the mailbox owner (else the company Owner). Take it, hand over (to a person, or to a team: the member with the fewest open items), hand back, close with a reason (handled, not shipment mail, duplicate, or not something MARSA does with a category; only the owner or an Owner/Manager closes). Every step is an event. The person handed an item gets an Alert and becomes a participant of its shipment. Pages `/inbox` and `/inbox/unmet` (monthly report of "not something MARSA does" by kind).
- **Sorting:** ten kinds and a priority, rules first (English and Arabic), written to the `inbound_mail` ledger. A model sorts in shadow mode (`mail_sort_shadow`, `GET /inbox/agreement`) and only replaces the rules when the owner sets the policy to `active`. The mail-text policy is now enforced at item creation (`items_only` keeps up to 20,000 characters, never for non-shipment mail; `on_handover_only` fetches it at hand-over; `never`).
- **Documents:** six new types, `cmr`, `air_waybill`, `sea_waybill`, `dg_declaration`, `phytosanitary_certificate`, `health_certificate`: labels, issuer, deadline anchor, title classification, field lists from existing field paths only, marked not reviewed (nothing is called missing on them until reviewed). Type-specific facts (UN number, class, treatment) are not catalogue paths yet and land in other_details.
- Not done: a live model sorter is not wired to the API (the port and the shadow logging are tested with fake models); the Inbox does not yet include shared-mailbox application access (needs the customer's Entra app, END-CHECKLIST section G).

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
