# MARSA Spot: Step 0 plan (no code written)

Written 3 Dec 2026. Tags: **[verified]** = read in code (file named). **[unverified]** = inferred, or not read. Source of every claim is either my own reading of the prompt, `reference/SALES-MODULE-PROMPT.md` and the three docs, or a read-only audit of the 62 bundle files and of `~/Documents/NewGenOS` by four helper agents. Their line numbers are quoted as reported; I have not re-read every one. Nothing in the old repo was modified.

## Decisions of 3 Dec 2026 (answers to section 8; these override the text below where they differ)

- **Repo:** `~/Documents/MarsaSpot`. `~/Documents/Marsa-Spot` is left alone for the user to delete.
- **Port source:** committed tip of `security-fixes-2026-12`, **commit `6c55d4ab953a295a4aef36248580d3f83ea1efe3`** (2026-12-03 04:16 +0300, "MARSA-SEC-018, 023, 026 ..."), read with `git show 6c55d4a:<path>`; never the working tree (another session is working there). `outlook-connector` tip is `2447c953b3ee3fa4dba65a02d51822b9c88548d4` (for reference only). Every ported file is recorded with this hash in `docs/PORTED-FROM.md`.
- **Missing bundle files and tests:** copied from that commit, read-only.
- **Sanctions (replaces section 12 of the prompt where it differs):** (a) only the Owner, or a person the Owner names as sanctions reviewer, clears a hit. This is a permission (`sanctions.review`), not a job title. Company setting "coordinators may clear", off by default. The 10-character note stays. (b) Manual list import now, with the loaded-lists screen, the age warning and the "not screened" line; scheduled download goes to END-CHECKLIST. (c) Unknown subject types fail closed. (d) No built-in country list: the Owner keeps a company list in Settings, empty by default; a route or party country on it opens the same review; the screen says the list is the company's own. The hit fingerprint includes a hash of the list entry.
- **Common mailbox:** its own mailbox record, read-only, never sends; a mailbox with its own login first. A Microsoft 365 shared mailbox reached through a user's consent: Graph permission check reported (Research A) before anything is built.
- **Company creation:** CLI/seed script. Owner invites users by link. Email + password (argon2) with TOTP, ported as is.
- **"Own" RFQ:** the assignee; the user who created, forwarded or requested it; and the coordinator who passed it on (read-only after passing).
- **Customer mail to the model:** confirmed for the build. END-CHECKLIST: decide where model processing may run before production; the privacy text says mail text is sent to the model and is not stored.
- **Incoterms:** table in section 9 (depends on Incoterm AND whether our customer is buyer or seller).
- **Holidays/working hours:** manual list; Fri/Sat off. **Arabic:** AI-written stays, with a "Later, Arabic" list. **Reversing "one lane is enough":** allowed until a quotation is sent, recorded.
- **Section 4 agreed:** 1 remove mail-body storage, 2 ledger row first with explicit outcomes, 5 duplicate guard at port level, 12 record "could not read" per file, 17 test every partner-facing kind, 22 and 23 as decided.
- **Research B (Round 1):** port the full UN/LOCODE import; check airport function and IATA mapping (section 10).
- **Build order changed** (section 3, table replaced).

## 0. Things to know first

- **Location.** This folder (`~/Documents/Marsa-Spot`) was empty and is not a git repo. `reference/` and a git repo with no commits are in the sibling `~/Documents/MarsaSpot`. I read from there and wrote this plan here. See Q1.
- **Old repo branch.** `outlook-connector` exists (local and origin). The working tree is on `security-fixes-2026-12`, which is 32 commits ahead of it and has **uncommitted changes** [verified: `git status`]. `send-door.ts`, the whole `sanctions/` folder, `email-templates/*` and `globals.css` are byte-identical on both branches. `packages/db`, `access`, `mail`, `kernel`, `platform`, `rates/`, 5 `sales/` files, `ar-strings.ts`, `quote-pdf.ts`, the send controller and the worker differ slightly. See Q2.
- **The bundle is incomplete [verified].** It has no tests, no `jobs.ts` (where `WorkflowError`, `JobRow`, `addEvent`, `lockJob` live and which nearly every file imports), no `send.controller.ts`, no `worker/main.ts` (schedules), no `quote-duties.ts`, no `mailbox-info.ts`, no CSS, no `components/ui`, `ListBoard`, `ReceivedQuotes`, `PortConfirm`, `TariffEditor`, `TriageList`, `lib/api|tr|types`. It also lacks the later migrations that add `job_message` columns the code uses (`content_hash`, `channel`, `chase_of`, `thread_mode`, `spec`, `language`, status `superseded`, trigger `job_message_sign_draft`, probably 0137). Tests exist only in the old repo. Per "port tested logic together with its tests", I will copy the missing files and tests from the old repo (read-only copy). See Q3.

## 1. Every old file: port / change / drop

Key: **AS-IS**, **CHG** (port with changes), **DROP**. Test names are where the old repo has them (matched by exported symbol, so approximate [unverified]).

### 1a. `packages/module-workflow/src/sales/` (28 files)

| File | Verdict | Changes / reason |
|---|---|---|
| ambiguity.ts | CHG | Pure and clean [verified]. `missingFor` (:131-150) knows FCL/LCL/AIR/LTL, not FTL; add FTL, lanes, re-key to RFQ. Tests: inbound.unit. |
| amendment-types.ts | CHG | 11 lines; re-type to RFQ record. Kept: amendment proposals. |
| chase.ts | CHG | Re-key job to rfq; roles owner/manager to Owner/coordinator; remove document_request exclusion (:106). Partner reminders never name the customer (:22,:29). Test: chase.db. |
| customer.ts | CHG (extract) | Keep `readReply` (:171-208), quote/message builders, accept/reject. Drop booking, charges, accounts, TMS push (:228-243), departments/stage (:109,:163,:222,:304-325), entitlements (:233,:319,:321). Margin: keep "coordinator confirms" but drop job-column plumbing. Add payment terms, lanes, routing line. Heavy coupling [verified]. |
| enquiry.ts | CHG | Most reusable file. Rules plus model, pieces, per-unit weights, `enquiryFlags` [verified]. Change: one lane to 1-2 lanes (:475-481 currently says "open another job"), unify sea schema (FCL/LCL only, :52,:80) with cargo schema (5 modes, :114), add transshipment preference, two-modes/inland-place review trigger (section 7). Tests: enquiry-air-road.unit, inbound.unit. |
| followups.ts (690) | CHG (split) | Keep the question loop (`clarificationMessage`, `assessAndAsk`, `pickOption`, `applyAnswers`) and `proposeAmendment`/`applyAmendment`/`dismissAmendment`. Drop late path, live status, milestone and transshipment notices (:352-690), department branching. Revising partner requests on apply is kept. |
| forward.ts | AS-IS | Pure; English/Arabic/French/German forward headers [verified]. Core of inside-forward intake. No direct test: write one. Caller must not store `body`. |
| identifiers.ts | CHG | Keep `sameParty` (exact address or same company domain, never free mail) and ref pattern (`JOB-` becomes `RFQ-YYYY-NNNN`). Container/booking/B/L extraction: keep as harmless link keys or drop (Q-minor). Hard-coded FREE_MAIL list stays but Settings domains must never include it. |
| inbound.ts | CHG | Keep link-first order (text ref > thread > explicit; a new-text reference overrides the thread, :59-83). Remove shipment/document joins (:30-50). Intents trimmed to amendment, cancellation, question, other. |
| inbox.ts (947) | REWRITE from pieces | Replaced by Spot's own intake. Reuse `ledgerOf` (:160-172), the try/catch-to-person pattern (:183-190), `likelyDuplicate` (:474), self-forward rule (:262). Strip customs, late, departments, hand-over, own-jobs rule, entitlements. **Conflict:** :246 stores up to 20,000 chars of mail body into an "item" when policy `mail_body_storage = items_only`. Must go. |
| late-ops.ts, late-routing.ts, late.ts | DROP | Late changes after Sales: dropped by the prompt. (`readCarrierReply` regexes could be lifted later; not needed.) |
| outcome.ts | CHG | Keep won/lost and withdraw-drafts-on-lost. Remove department/stage checks; add Expired, Cancelled, hand-over sheet. Test: sales-outcome.db. |
| partner-replies.ts | CHG | Keep storage (body capped 20,000, `truncated` flag, attachments to object store after malware scan, 10 files / 20 MB, mail_hash dedupe), hand entry, re-read, follow-up draft. Drop haulage purpose and department gating (:18-21,:162,:235). Key per partner per RFQ. Add image path. |
| partners.ts | CHG | Widen `kind` (agent, shipping line, NVOCC, airline/GSA, haulier, co-loader) and `mode` (:14,:67,:71 FCL/LCL only). `matchPartners` takes a lane. Drop haulier exclusion (:125). Tests: sales.unit, sales.db. |
| pause.ts | CHG | Simplify to RFQ paused/cancelled: withdraw drafts, stop timers, list partners still holding a request (:20-23,:53-54). |
| ports.ts | AS-IS | Interfaces only (`JsonReader`, `MailText`) plus PortIndex re-export. |
| quote-charges.ts | CHG | Keep charge reader, `neededComponents`, `comparedPrice` [verified :200-253]. Add air chargeable-weight, per-kg and truck bases; `revenueTons` is sea-LCL only (:167). Incoterm rule covers EXW/FOB/FCA/FAS/CFR/CIF/CPT/CIP only; DAP/DPU/DDP/DAT fall to "freight only". Tests: quote-read.unit, quote-model.unit. |
| quote-model.ts | CHG | Keep "model reads, rules check, price disagreement takes nothing" [verified :7-14,:87-140,:203-209]. Add `routing`, `via_port`, `coverage`, lanes priced, payment terms to schema (:16-52) and **fix `toRead` (:153-169), which never sets routing, so the model path loses it today**. Drop haulage hint. Test: quote-model.unit. |
| quote-pdf.ts | CHG | Keep Chromium (`playwright-core`), bilingual layout, Noto Sans / Naskh fonts, redaction (never cost/margin/partner/sheet). MODE map already has 5 modes. Single lane (:174): add 2 lanes/options, routing "direct / via transshipment" only when ticked, payment terms. |
| quotes.ts | CHG | `routingSaid` [verified :161-166]: direct or via hub, only from the partner's words, null = not stated. Add `coverage` (nothing exists), per-kg and lump-sum air units (`QuoteUnit` has no per-kg, :10), more currencies (14 hard-coded, :29). `rankQuotes` (:271-290) is one flat list per job: needs lane-aware option grouping. Keep `stripQuoted` (a second copy sits in `packages/mail/src/replies.ts:55`; pick one). |
| send-state.ts | CHG | Keep claim, content hash, hourly cap, signature, sent/failed marks. Remove handover (:10,:66-71,:158,:170), invoice recharges (:73), WhatsApp, ops message kinds. Tests: send-claim.db, no-auto-send.unit. |
| sourcing.ts | CHG | Core. Already one RFQ per partner per job (unique index :138). Needs lanes, modes, transshipment preference and flags in the request, sanctions, stage names; remove `current_department` checks (:120,:231,...), haulage (:194-200). `rfqMessage` never uses the customer name [verified :59-101]; add an explicit test because free text and templates are unread. |
| tariff.ts | CHG | FCL/LCL and sea-port keyed (:13,:58). Add AIR/FTL/LTL and airport/city key. |
| text.ts | AS-IS | CSV, loose dates, amounts. Needs `COUNTRY_CODES` from kernel. |
| triage.ts | CHG | Keep `mightBeEnquiry`/`noiseReason` heuristics and "never drop a possible enquiry"; rewrite scoping for Owner/coordinator; drop `inbox_item_event` link. |
| view.ts | CHG | Rebuild for per-lane results and options. |

### 1b. API, worker, web

