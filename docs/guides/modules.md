---
type: guide
status: current
summary: "Core and the five department modules (Sales, Operations and Documentation, Customs, Transport, Accounts): what each contains, how a licence is checked on every route, job, assistant tool and chat command, and what a module's trial, grace and off states do."
known-issues:
  - "Outbound notifications (alerts to a person's own Telegram or email) are Core delivery; what they say is filtered by what the person can see, but there is no per-module switch on the delivery itself."
  - "Per-module metering of model cost (llm_usage) is not attributed yet (A3)."
  - "Switching a module on or off from a screen, the Modules page, and per-module trials are built in A3; today the Operator assigns plans and the entitlement status is read by the guard."
tags: [marsa/billing, marsa/workflow]
---
# Core and the department modules

**Core** (every company, never sold alone; never a row in `tenant_entitlement`): Inbox and mail, document reading and review (the extraction pipeline, evidence boxes, the `extraction_v2` flag), Tasks, Jobs, customers and partners, people and roles, settings, the audit log, the assistant, WhatsApp / Telegram, **sanctions screening and its review screens**, Insights (it shows only the licensed modules' reports).

**Modules**, each sold alone or together (`packages/kernel/src/entitlements.ts`):

| Module | Contains |
|---|---|
| `sales` | enquiries, rate sheets, quotes, quote follow-ups, margin rules |
| `ops_docs` | the document checklist and chasing, expected documents, the general consistency checks (R-rules, plausibility, leg-aware), bookings to carriers / TMS, tracking and transshipment, pre-notification |
| `customs` | declarations, tariff, code suggestions, filing, post-filing audit |
| `transport` | trucking, deliveries, hauliers (it was sold with Bookings before; migration 0110 gave Transport to every company that had Bookings) |
| `accounts` | charges, customer invoices, supplier invoices (the checks on them, supplier bank details, a late cost billed on a supplementary invoice: all Accounts-only, there is no path to a TMS without it), receivables |

**Every route declares its module** (`@InModule('sales')`) **or Core** (`@Core()`); `ModuleGuard` enforces it for every signed-in request. Every worker job is in `apps/worker/src/job-modules.ts`, every assistant tool in `ALEX_TOOL_MODULE`, every chat command in `TOOL_MODULE`. `apps/api/test/routes.unit.test.ts`, `apps/api/test/tools-modules.unit.test.ts` and `apps/worker/test/job-modules.unit.test.ts` fail the build if one is missing; the checkers are proved against a fixture that declares nothing.

**A module's state** (`moduleStatus`): *trial* and *active* work; *grace* (after the end date, for the grace period, default seven days as for trials) can be read but nothing is changed or sent: a write answers 403 `module_read_only`; *off* answers 403 `module_not_licensed`, which the web turns into the plain "not part of your plan" page (Owners are told to contact their account manager; others to ask their administrator). A module's scheduled jobs run only for companies where it is trial or active. Nothing is ever deleted when a module is off.

**The assistant** is told about, and runs, only the tools of the licensed modules; a request that needs another gets one line: "That's part of the <Module> module, which isn't active for your company." Chat commands do the same.

**Data is never licensed.** A licence decides which screens, actions, tools and scheduled jobs a company gets; the job record is shared (A2).
