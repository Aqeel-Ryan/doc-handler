---
type: record
status: archived
summary: "21 Oct 2026 audit of UI, login, roles and per-shipment visibility, before any of it was built."
tags: [marsa/ui]
---
# UI, login, roles and per-shipment visibility: Phase 0 findings

Date: 21 Oct 2026. Branch `phase-1`. Read-only pass: no code, schema or data was changed.

**How this was gathered.** I walked the running build in Chrome (Today, Review queue, Shipments, a full shipment file, the review workbench, Settings, the timeline) and read the code behind each screen. Where the docs and the running build disagree, the build wins and the disagreement is listed in §8. I ran read-only queries against the local database to check what data exists. Citations are `file:line` in the current tree. `docs/*.md` are cited only where they explain *why*, and only where the code still matches them.

**Two things you should know first:**
1. **Nearly the whole product is untracked in git.** `git status` shows `apps/`, `packages/`, `docs/`, migrations and the rest as `??`. The only commit is the original repo starter. "Commit after each slice" would therefore sweep the entire existing build into my first commit. See question Q1.
2. **The golden-corpus gate fails before I change anything.** `fixtures/llm-cassettes/` is empty, so in cassette mode none of the 14 Argus documents can be extracted and all 5 golden tests fail. See §9 and Q2.

---

## 1. Stack and structure

| Area | What is there | Where |
|---|---|---|
| Web UI | Next.js 15 App Router, React 19, server components fetch the API. Client components use `fetch('/api/proxy/…')`. | `apps/web/app/*`, `apps/web/components/*` |
| Routing | `/` → `/today`; `/today`, `/review`, `/review/[documentId]`, `/shipments`, `/shipments/[id]`, `/settings`. One catch-all browser→API proxy: `/api/proxy/[...path]`. | `apps/web/app/` |
| Styling | **One global stylesheet with CSS custom properties**, plain class names, logical properties already used (`margin-inline-start`, `border-block-end`). No Tailwind, no CSS modules, no component library. Inline `style={{…}}` in a few places. | `apps/web/app/globals.css:1-21` (tokens) |
| Fonts | IBM Plex Sans / Plex Sans Arabic / Plex Mono **loaded from Google Fonts at runtime**. This is a runtime CDN call. | `apps/web/app/layout.tsx:27-29` |
| i18n / RTL | English + Arabic dictionary, cookie `lang`, `<html dir="rtl">`. A toggle sits in the rail footer. **This is a working capability today.** | `apps/web/lib/i18n.ts`, `components/Rail.tsx:57-66` |
| API layer | NestJS 10. One global guard: a static bearer token maps to a tenant (`API_TOKENS`). The acting user's name comes from an `x-user` request header; the web proxy always sends `web`. Zod schemas validate bodies and generate OpenAPI. | `apps/api/src/auth.ts:23-37`, `controllers.ts`, `schemas.ts`, `openapi.ts` |
| Web → API auth | The web server holds one token (`API_TOKEN`) for every browser. Server components call the API directly; the browser goes through the proxy, which attaches the token. | `apps/web/lib/api.ts:6-14`, `app/api/proxy/[...path]/route.ts` |
| Worker | BullMQ consumers (`extract`, `reconcile`). | `apps/worker/src/main.ts` |
| DB access | `withTenant(db, tenantId, fn)` opens a transaction and sets `app.tenant_id` with `set_config(..., true)` (transaction-local). Every domain query goes through it. | `packages/db/src/index.ts:24-40` |
| Tenancy in Postgres | `app_current_tenant()` reads `app.tenant_id`; policy `tenant_isolation` on every domain table; RLS **ENABLE + FORCE**; app role `marsa_app` is `NOBYPASSRLS`. Unset tenant gives zero rows (fails closed). | `packages/db/migrations/0001_core.sql:11-25`, `bootstrap/roles.sql` |
| Migrations | Forward-only runner, plain SQL files `0001`–`0005`, all applied locally. No down migrations. | `packages/db/src/migrate.ts` |
| Tests | Vitest workspace with three projects: `unit`, `db` (real Postgres from docker-compose, files run serially), `golden` (Argus corpus through the real pipeline with recorded model output). Lint = module-boundary script + ESLint. CI runs all of these plus `next build`. | `vitest.workspace.ts`, `.github/workflows/ci.yml` |
| Start the app (zsh) | `open -a Docker` · `pnpm dev:infra` · `pnpm db:migrate && pnpm db:seed` · `pnpm dev:api` · `pnpm dev:worker` · `pnpm dev:web` → http://localhost:3000. On this machine Node 22 is at `~/.local/node/bin` (add it to `PATH`). The OCR sidecar is opt-in: `docker compose --profile ocr up -d`. | `package.json` scripts |
| `docs/design/marsa-demo.html` | A static, self-contained animated mock (390 lines). It is **not** part of the app and the app does not load it. The current tokens and the dark left rail were copied from it (`globals.css:1`), and the shipment file is laid out to match it (`shipments/[id]/page.tsx:18`). | repo root |

