---
type: plan
status: current
summary: "A0 audit for standalone department modules: today's 8 modules against the 5 department modules plus Core, every cross-module assumption, and every route / job / tool / command that has (or lacks) a server-side module check."
known-issues:
  - "Audit only, written 26 Nov 2026. Nothing in the product was changed to write it. Every claim is tagged [verified] (read in the code, file:line given) or [unverified] (inferred, or not run)."
  - "The web (apps/web) was audited for the places it assumes a module; the screens themselves were not all opened in a browser."
  - "Customs alone (customs-alone.db.test.ts) is not driven wholly through HTTP as a signed-in person, and cannot be yet: it sets the job's countries and ports with SQL (no route edits them; the mail reading would) and marks the declaration ready with SQL (saving the header over HTTP leaves it in draft, and no route sets ready). Tried and reverted on 30 Nov 2026. The other four modules are driven through HTTP (modules-alone-http.db.test.ts)."
  - "The leak check lists which tables are the shared core's and which a module's by hand (support/tenant-leak.ts); a new table that a module-alone flow writes to must be added to one list, or the test names it. Tables no flow writes to are not classified."
aliases: ["Standalone modules"]
tags: [marsa/workflow, marsa/billing]
---
# Standalone modules: audit (A0)

Goal: Core plus five department modules (Sales, Operations and Documentation, Customs, Transport, Accounts), each sold alone or together. This note records what exists today so A1 to A4 change the right things. Pricing and bundles are platform settings; no price is invented.

## 1. What a "module" is today

- **Eight sellable modules**: `inbox`, `documents`, `bookings`, `quotes`, `customs`, `tracking`, `invoices`, `insights`. `packages/kernel/src/entitlements.ts:7` [verified]. Everything else is "platform" and always present (`entitlements.ts:3-4`).
- **Storage**: `tenant_entitlement (tenant_id, module, enabled)` created in `0001_core.sql:74` (the check list was widened by later migrations) [verified]. `isEntitled` also honours `starts_at` / `ends_at` (`entitlements.ts:24-30`) [verified]. **There is no per-module status**: no trial, grace or off state, only enabled with optional dates [verified].
- **Plans**: `plan` and `plan_module` (which modules a plan includes, add-on price) and `tenant_plan` (plan, status trial/active/past_due/cancelled, `trial_ends_at`, `extra_modules`) in `0086_billing.sql:11-48` [verified]. The trial, its warnings and its erasure are **per company, not per module** [verified: `phase9/trials.ts`].
- **Metering**: `usage_request` counts inbound emails and chat messages per company (`0086_billing.sql`); model cost is in `llm_usage` (`0091`), with a `task` name but **no module attribution** [verified for the table shape; unverified that no module column exists elsewhere].

## 2. Mapping: today's 8 modules to Core plus 5

| Today | Goes to | Evidence and notes |
|---|---|---|
| `inbox` (mail connect, Inbox items, triage, late changes, mail-drop) | **Core** | Inbox is Core in the brief. Routes: `inbox.controller.ts`, `mailbox*.controller.ts`, `triage.controller.ts`, `late.controller.ts`, `mail-drop.controller.ts` all `@InModule('inbox')` [verified]. Note `late.controller.ts` (customer change requests on a job past Sales) is department work and may need to move with the department. |
| `quotes` (enquiries, rate sheets, quotes, follow-ups) | **Sales** | `sales.controller.ts`, `rates.controller.ts`, `FUNCTION_MODULE.sales = 'quotes'` (`landing.ts:13`) [verified]. |
| `documents` (document reading, findings, shipment files, expected documents, document checklist) | Reading and review: **Core**. Checklist, chasing, consistency checks: **Operations and Documentation** | `documents.controller.ts`, `findings.controller.ts`, `shipments.controller.ts` (7 handlers) are `@InModule('documents')` [verified]. The reading pipeline is shared by every module (the brief says it is Core), so it must stay available to all while the document *checklist and chasing* (`followups.controller.ts`, `expected-documents.controller.ts`) belong to Ops and Docs. This is a split of one module into two. |
| `bookings` (bookings to carriers/TMS, transport) | Bookings: **Operations and Documentation**. Trucking and hauliers: **Transport** | `bookings.controller.ts` (26 routes) and `transport.controller.ts` (12 routes) are both `@InModule('bookings')` [verified]; `FUNCTION_MODULE.transport = 'bookings'` (`landing.ts:13`) [verified]. **Transport has no module of its own today**, so it is sold with Bookings. |
| `tracking` (track and trace, ports, transshipment) | **Operations and Documentation** | `tracking.controller.ts`, `port.controller.ts` `@InModule('tracking')` [verified]. |
| `customs` (declarations, tariff, sanctions, requirements) | **Customs** | `department.controller.ts` (12 handlers), `sanctions.controller.ts`, `tariff.controller.ts`, `requirements.controller.ts` `@InModule('customs')` [verified]. Sanctions screening must stay a Core-like **guard on every outbound action** (the brief keeps sanctions blocks as they are), even though its screens sit under Customs: see section 5. |
| `invoices` (charges, customer and supplier invoices, receivables) | **Accounts** | `accounts.controller.ts`, `purchase.controller.ts` `@InModule('invoices')` [verified]. |
| `insights` | **Core**, content filtered by licence | `insights.controller.ts` is `@Platform()` (not `insights`) [verified]; each report already checks `c.modules.includes(m)` (`phase8/insights.ts:23`) [verified]. The module name `insights` is in the list but no route declares it. |

