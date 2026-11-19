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
| Working on the agent / WhatsApp prototype | [[docs/plans/AGENT-PROTOTYPE\|AGENT-PROTOTYPE]] |
| Working on the chat (outlook-connector's WhatsApp is the one kept; main's chat code is unwired and waiting for deletion) | [[docs/plans/STALE-CHAT-CODE\|STALE-CHAT-CODE]] (what to delete), then the code in `apps/api/src/modules/whatsapp/` |
| Adding a migration | [[docs/reference/MIGRATIONS-RULE\|MIGRATIONS-RULE]] |
| Working on OCR | [[services/ocr/README\|OCR sidecars]], [[docs/plans/OCR-BAKEOFF\|OCR-BAKEOFF]] |
| Preparing for real customers | [[docs/reference/PRE-DEPLOY-CHECKLIST\|PRE-DEPLOY-CHECKLIST]] |
| Seeing what is done and what is next in the parity build | [[docs/PROGRESS\|PROGRESS]] |
| What MARSA still needs from outside (services, access, data) | [[docs/EXTERNAL_DEPENDENCIES\|EXTERNAL_DEPENDENCIES]] |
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

Outside `docs/`: [[services/ocr/README|OCR sidecars]], [[tools/customs-lookup/README|customs lookup]], the mail test module ([[tools/dev/mailtest/GUIDE|guide]], [[tools/dev/mailtest/REMOVE|remove]], [[tools/dev/mailtest/RESULTS|last results]]), and the test data: [[test-corpus/README-AND-ANSWER-KEY|Argus corpus]], [[test-corpus-synthetic/README|synthetic corpus]] and its [[test-corpus-synthetic/ANSWER-KEY|answer key]], [[fixtures/synthetic-v2/README|v2 fixtures]].

**Frontmatter.** `status` is `current`, `stale` (useful, but parts are out of date: listed in `known-issues`) or `archived`. `type` is `index`, `reference`, `decision-log`, `guide`, `plan` or `record`.

## Everything else

Records: [[docs/records/ARCHITECTURE-AUDIT|ARCHITECTURE-AUDIT]] (Phase 0 audit and Logentic-parity mapping, 19 Nov 2026), [[docs/records/JEV-EVALUATION|JEV-EVALUATION]] (classifier model test), [[docs/records/TRACKING-OPTIONS|TRACKING-OPTIONS]] (tracking vendors; owner still to choose).

Browser-check reports: [[docs/design/built/checks|checks]], [[docs/design/built/connect-checks|connect-checks]], [[docs/design/built/ui-clean-checks|ui-clean-checks]], [[docs/design/built/v2-checks|v2-checks]].

Archive: [[docs/archive/BUILD-PROGRESS|BUILD-PROGRESS]], [[docs/archive/NEXT-OCR-AND-UI|NEXT-OCR-AND-UI]], [[docs/archive/UI-AND-ACCESS-FINDINGS|UI-AND-ACCESS-FINDINGS]], [[docs/archive/UI-AND-ACCESS-PLAN|UI-AND-ACCESS-PLAN]], [[docs/archive/STATE-OF-DOCUMENTS|STATE-OF-DOCUMENTS]], [[docs/archive/DEV-DB-RESET|DEV-DB-RESET]], [[docs/archive/AGENT-CHAT-RECORD-2026-11-10|AGENT-CHAT-RECORD]].