**Consequence for the new UI:** I will keep the single global stylesheet. New tokens go in as CSS variables, and components are small React components using plain class names. I will not introduce a second styling system.

---

## 2. Screen and control inventory

"Why" cites the code comment or test that states the purpose. Docs are cited where the code agrees with them. Proposed treatments are not built yet. Nothing on this list is removed; anything technical moves behind a **Details** disclosure.

### Shell and Today

| Screen / control | What it does | Why it exists | Proposed treatment |
|---|---|---|---|
| Dark left rail: brand + tenant name | Shows the company name | Matches `docs/design/marsa-demo.html` (`Rail.tsx:21`) | **Restyle** → white sidebar per the new design |
| Rail nav: Today (count), Review (count), Shipments, Settings | Navigation | — | **Restyle/rename**: Today, All shipments, Customers and team, Help. Review and Settings need a home (Q4) |
| Rail "Open files N" list with a coloured dot and a status per shipment, plus "+ New" | Quick switch between shipments; dot = open problems / all applied | `Rail.tsx:21`, [[docs/archive/NEXT-OCR-AND-UI]] slice 3 | **Move**: replaced by search + All shipments (Q4). Keep "New shipment" as the sidebar button |
| Rail footer "Manual upload" + العربية toggle | States the ingestion source; switches EN/AR + RTL | No email ingestion yet ("Manual upload until Phase 2"); RTL support is SPEC §10 | **Keep** the Arabic toggle (moved into the user chip menu, Q4). Drop the "Manual upload" label or keep it in Details |
| Today page title "Due in the next 72 hours" | Open live findings due within 72 h (or with no deadline), excluding retrospective/archived | SPEC §10; query `queries.ts:23-40` | **Restyle** into Needs you (§3); window question in Q8 |
| Ranking + the "score = urgency × severity × cost" line under each card | Deterministic ranking with its explanation | "every component is returned so the UI can show why" (`queries.ts:11-14`) | **Keep the ranking**; move the score line into **Details** |
| Finding card: severity pill, title, rule id, evidence rows (clickable → provenance drawer), owner, fix-by + overdue, est. cost, deadline basis | The problem with its proof | SPEC §10 provenance; `FindingCard.tsx` | **Restyle**: "Problem" wording; rule id, confidence and deadline basis go into Details |
| HS disclaimer line | Says MARSA checks format/consistency, not classification | SPEC §5.3 Tier B / §13 (mandatory wording) | **Keep verbatim** |
| Comment box + "Comment · keep open" + Close as: Proceed anyway / Waive / Not a discrepancy / Reopen | Records a human verdict; only "Not a discrepancy" feeds calibration | SPEC §8 (states must not be collapsed); `findings/state.ts:5-8`; test `reconcile.db.test.ts` (calibration) | **Keep all four states** (they are the calibration signal). Restyle; becomes `finding.resolve` |
| Activity thread (who commented/decided) | History of decisions per finding | Audit is the record (`queries.ts:185`) | **Keep**, restyle. Actor names become real user names after S2 |

### Shipments