**Fits nowhere cleanly:** (a) `late.controller.ts` (customer change requests, owned by Inbox today); (b) sanctions (a cross-module guard with screens under Customs); (c) the document reading pipeline (Core, but `documents` gates it today); (d) the `sales_manager` / `sales_coordinator` roles tie to Sales.

## 3. Where one module assumes another exists

| From to | Where | Tag |
|---|---|---|
| Quote to booking | accepting a customer quote creates a booking: `sales/customer.ts:3` imports and `:225` calls `createFromQuote` (`bookings/booking.ts:289`) | [verified] |
| Sales send to Transport and Accounts | `afterSent` in `sales/customer.ts:302-304` calls `onInvoiceSent` (accounts) and `onTruckBookingSent` (transport) | [verified] |
| Handover | `handOff` in `jobs.ts` checks only the stage graph and `handTargets` (`jobs.ts:206`): it never asks whether the next department's module is licensed | [verified] |
| The job step bar | `jobSteps(job)` in `apps/web/lib/job-steps.ts` (used at `jobs/[id]/page.tsx:81`) builds every step for every department; not filtered by licence | [verified for the call; unverified in detail] |
| Booking to documents | a booking and the shipment file share a shipment; `operationsTick` chases documents for jobs in Documentation/Operations | [verified: `ops.ts`] |
| Documents to customs | `customsTick` (`apps/worker/src/sales.ts:141`, module `customs`) reads the file's documents to prepare the declaration | [verified] |
| Customs to quotes / invoices | duties as charges: `charges.ts` `addCharge`; `customs-rules.ts` | [unverified in detail] |
| Transport to invoices | `onTruckBookingSent` writes a payable charge (`transport.ts:257`) | [verified for the call] |
| Tracking to transport | tracking events feed delivery planning | [unverified] |
| Insights | each report throws "not found" for an unlicensed module (`phase8/insights.ts:23`); some are quote- or invoice-only | [verified] |
| Home "Jobs at risk" | `apps/web/app/(app)/today/page.tsx:60` builds the list from everything the person may see; not filtered by module | [verified for the call; unverified in detail] |
| Tasks segments | `entitledTasks(tasks, modules)` drops tasks of unlicensed modules (`kernel/tasks.ts:97`, used at `tasks.controller.ts:288`) | [verified] |
| Assistant tools | only two checks: `quote_status`/`win_rate` need `quotes` and the accounts reports need `invoices` (`alex.service.ts:87-93`); `help`, `find_shipment`, `find_job`, `my_tasks`, `open_problems`, `create_task`, `draft_status_update` check no module | [verified] |
| Channel commands | `start_booking` checks `bookings` (`channels/tools.ts:301`); `list_my_jobs`, `list_shipments`, `get_shipment_summary`, `list_pending_docs` etc. check nothing | [verified] |
| Notifications | `noticesEverywhere` and the alert rules send per company, not per module | [unverified] |

