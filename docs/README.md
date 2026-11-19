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
| Working on jobs, departments, the Sales flow, mail that needs a person, margin | [[docs/reference/DEPARTMENTS-AND-SALES\|DEPARTMENTS-AND-SALES]] |
| Working on the WhatsApp chat (linking a number, what it answers, Meta setup) | [[docs/reference/WHATSAPP-CHAT\|WHATSAPP-CHAT]] |
| The older, bigger agentic chat from `main` (cards, files from the chat, Telegram). Unwired on this branch, waiting for deletion | [[docs/plans/STALE-CHAT-CODE\|STALE-CHAT-CODE]] (what to delete), then [[docs/plans/AGENT-PROTOTYPE\|AGENT-PROTOTYPE]] and the notes under Everything else |
| Adding a migration | [[docs/reference/MIGRATIONS-RULE\|MIGRATIONS-RULE]] |
| Working on OCR | [[services/ocr/README\|OCR sidecars]], [[docs/plans/OCR-BAKEOFF\|OCR-BAKEOFF]] |
| Deploying to Google Cloud (Cloud Run, Cloud SQL, GCS) | [[docs/guides/DEPLOY-GCP\|DEPLOY-GCP]] |
| Preparing for real customers | [[docs/reference/PRE-DEPLOY-CHECKLIST\|PRE-DEPLOY-CHECKLIST]] |
| Leaving, closing a company, the platform operator, the purge | [[docs/reference/COMPANY-LIFECYCLE\|COMPANY-LIFECYCLE]] |
| Getting the whole picture of the product to brainstorm | [[docs/records/MARSA-BUILD-OVERVIEW\|MARSA-BUILD-OVERVIEW]] (a dated snapshot) |
| Answering the owner's open questions | [[docs/plans/WHAT-I-NEED-FROM-YOU\|WHAT-I-NEED-FROM-YOU]] |

## How the docs are organised

| Folder | Holds | Trust it? |
|---|---|---|
| `docs/reference/` | Living rules and facts, kept up to date | Yes. Check `known-issues` in the frontmatter |
| `docs/guides/` | How-to steps | Yes |
| `docs/plans/` | Briefs and plans for work not finished | As intent, not as a description of the code |
| `docs/evals/` | Eval reports for features that were built and tested (today only the unwired WhatsApp chat) | True on their run date |
| `docs/records/` | Dated snapshots that still answer a question (evaluations, vendor research) | True on their date |
| `docs/archive/` | Finished plans, old logs, superseded notes | History only. Don't act on it |
| `docs/design/` | UI mocks, screenshots, and browser-check reports written by `tools/dev/*-check.ts` | Reports are true on their run date |

Outside `docs/`: [[services/ocr/README|OCR sidecars]], [[tools/customs-lookup/README|customs lookup]], the mail test module ([[tools/dev/mailtest/GUIDE|guide]], [[tools/dev/mailtest/REMOVE|remove]], [[tools/dev/mailtest/RESULTS|last results]]), and the test data: [[test-corpus/README-AND-ANSWER-KEY|Argus corpus]], [[test-corpus-synthetic/README|synthetic corpus]] and its [[test-corpus-synthetic/ANSWER-KEY|answer key]], [[fixtures/synthetic-v2/README|v2 fixtures]].

**Frontmatter.** Keys in this order: `type`, `status`, `summary` (one line), optional `known-issues`, `aliases`, `tags` (`marsa/...`). `status` is `current`, `stale` (useful, but parts are out of date: listed in `known-issues`) or `archived`. `type` is `index`, `reference`, `decision-log`, `guide`, `plan` or `record`.

## Everything else

Records: [[docs/records/JEV-EVALUATION|JEV-EVALUATION]] (classifier model test), [[docs/records/TRACKING-OPTIONS|TRACKING-OPTIONS]] (tracking vendors; owner still to choose).

The agentic chat built on `main` (describes code that is not wired here; see [[docs/plans/STALE-CHAT-CODE]]): [[docs/WHATSAPP-USE-CASES|WHATSAPP-USE-CASES]] (the spec), [[docs/WHATSAPP-PLAN|WHATSAPP-PLAN]], [[docs/WHATSAPP-SETUP|WHATSAPP-SETUP]], [[docs/evals/WHATSAPP-EVAL|WHATSAPP-EVAL]] (its eval report), [[docs/TELEGRAM-PLAN|TELEGRAM-PLAN]] and [[docs/TELEGRAM-SETUP|TELEGRAM-SETUP]]. They stay at the top of `docs/` because applied migrations and the unwired code cite those paths, and applied migrations are never edited ([[docs/reference/MIGRATIONS-RULE]]). When the chat code is deleted, move them to `docs/archive/`.

Browser-check reports: [[docs/design/built/checks|checks]], [[docs/design/built/connect-checks|connect-checks]], [[docs/design/built/ui-clean-checks|ui-clean-checks]], [[docs/design/built/v2-checks|v2-checks]].

Archive: [[docs/archive/BUILD-PROGRESS|BUILD-PROGRESS]], [[docs/archive/NEXT-OCR-AND-UI|NEXT-OCR-AND-UI]], [[docs/archive/UI-AND-ACCESS-FINDINGS|UI-AND-ACCESS-FINDINGS]], [[docs/archive/UI-AND-ACCESS-PLAN|UI-AND-ACCESS-PLAN]], [[docs/archive/STATE-OF-DOCUMENTS|STATE-OF-DOCUMENTS]], [[docs/archive/DEV-DB-RESET|DEV-DB-RESET]], [[docs/archive/AGENT-CHAT-RECORD-2026-11-10|AGENT-CHAT-RECORD]].