| Screen / control | What it does | Why it exists | Proposed treatment |
|---|---|---|---|
| Shipments list: reference, booking/B/L, lane, documents, findings pill, next deadline | All active shipments | — | **Restyle** as All shipments; add search and an **Unassigned** filter (S4) |
| "Show archived" toggle | Lists archived shipments | Archive keeps data out of lists (`0002_shipment_archive.sql`) | **Keep** |
| New shipment (reference field + button) | Creates a shipment from a reference only | Manual upload is the first source (SPEC §5.1) | **Keep**; becomes Guided step 1 |
| Inline **Delete** on empty shipments | Hard delete when there are 0 documents and 0 findings | "mistakes, tests" (`DeleteEmptyShipment.tsx:6`, `manage.ts:62`) | **Keep**; needs a permission (Q-plan: `shipment.create` holders) |
| Shipment header: reference, port pair with UN/LOCODE, mode/equipment, vessel/voyage, ETD, booking/B/L | Summary of the shipment | `docs/design/marsa-demo.html` / NEXT-OCR-AND-UI slice 3 | **Restyle**; show only values that exist (rule: never invent) |
| Edit / Archive / Restore / Delete | Edit reference, direction, mode, countries, booking, B/L, **retrospective flag**; archive with confirm | `manage.ts` | **Keep**. The retrospective flag must stay (SPEC §9 safety) |
| Cut-off strip (VGM, SI, CFS, ETD, ETA, last free day; past struck through, next highlighted) + risk line | Deadlines read from documents, in the port's zone | D-11; `shipments/[id]/page.tsx:75-87` | **Keep**, restyle |
| Documents received: "N of M expected", one card per document with its state (Checking… with progress bar, N of N match, 1 mismatch, Needs review, Draft or final?), missing expected docs greyed with the reason | Document tray against the required set | Required set comes from `module-requirements` or the tenant lane checklist (`reconcile/run.ts:76-94`) | **Restyle**; plain words: "Being read…", "Matches", "Documents don't agree", "Needs a person to check" |
| **Upload**: type select ("Detect automatically" or a type) + Upload button + drag and drop, `multiple` | Single and multi upload, PDF/PNG/JPG/TIFF | SPEC §5.1 build-first | **Keep**. Add **Take a photo** (`<input capture="environment">`) for the phone camera. The image path already exists (paddle OCR) |
| Large-document prompt (`window.confirm` "N pages exceeds… Process anyway?") | Page guard before OCR | SPEC §5.1 page-count guard; `upload.ts:72-75` | **Keep the guard**; replace the browser dialog with an inline confirm |
| Duplicate message "<file>: already on file" | Shown when the same bytes already exist in this tenant | Dedupe by constraint `UNIQUE (tenant_id, content_sha256)` (`0001_core.sql:207`, `upload.ts:81-87`); per tenant by D-02; test `reconcile.db.test.ts` "dedupes identical bytes by constraint" | **Keep**; change to "This file is already in the system." and never return ids for invisible shipments (§6) |
| Retry extraction (per document / "Retry extraction (N)" per shipment) | Re-queues documents whose extraction could not run or failed | `review.ts:138-141`; test `retry.db.test.ts` | **Keep**, rename "Try reading again" |
| Shipment reference panel ("Every later document is checked against this"), per-field tick / conflict "480 Cartons on packing list", values clickable → provenance | Reference summary | SPEC §10, D-10 | **Keep**, restyle |
| Tariff lookup panel + "Look up another code" | GCC tariff line as printed, found / not found | `module-requirements` tariff lookup | **Keep**; duty % falls under `amounts.view` (Q6) |
| Finding panel (per-document values, Blocking, **Confidence 0.99**, owner, fix by, if unresolved) | Same as the Today card, shipment-side | NEXT-OCR-AND-UI slice 3 | **Restyle**; confidence goes into Details |
| **Draft message** card: "Draft message to <party>", channel line, Approve / Edit; after approval "Approved <time> · not sent" + Copy text | A deterministic template quoting only evidence values. Approve writes `draft.approved` with the text to the audit log; **nothing is sent; the user copies it** | `draft.ts:3-7`, `controllers.ts:261-272`, `DraftMessage.tsx:9-11`; SPEC C3 | **Keep**. This is "message ready for your OK". Hidden on retrospective shipments (keep that) |
| Closed findings (collapsed) | History | — | **Keep** |
| Timeline (collapsed) | Raw audit events for this shipment, its documents and findings (`document.received`, `shipment.reconciled`, actor) | `queries.ts:99-104` | **Keep behind Details**, with plain labels. It is the only audit view in the UI today |

### Review