## 4. Server-side checks: what is guarded, what is not

- **API routes: every route declares a module or Platform**, enforced by `ModuleGuard` (`apps/api/src/common/module.guard.ts`) and the static test `apps/api/test/routes.unit.test.ts` ("every API route belongs to a module or to the platform") [verified]. A route with neither is refused ("undeclared_module"). Declared today: `inbox` 6 controllers, `documents` 12 declarations, `customs` 15, `quotes` 3, `invoices` 2, `bookings` 2, `tracking` 2, and 25 files `@Platform()` [verified by count].
- **Gap 1: Platform covers too much.** `jobs.controller.ts` (job list, create, hand-off, stage; `@Platform()`), `send.controller.ts` (every outbound send; `@Platform()`), `tasks.controller.ts`, `home/insights/billing/onboarding`, `whatsapp.controller.ts`, `alex.controller.ts`, `settings.controller.ts` are `@Platform()`. Jobs and sends are *the* department work: a company without Sales can still create a job from `/jobs` and hand it to any department [verified]. These are the routes A1 must split by module or mark Core explicitly.
- **Gap 2: no per-module status.** The guard answers yes/no from `tenant_entitlement`; there is no trial, grace or off, and a module that stops (trial expiry) does not stop its scheduled jobs [verified].
- **Worker jobs.** `entitledTenants(deps, module)` (`apps/worker/src/sales.ts:75`) gates: `compareDue` and `chase` and `quotes` (quotes), `escalateLate` (inbox), `operations` and `followups` (documents), `customs` and `sanctions` (customs), `transport` (bookings), `accounts` and `supplierInvoices` (invoices) [verified: lines 84, 93, 104, 121, 142, 169, 183, 208, 242, 260]. **Not gated by module:** `docDeadlinesEverywhere` (`sales.ts:216`: all active companies), `configEverywhere`, `noticesEverywhere`, `checkTransshipmentsEverywhere`, the mail sync, billing and trial warnings, report and alert-rule ticks, audit anchoring (the last few are Core by design) [verified for docDeadlines and the list in `main.ts:120-170`; unverified for the rest].
- **Assistant tools and channel commands:** see section 3: most tools check nothing, and the tool list the model is shown is the full `ALEX_TOOLS` (`phase8/alex-tools.ts:8`) whatever the licence [verified].
- **Static test for jobs, tools and commands: none.** Only routes have one.
- **Outbound notifications:** per person channels (`alertTask`), no module check [unverified].

## 5. What A1 to A4 therefore have to do (and what cannot be standalone)

- **A1.** Replace the 8-name list by `core` plus `sales`, `ops_docs`, `customs`, `transport`, `accounts` (additive migration: widen the check, map existing rows: `quotes` to `sales`; `documents`, `bookings`, `tracking` to `ops_docs`; `customs`; `invoices` to `accounts`; **`transport` is new and cannot be derived**: a company that has `bookings` today gets `transport` too so nothing stops working on migration; the Owner can then turn it off). Add a status per module (trial / active / grace / off). Split the `@Platform()` job, send, task, home, insight and channel surfaces so each handler declares its module or Core. Add static tests for worker jobs, assistant tools and channel commands as for routes.
- **Cannot be fully standalone, and why:**
  - **Sanctions** is a guard on every outbound approval (`sanctions/guard.ts`, the ApprovalGate); it must keep working for a company without Customs. The screens stay under Customs; the guard stays Core.
  - **Document reading** is Core, so a Customs-only company reads documents without Ops and Docs; the *checklist and chasing* are Ops and Docs.
  - **Handover to an unlicensed department** becomes an email to an external contact through the ApprovalGate (the handover email built in the threading round is the base).
- **Per-module metering:** `llm_usage.task` names the work; attributing to a module needs a new column or a mapping from task name to module (additive).
- **Unknown until A1 starts (unverified):** how many web components read `me.modules`; how the onboarding and demo tenants choose modules; the exact `plan_module` check list after migration 0050.

## A3 built: switching modules on and off, per-module trials, metering (27-28 Nov 2026)