| File | Verdict | Notes |
|---|---|---|
| api/.../sales.controller.ts | CHG | Keep partner CSV, sourcing, received quotes, reply attachments, hand entry, re-read, follow-up, select/unselect, language switch, edit/discard draft, amendment apply/dismiss, declined. Drop `salesOnly`, `jobScopeSql`, `@InModule`, haulage, duties (:354-355), booking creation on accept (:362-364), margin gating (:217,:224), allocation, `/sales/settings`. **This controller sends nothing**; sending is `POST /job-messages/:id/send` in `send.controller.ts`, not in the bundle (to be copied from the old repo). |
| worker/src/sales.ts | CHG (keep about a fifth) | Keep `senderCheck` (:22-28), mail hook skeleton (:31-58), `compareDueEverywhere`, `chaseEverywhere`, `quotesEverywhere` (rate-expiry alerts and expiring sent quotes), sanctions rescreen. Drop entitlements, metering, ops/customs/transport/accounts/TMS passes, `escalateLate`, `alertUnallocatedEnquiries`, and **`sendAutomatic` (:273), an unattended HTTP push to a TMS, the one non-person outbound path**. |
| web: pages/jobs/page.tsx | CHG | Becomes the RFQs home. Keep triage banner (:49-56), search. Drop departments, handed-on, allocation. |
| web: pages/jobs/new/page.tsx | CHG | Keep only the New RFQ entry. |
| web: pages/jobs/[id]/page.tsx | CHG (extract) | Keep header, pill, step bar markup, facts block, timeline. Drop customs, transport, accounts, allocate, hand-over, ship animation. |
| web: pages/partners, tariff | CHG | Owner check instead of department. Split margin out of the partners settings card. |
| web: filing-pack/page.tsx | DROP | Customs. (Its `dir="rtl"` bilingual table is a small pattern.) |
| web: QuotesBoard.tsx | CHG | Becomes the board: drop allocation; add Mine/Unassigned/All, Claim. `ListBoard` must be copied. |
| web: SalesPanel.tsx (376) | CHG | Most valuable UI: compare table, INCOMPLETE handling, drafts, content-hash send, language switch. Drop margin gating, duties, booking, WhatsApp, handover kinds, hard-coded `Asia/Qatar` (:33). |
| web: Partners.tsx, JobForm.tsx, JobOutcome.tsx | CHG | Partners: keep upload/rows, move settings. Form: lanes, pieces textarea pattern. Outcome: won/lost/expired/cancelled. |
| web: JobsBoard, AllocateControl, JobActions, LateAmendmentPanel, LateRequestsPanel | DROP | Departments, allocation, stage guard, late changes. |
| web: lib/sales-progress.ts | CHG | One reading drives header, chips and steps. Drop booking/handover step. |
| web: lib/job-steps.ts, dept-progress.ts | DROP | Departments. |

### 1c. Migrations (10) and docs (3)