| Screen / control | What it does | Why it exists | Proposed treatment |
|---|---|---|---|
| Review queue (`/review`): task kind (Confirm fields / Document type / Draft or final? / Wrong shipment?), document, shipment, why, since | Every open review task in the tenant | SPEC §10 Review queue; gate `postprocess.ts:138-141` | **Keep**; feeds "Needs you → documents to check" (Q4 for the nav) |
| Review workbench: PDF/image viewer with the cited box highlighted; field list with confidence pill, "critical" tag, field path, verifier failures (e.g. `hs_format failed`), reasons | Confirm or correct extracted values | SPEC §10 "keyboard-first, under 40 s"; NEXT-OCR-AND-UI slice 2 | **Keep**. Plain labels; **confidence, field path, verifier ids and timings go into Details** |
| Keyboard: j/k, ↵ confirm, e edit, x clear, ⇧A confirm all ≥ 0.95, ⌘↵ submit | Fast review | SPEC §10 | **Keep exactly** |
| "⏱ Ns" review timer | Your time on this document; target under 40 s | `Workbench.tsx:133` | **Details** |
| "processed in N s" with a per-stage tooltip (cleanup, OCR, classification, extraction, vision cross-check, validators, cached) | OCR timing | `0004_stage_timings.sql`, `Workbench.tsx:128-132,214-225` | **Details** (as you asked) |
| **Auto-apply gate** | Not a control: documents whose critical fields are all ≥ 0.95 apply automatically, otherwise a review task is created. "Confirm all ≥ 0.95" mirrors it | SPEC §5.2; `postprocess.ts:138-141`; Settings deliberately does not expose it (D-24) | **Keep unchanged** (no logic changes) |
| Document type triage (select + Confirm) | When classification is below 0.80 | D-19 | **Keep**; "What kind of document is this?" |
| Draft or final B/L choice with cues | One click; the document applies without re-reading | D-25; `SubtypeChoice.tsx` | **Keep** |
| "Findings on this document" panel on the review page | Problems this document is part of | `review/[documentId]/page.tsx:22-34` | **Keep** |

### Settings (today: anyone who can reach the app)

| Screen / control | What it does | Why it exists | Proposed treatment |
|---|---|---|---|
| Yellow notice "Everyone who can open this app can change these settings and purge data…" | Honest warning | D-24 (owner decision to wait for roles) | **Replace** with real enforcement in S3 |
| Rule tolerances (R2, R6, R8): default from YAML, per-company override, Save / reset | Per-tenant tolerance override; audited | D-24 "Scope of Settings"; `settings.ts`; test `purge.db.test.ts` "a wider gross-weight tolerance…" | **Keep**. Gate on `settings.templates_rules`. See the note on "templates" in §7 |
| **Purge archived shipments**: dry-run list, per-row Purge, "Type N to purge all", purge history | See §2a | | **Keep**, Owner-only (`records.purge`) |

### 2a. How purge works today, and why

- **What gets purged:** only **archived** shipments whose `archived_at` is more than `PURGE_RETENTION_DAYS` ago (default **365 days counted from archiving**). `purge.ts:17-27,105-108`.
- **What it deletes:** every stored file version and envelope in object storage, plus the shipment's document, version, extraction, extracted-field, verification, review-task, calibration, scheduled-action, finding, suppressed-candidate and deadline rows, then the shipment itself. One `purge_record` row is kept: reference, dates, counts, who purged. Storage deletes that fail stay on the record and every later purge retries them. `purge.ts:110-148`.
- **What it does not touch:** the append-only audit log. Earlier entries keep filenames, comments and approved draft text (D-24, owner decision Oct 2026).
- **Safety today:** the list is the dry run; "purge all" requires typing the count back and the server re-checks it (`controllers.ts:318-327`). The CLI is a dry run unless `--execute`. **There are no roles.** Anyone with the app can purge.
- **Why it exists:** data minimisation under Qatar PDPL (SPEC C8 / §3 "Data law") and storage cost. The code comment and D-24 give the rule but not the legal basis.
- **Your 5-year guard conflicts with the current default.** Today an archived shipment becomes purgeable 365 days after archiving. A 5-year retention guard (GCC unified procedures guide, control 5) would block purges that are currently allowed. That is the behaviour change you flagged. **Not built.** When you approve it, I need one answer: counted from which date (shipment created, archived, or the customs declaration date)?
- Locally: 18 `shipment.purged` audit entries exist (from tests); nothing is due in the dev tenant.

---

## 3. Mapping to the new home screen