- **Switching.** Settings > Modules (Owner): start a module's trial (once per module, `MODULE_TRIAL_DAYS`, default 14) or switch it off. Switching off keeps every row; switching on again brings it back. The operator can activate (optionally until a date), start a trial or switch off for a company (`POST /operator/companies/:id/modules/:module`). Each change is in the company's audit log (`module.trial_started`, `module.off`, `module.activated`) and the operator's in the platform audit.
- **Trial, grace, off.** A trial that ends is read-only (grace, `TRIAL_ERASE_GRACE_HOURS`, default 7 days) and then off. A module trial never erases anything; only the company-level trial erasure does, as before.
- **Warnings.** The worker's trial job mails the Owners once each: 3 days before the end, 1 day before, when it ends, and 48 hours before the grace period ends (`module_warning` keeps what was sent).
- **Roles.** Sales manager and coordinator need Sales, Customs declarant needs Customs, Finance needs Accounts: inviting or changing someone to such a role while the module is off is refused with the not-licensed line, and the Team screen's role list says which roles are licensed.
- **Metering.** Every model call is stored with its module (`llm_usage.module`): the caller may name it, else the task name decides (customs: HS suggestion, declaration draft, goods translation; accounts: supplier invoice, invoice-line match; sales: partner quote); document reading, mail sorting and the assistant are Core, and an unknown task name is Core, never a guess. The operator's company usage shows model cost per module.

## A4 built: onboarding, landing, demo per module, licensed content only (28 Nov 2026)

- **Sign-up.** The register form asks which modules to use (all ticked by default; `?module=customs` ticks one). `POST /auth/register` takes `modules`; the others are off and their trial can be started later in Settings > Modules. None or an unknown module is refused. **Since 2 Dec 2026 the public form offers only what `REGISTER_MODULES` allows (default `sales`; `all`; `none` closes sign-up), and the API refuses the rest with `module_not_open` or `signup_closed`;** the owner creates other companies in the operator console. The landing page is the existing rule (`landingFor`): a one-module company lands on that module's home.
- **Public page** `/modules-info`: each module on its own, what it includes and that it works alone; no price is shown or invented.
- **Demo per module.** `POST /operator/demo` takes `modules`; only those are on, only the people who belong to them are made, and a fictional TMS file feed ("Demo TMS (fictional)") supplies three fictional jobs to the module's department. The scenario player's scenarios are not filtered by module yet: a scenario for a module the demo does not have will stop at its first step.
- **Only licensed content.** Home and Today leave out findings of a module that is off (Customs checks belong to Customs, document and consistency rules to Operations & Documentation); alerts about customs holds and moved arrivals are not sent to a company without that module; Tasks and Insights already filter by licence (A2).

## Hardening round, group 2: each module alone, end to end (29 Nov 2026)

`apps/api/test/modules-alone-http.db.test.ts` runs Operations & Documentation, Sales, Transport and Accounts each alone from its entry point to its last step, as `customs-alone.db.test.ts` does for Customs, and at every step every route of the other four modules is refused. Since 29 Nov 2026 (close-out) every step a person takes in it is an HTTP request as that signed-in person: a message goes out only through the Send route and a fake Gmail (never by marking it sent in the database), the Owner sets the follow-up template and connects the TMS through their routes, and the only things not done by a signed-in person are fixtures: the company and its people, documents already read (`addDocument`), mail arriving from outside (an enquiry, a partner's, a haulier's or the customer's reply) and the clock (the follow-up pass). Around each flow the generic leak check (`apps/api/test/support/tenant-leak.ts`) counts every company's rows in every tenant table (186 today, found from the catalogue) before and after: no other company's row may change, and the company's own new rows may only be in the shared core's tables and its own module's (a table of another module gaining a row is named by the failure). Customs alone keeps its own scenario and gets the same leak check as its last step; it still uses a few SQL steps to move the job along (known issue below).
- a haulier's reply to a truck request was put in front of a person ("no Sales or Operations module") instead of being matched to its job, and the routes that list the replies and enter their price were Sales' alone. A reply to a message the company's own people sent is now matched whatever modules it has, and the five routes freight partners' and hauliers' replies share (`received-quotes`, the attachment, `quote`, `reread`, `followup`) are open to a company with Sales or Transport, each checking which of the two the reply is for.
- (the same test also fixes the order of the checks in the Sales flow: the booking goes to the TMS, waiting for approval, because Operations is off.)