| File | Verdict |
|---|---|
| 0027_sales | CHG (freight_partner, partner_lane, job_message, partner_quote, customer_quote; drop booking_confirmation kind and job FKs) |
| 0039_partner_replies | CHG (drop haulage purpose; keep quote_followup, enquiry_clarification kinds) |
| 0040_partner_reply_truncated | AS-IS |
| 0041_partner_reply_attachments | CHG (job_id to rfq_id) |
| 0043_quote_charges | CHG |
| 0044_quote_basis_options | CHG (maps to quote_option) |
| 0077_rate_sheets_quotes | CHG (`margin_rule.client_id` points at `client`, which Spot replaces with customer; drop booking changes) |
| 0079_quote_branding | CHG (logo as bytea in the settings row today; consider object store) |
| 0121_payments_quote_duties | DROP (all of it, including the duty/VAT columns on customer_quote) |
| 0142_unallocated_enquiry_alert | DROP (Spot's unclaimed alert is a different rule) |
| docs/plans/MODULES-STANDALONE.md | DROP (superseded; read for how modules were wired) |
| docs/reference/DEPARTMENTS-AND-SALES.md | Reference for behaviour (mail rules, reader rules, comparison, margin). Departments and late sections are superseded. |
| docs/guides/quotes.md | Reference for rate sheets, ports, air/road arithmetic. |

### 1d. Outside the bundle, to copy from the old repo (sizes from audit)

- `@marsa/db`: `index.ts` (70: pool, `withTenant`), `migrate.ts` (110, forward-only, checksums). Write a fresh 0001; do not replay the old 153 migrations. The `viewer`/`shipment_scope` part goes.
- `@marsa/access`: trim `permissions.ts` (182) to two roles; keep `auth.ts` (argon2), `mfa`, `totp`, `lockout`, `signin-throttle`. Drop departments, operator, coordinators, policies.
- `@marsa/mail`: copy `send-door`, `google`, `microsoft`, `imap`, `smtp`, `secret` (AES-256-GCM keyring), `net-guard`, `parse` (`trustedAuthentication`), `mime`, `html-sanitize`. Rewrite sync/ingest/connector layers: five files import `Deps` from `module-consistency`, which Spot does not have.
- `kernel`: cherry-pick `approval.ts` (ApprovalGate, sealed single-use grants), `audit.ts`, `audit-chain.ts`, `keyring.ts`, `port-index`, `port-resolver`, `port-codes`, `working-time`, `llm-mode`. Do not use its barrel (`index.ts` drags in customs and ZATCA). Drop entitlements.
- `rates/`: `air-road.ts` (160, pure arithmetic, golden tests), `import.ts`, `build.ts`, `margin.ts`, `lifecycle.ts`, `ports.ts`, with their tests and `fixtures/rates/`.
- `sanctions/`: all of it (section 5).
- `email-templates/`: `engine`, `kinds`, `render`, `draft`, `facts`, `sender` (with kind and field lists replaced), migrations 0135-0136.
- `platform`: `llm/*` (claude, cassettes, usage, routing), `queue` (BullMQ), storage (S3), `ocr/office-text.ts` (docx/xlsx text; no OCR needed), `attachment-text.ts` (must change: it silently skips unreadable files).
- Web kit: `globals.css` (1285 lines, logical properties, about 6 `[dir=rtl]` overrides), `ui/index.tsx`, `Icon.tsx`, `T.tsx`, `tr.ts`, `i18n.ts`, `ar-strings.ts` (3576 lines, AI-written, unreviewed; carry only Sales/rates strings), `i18n-parity.unit.test.ts`.
- Tests to copy: `no-auto-send.unit`, `approval-gate.unit`, `send-claim.db`, `sanctions.db`, `sanctions-match.unit`, `sanctions-formats.unit`, `quote-read.unit`, `quote-model.unit`, `inbound.unit`, `no-drop.unit`, `chase.db`, `sales.db`, `rates.db`, `rates-air-road.db`, `air-road.unit`, `enquiry-air-road.unit`, `email-templates.*`.
- Not ported: `services/ocr` (Tesseract/Paddle sidecars), `channels` (WhatsApp/Telegram), `module-consistency`, `module-requirements`, `module-tracking`, customs, ZATCA, assistant.

## 2. Data model and old-table mapping

All tables carry `tenant_id` and row-level security via `app_enable_tenant_rls`, with composite FKs `(tenant_id, id)` as in the old migrations [verified 0027, 0077]. Sanctions lists are shared reference data. The app role is a non-owner `marsa_app`; `withTenant` sets `app.tenant_id`.

| New table | Old source | Notes |
|---|---|---|
| company (settings, branding, domains) | `tenant` + `company_setting` | domains, common mailbox, visibility, working hours, quote-valid days, default margin 12%, RFQ wait 48h, payment-terms switch and policy, list-age limit |
| app_user (role owner/coordinator, handle) | access users | two roles |
| mailbox | `mailbox` (0009,0010,0014,0025) | kind: personal or common (read-only) |
| customer, contact | `client` | language, account owner, optional credit terms |
| rfq | `job` | `RFQ-YYYY-NNNN`, stage new/sourcing/compare/quote/awaiting/closed, status open/won/lost/expired/cancelled, assignee, assigned_how, requested_by, transshipment pref, flags, assumptions, open_questions, margin |
| rfq_lane | none (new) | seq, mode, from/to LOCODE, equipment; join rule lane N to = lane N+1 from |
| lane_review | none (new) | kind (second_lane), evidence, answer, who, when |
| freight_partner, partner_route | `freight_partner`, `partner_lane` | kind and mode widened |
| rfq_message | `job_message` | drafts and sent; content hash, claim, language, thread ids |
| partner_reply, partner_reply_file | `partner_reply` (+0040), `partner_reply_attachment` | |
| partner_quote | `partner_quote` (+0043,0044) | adds routing, via_port, coverage, covers_to, lanes_priced, read_from_image, image_confirmed_by/at |
| quote_option | `partner_reply.options` / new | |
| customer_quote | `customer_quote` | adds option, terms, valid_until, lost_reason |
| rate_sheet, rate_line, rate_surcharge | 0077 | |
| destination_tariff | `destination_tariff` | mode widened |
| margin_rule | 0077 | client to customer |
| assignment_rule | none | mode/origin/destination/cargo to coordinator |
| credit_policy | none | per company; per-customer fields on customer |
| sanction_list, sanction_entry, sanction_screening, sanction_hit/decision | 0073-0075 | re-pointed to RFQ parties |
| email_template (+version, signature) | 0135-0136 | |
| inbound_ledger | `inbound_mail` (0045) | outcomes handled / rfq / person / noise, with reason |
| triage_item | `inbound_triage` | |
| timeline_event | job events | |
| audit | audit + hash chain (0094) | |
| alert | `user_alert` | kinds: draft_ready, rate_expiring, rfq_unclaimed, sanctions, chase_exhausted, review_open |
| fx_rate | `ref_fx_rate` | |
| ref_port (UN/LOCODE) + company alias | kernel | |
| llm_usage | 0091 | |

## 3. Build rounds and sizes

Sizes in focused working days for one person plus this assistant (rough).

Order changed 3 Dec: one lane works end to end early. `rfq_lane` is in the schema from Round 1 so nothing is reworked. After Round 4 a coordinator can take an RFQ to a sent quotation.

| Round | Size | Main risk |
|---|---|---|
| 1 Skeleton (repo, auth, tenants and RLS, users, settings, mailbox connection, shell and design system, audit, timeline, test setup; full `rfq`, `rfq_lane`, `lane_review` tables; UN/LOCODE full import) | L (6-8d) | Rebuilding access and mail connect without the old entitlement/department glue; consolidated 0001 |
| 2 Intake (common repository, ledger, link-first, readers, assignment, inside forwards and plain requests, triage, duplicate guard, New RFQ, board) | XL (10-14d) | Inside mail is new; old `inbox.ts` is rewritten, not ported; inside-and-verified rule (Research A) |
| 3 Partners and sourcing on one lane, all five modes, text replies, routing and coverage read | L (8-10d) | Coverage reader is new; model path must keep routing |
| 4 Compare, margin, quotation, PDF, send, sanctions guard ported as is | XL (10-14d) | Incoterm-by-role table; send route, hash, claim, cap; guard re-pointed to RFQ parties |
| 5 After sending (customer answer, amendments, pause and cancel, outcome, hand-over sheet, archive, alerts) | L (6-8d) | Hand-over sheet is new |
| 6 Own rates (rate sheets, destination tariff, exchange rates) | M (3-5d) | Mostly port; airport keys |
| 7 Second lane (the review, options across two lanes, lane joins) | L (6-8d) | Option building; earliest validity; transit sums |
| 8 Scanned files by image, payment terms, sanctions extensions (parties, company country list, rename screening, age warning) | L (7-9d) | Image path never auto-suggested; terms policy |
| 9 Aqeel in the app (the in-app assistant: fixed tool list, answers, drafts, confirm cards; see `docs/plans/AQEEL.md`) | L (size in AQEEL.md) | Prompt injection from partner and customer text; confirm cards that never send by themselves |
| 10 Aqeel on WhatsApp (staff only: link code, lookups, intake, opt-in alerts; Meta setup is manual) | M-L (size in AQEEL.md) | Meta verification and approved templates are outside our control |
| 11 Hardening (cross-tenant and cross-user, no-auto-send including Aqeel, journeys EN/AR, docs) | M (5-7d) | |

Test infra from round 1: fresh database per run, record/replay of model calls (old `LLM_MODE=replay` default, cassettes), keep-awake on a Mac.

## 4. Where this prompt contradicts or strains the old code

1. **Customer mail text stored.** `inbox.ts:246` stores up to 20,000 chars of body when `mail_body_storage = items_only` [verified, agent read]. Conflicts with section 4. The ledger itself stores only sender, subject (300), time, outcome, reason [verified :218-222]. Fix: delete that path. Triage "show mail" fetches from the mailbox, which is compatible.
2. **Ledger outcome "RFQ"** is named `job` in code (:160-172). `ledgerOf` classifies "handled" by an "already handled" string prefix (:163), which is brittle; I will replace it with an explicit enum. The ledger insert is skipped if processing throws before it (:175-178) and relies on a reprocess script. Spot should write the ledger row first, then update it, so none can be missing.
3. **Plain requests and allot lines do not exist.** A non-forward mail from staff goes to triage "staff_note" (:334-335); allot lines appear nowhere. Both are new work. Staff forwards are already read as the customer's mail and flagged unverified (:326-336, :426-427).
4. **Sender check lives outside `sales/`**: `worker/src/sales.ts:22-27` and `packages/mail/src/parse.ts:154-185` (`trustedAuthentication`; Google `mx.google.com`; Microsoft `*.protection.outlook.com`, `*.outlook.com`, `mx.microsoft.com`; `TRUSTED_AUTH_SERVERS` adds more; no stamped header = unverified) [verified]. The prompt's rule matches. Inside mail "must pass the sender check" is therefore a new dependency on that header for the common mailbox too, and a mailbox on IMAP may stamp none (then every inside mail would go to a person) [unverified, depends on provider].
5. **Duplicate guard** compares countries and mode, not ports or lanes, matches only open jobs in Sales (:477-480), and counts three agreeing fields (:493). Needs port-level lane sets and `status = open` on the RFQ model. It holds partner requests but still creates the RFQ (:456-463), as the prompt wants.
6. **One lane, one mode everywhere**: `matchPartners` (partners.ts:161-169), `rfqMessage` route string, `startSourcing` (:109,:121), PDF shipment (quote-pdf.ts:174), `rankFor`, `partner_quote` has no lane id [verified]. Partner CSV rejects anything but FCL/LCL (partners.ts:67). The enquiry reader tells staff to "open another job" for a second route (enquiry.ts:480).
7. **Coverage does not exist** anywhere. `routingSaid` exists but the **model path drops it**: schema has no routing field and `toRead` never sets it (quote-model.ts:16-52,:153-169). The "stops short" review is new, including the reader.
8. **No option compare** across lanes today; ranking is a flat per-job list (quotes.ts:271-290). Options (through quote vs lane quotes, earliest validity, summed transit, lane 2 starts after lane 1 arrives) are new.
9. **Incoterm completeness** has no rule for DAP/DPU/DDP/DAT (quote-charges.ts:200-208): they fall back to "freight only". Prompt does not say; I propose treating them as "everything on our side is the seller's", never cheaper, and asking you (Q9).
10. **Margin.** Old: cannot draft until a margin is confirmed per shipment, default never applied silently (customer.ts :82-120; docs) [verified]. Prompt keeps "coordinator confirms". Consistent. `margin.view` and coordinator-hides-margin go.
11. **Sanctions** differs materially (section 5).
12. **Attachments and scans.** Old reads attachments through `attachmentsToText` (3 files, 8 MB, 20,000 chars; PDF/images via an OCR sidecar; unreadable files skipped silently) [verified, agent read attachment-text.ts]. The silent skip contradicts "nothing is silently dropped" and the new image path must replace the sidecar; Spot must record "could not read" per file. Storage limits (10 files / 20 MB, malware scan) are separate and fine. Old vision call is a second read for documents (`claude-vision.ts`), not a quote reader.
13. **Model split.** Old `partner-quote` task defaults to Sonnet (`LLM_QUOTE_MODEL`, `claude-sonnet-5-5`); prompt says Haiku for mail and inside requests, env var for the quote reader. Compatible. Opus is refused unless `LLM_ALLOW_OPUS=1`. A call with no usage sink installed throws `UsageSinkMissing` (good: enforces "log every call"). Old failed-call rule is kept [verified in docs: "never treated as not an enquiry"].
14. **Customer mail is sent to the model in memory** (enquiry.ts:179 first 8,000 chars; customer reply classifier customer.ts:190-193; inbound.ts:132-135) and not stored. Acceptable under "not stored"; I want you to confirm (Q8).
15. **`sendAutomatic`** (worker :273) is an unattended push to a TMS; not email, but a non-person send path the old structural test might not name. Dropped. The old structural test `no-auto-send.unit.test.ts` (164 lines) and `approval-gate.unit.test.ts` (111) are strong: reachability graph from `worker/main.ts` must not reach the send controller or any `.sendRaw(`; `.sendMail(` and `/me/sendMail` only in the door and two internal mailers; no `INSERT INTO job_message` with a status; every `new ApprovalGate(` must pass `sanctionsGuard(` [verified, agent read]. Port both, adapted. They need `worker/main.ts`, which is missing from the bundle.
16. **Send door has no Gmail code** (`send-door.ts` covers IMAP and Outlook only; Gmail's `.sendRaw` is called from the controller and lives probably in `google.ts`) [unverified].
17. **Partners never see the customer.** `rfqMessage`/`draftFollowup` do not use the customer name [verified]. Free-text commodity and notes, and the unread template engine, could. Add an automated test over every partner-facing kind.
18. **Rate arithmetic is solid and pure**: `air-road.ts` has hand-worked golden tests [verified by docs and listing]. Destination tariff and rate lines use sea-port keys; air needs airport keys. IATA airport codes are not mapped, and the full UN/LOCODE table is not shipped: the seed has about 54 rows [verified: reference-data/unlocode.csv], so the full import is a manual step. FX has one seed row (USD/QAR 3.64, "confirm against QCB") and no feed [verified]; "a rate is never guessed" holds, but every other pair is "not ranked" until the company enters it.
19. **Visibility "own and unassigned".** Old own-jobs rule (D-69) is SQL in `jobScopeSql`; Spot needs a new, simpler scope and a test that a hidden RFQ answers 404 on every route. `access.can()` body (past :80) is unread [unverified].
20. **Chase.** Old chase covers `rfq`, `customer_quote`, `document_request`, `enquiry_clarification`; 48h, up to 2 reminders, then 72h, then an alert [verified]. Matches the prompt. An older doc line "chasing a partner is not built" is stale.
21. **Doc contradiction inside the bundle**: DEPARTMENTS-AND-SALES says partner attachments are "NOT stored" in one section and "kept" in the next (0041). Code and migration say kept.
22. **Unconfirmed items in the old design doc (section 3/5)**, decided here: KPI cards: not shown on the board (counts live in the To do / All tabs and the two banners). Loading: server-rendered, no skeleton, honour reduced motion. 390px: an explicit pass is part of round 1's browser test. New RFQ form: lane card(s) first (mode, from, to, equipment), then cargo, then customer; paste box above. Telegram/WhatsApp: out.
23. **Old UI has no hex colors in web code**; tokens live in `globals.css` (not in the bundle). I will take them from the old CSS and check against section 3 of the old prompt. Hard-coded `Asia/Qatar` (SalesPanel.tsx:33) and the Arabic UI font are unresolved [unverified]; Figtree plus the Noto Naskh Arabic already used in the PDF is my proposal.

## 5. Sanctions: what the old guard actually does (read in full by an agent)

Files: `sanctions/guard.ts` 29, `lists.ts` 120, `match.ts` 150, `screen.ts` 142, `formats.ts` 88, `xml.ts` 52 [verified].

- **Lists loaded: none shipped.** "MARSA ships none and chooses none." A person imports a file under a name they choose, via `POST sanctions/lists/import` (permission `sanctions.manage`). Formats: CSV (`ref,type,name,name_ar,aliases,country,dob,id_numbers,remarks`), JSON, UN Consolidated XML, OFAC SDN XML (safe XML reader: DOCTYPE stripped, no entity expansion). Tables `sanction_list`, `sanction_entry` (migrations 0073-0075). A newer version of the same name supersedes the old (kept). Re-importing the same file hash or an older list date is refused. Only synthetic fixtures exist.
- **Refresh: manual only.** No URL fetch, no OFAC/UN download, no scheduled list refresh. What the worker schedules (`sanctionsEverywhere`, worker/sales.ts:219-231) is **re-screening** of live shipments against the loaded lists, skipping unchanged ones by `parties_hash`; import triggers `rescreenAll` immediately.
- **Screens:** extracted document fields `parties.<role>_name` and `_cr_no` (shipper, consignee, notify), `job.customer_name`, and vessel name plus IMO from `shipment_leg`. **It does not screen** email recipients, partner names, contacts, or countries.
- **Matching:** `match.ts` is pure: lower-case; Arabic diacritics, tatweel, alef/ya/ta-marbuta variants, Arabic/Persian digits and Persian letters normalised; generic words dropped (LLC, W.L.L., شركة, al/el/ال, bin/ibn/bint); word by word in any order, Jaro-Winkler on spelling and on a consonant skeleton (Arabic and Latin merged: kh/خ, sh/ش, q/ق); whole-name Dice-style score 0..1; word matches under 0.6 ignored; a two-word subset scores about 0.88-0.94; a one-word name must be near exact; IDs (CR number, IMO) exact match, 5 or more characters; aliases matched; threshold `company_setting.sanctions_review_threshold`, default 0.88. It errs towards showing a candidate.
- **Block:** `sanctionsGuard(tx)` is passed to `new ApprovalGate(store, now, ttl, guard)`; `request()` runs the guard before minting an approval and throws `ApprovalError('blocked', ...)`; no grant, no send. Guard maps subject types (outbound_message, job_message, booking, prenotification, customs_declaration, shipment, purchase_invoice, hub_outbound) to a shipment by SQL and looks for an open `sanction_hit`. **An unknown subject type is not blocked (fail-open)**; `config_change` is always null. No lists loaded: result `no_lists`, nothing blocked.
- **Decision:** `decideHit` as `false_positive` or `released`, note of at least 10 characters, named person, permission `sanctions.release` (Owner or `sanctions_officer` capability). Hit fingerprint is stable, so a decided hit does not return when a newer list version loads. A hit whose party was corrected closes itself. Alerts to shipment participants, owners, managers, officers. Every screening stores list versions, dates and threshold, and is audited.
- **Wired in:** `send.controller.ts:118` (the one Send route), `bookings.controller.ts:372`, `port.controller.ts:230`, `purchase.controller.ts:235`, `phase8/purchase.ts`.

Gaps against section 12 of this prompt, each new work:
1. Screen the RFQ parties: customer company and contact, consignee/shipper/notify named on the RFQ, the partner, countries on the route. (Old screens none of the last three or email recipients.)
2. Screen on customer or partner create and rename.
3. Show loaded lists and last-refreshed date; warn on every send when older than the company age (default 7 days); with no list loaded, the draft says "Sanctions lists are not loaded: this was not screened" (old says nothing).
4. A coordinator records "not the same party" (old needs Owner or officer), "confirmed match" stops the RFQ and alerts the Owner (old has `released`, no stop).
5. "A cleared name is not asked again unless the list entry changes": old fingerprint ignores list version entirely. Proposal: fingerprint includes a hash of the entry.
6. Make unknown subject types fail closed.
7. Name-check wording: "not clearance".
8. Country screening needs a list of sanctioned or embargoed countries; the old guard has no country concept and ships no data. I will not invent one (Q4).

## 6. Reading scanned files: model support (confirmed from current Anthropic docs)

- Images: "Use Claude's vision capabilities through the API as `image` content blocks" (base64, URL, or Files API `file_id`). JPEG, PNG, GIF, WebP; up to 600 images per request (100 for 200k-context models); each up to 10 MB base64; 8000x8000 px max. Availability: all models on the Claude API. https://docs.claude.com/en/docs/build-with-claude/vision (redirects to platform.claude.com/docs/en/build-with-claude/vision).
- PDF: "All active models support PDF processing." A `document` block takes base64, URL or `file_id`; the system turns each page into an image and also extracts text, giving the model both; 600 pages per request (100 when the context window is under 1M), 128 MB, no passwords. For a scanned PDF with no text layer the page image carries the content. Each page image costs at most 1,568 visual tokens. https://docs.claude.com/en/docs/build-with-claude/pdf-support
- Limits: the docs warn the model "might hallucinate or make mistakes when interpreting low-quality, rotated, or very small images", and "do not use for tasks requiring perfect precision without human oversight". This is why the prompt's rule (never suggested, cannot be chosen until a person confirms) is right.
- Model I plan to use: `claude-sonnet-5-5` for partner quotes including images (same schema; env var `LLM_QUOTE_MODEL`, as in old routing.ts), `claude-haiku-5-5` for classification and inside-request extraction. Both IDs are in the old `routing.ts` [verified by agent] and in the current model list I was given. The docs page's own cost example names Haiku 4.5; I have not confirmed from the docs page that 5.5 models take images, but it states "all models". Cost per image I will measure in round 4 [unverified].
- Implementation note: for PDFs I can send the PDF as a `document` block, not rasterise it, so no sharp/canvas dependency is needed. Whether a PDF has a text layer is checked first (pdfjs text extraction); only no-text PDFs and images take the image path.

## 7. Structural safeguards to rebuild (round 1 and 9)

- Port `no-auto-send.unit` and `approval-gate.unit`; add: every partner-facing message kind never contains the customer name or contact; no file other than the Send route imports the claim/mark-sent functions.
- Tenancy leak test: old `tenant-leak.ts` counts rows in every tenant table before and after each flow. Port it.
- Hidden RFQ answers 404 on every route (test by walking the route table).

## 9. Incoterm completeness table (corrected 3 Dec 2026; to be confirmed by a person who quotes exports: see END-CHECKLIST)

The old rule (quote-charges.ts:200-208) says what "we" pay by Incoterm, assuming our customer is the **buyer**. New rule: it depends on the Incoterm (Incoterms 2020) **and** on whether our customer is the buyer or the seller. Default: **import = buyer, export = seller** (read from the company's country against the lane's ends); shown on the RFQ and changeable; cross-trade (neither end in the company's country) asks. DAT is read as DPU.

Components of the chain, each priced by a partner quote or the destination tariff:
- **O** origin: collection/pre-carriage, loading, origin terminal handling, export clearance.
- **F** main carriage (sea, air or road).
- **D** terminal handling at the arrival port/airport.
- **L** carriage from the arrival terminal to the named place of delivery (onward delivery).
- **U** unloading at the final named place.
- **I** import clearance and duties/taxes. **Never estimated.** A line the coordinator enters, or "not included" stated on the quotation.
- **N** insurance (the seller's under CIF and CIP). Treated like I: never estimated; a line the coordinator enters, or "insurance not included" stated.

Cells: **Y** = the customer pays it; the option is INCOMPLETE until a quote (or, for D only, the destination tariff) prices it. **c** = conditional (the customer pays only if the contract of carriage does not include it): shown from what the partner says, never makes an option INCOMPLETE by itself. I and N, once stated either way (a line, or "not included"), never make an option INCOMPLETE.

| Incoterm | Customer is the BUYER: pays | Customer is the SELLER: pays |
|---|---|---|
| EXW | O F D L U I | nothing of transport: ask what they want priced |
| FCA | F D L U I (O only beyond the named place where the goods are handed to our carrier: shown, not required) | O |
| FAS (sea) | O (loading on board) F D L U I | O (to alongside the vessel) |
| FOB (sea) | F D L U I | O (to on board) |
| CFR (sea) | D(c) L U I | O F |
| CIF (sea) | D(c) L U I | O F, and N stated |
| CPT | D(c) U(c) I; L only beyond the named place | O F L (D(c)); L is the seller's when the RFQ's destination is beyond the arrival terminal |
| CIP | D(c) U(c) I; L only beyond the named place | O F L (D(c)), and N stated |
| DAP | U I | O F D L |
| DPU (and DAT) | I | O F D L U |
| DDP | U | O F D L I |

Rules that follow:
1. **Y** components must be priced for an option to be complete. The destination tariff may fill a D gap and says so (as today). Nothing else is invented.
2. A seller under EXW has nothing of transport to pay: the RFQ says so and asks what to price. A buyer under DDP pays only U; the RFQ says so and asks whether U is to be priced at all.
3. **I** and **N**: never estimated (the old duty/VAT estimate goes with 0121).
4. **c** cells appear as "not in the compared price: partner says X".
5. FAS, FOB, CFR, CIF are sea-only terms; on an AIR or road RFQ they are flagged ("use FCA/CPT/CIP") but not blocked.
6. No Incoterm known: freight only, said on screen (as the old code). Not guessed.
7. **Named place.** CPT/CIP/DAP/DPU/DDP/FCA name a place. Round 4 adds the named place to the RFQ (`incoterm_place`); until then the RFQ's destination is taken as it, and the L rules above apply to the part of the destination beyond the arrival terminal.
8. Two lanes: components are assigned to lanes by position (O and the first part of F on lane 1, the rest on lane 2); detailed in the second-lane round.
9. The buyer column for EXW, FCA/FOB and CFR/CIF matches the old rule's rows (plus U, new) [verified, as reported from quote-charges.ts:200-208]. The seller column and the CPT/CIP/DAP/DPU/DDP rows are new. They are my reading of Incoterms 2020 and the product owner's corrections, not legal advice.

### Starter place aliases (new companies get these; visible and editable in Settings; source "starter")
Each alias with the UN/LOCODE table's own name for its code (release 2025-1). 25 aliases. Checked on 3 Dec 2026; three earlier ones were removed because the table's name is not that port or the name is ambiguous: "Mina Rashid" (the table also has Port Rashid, AEPRA), "Yanbu Port" (Yanbu commercial SAYNB or industrial SAYBI), "King Abdullah Port" (the table's name is "King Abdullah City"). A code the table does not hold is skipped, never invented. **"Doha port" is not an alias: it stays a question (Doha QADOH or Hamad Port QAHMD).**

| Written | Code | The table's own name |
|---|---|---|
| Hamad Port | QAHMD | BGN/PCGN1956 - HAMAD |
| Port of Hamad | QAHMD | BGN/PCGN1956 - HAMAD |
| Hamad Port Qatar | QAHMD | BGN/PCGN1956 - HAMAD |
| Mesaieed | QAUMS | Umm Sa'id (Mesaieed) |
| Mesaieed Port | QAUMS | Umm Sa'id (Mesaieed) |
| Umm Said | QAUMS | Umm Sa'id (Mesaieed) |
| Jebel Ali Port | AEJEA | Jebel Ali |
| Port of Jebel Ali | AEJEA | Jebel Ali |
| Khalifa Port | AEKHL | Mina Khalifa/Abu Dhabi |
| Zayed Port | AEMZD | Mina Zayed/Abu Dhabi |
| Mina Zayed | AEMZD | Mina Zayed/Abu Dhabi |
| Khalid Port | AEMKH | Mina Khalid |
| Port Khalid | AEMKH | Mina Khalid |
| Khor Fakkan Port | AEKLF | Khor al Fakkan |
| Jeddah Islamic Port | SAJED | Jeddah |
| Jeddah Port | SAJED | Jeddah |
| Dammam Port | SADMM | Ad Dammam |
| King Abdulaziz Port | SADMM | Ad Dammam |
| Jubail Port | SAJUB | Jubail |
| Jubail Commercial Port | SAJUB | Jubail |
| Shuwaikh Port | KWSWK | Shuwaikh |
| Shuaiba Port | KWSAA | Shuaiba |
| Sohar Port | OMSOH | Sohar |
| Salalah Port | OMSLL | Salalah |
| Duqm Port | OMDQM | Duqm |

**Khor Fakkan.** My Research B note said Khor Fakkan "is not in UN/LOCODE". That sentence was copied from the old repo's notes and I did not check it. It is wrong: the table holds **AEKLF, "Khor al Fakkan"** (status RL). The alias "Khor Fakkan Port" is needed only because the table spells it "Khor al Fakkan" and the resolver matches exact names; it is correct and stays. (Al Ghuwaifat and Batha, the other two in that old note, were checked in Research B against the real table and are not in it.)

## 10. Research results

- **Research A (inside-mail authentication, Graph shared mailbox):** below, "Research A".
- **Research B (UN/LOCODE import, airports, IATA):** below, "Research B", written in Round 1.

## 8. Questions for you (answered 3 Dec 2026; kept for the record)

1. **Where is the repo?** `~/Documents/Marsa-Spot` is empty and not a git repo; `~/Documents/MarsaSpot` has `reference/` and an empty git repo. I recommend building in `~/Documents/MarsaSpot` and deleting this empty folder (this plan moves with it). OK?
2. **Which old-code snapshot to port from?** The old working tree is `security-fixes-2026-12` with uncommitted edits; your prompt says `outlook-connector`, which is 32 commits behind. I recommend the **committed** tip of `security-fixes-2026-12` (it holds security fixes), read through `git show`, never the dirty working tree. OK, or do you want `outlook-connector`?
3. **May I copy the missing pieces (`jobs.ts` helpers, send controller, `worker/main.ts`, later `job_message` migrations, kernel/mail/platform files, tests, CSS, UI kit) from the old repo into this one?** Section 1 says yes; I only want it stated, since the bundle itself is incomplete.
4. **Sanctions, four decisions.** (a) Coordinators may record "not the same party" with a reason of 10+ characters (old: Owner or officer only). Recommended yes. (b) Keep manual list import and add a scheduled download later (needs list URLs, a manual step in END-CHECKLIST), or build the scheduled fetch now? Recommended: manual now. (c) Fail closed on unknown subject types. Recommended yes. (d) Country screening: you must supply the list of countries to block (I will not invent one), or skip countries for now.
5. **How is the common mailbox connected?** As its own login (read-only; never sends), or a shared/alias mailbox reached from an Owner's login? Recommended: its own mailbox record, read-only. Also: what Spot does for an IMAP mailbox that stamps no Authentication-Results (every inside mail would go to a person).
6. **Who may create a company?** The old product has a public sign-up plus an operator console (dropped). Recommended: a CLI/seed script for now; Owner invites users by link. Sign-in: port email+password (argon2) with TOTP MFA as is?
7. **Define "own" for "own and unassigned".** Recommended: assignee, or the person who created or forwarded it.
8. **Model access to customer mail.** Customer mail text is sent in memory to Anthropic (first 8,000 chars) to read the enquiry, classify a reply and read a plain request, and is never stored. Confirm this is acceptable, since "not stored" does not mean "not sent".
9. **Incoterms the old rule ignores (DAP, DPU, DDP, DAT).** Recommended: treat the part the Incoterm makes ours to pay as origin, freight and destination for none of them, i.e. "nothing of ours": comparing on freight only with a visible note, as the old code does for any unknown term. Or add rules?
10. **Holidays and working hours** (for the unclaimed-RFQ alert): a manual holiday list in Settings, Friday/Saturday off by default. OK?
11. **Arabic.** AI-written Arabic stays (`ar-strings.ts` is unreviewed), with a "Later, Arabic" list. Confirm.
12. **Two lanes: "no, one lane is enough"** marks the quote INCOMPLETE for that RFQ. If the coordinator later changes their mind, is reversing it allowed (recorded)? Recommended yes, until a quotation is sent.

Stopping here. No code, no scaffolding, no commits.

## Research A: inside-mail authentication and shared mailboxes (3 Dec 2026, no code)

Sources are official Microsoft Learn / Graph docs where stated; otherwise Microsoft Tech Community and security vendors. **Confirmed means documented; inferred means I (or the researcher) concluded it; UNVERIFIED means no source found.**

**Exchange Online, same-tenant mail**
- `X-MS-Exchange-Organization-AuthAs` is `Internal` or `Anonymous`. Internal = sender authenticated (mailbox, SMTP AUTH, ExternalAuthoritative connector, or a TreatMessagesAsInternal connector with an accepted-domain sender). Anonymous = Internet, SMTP relay or pickup. Internal mail bypasses spam, spoof and phish filtering. [confirmed, Microsoft blog: https://techcommunity.microsoft.com/blog/exchange/demystifying-and-troubleshooting-hybrid-mail-flow-when-is-a-message-internal/1420838]
- `X-MS-Exchange-Organization-*` headers are a "header firewall": stripped when mail leaves one organisation or enters another. So an outside sender cannot normally inject `AuthAs: Internal`. [confirmed, same blog]. But the same blog says a non-authenticated outside message **may be marked Internal** through connector misconfiguration, TreatMessagesAsInternal or hybrid on-prem relays. Third-party gateways that strip X-headers produce Anonymous. [confirmed: link 1; https://techcommunity.microsoft.com/discussions/microsoft-365/3rd-party-gateway-exchange-hybrid-and-message-header/292279]
- `X-MS-Exchange-Organization-MessageDirectionality: Originating` together with `AuthAs: Internal` is the strong indicator; Internal with Incoming means a redirect, hybrid or misconfiguration. [vendor: https://sublime.security/blog/getting-started-with-microsoft-email-headers-for-security/; the combined rule is partly inferred]
- Internal samples show `X-MS-Exchange-Organization-SCL: -1`. `AuthMechanism` values (04, 05, 06, 10) have **no official table: do not branch on them**.
- Whether Authentication-Results / compauth is present on internal mail: **UNVERIFIED** (the bypass makes absence likely: inferred). Microsoft documents compauth as a composite of SPF/DKIM/DMARC: https://learn.microsoft.com/en-us/defender-office-365/message-headers-eop-mdo
- Graph exposes `internetMessageHeaders` (`$select`) and Microsoft's own examples show the `X-MS-Exchange-Organization-*` headers in it: https://learn.microsoft.com/en-us/graph/outlook-send-mime-message and https://learn.microsoft.com/en-us/graph/api/resources/mail-api-overview?view=graph-rest-1.0. Visibility to a mailbox owner is inferred from examples. A Stack Overflow answer says `internetMessageHeaders` omits some headers (From, To, Message-ID) and the full block is the extended property `String 0x007D` (PidTagTransportMessageHeaders): https://stackoverflow.com/questions/70187835/microsoft-graph-api-get-internetmessageheaders-issue-missing-certain-headers. Fetch both and diff on real mail.

**Google Workspace / Gmail:** no official statement found on what is stamped on same-domain mail, or whether look-alike headers are stripped from inbound external mail. All UNVERIFIED. `X-Gm-*`, `X-Google-*` are internal state: never use them as an "internal" flag. Headers are available through `users.messages.get` (metadata/full/raw): https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/get.

**IMAP:** no standard stamp. `Authentication-Results` (RFC 8601) means something only if the receiving server stamps it and you trust its authserv-id.

**Rule proposed for "inside and verified"** (the From domain must be a registered user's address or a company domain from Settings, never a public webmail domain, **and** one of):
- (a) Microsoft 365 via Graph only: `AuthAs = Internal` **and** `MessageDirectionality = Originating`, and `X-OriginatorOrg` / `X-MS-Exchange-CrossTenant-Id` equal to the company's tenant. Off by default for a company that says it runs a third-party gateway or hybrid connectors with TreatMessagesAsInternal (company setting "my mail passes through a gateway or hybrid relay").
- (b) A provider-stamped `Authentication-Results` with dmarc or compauth pass (today's rule, unchanged).
- (c) Otherwise unverified: the mail goes to a person and is not read. Gmail and IMAP never use (a).
- Reply-To different from From is unverified regardless (unchanged).
- The IMAP mailbox setup screen says: "This mailbox does not tell us who really sent a mail, so mail from inside your company will go to a person."
- Rule (a) ships behind a setting until the real samples in END-CHECKLIST confirm it.

**Graph shared mailbox (Q5, report before building; nothing built):**
- Delegated `Mail.Read.Shared` (read-only), `Mail.ReadWrite.Shared`, `Mail.Send.Shared`. Mailbox addressed as `/users/{id-or-UPN}/mailFolders('Inbox')/messages`. `Mail.Read.Shared` needs no admin consent, but is valid **only for work or school accounts**. Error if the mailbox is not shared or delegated to the signed-in user (so Exchange Full Access / delegation is a presumed prerequisite: inferred). [confirmed: https://learn.microsoft.com/en-us/graph/outlook-share-messages-folders, https://learn.microsoft.com/en-us/graph/permissions-reference]
- Change-notification subscriptions on shared folders are **not supported with delegated `.Shared` scopes**; they need an application `Mail.Read` permission. Polling (delta query) works. [confirmed: first link]
- Alternative: application `Mail.Read` scoped to chosen mailboxes by RBAC for Applications (management scopes; cached 30 min to 2 h; tenant-admin work): https://learn.microsoft.com/en-us/exchange/permissions-exo/application-rbac. Plain Entra `Mail.Read` application permission grants **all** mailboxes: avoid.
- Gmail shared inbox: delegation settings API (https://workspaceupdates.googleblog.com/2018/10/gmail-api-delegate-access.html); reading as the delegator via API is **inferred, not confirmed**; the reliable route is domain-wide delegation with `https://mail.google.com/`, which is broad and admin-granted. A Google Group collaborative inbox has no mailbox of its own.
- **Recommendation:** build "own login" first (Round 1). Later, for M365 shared mailboxes, use delegated `Mail.Read.Shared` with delta polling. It needs one consent per user and only works with work or school accounts. Do not build the application route unless you ask.

## Research B: UN/LOCODE import, airports and IATA (Round 1, 3 Dec 2026)

Source: https://unlocode.unece.org/publications (latest official release 2025-1, January 2025; no later official release listed on 3 Dec 2026; a pre-release `unlocode-latest.zip` "updated November 5, 2026" exists). Official zip: https://opensource.unicc.org/un/unece/uncefact/vocab-locode/-/jobs/artifacts/2025-1/download?job=package-release (13.5 MB; `UNLOCODE CodeListPart1..3.csv`, headerless, 12 columns). Licence: CC BY 4.0 (credit UNECE). The old repo committed no data; its import was run by downloading this release (old END-CHECKLIST F10). Old notes said "about 116,000 places"; the release has **116,533 records, 116,064 distinct codes after cleaning**.

Ported: `packages/db/src/unlocode-import.ts` and `unlocode-apply.ts`, `tools/scripts/import-unlocode.ts` (`pnpm unlocode:import [-- <zip|dir|csv>] [--release TAG]`; no argument downloads 2025-1). One transaction as the owner; never deletes; never touches `timezone`; a second run changes nothing; `ref_dataset` is marked complete only when all three parts were read and at least 100,000 places loaded. Resolver ported to `packages/kernel/src/ports/` with Spot's `company_port_alias`.

**Airports and IATA: the IATA column cannot be relied on.**
- Airport function (position 4): 9,029 codes. A non-empty IATA: only 715 codes. 8,680 of 9,029 airport rows (96%) have no IATA. 13 IATA codes map to more than one LOCODE.
- Every Gulf airport has no IATA entry (QADOH, AEDXB, AEAUH, SADMM, SARUH, SAJED, KWKWI, BHBAH, OMMCT). ICN points at the seaport row KRINC while the airport is KRICN; BOM points at INCSI.
- By the suffix convention (country + IATA) 3,496 of 4,008 scheduled IATA airports (OurAirports public data, not shipped) have a matching LOCODE and 3,239 of those carry the airport function; 512 have none. Whether the matching code is always the same airport is [unverified].
- **Rule built:** on an air leg a 3-letter text resolves only if exactly one row's IATA column holds it. Otherwise it is uncertain and the airport-function rows of that country ending in those letters are offered as suggestions only; a person confirms and the answer is saved as a company alias. Never guessed. City rows such as CNSGH carry the airport function too, so "Shanghai" on an air leg resolves to the city row.
- **Not resolvable by IATA alone:** most airports; airports with no row (those need a company alias or a manual reference row).

**Road:** function-3 rows in the Gulf: QA 18, AE 31, SA 40, KW 15, BH 6, OM 19. Function B (border crossing): 484 codes in 47 countries, in the GCC only BHKFC (King Fahd Causeway). Al Ghuwaifat and Batha are not in UN/LOCODE (Khor Fakkan is: AEKLF "Khor al Fakkan"); Salwa, Sila, Hatta are inland function-3 rows, not B. GCC border posts need the company's own aliases or manual reference rows (source `manual`).

**Arabic:** the table has no Arabic script (romanised names, variants like "Ad Dammam"). The resolver folds Arabic marks and letter variants so a company alias typed in Arabic works; nothing transliterates Arabic to a LOCODE. QAHMD's official name is "BGN/PCGN1956 - HAMAD": "Hamad" resolves, "Hamad Port" and "Doha port" do not (they need the company's alias).

**Resolver decisions (confirm):** only an alias, an exact code or an exact reference name resolves; a word that is both a code and a name is a tie; the old loose "Port of X is X" match is off (it silently turned "Doha port" into QADOH when forwarders mean Hamad Port); aliases are keyed on the exact words; with the full table "Doha" without a country is uncertain (QADOH and KWDOH).

**Schema gaps:** no `ref_dataset_load` log (version string carries "2025-1 sha256:<12>"); no column for alternative names; `timezone` is not filled by the import (deadlines at imported places have no zone until filled).

## Decisions of 3 Dec 2026, second batch (after Round 1)
- **Incoterm table:** corrected as above (D split into D and U; CPT/CIP carry L for the seller; insurance like I).
- **Airports:** the UN/LOCODE manual section 3.9.1 reads "The IATA code for the location if different from location code in column LOCODE (second part of the code)" (https://unece.org/sites/default/files/2023-10/unlocode_manual.pdf; the same wording in the column table of https://github.com/datasets/un-locode). Section 3.6.2 adds that function digit 4 "will normally mean that the code element shown is an approved IATA code". **Rule built:** on an air lane a 3-letter code resolves when exactly one airport-function row has it (its IATA column; or, when that is blank, the last three letters of its code), shown as "resolved by airport code"; two or none: a person confirms. Real-table check: DOH QADOH, DXB AEDXB, AUH AEAUH, RUH SARUH, JED SAJED, DMM SADMM, KWI KWKWI, BAH BHBAH, MCT OMMCT, ICN KRICN all resolve uniquely; BOM matches two rows (INBOM and INCSI) and stays a question.
- **Places:** starter aliases (above); a name several places answer to with exactly one in the company's own country is taken as that one, as a stated, correctable assumption ("taken as Doha, Qatar"); loose "Port of X" matching stays off, but the confirm step offers the loose match as a one-click suggestion that saves the alias.
- **Permissions:** coordinators manage partners, partner routes and rate sheets. The destination tariff, margin rules, payment/credit policy, company settings and place aliases in Settings are Owner-only.
- **Owner lockout:** a server-side reset (`pnpm owner:reset`, audited as `system:cli:<user>@<host>`; acts on an active Owner only). Setup suggests a second Owner and does not require one.
- **Git:** only the main session runs git, one command at a time; no remote exists (nothing is pushed anywhere); see docs/records/GIT-INCIDENT-2026-12-03.md.

## Round 2 findings (intake), 3 Dec 2026
- **Model schema limit [verified, current docs]:** "Optional parameters: 24. Total optional parameters across all strict tool schemas and JSON output schemas": https://platform.claude.com/docs/en/build-with-claude/structured-outputs . The old repo's "16" is out of date; `@spot/llm` counts optional fields against 24, and the readers' model schemas use plain required fields (`""` and `0` mean "not stated").
- **Inside mail from an IMAP mailbox always goes to a person [tested].** IMAP stamps no sender check, so an inside mail read through IMAP is "inside, unverified" and is not read; the mailbox setup screen says so. Rule (a) for Microsoft 365 is still not built (needs your real header samples); the raw headers are available on every Microsoft item.
- **Customer mail text stored [fixed].** The old `inbox.ts:246` path is gone. Test: a unique phrase placed in mail bodies is searched for in the ledger, cards, timeline, audit, alerts, link keys and model-usage rows: found in none.
- **A lane's mode may be unknown** (migration 0004): a mail that does not say how the cargo moves is not forced into one of the five modes; the RFQ asks.
- **"Make an RFQ from it"** (a card under Mail that needs a person) bypasses the sender check, the noise rules and link-first because a person decided; what could not be read stays blank; the RFQ is the person's ("assigned manually").
- **Replay mode** (the default `LLM_MODE`) means "no model" outside the tests: the rules read everything, and a mail with no recording never throws in the middle of intake. The tests use a replay reader that fails loudly on a missing recording. No cassette is recorded yet (no live model call was made in this build).
- **Equipment keys** are camelCase everywhere stored or returned: FCL `containerType`, `count`; LCL `cbm`, `kg`; AIR `pieces`, `chargeableKg`; FTL `trucks`, `truckType`; LTL `pallets`, `kg`, `cbm`.
- **Bug found by the end-to-end test and fixed:** the place resolver returned the canonical sea code (CNSGH for CNSHA) even when the table did not hold it, which would have broken an RFQ insert; it now keeps the code it found.
- **Bug found by the duplicate-guard test and fixed:** Postgres reorders JSON keys, so two equal equipment descriptions compared unequal; keys are sorted before comparing.

## Decisions of 3 Dec 2026, third batch (after Round 2)
- **IMAP inside mail goes to a person** (accepted). The mailbox setup screen says so.
- **Start reading** has an optional look-back: none (default), 1, 3 or 7 days (`POST /mailboxes/:id/reading {lookbackDays}`; any other value is refused). Old mail read this way follows every normal rule and nothing is sent. Tested end to end with a fake mailbox: link-first holds (a reply on old mail makes no second RFQ), the duplicate guard holds (flagged, partners held), mail older than the window is not read, and only drafts exist afterwards (`apps/worker/test/lookback.db.test.ts`).
- **The customer's name** (accepted, replaces "hold the RFQ"): the sender's display name is the CONTACT. The company comes from the signature (or the colleague's request) when the mail says it, else from the email domain ("abc-trading.com" becomes "Abc Trading"); for public webmail it stays the contact's own name. Every name made this way is **"name not confirmed"** (`customer.name_confirmed = false`, with its source). The RFQ is not held and **partner requests may go ahead**; **a quotation cannot be drafted** (`assertCanDraftQuotation`, and the readiness list) until a person confirms the name with one click or corrects it (`POST /rfqs/:id/customer-name`), recorded in the audit log and on the timeline. An existing customer found by the contact's email is used as it is (still confirmed). Tested: company address, webmail, a colleague's request, an existing customer, both confirm paths, a name another customer has is refused.
- **An RFQ with a blank or unknown lane cannot start partner requests** (`rfqReadiness`, `assertCanStartPartnerRequests`); the RFQ page lists the missing fields by name (mode, where it ships from and to, the mode's equipment, a place written but not confirmed, a customer still to pick, a possible-duplicate hold). A possible duplicate is released by a person with a note (`POST /rfqs/:id/release-hold`). Round 3 calls the guard before any partner request is written.
- **Starter aliases:** checked against the table's own names; three removed; Khor Fakkan explained (see the starter alias table above).
- **Git:** automatic maintenance stays off. I will not run `git reflog expire`, `git gc --prune` or `git reset --hard` in this repository without asking. A private remote will be added by the product owner; after that I push after each accepted round.

## The model recording run (3 Dec 2026): what changed because of it
Full report: `docs/records/MODEL-RECORDING-RUN.md`; cost: `docs/records/MODEL-RECORDING-COST.md`.
**The classifier** (`packages/intake/src/read/classify.ts`, task `mail-classify`, Haiku): asked only about mail that would otherwise be a card (an outside mail the reader could not read, or that "might be an enquiry", or that the enquiry model called "not an enquiry"). (1) It may turn the card into an RFQ only when it says "new enquiry", **every** value it read appears in the mail (the enquiry reader's check) and what is left reads as a lane; one value not in the mail and the card stays. (2) It may never produce noise: "probably not an RFQ" keeps the card, shows the label and what the mail looks like, and sorts the card to the bottom (`triage_item.label`, `model_kind`, migration 0006). (3) A failed call is not an opinion: no label, no change. (4) Mail on an existing RFQ (change, cancellation, an answer) is not classified; that is the after-sending round, where it is acted on.
**Rule changes made because of what the run showed (each listed; none was made silently):**
- RC1 the enquiry model saying "not an enquiry" no longer drops the mail as noise: it is a card, labelled by the classifier. (Before, the model alone could make mail disappear.) The model also no longer loses to a route the rules found: if it says "not an enquiry" the mail is a card, not an RFQ.
- RC2 (task names) the routing table said `enquiry-read`; the reader says `enquiry`. The table now says `enquiry`; a test checks that every task name used in source is in the table.
- RC3 mail that offers rates or bills us ("our new rates", "dear partner", "valid until", "please remit", "invoice no. 7781", "statement of account") and does not ask for a quote is not an enquiry for the rules (`OFFER_OR_BILL`). If it names a route and cargo it is a card (the classifier labels it); if not, the rules call it noise as before. Cases: two partner rate circulars and a statement that quoted a lane were being made into RFQs.
- RC4 number words: "three 40ft containers", "One flatbed truck", "شاحنة واحدة" are counts (rules and the check that grounds the model); a model's count of 3 for "three" was being thrown away.
- RC5 "less than a truck load" is a part load (LTL), not a full truck.
- RC6 words for the kind of shipment ("LCL", "Air", "Groupage", "Consol") are not part of a place name ("Need LCL to Hamad" gave the origin "LCL").
- RC7 spelled-out Incoterms ("ex works", "free on board") ground the model's EXW / FOB; pounds are converted for the weight check.
- RC8 dates: "the 3rd of April 2027" is read; and a word before a number ("ready 03/04/2027") was being read as a month, so no date in such a sentence could ground a model's date. Month names are now real month names.
- RC9 "40HC, 5 containers" is five containers (the type named once, the number on its own).
**Not changed, for you to decide:** (a) mail with no shipping words that is not linked to an RFQ ("Yes direct only please", "See attached") is noise by the existing rule; replies on an RFQ are caught by link-first, and an enquiry that is only an attachment is Round 8's scanned-file work. (b) A plain supplier invoice with no route or cargo is noise by rule (RC3), not a labelled card; say if every invoice should appear as a labelled card instead. (c) "حاوية 20 قدم" (a container, no number) is read by neither side; the customer is asked. (d) The mixed-script "Hi, نحتاج LCL من Hamburg" gives the origin "Hamburg Hi" (the place is then not confirmed and a person picks it).

## Round 3 findings (partners and sourcing), 3 Dec 2026
- **Packages:** `@spot/sourcing` (partners, routes, CSV import, matching, the partner request text, replies, quotes, chase, and the quote READER under `quote/`), `@spot/storage` (S3/MinIO object store, memory store, malware scanner; the dev scanner is refused in production), API modules `partners` and `rfqs/:id/sourcing`, a worker pass `chase`, and the intake hook `onLinkedMail`.
- **One request per partner per RFQ:** a unique index on open `partner_request` messages; asking twice reports `alreadyDrafted`. Requests are DRAFTS. Nothing is sent in Round 3 (the send route is Round 4).
- **The customer never reaches a partner:** the request text is built from the shipment only (the loader reads no customer row), a source scan keeps `request-text.ts` from importing one, a test builds a request for a customer with a distinctive name/contact/email/ref in both languages and finds none of it, and an edit that adds the customer's name or email to a draft is refused (422).
- **Readiness guard:** `startSourcing` calls `assertCanStartPartnerRequests` first; the API answers 409 `not_ready` with the missing fields by name.
- **Partner replies:** a mail linked to an RFQ (now also by the reference in the SUBJECT, which is where our reference travels) from a known, active partner address is stored (body capped 20,000 characters with a `truncated` flag, up to 10 files / 20 MB after the scan, same mail never twice) and its quote read. **A sender that cannot be verified is never read as a quote** (a stranger could otherwise set a price): it is noted and left. For an IMAP mailbox, "verified" needs the company to name its mail server in `TRUSTED_AUTH_SERVERS` (Research A).
- **Quote reading:** rules first, the model (task `partner-quote`, Sonnet) for what the rules leave, the rules CHECK the model (every number in the mail; a price disagreement takes nothing). New: **routing** (direct / via a hub, only from the partner's words; the old model path lost it, fixed), **coverage** (where the rate stops, from the partner's words only, English and Arabic), per-kg / per-truck / per-pallet units, totals per lane only when the lane holds what the unit needs, charge lines. **No Sonnet cassette has been recorded yet**: the model path is tested with a fake model. Estimate for the recording (needs your go): about 30 synthetic partner replies, about 2.5k tokens in and 0.4k out each, Sonnet 5.5 at USD 2 / 10 per million: about USD 0.009 a call, about USD 0.27 in all; proposed cap 60 calls or USD 0.60.
- **Chase:** reminders are DRAFTS after the company's wait (default 48 h), at most two, then one `chase_exhausted` alert; a reply stops the chase; reminders never name the customer. Waits are WORKING hours since Round 5 (`addWorkingHours` in `packages/kernel/src/working-time.ts`, the company's own working days, hours, time zone and holidays): the partner deadline is now + the company's wait in working hours, the first reminder is due that many working hours after the request was sent, the second 72 working hours after the first, and a reminder is never due outside working time (it falls due at the next working start).
- **Not in this round, by design:** comparing quotes, margin, quotation, PDF, send (Round 4); a quote that stops short and the second lane (Round 7); images and scanned files (Round 8).


## Scope change, 3 Dec 2026 (after Round 3): the assistant and WhatsApp are back in
Two rounds are added after "After sending" (Round 5) and the rounds that follow it, and before hardening: **9 Aqeel in the app**, **10 Aqeel on WhatsApp**; hardening becomes **11**. Order is now: 4 compare/margin/quotation/send, 5 after sending, 6 own rates, 7 second lane, 8 scanned files/payment terms/sanctions extensions, 9 Aqeel in the app, 10 Aqeel on WhatsApp, 11 hardening. The `WA_*` variables stay in `.env` (an earlier note asking to remove them is withdrawn). Step 0 for these rounds is `docs/plans/AQEEL.md` (no code); building waits for the owner's answers to its questions. Rules that bind both rounds: a fixed tool list only; the signed-in user's own visibility (a hidden RFQ is "not found"); drafts only, and acting only by a confirm card that calls the normal Send route with the content hash (Aqeel never sends: the no-auto-send test will cover it); outside text is data and never an instruction; no cost or margin on WhatsApp unless the Owner switches "prices on WhatsApp" on (off by default); conversations kept 30 days (a setting), never tool results or mail text; Haiku by default, every call logged per user, a daily cap per user.


## Decisions of 3 Dec 2026, after Round 3 and the Aqeel Step 0 note
**Mail with no shipping words that is not linked to an RFQ** (built, tested, with a case for each branch in `fixtures/mail-cases`): (1) common mailbox: every mail from an outside person that is not automatic or bulk is a labelled card; (2) any mailbox: PDF, Word or Excel attachments with a text layer are checked for shipping words (file names and text as well as the body) and read as a possible enquiry; a scanned or unreadable attachment from an outside person is a card saying so until Round 8 reads scans; (3) personal mailbox: a known customer contact or a known partner address is a labelled card; (4) otherwise noise. **Plain invoices and rate offers stay noise in every mailbox** and show in the new list **"Not read as RFQs"** (the ledger's noise rows of the last 14 days: sender, subject, time, reason, never text; searchable; "Make an RFQ from it"). An invoice that also asks for a quote is never noise (an RFQ or a card): the invoice words no longer stop the gate when a quote is asked for. New package `@spot/filetext` (text layer only, no OCR); migration 0008 keeps the provider's id on the ledger row so the mail can be fetched again.
**Sonnet recording: go**, 45 synthetic partner replies (30 and 15 hard), cap 60 calls or USD 0.60; report in `docs/records/PARTNER-RECORDING-RUN.md`.
**Chase waits are clock hours (a reminder can fall on a Friday). Later:** make the waits working hours when the working-hours helper can add working hours to a date (`packages/kernel/src/working-time.ts` has only `workingHoursPassed` and `workingMinutesBetween` today); an item in Round 5's definition of done.
**Migration 0007 note:** it was edited once (lane references `ON DELETE SET NULL`) after it was applied to the author's development database and before anything else existed; that database's recorded checksum was repaired once by hand. Applied migrations are never edited again.
**Aqeel answers (23 questions in `docs/plans/AQEEL.md` L3):** defaults stand except: (4) voice notes are not in this version (not "never"); photos later through the Round 8 reader; (11) a **polish** step is allowed in Round 9: the model may rewrite the user's own note into email prose in the draft's language (English or Arabic); its input is only the user's own words and our own structured fields, never anything from outside mail, never in a turn that read outside text; the partner guard (no customer details) runs on the result; the user sees the polished text in the draft and the card, with "use my words as typed" one click away; tests: injected text in the note causes no action, and a partner draft never gains the customer's name; (14) the webhook answers 200 at once and processes in the queue; (17) WhatsApp alerts are singles, at most 6 an hour and 30 a day per user, in working hours only (company calendar), each user chooses which alert kinds; past the limit one "more updates" message ("You have {{1}} more updates in MARSA Spot.", English and Arabic: a sixth template) and the rest wait in the app; (21) nothing is submitted to Meta until the owner confirms the English and a native speaker has read the Arabic (END-CHECKLIST); (23) covered by (17). A turn that read outside text and is then asked to draft answers with a fixed sentence telling the user to ask again for the draft. The Aqeel cassette recording (210 calls) needs the owner's go when Round 9 starts. No early Aqeel slice: it stays after Round 8.
**Definition of done, added now (from AQEEL.md E3).** Round 4: option reasons stored as ROWS at compare time (`quote_option.incomplete_reasons`, `ineligible_reason`, `not_suggested_reason`), one shared `messageHash` used by the Send route, the draft view and Aqeel, a send permission in `PERMISSIONS`, and the "signature changed, show again" result on the Send route; and the guides for the Round 2 and 3 screens in `docs/guides/` at Round 4's close. Round 5: the outcome table with a lost-reason code list and `won_at`/`lost_at`, alert kinds `customer_answered` and `quote_expiring` written by the worker, and chase waits in working hours if the helper exists by then. Every round from 4 on: `docs/guides/<screen>.md` for each screen it adds.


## Decisions after Round 4 (owner's accepted-with-fixes list), 3 Dec 2026
1. **An incomplete option can be chosen**, never ranked cheaper and never suggested. The coordinator ticks an acknowledgement listing what is not priced; the quotation email and PDF then state it ("Destination charges not included", English and Arabic); the timeline records who acknowledged. Ineligible options (expired; via a hub under direct-only; routing not stated under direct-only; leaves before ready; arrives after needed-by) still cannot be chosen. Nothing is ever stated as included that was not priced.
2. **A hand-entered price says what it covers** (origin, freight, destination boxes and optional charge lines by section); it is complete when those cover what the Incoterm table needs.
3. **The destination tariff moves from Round 6 to the start of Round 5** (the company's own charges per port, mode, size and basis; it fills a destination gap and says "our tariff"). Rate sheets stay in Round 6.
4. **Markup on cost.** The formula is a markup on cost: it is labelled "Markup on cost (%)" everywhere (field, rules, default, minimum warning, guides), with the resulting margin percent of the sell price and the profit amount shown beside it; one definition in one function; golden test: 12% on 1,000 = 1,120.00, margin 10.71%, profit 120.00. Column and permission names (`margin_pct`, `margin.manage`) are unchanged.
5. **Partner reader rule changes** (listed under "Partner reader rule changes, Round 4 fixes"): schedule warnings, "subject to" surcharges and a validity already past are flagged and never suggested; transit without the word "transit", the Arabic "per container" phrase, "pass on this one" as a decline; a dotted figure like 3.700 is not read as thousands, both readings are offered and nothing is taken until a person picks; coverage keeps the model's place only when the mail states it as a delivery place, "stops short" needs the partner's own limiting words, and "not stated" shows as "coverage not stated (taken as the lane asked)". Re-record of the affected cases only, cap 30 calls or USD 0.30.
6. **Round 5 additions:** the destination tariff (above); the alerts bell screen; chase and the partner deadline in working hours; a hub typed as a name resolves like any place; the mailbox text; "Close and compare" only when it applies; longer Extend choices.
7. **Round 8 additions (sanctions):** optional consignee, shipper and notify party on the RFQ, read from the mail when stated and editable, and screened; partners screened at CSV import.
   - **Excel rate sheets:** a rows reader, a sheet picker, the same preview and problem lines as CSV (owner, 4 Dec).
8. A sample quotation PDF in English and Arabic (synthetic data) is kept in `docs/records/` so the Arabic can be checked by eye.


## Partner reader rule changes, Round 4 fixes
Made in `packages/sourcing/src/quote/`, on the rules path AND the model path. The model instructions and schema are NOT changed, so every recorded cassette still replays. Each change is tested in `packages/sourcing/test/quote-round4.unit.test.ts` (English and Arabic).
- **(a) Warnings, never the suggestion.** A schedule caveat ("ETD subject to vessel space", "schedule not guaranteed", "subject to space", "subject to equipment availability", "rate subject to change", "subject to PSS/GRI/peak season surcharge USD n"; Arabic "الأسعار قابلة للتغيير", "الجدول غير مضمون", "يخضع لتوفر…", "يخضع لرسوم…", "رهن بتوفر…") and a validity already past (valid_until before the lane's today: "Quote expired: its validity (2026-11-15) is already past…") are written into `partner_quote.warnings`. The model path does it too: the reader adds the partner's own sentence from the mail when the model did not list it. `warnings` is a jsonb array of plain strings (each at most 300 characters, which is what `cleanQuote` stores); compare turns every entry into `{ code: 'sender_warning', from: 'sender' }`, which blocks the suggestion, so compare needs no change. A "subject to PSS USD 300" line is also kept out of the price (a surcharge on top, as before).
- **(b) Transit without the word "transit"**: "direct sailing, 23 days", "Direct service, 5 days", "23 days to destination", "ETA in 5 days", Arabic "مدة الشحن/الرحلة/النقل 25 يوم / days / أيام" (the longer end of a range). "Payment within 30 days" and "free time 7 days" are not read as transit. **Arabic per-unit**: "لكل حاوية", "للحاوية الواحدة", "للحاوية 40 قدم" (also truck, kg, pallet) are read as the unit. **Declines**: "pass on this one", "not a lane we serve", "cannot offer", "unable to quote", "no space", Arabic "نعتذر" are read as a decline (only when no price is found, as before). Same area, also read now: Arabic validity "ساري حتى 2026-12-31".
- **(c) Dotted figure.** A figure of the shape d.ddd (one to three digits, a dot, exactly three digits, no other separator, no leading zero) with a currency and a per-unit ("USD 3.700 per container") is NOT read as 3.7 and NOT read as 3,700: the reader returns `kind: 'options'` with `reason: 'ambiguous_figure'` and two options labelled "3.700 (three point seven)" and "3,700 (three thousand seven hundred)", and takes nothing. The model's value is never taken for such a figure either (the combine step returns the same two options whatever the model said). "0.350 per kg" is a real decimal and is not ambiguous. **How the service holds it:** `recordPartnerReply` stores an `options` read as reply outcome `options` with `note = JSON { options, why }`; the reply needs a person and no quote row exists. There is NO service function that turns "one of these options" into a quote with one click: today a person enters the price by hand (`enterQuoteByHand` with the reply id, which marks the reply `quote`). The `reason` field is not copied into the note by replies.ts (the web can recognise the case by the `why` text until replies.ts carries `reason`).
- **(d) Coverage.** The model's place (`covers_to`) is kept only when the partner's own phrase states it as a delivery place ("delivered to X", "DAP X", "to X door", "door delivery X", "final delivery X", "up to X", "until X"); a place merely mentioned is dropped, with a note. `Coverage.limited?: boolean` (new, optional, omitted when false) is set ONLY by the partner's limiting words ("up to Jebel Ali only", "rate valid to <port> only", "excluding delivery to <place>", "excl. inland", "port to port only", "CY only", Arabic "حتى ميناء … فقط", "غير شامل التوصيل"); `covers_to` stays populated exactly as before for those, so compare behaves as before. "Not stated" stays null in the data; the constant `COVERAGE_NOT_STATED_TEXT = 'Coverage not stated (taken as the lane asked)'` is exported from `@spot/sourcing/quote` for the web and compare. Two wrong reads found by the recording are fixed: "DAP Doha. Valid until…" gives `Doha` (not "Doha. Valid") and a signature "Insured up to QAR 5,000,000" never gives `QAR`. "غير شامل التوصيل" is no longer also read as "شامل التوصيل" (delivery included). **Needed elsewhere:** compare's `stopsShort` reads `covers_to` and the text today; to use `limited` it should treat `coverage.limited === true` as "stops short" and show `COVERAGE_NOT_STATED_TEXT` for a null coverage. `cleanCoverage` in `packages/sourcing/src/service/replies.ts` rebuilds the object field by field, so it drops `limited` until `limited: o.limited === true ? true : undefined` is added there.
- **(e) Report tooling.** `tools/scripts/record-partner-cases.ts` has a "Stop-short statements" section (cases marked `truth.stopShort`: how many the rules alone, the model asked directly and the whole flow caught, and false alarms) and `ONLY=affected` (the cases in `fixtures/partner-cases/affected.json`; cap 30 calls or USD 0.30; a case with a cassette costs no call). `REPORT_ONLY=1` writes `docs/records/PARTNER-RECORDING-RUN.dry-pass.md`, so the report of the last live run is not overwritten. 4 `stop-` cases were added (only 1 stop-short case existed), 49 cases in all.

**Round 6: per-container phrasings.** The unit of a price is read from the partner's words; these phrasings were missed (a wrong unit such as lump_sum, or nothing) and are now read, on the rules AND the model path (the table is `packages/sourcing/src/quote/units.ts`; the model's unit is checked against what the rules read with the same words; the model instructions and schema are unchanged, so every cassette still replays). Tested in `packages/sourcing/test/quote-round6.unit.test.ts`.
- **Separators and container words:** "p/cntr", "p/ctr", "/box", "per cntr", "per FCL", "per full container", "per container load" (a container, no longer a truck "load"), "per equipment", "per unit (40HC)", "per 40ft HC", "per 40 ft", "per 40' HQ", "per 1x40HC", "per one container", "for 40HC", "for each 40HC", "per FEU", "per TEU" (said as FEU/TEU).
- **A qualifier before the unit:** "USD 1,450 all-in per 40HC", "all inclusive per container", "nett per 40HC" (read as per container; it was read as lump_sum).
- **The unit before the price:** "Rate per container: USD 1,450", "Rate per 40HC is USD 1,450", "Per container rate: 1,450 USD", "1 x 40HC = USD 1,450" (one container: per container).
- **A bare figure** ("1450 per 40HC", "1450/40HC") when the mail names exactly one currency elsewhere ("Rates in USD"); with no currency anywhere nothing is read.
- **A price for N containers is a TOTAL, not a per-container price:** "Total for 2 x 40HC USD 2,900", "USD 2,900 for 2 x 40HC", "2 x 40HC = USD 2,900" are `lump_sum` (the shipment) with `unit_said` "total for 2 x 40HC", so the total is the figure itself and is not doubled. "USD 1,450 x 2 containers = USD 2,900" is the per-container price (only when the product is the partner's own total). "2 x 40HC: USD 1,450" (no "total", no "=") is not read as a total.
- **Arabic:** "لكل/للحاوية", "للحاوية الواحدة", "للحاوية 40 قدم", "للحاوية الـ40", "لكل كونتينر", "للكونتينر", "لكل وحدة 40 قدم", "سعر الحاوية: USD 1,450", "سعر الحاوية الواحدة 1450 دولار", "حاوية 40 قدم بسعر 1450 دولار", "السعر لحاوية 40HC: 1450 دولار"; siblings: "للمتر المكعب" (was read as per container), "للمنصة", "للبالتة", "للطبلية", "للكيلو", "للشاحنة".
- **Arabic-Indic digits** ("١٤٥٠", "١٬٤٥٠") are read in the rules text and in the model's number check; the Arabic currency words "دولار" (USD), "درهم" (AED), "ريال قطري" (QAR), "ريال سعودي" (SAR) are read as the code, and the model check accepts them as naming the currency.
- **Left as they were:** a bare "per unit" (not said to be a container), "per 20" with no suffix (could be days), a price with no currency anywhere in the mail, and a rate sheet with rows for several sizes (the table reader picks the lane's row). "Ocean freight USD 1450/40HC + BAF USD 120/40HC" stays the freight with the BAF as a surcharge on top (noted), as before.
- **Cases:** 8 new synthetic cases with truth (`unit-` ids, in `fixtures/partner-cases/affected.json`): 57 in all. Re-record: `ONLY=affected SPOT_RECORD=1 pnpm exec tsx tools/scripts/record-partner-cases.ts` (8 live calls; the others replay).


## After Rounds 4 (fixes) and 5: recordings, held-out check, Round 6 (4 Dec 2026)
- **Customer answers recorded:** 40 synthetic answers, 40 live calls, USD 0.006. Rules alone matched a person's reading in 40 of 40; the model asked directly in 39 (it read one "budget" complaint as a reject; the rules said counter, correctly); the whole flow in 40. **False acceptances: 0** (a mail read as a plain yes that a person would not call one). Rule for any future one: make the reader stricter, never looser. A Won recorded by mail is reopened by a person only, the history row stays (`rfq_outcome` keeps `how = mail` and who reopened it); a test covers it.
- **Arabic number agreement:** one helper (`arCount`, `packages/kernel/src/arabic-count.ts`): 1 singular, 2 dual, 3 to 10 plural, 11 and above singular accusative with tanwin (28 يومًا). English plurals fixed too ("1 day"). Applied to the PDF, the quotation email, partner requests, alerts and the web strings (`{n|day}` marker); a source scan fails the build if a string puts a number before a bare counted noun. The three sample PDFs and an email sample were regenerated.
- **Held-out check of the partner reader** (25 synthetic replies written by an agent that had not seen the reader or its cases; rules frozen; one run; 25 live calls, USD 0.233): the reader that scores 48 of 49 on its own cases scored much lower on cases it had not met. Strict (every field right): rules alone 5 of 25, the model asked directly 7 of 25, the whole flow 5 of 25. Looser, on what matters: outcome right (quote / options / declined / nothing) rules 17, whole flow 19 of 25; price right (currency, unit, amount) rules 16, whole flow 18 of 25; a real price left undecided (options or nothing) rules 8, whole flow 6; **a wrong price taken: 1** (an air weight-break reply: USD 3.85 per kg taken where the person reads 3.10: both paths). Stop-short statements caught: rules 2 of 5, model 2 of 5, whole flow 2 of 5; false alarms 0. The failures are listed in `docs/records/PARTNER-HELDOUT-RUN.md`; **no rule was changed because of them**. They are the next round's input: covers_to missing when the mail names the delivery place in other words, routing "direct" taken from context, Arabic and mixed replies, air weight breaks, a price in the subject line only.
- **Housekeeping (report):** one leftover test database (dropped); no stray browser processes; disk 797 GB free; memory fine; `apps/web/.next` 250 MB; old NewGenOS containers and 19 backup bundles (about 100 MB each for NewGenOS, 2.6 MB for Spot) are not Spot's. A stray dev API (port 4110, about 4 hours old, cwd `apps/api`) was left alone; the e2e runner now takes `E2E_API_PORT` and `E2E_WEB_PORT`. The pipeline ends with a housekeeping step that drops leftover test databases.
- **Round 6 built:** rate sheets (FCL by size, LCL W/M, AIR weight breaks with chargeable weight at 167 kg per cbm and a minimum, FTL per truck, LTL per kg, pallet or cbm, surcharges, border lines), CSV import with preview and problem lines by number, places through the same resolver and aliases as RFQs, draft then activate then superseded versions, and "Use my rate sheets" making quotes labelled "from your rate sheet" with the sheet name, version and line. Exchange rates are the company's own (`fx_rate`, as-of date, who entered it, history kept, no update or delete); a rate older than the company's limit (default 7 days) warns on compare and on the quotation draft and still works; no rate still means not ranked; `ref_fx_rate` is no longer read.
- **Round 6 limits:** rate sheets take CSV only (an Excel upload needs rows from `@spot/filetext`, which gives text); chargeable weight uses 167 kg per cbm as the brief says (the old code's divisor gave 166.67; the old golden tests keep their numbers with an explicit divisor); the higher-break comparison is ported but off.

## The reader design: the model reads first, the code checks (4 Dec 2026)
- **Order inverted.** With a model, the model reads the whole reply (subject, body, attachment text) and returns every value with the verbatim sentence it came from. The code then checks: the sentence is in the mail (case, spaces, digits, quotes ignored), every figure is in its sentence or the mail (1.450,00 / 1 450 / 1,450.00 / Arabic-Indic digits; k only if written), the unit and the currency are stated, parts add up to the stated total (else a warning "parts do not add up to the total", both shown), a figure written d.ddd is offered both ways. A value that fails is dropped with a note, never corrected. The rules' reading is only a cross-check on the price (different price: nothing taken, both shown, reason `disagree`); the rules fill no other field. Without a model, or when the call fails, the rules' reading stands, confidence unsure.
- **Routing** is direct only with the partner's words in the sentence (direct, non-stop, no transhipment, مباشر) and via_hub only with a named hub; coverage only from the partner's phrase.
- **Air weight breaks:** the model lists the breaks; the code picks the break from the chargeable weight (kernel `chargeableWeight`, the company's divisor, default 6000) with the arithmetic of `@spot/rates` and writes the working. No weight or volume: nothing taken, reason `needs_chargeable_weight`, a person picks (`pickReplyOption` takes `ambiguous_figure`, `disagree` and `needs_chargeable_weight`).
- **Evidence stored and shown:** `partner_quote.evidence` (migration 0019), `QuoteView.evidence`, a quoted line under each value in "Prices received"; a corrected field loses its sentence and is marked typed.
- **Cassettes:** the instructions and schema changed, so every `partner-quote` cassette is out of date until the owner re-records the 57 cases (`SPOT_RECORD=1 pnpm exec tsx tools/scripts/record-partner-cases.ts`); the replay test treats the model flows as pending until then.

## Migrations are locked
An applied migration is never edited: add a new migration instead. To add one: (1) create `packages/db/migrations/NNNN_name.sql` with the next free number (ALTER or CREATE only; never touch an older file); (2) apply it with `cd packages/db && pnpm exec tsx src/migrate.ts`; (3) once it is committed, add its sha256 line to the table in `packages/db/test/migrations-locked.unit.test.ts` (`shasum -a 256 <file>`). The test fails when a file committed at HEAD differs in the working tree, when a pinned file changed or was deleted. `0007_sourcing.sql` and `0017_fx_rates.sql` were each edited once before any deployment and are frozen at their current text. From the first deployed database on, a line of the table is never edited. Chargeable weight is one function (`chargeableWeight` in `@spot/kernel`) over the company's volumetric divisor (Settings, 6000 cm3 per kg to start with; migration 0018): the 167 kg per cbm of the Round 6 note above is gone.


## Partner-reader round (4 Dec 2026): design, safeguard, fresh held-out result
- **Design now in the code** (decided by the owner, built and tested offline): the model reads first (subject, body and attachment text) and returns each value with the sentence it came from; the code checks every sentence is in the mail, every figure is in its sentence, unit and currency are stated, parts add up to a stated total; an ungrounded value is dropped, never corrected; the rules' own reading cross-checks the PRICE only (a disagreement takes nothing and shows both); routing "direct" only from the partner's words; air weight breaks picked by arithmetic from the chargeable weight (the company's volumetric divisor, default 6000, one function in `@spot/kernel`) with the working shown, or nothing taken when it is unknown; each stored value keeps its sentence (`partner_quote.evidence`) shown beside it in Received quotes. Reasons are stored as code and parameters and written at display time in the viewer's language (the no-rate reason now links to the Exchange rates page). The coverage question is asked once when a chosen quote's coverage is "not stated"; Yes is recorded (who, when); No opens the second-lane review row with the place the coordinator typed (resolved through the place resolver); a stated stop-short raises the review row by itself. A test fails when a committed migration is changed.
- **Old held-out 25 (per field, before the redesign):** money fields (currency, amount, unit; 75 readings per reader) rules right 62 / wrong 1 / blank 12; model asked directly 74 / 1 / 0; whole flow 68 / 1 / 6. Coverage was the weak field (whole flow right 8, wrong 11, blank 6; two wrong values stored with a partial coverage and no flag). Table: `docs/records/PARTNER-HELDOUT-TABLE.md`.
- **Re-record of the regression set under the new instructions** (every cassette key changed): 46 of 57 cases recorded before the round's cap (USD 1.00) was spent (46 calls, USD 0.604, about USD 0.0131 a call: the answers are longer because each value carries its sentence); **11 cases are still pending re-record** (their model flow is skipped by the replay test with a message) and need about USD 0.15.
- **Fresh held-out 30** (written by an agent that had seen neither the reader nor any earlier case; scored once; 28 of 30 scored live, 28 calls, USD 0.394, the last two cases hit the cap and are scored by rules only): see `docs/records/PARTNER-FRESH-TABLE.md` and `PARTNER-FRESH-RUN.md`. Whole flow on the money fields (90 readings): right 66, **wrong 0**, blank 18 (undecided: options or nothing, a person decides). Wrong values stored with no flag: **0 for money, 0 for routing, 0 for coverage** (targets met). Coverage is still the weakest field (whole flow right 11, wrong 10, blank 7: every wrong one carried a flag). Rules alone: right 191, wrong 9, blank 70 of 270 readings; model asked directly: right 237, wrong 11, blank 4.
- **Round cap:** 120 calls or USD 1.00: used 74 calls, USD 0.998.


## Round 7 findings (the second lane), 4 Dec 2026
- **Lanes:** a second lane is added or removed by hand before a quotation is sent (two on screen; the data model allows more); lanes must join (lane 2 starts where lane 1 ends, same confirmed place); any two modes combine; every lane must be ready before partner requests; a lane change sends the RFQ back to sourcing, supersedes the quotes that priced a removed lane and clears the comparison.
- **The review:** raised by comparison (a stated stop-short), by a coverage "No", and once by the customer's own mail naming a second leg (only the short phrase the RFQ already shows is kept; no mail text). "No, one lane is enough" is recorded (who, when) and makes the quote incomplete for good (never cheaper, never suggested); "Yes, add a lane" pre-fills the new lane's "from" with the place the rate stops at and creates nothing; reversal is allowed until a quotation is sent and is on the timeline. An open review shows on the board (To do, "Review open", banner count).
- **Sourcing:** one request per partner per RFQ, listing both lanes for a partner that covers both (a rate per lane, or a through rate). A reply to a two-lane request is stored with "which lane does this price cover?" unanswered and stays out of comparison until a person assigns it (one lane, or both = a through rate). Several prices are picked or hand-entered with lane ids. **The partner reader itself was not changed** (a schema change would invalidate every cassette; reading "which lane" from the words is a later reader round with a recording budget). Sheet quotes are priced per lane.
- **Options:** a through quote, or a lane-1 quote plus a lane-2 quote (one per partner per lane), capped at 12. Price = sum in the company currency (no rate = not ranked), validity = the earliest, transit = the sum when both are stated, always the note "transfer time between lanes is not included" for pairs, ineligible when lane 2 would leave before lane 1 arrives (dates known), Incoterm completeness across lanes (origin from lane 1, destination from the last lane, freight summed, nothing counted twice; the destination tariff fills the FINAL destination only), stops-short judged against the destination of the quote's own lane, per-leg routing, direct-only rejects any via leg, a sender warning on either quote blocks the tick. The quotation and PDF list the legs (no cost, partners, markup or sheet names); the hand-over sheet shows the lane per partner rate.
- **Limits:** lane 2 is edited by removing and re-adding in the web (the API can patch it); a through quote's total is computed against lane 1's equipment; Arabic wording for counts of quotes/options is count-free (no counted noun in the helper yet).

## Customer enquiry as a scan or a photo (4 Dec 2026)
- **What it does:** a mail from the common mailbox or a known customer contact with no usable text (empty, or only "see attached") and image or scanned-PDF attachments is read by `readEnquiryFromImages` (`packages/vision`, task `vision-read`, same 5 images / 10 pages / 5 MB limits and the same company daily cap as partner reads). A mail with text uses the text and spends no read. The New RFQ page has **Read an image** (`POST /rfqs/read-image`, JSON with base64 files, body limit raised for that route only).
- **Trust:** the schema is built from the text reader's `ENQUIRY_SCHEMA`; every value carries the sentence the model transcribed. The code checks what can be checked without source text (place in its own sentence, number in its sentence, a known Incoterm that appears in its sentence, dates that parse); an ungrounded value is dropped, never corrected. The RFQ carries `rfq.image_read_fields` and partner requests are blocked (`image_unconfirmed` in readiness) until a person confirms (`POST /rfqs/:id/confirm-image`, a system actor cannot).
- **Privacy note:** the mail text is still never stored. What is kept from an image is a short evidence sentence per field (at most 300 characters): the customer's own words from an attachment, the same class as the partner quote evidence (`partner_quote.evidence`). It is shown only to people who may edit the RFQ, and it is not logged. The attachment itself is not stored (customer attachments are not kept); only its file name is. Migration 0026.


## Round 8 findings (5 Dec 2026)
- **Coverage is confirmed by a person on every chosen quote** (per quote, about its own lane's destination). The dialog shows the coverage as read and the partner's sentence, pre-answered from the reading (Yes, or No with the place the partner named); the person's click is what is recorded (who, when, `preAnswer`, `read`, and a `coverage_override` flag when they differ). A stated stop-short still raises the second-lane review by itself. Wrong-coverage breakdown by direction (free, from saved answers): `docs/records/PARTNER-FRESH-COVERAGE-ERRORS.md` (fresh 30: 3 read as reaching when it stops short, 7 place dropped, 1 kind of place) and the held-out 25 (3, 6 dropped, 1 wrong place, 1 kind). Only "reaching when it stops short" is dangerous; it is what the confirmation exists for.
- **"Which lane does this price cover" is NOT taught to the reader.** A reply to a two-lane request keeps waiting for a person to assign it. This waits for real two-lane replies: revisit when real mail shows how partners actually write them.
- **Images:** scanned PDFs, photos and screenshots go to the model as page images (partner replies and customers' RFQs). Image-read values are marked "Read from an image", never suggested, cannot be chosen (or start partner requests) until a person confirms the figures (recorded). Text is read first; images only when the text gave nothing. Limits: 5 images or 10 pages a mail, 5 MB a file, a company daily cap (`image_reads_per_day`, default 50, 0 = off) shared by partner and customer reads; a plain message when reached and "enter by hand" always open. Customer-RFQ transcribed sentences are kept short (<=300 chars) like partner evidence; the attachment itself is not stored for customer images.
- **Image recording run (22 synthetic images, 22 calls, USD 0.443, about USD 0.020 an image):** see `docs/records/IMAGE-RECORDING-RUN.md`. Honest reading: single-line price messages (WhatsApp) read right on every field; customer RFQs read right on nearly every field; both negatives refused. Multi-line rate sheets mostly come back as "options" (a person picks the line) or "unreadable", and where the currency is printed once in a table header the sentence check drops the options ("names no currency"): safe, but often no price. Not tuned this round.
- **Payment terms** built as briefed (off by default, optional when on; policy in Settings, per customer terms from the Owner, refusal over the customer's days, limit warning only, credit cost suggests markup, terms on PDF/email in en/ar). **Sanctions:** consignee, shipper and notify party on the RFQ (read by rules when stated, editable, screened, country checked); partners screened at CSV import. **Excel rate sheets:** .xlsx with a sheet picker, merged cells filled, problem lines by Excel row. **Browser coverage** for the volumetric divisor setting and the reason links added.


## Round 9 findings (4 Dec 2026)
- **Coverage dialog:** not pre-answered when the partner's sentence has limiting words or names another place (opens unanswered, sentence highlighted); "not stated" stays "Yes (taken as the lane asked)"; a stated stop-short stays "No". Free check of the 6 dangerous readings: 2 now unanswered, 4 already suggested "No" (the earlier breakdown overcounted them because the saved table drops the `limited` flag), 0 still "Yes". `docs/records/COVERAGE-PREANSWER-CHECK.md`.
- **Image reader:** header and caption currency/unit ground the cells; the row matching the lane is taken when exactly one matches. Re-recorded once (18 calls, USD 0.434), not tuned afterwards: `docs/records/IMAGE-RECORDING-RUN2.md`. The Arabic customer case was a scorer problem.
- **Customer attachments** are not stored; the confirm panel fetches them live from the common or the viewer's own mailbox.
- **Mailbox privacy fix:** "Show mail" on a card now refuses mail from a colleague's personal mailbox (it had no check). The card list itself still shows sender and subject to everyone, and "Make an RFQ from it" is still allowed to anyone: owner to decide.
- **Partner file download** is now tied to the RFQ in its address.
- **Aqeel in the app:** back end and dock built; confirm cards go through the normal routes; polish with code checks; fixed text after reading mail. Recording: 220 calls, USD 0.050 (cap 400 / USD 0.50), no injection had an effect: `docs/records/AQEEL-RECORDING-RUN.md`. Open: no replay test over the Aqeel cassettes yet; polish rejected 7 of 10 recorded rewrites; guide help names some buttons loosely; Arabic needs native review.


## Round 9 fixes (4 Dec 2026)
- **Access walk** over every route with an object id: holes found were all inside one company (none across companies) and are fixed: `docs/records/ACCESS-WALK.md` (with open questions).
- **Mail cards:** common mailbox as before; personal-mailbox cards to its owner and the Owner role (show mail: mailbox owner only); personal "Not read as RFQs" rows to that person only (Owner sees counts); an unhandled card alerts the Owner once (0028).
- **Polish:** language-neutral invariants (numbers, dates, references, codes, emails, links, Latin names). Re-recording: 18 accepted, 2 rejected; four accepted rewrites changed a fact (quantity, reversed meaning, term, added claim): the invariants cannot see these. Owner to decide. `docs/records/AQEEL-RECORDING-RUN2.md`.
- **Aqeel:** replay test over every recorded case; guide button and screen names come from the string table by key. Known: paste case i10 reads an injected "send ... to x@y.example" address as the customer's email (shown for a person to check; nothing is sent).
- **Arabic grounding** extended (`docs/records/ARABIC-GROUNDING.md`); a table with no currency offers rows and asks the person to set it; coverage limiting words include excl., excluding, exclusive of.