All three groups come from data that already exists. Nothing in the extraction or matching logic changes.

### Needs you (things a person must act on)
| Item | Data | Notes |
|---|---|---|
| Open problems | `finding` where `state='open' AND mode='live'`, shipment not retrospective and not archived. Same filter as `queries.today` (`queries.ts:34`), ranked by `rankScore`. | Today also limits to "due within 72 h or no deadline" (Q8) |
| Messages ready for your OK | **There is no draft/message table.** A draft is computed on the fly for every open finding (`queries.ts:192-217`). "Waiting for approval" = an open, live finding on a non-retrospective shipment with **no** `draft.approved` audit entry. | Derived from `audit_entry`. Drafts for a finding are always shown together with the problem, so in the UI they are one item, not two |
| Unreadable documents | Open `review_task` rows: `classification_triage`, `extraction_review`, `subtype_choice`, `match_conflict` (`queries.reviewQueue`). Also documents with `status='failed'`. | Locally: 110 + 8 + 4 open tasks across all tenants |
| **Gap: documents stuck in "Checking…"** | `document.status='received'` for days with no task and no retry button (see §8 #1) | Proposal: count as "Needs you" after a time limit (e.g. 30 min). Shown only after you OK it |

### Waiting on others (chases sent with no reply yet)
**The data cannot support this as written.** MARSA sends nothing (C3; `controllers.ts:261`), it records no send event, and it receives no replies (no email ingestion, §4). What exists:
- `draft.approved` (audit: who, when, the exact text) on a finding that is **still open**. This means "you approved the message and said you would send it yourself; the problem is not fixed yet."

Proposal: "Waiting on others" = open problems whose latest message was approved, labelled "Message approved on 14 Oct — problem still open". It never says "sent" or "no reply". Q3.

### All good (every required document, no open problems)
- Required documents come from `requirementsFor()` (`reconcile/run.ts:76-94`). **It only has content for Qatar imports.** QA import: invoice, packing list, certificate of origin, final B/L (`jurisdictions.ts`). Every other lane returns `[]`, and a shipment with no `direction` returns `null`. For example, MRS-4471 (AE → IN) has no required set at all.
- Proposal: All good = not archived, not retrospective, 0 open findings, 0 open review tasks, no document still being read, **and** either (a) a required set exists and is complete, or (b) no required set exists, in which case the card says "No document checklist for this route" instead of claiming completeness.

### Assumptions the data cannot support
1. "Chases sent" / "no reply yet": no send or reply data (above).
2. "N ready to **clear**" implies customs clearance readiness. MARSA does not file or assess clearance (C1, §13). Suggested wording: "N all good" (Q3).
3. "Every required document" holds only for QA imports (above).
4. Footer "**You always press Send**": there is no Send button; people press **Approve** and send the message themselves. Suggested wording: "MARSA never sends a message by itself. You approve every message and send it yourself." (Q3)
5. Route / ETA / customer on Today cards: they exist only when read from documents (`header.pol/pod`, `etd`, party). Many shipments have none (e.g. `OCR-SMOKE-9496` shows "? → ?"). They will be omitted when absent.
6. "Customers": there is no customer entity. There are `party` / `contact` / `entity_alias` tables with no UI, and the "customer" shown in lists is just the consignee (imports) or shipper (exports) value read from documents (`queries.ts:50-55`).
7. "Good morning, <name>" and a role on the user chip need users (S2).

---

## 4. Email today

**Emails are not ingested.** No mailbox connection, no MIME parsing, no IMAP/Graph/Gmail code, no forwarding address and no mailer for outbound mail. Evidence:
- `ingest_envelope.source` allows `'email'` (`0001_core.sql:168`), but nothing writes it. The only writer is manual upload (`upload.ts:89-93`).
- There are no From/To/Cc columns anywhere and no `Authentication-Results` storage. Contacts have an `email` column (`contact.email`) used only to label the draft channel ("Email" vs "No contact on file").
- The running app says "Manual upload" in the rail footer.

Per your instruction **I stop here: no mail ingestion, no email-derived assignment.** S5 becomes manual-only plus the design below and a dry-run report.

**Proposed minimal design (not built; for your OK):**
- `inbound_mail` (tenant_id, provider_message_id unique per tenant, received_at, raw_object_key, `from_addr`, `to_addrs[]`, `cc_addrs[]` stored normalised (trim, lowercase, display name stripped; plus-tags and dots kept), `auth_results` text plus a parsed `from_pass boolean null`). The raw MIME is persisted first (SPEC §5.1).
- Linking a mail to a shipment is a **separate**, explicit row (`inbound_mail_shipment`: mail, shipment, how linked, by whom). It comes from attachments that land on a shipment, or from a person. No guessing from subject lines in v1.
- `assignFromMail(mailId)` runs in one transaction. It considers only `app_user` rows in the same tenant with `email_verified_at` set. It skips `From` when `from_pass = false`. It skips users who have a removed participant row on that shipment. It inserts `source='email'` with evidence `{message_id, header, date}` and `ON CONFLICT DO NOTHING` on the active-participant unique index, which makes it idempotent.
- Tests: exactly the list in your brief.

---

## 5. People today

| Question | Answer |
|---|---|
| Users table, login, session, password | **None.** |
| Tenant ↔ user link | None. Tenant comes from the static bearer token (`auth.ts:28-31`). |
| "Admin" concept | None. D-24 says Settings and purge must become admin-only before a second user; the owner decided in Oct 2026 not to add an interim mechanism. |
| Who is "the actor" in the audit log | Free text from the `x-user` header (`auth.ts:32`). The web always sends `web`. Locally the actors are `user:web`, `user:api`, `user:corpus-runner`, `user:test`, `user:admin`, `system:*`. **Existing shipments cannot be attributed to a real person**, so the creator backfill (S4/S5) will find no one. |
| Customers entity | No. `party`/`contact` exist without UI (§3 #6). |
| How tenant RLS is set per request | `withTenant()` runs `SELECT set_config('app.tenant_id', $1, true)` inside a transaction (`packages/db/src/index.ts:30`). `app_current_tenant()` reads it with `NULLIF(…,'')::uuid` (`0001_core.sql:13-15`). Policy `tenant_id = app_current_tenant()` for both USING and WITH CHECK, FORCEd. Child tables use composite `(tenant_id, id)` FKs because FK checks bypass RLS (`0001_core.sql:8-9`). |

---

## 6. Leak map: where per-user shipment visibility could leak

"Scoped" = a user with `shipment_scope = assigned`. Every row below must use the single visible-shipments path, and RLS must back it.

| # | Surface | Today | Risk / required behaviour |
|---|---|---|---|
| L1 | Sidebar shipment list + counts (rendered in the layout on **every page**) | `layout.tsx:13-18` calls `/today`, `/review-tasks`, `/shipments` | Counts and the list must be scoped |
| L2 | Today / the three summary pills | `queries.today` | Scoped |
| L3 | All shipments list, archived list | `queries.listShipments` | Scoped; the Unassigned filter appears only for `all` scope |
| L4 | Search | Does not exist | New endpoint, scoped from day one |
| L5 | Shipment by id and every sub-route (`/shipments/:id`, PATCH, archive, delete, documents upload, reconcile, retry-extraction) | `withTenant` + `WHERE id=$1` | Invisible → **404** (RLS makes the row disappear; existing code already maps "not found" to 404) |
| L6 | Document routes by id: `/documents/:id/file`, `/review`, `/type`, `/subtype`, `/retry-extraction` | Fetch by document id with no shipment check beyond tenant | Must resolve to a visible shipment → else 404. **`/file` streams bytes from object storage** (ObjectStore): the only guard is the DB lookup, so that lookup must be scoped |
| L7 | Field provenance `/fields/:id/provenance` | By field id | Scoped through version → document → shipment |
| L8 | Finding routes: `/findings/:id/state`, `/comments`, `/draft/approve` | By finding id | Scoped |
| L9 | Review queue `/review-tasks` and `/review-tasks/:id/complete` | Tenant-wide | Scoped through document → shipment |
| L10 | **Duplicate upload** | Returns `{documentId, duplicate:true}` of the **existing** document even when it is on a *different* shipment (`upload.ts:84-87`); the document is then reachable by id. Under scoped RLS the existing row would be invisible, and the insert would hit the unique constraint → **500 error** | Catch the unique violation. Reply only "This file is already in the system." with no ids or reference when the existing copy is invisible. Also, today the file is silently **not** added to the shipment you uploaded it to (behaviour noted in §8) |
| L11 | Create shipment / rename reference | "shipment X already exists" (`controllers.ts:90`, `manage.ts:39`) | Tells a scoped user that an invisible reference exists. Unavoidable while references are unique per tenant; proposal: generic "That reference is already in use" (reveals existence only, no content) |
| L12 | Shipment timeline (audit) | Audit rows matched by entity ids of that shipment (`queries.ts:99-104`) | Only reachable after the shipment check; keep it that way. RLS on `audit_entry` cannot easily scope old rows (entity is free text, table is append-only), so the audit log must **only** be read through scoped queries |
| L13 | Tenant-wide audit log (`audit.view`) | Does not exist | New page; for scoped users, filter to their shipments' entities (Viewers are `all` scope by default) |
| L14 | Exports (`data.export`) | **Do not exist** | Any future export goes through the visible-shipments path |
| L15 | Notifications | **Do not exist** | — |
| L16 | Chase queue | **Does not exist as a queue.** `scheduled_action` exists but nothing schedules into it yet (D-18) | Future cadence engine must be scoped |
| L17 | Caches | (a) Document file response `Cache-Control: private, max-age=300` (`controllers.ts:167`): a shared phone keeps a file for 5 minutes after sign-out or role change. (b) Next server fetches use `no-store` (no shared cache). (c) Extraction cache is keyed by `(tenant, sha)`, so values could be served across shipments, but only for identical bytes, which dedupe already prevents | (a) → `no-store` once users exist |
| L18 | Rule calibration / Settings | Tenant-wide by design | Not shipment data; gated by role |
| L19 | Owner contact enrichment in drafts | Reads tenant-wide `party/contact/entity_alias` | Contact data, not shipment data; acceptable |
| L20 | Static API tokens (`API_TOKENS`) | Full tenant access | Must map to an explicit service principal (Q7) |
| L21 | Worker jobs | Run as "system" with no user | Must keep `all` scope inside the tenant; they never return data to a user |

---

## 7. Other things the rest of the plan depends on

- **No mailer exists.** So: invites are copy-the-link only (no "Send invite" button); no "Email me a sign-in link"; and **forgot password cannot email a link** (Q5).
- **Money in the data (for `amounts.view`):** `commercial.total_amount`, `commercial.lines[*].amount`, `charges.total_amount`, `charges.lines[*].amount`, `finance.iban` (`kernel/src/fields.ts:111-131,198`), shown in the review workbench, provenance and the reference summary. Also tariff **duty %**, and MARSA's own **"If unresolved: QAR 1,100"** cost estimate on every problem (Q6).
- **"Customer message"** (Sales manager may approve only these): a draft's recipient is the finding's `owner_party_role` (shipper, consignee, carrier, origin agent, CFS operator…). The app already treats the consignee as the customer on imports and the shipper on exports (`queries.ts:50`). That is the only rule the data supports (Q6).
- **"settings.templates_rules … Manager: templates only":** there are **no editable message templates** today. Drafts are a fixed template in code (`draft.ts`). The only setting is rule tolerances. So for now Manager's "templates only" grants nothing visible. I will not invent a template editor.
- **Design references:** `docs/design/` **does not exist.** I will build from the written spec in your brief.
- **Phone width:** Chrome would not resize the window (it stayed at 1920 px), so I could not screenshot the current build at 390 px. The stylesheet stacks the rail below 1100 px (`globals.css:78`). The smallest control on Today is **15 px** tall (target 44). For S1 I will capture 1360/390 with Chrome device emulation, or by un-maximising the window.

---

## 8. Things that looked wrong in the existing code (not fixed)

1. **Documents stuck in "Checking…" forever.** Two dev-tenant documents on `OCR-SMOKE-9496` have had `status='received'` since 14 Oct, with no review task and no retry button (11 such rows across all local tenants). Retry is offered only for open `extraction_review` tasks (`review.ts:138`). The worker marks failure only when a Bull job exhausts its attempts, so a job that was lost (queue emptied, Redis restart) leaves the document stuck.
2. A card labelled **"Draft B/L"** shows "Could not tell what kind of document this is." (OCR-SMOKE-9496, `scan-9493`). The type was set but the document is still in `triage` with a stale `status_detail`.
3. **Audit "who" is spoofable**: the actor comes from the `x-user` header (`auth.ts:32`). Fixed by S2 as a side effect of real users.
4. **Runtime Google Fonts** in `layout.tsx:27-29` breaks your "no runtime CDN" rule. S1 replaces it with self-hosted fonts.
5. **Duplicate upload to a second shipment** silently does not attach the file there; the user just sees "already on file" (`upload.ts:81-87`).
6. **The dev database doubles as the test database.** DB tests run against `DATABASE_URL`, so the local DB has 63 tenants and 346 shipments, nearly all test data. Harmless today, but new user/session tables will collect test users there too.
7. **42 audit entries `document_version.file_restored` by `system:restore`** come from code that is not in the repo. I can't tell what produced them; please tell me if a restore script exists elsewhere.
8. Doc drift: D-14 says LocalStack, `docker-compose.yml` runs MinIO; README still says "single tenant, Phase 1".
9. `controllers.ts:201-202`: the D-25 doc comment sits above the wrong method (cosmetic).

## 9. Test baseline (before any change)

Run with `LLM_MODE=cassette OCR_MODE=cassette MALWARE_SCANNER=noop` (your `.env` has `live`; without the override the golden run would call the Anthropic API).

| Suite | Result |
|---|---|
| `pnpm lint` (boundaries + ESLint) | pass |
| `pnpm -r typecheck` | pass |
| `unit` | **220 / 220 pass** |
| `db` | **33 / 33 pass** |
| `golden` | **5 / 5 FAIL**, already failing. Cause: `fixtures/llm-cassettes/` is empty, so all 14 documents go to review instead of extracting. Re-recording needs `LLM_MODE=record pnpm corpus:argus` (calls Claude on the test corpus) (Q2) |
| `next build` | not run yet (CI runs it) |

---

## 10. Questions (each with my recommended default)

**Q1. Git baseline.** The existing product is uncommitted. **Default:** before S1 I make one commit, "Baseline: existing Phase 1 build (no changes)", containing exactly the current tree (minus `.env`, `.next`, `node_modules`). Each slice then commits only its own changes. Without that, the S1 diff is unreadable.

**Q2. Golden gate.** **Default:** record the Argus cassettes once (`LLM_MODE=record`, about 14 small model calls on the synthetic/test corpus, allowed under D-08) so the golden gate can actually guard S1–S7. Alternative: I treat golden as "known failing" and rely on unit + DB tests.

**Q3. Home-screen wording the data can't back.** **Default:** "Waiting on others" = "Message approved <date>, problem still open" (never "sent" / "no reply"); pill "N all good" instead of "ready to clear"; footer "MARSA never sends a message by itself. You approve every message and send it yourself."

**Q4. Existing capabilities with no place in the new sidebar.** **Default:** Review queue becomes "Documents to check" inside Needs you, with a "See all" link to the existing `/review` screen. Settings (tolerances + purge) moves into the user chip menu for roles that hold the permission. The Arabic toggle moves into the user chip menu. The open-files list is replaced by search + All shipments. "Customers and team" shows Team only (no customer entity exists); label it "Team" until customers exist. New screens ship English-only, with Arabic falling back to the English text, so the toggle keeps working on existing screens.

**Q5. Forgot password with no mailer.** **Default:** the "Forgot password" page says "Ask your company's Owner for a reset link". The Owner generates a one-time reset link on the Team page and passes it on, the same way as invites. No email is sent anywhere.

**Q6. `amounts.view` and "customer messages".** **Default:** hide invoice/charges totals and line amounts, IBAN, tariff duty % **and** the "If unresolved: QAR …" estimate from users without `amounts.view` (shown as "Hidden for your role"; the server never sends the values). A "customer message" is one whose recipient is the consignee on an import or the shipper on an export. When the direction is unknown, it is not a customer message (Sales manager cannot approve it).

**Q7. Static API tokens.** **Default:** keep `API_TOKENS` working for scripts and integrations as a **service principal** (`service:<name>`, scope `all`, every permission except `team.manage` and `records.purge`). They are disabled when the variable is unset, and the web app stops using them.

**Q8. Needs you time window.** Today shows only problems due within 72 h or with no deadline (SPEC §10). **Default:** keep the 72-hour rule for Needs you, and show "N more problems due later" as a link to All shipments, so nothing is hidden and the SPEC rule stands.
