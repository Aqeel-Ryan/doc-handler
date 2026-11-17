---
aliases: [MOC, Docs index]
tags: [marsa/moc]
---
# Docs

Map of every note in the repo. Open the repo folder as an Obsidian vault; links are vault-root paths. Project overview: [[README]].

## Product & decisions

| Note | What it is |
|---|---|
| [[docs/SPEC\|SPEC]] | Product and build spec (Phase 1) |
| [[docs/DECISIONS\|DECISIONS]] | Decision log (D-01 …): every deviation from the spec and judgment call |
| [[docs/STATE-OF-DOCUMENTS\|STATE-OF-DOCUMENTS]] | How documents, values, problems, requirements, chases and vessel data are modelled |
| [[docs/DOCUMENT-FIELDS\|DOCUMENT-FIELDS]] | Field catalogue per document type (generated: `pnpm docs:fields`) |
| [[docs/WORDING\|WORDING]] | Wording and field-label rules for the UI |
| [[docs/TRACKING-OPTIONS\|TRACKING-OPTIONS]] | Vessel tracking providers: what to connect |
| [[docs/JEV-EVALUATION\|JEV-EVALUATION]] | TypeSafe System One (Jev) evaluation |

## Agent prototype

| Note | What it is |
|---|---|
| [[docs/AGENT-PROTOTYPE\|AGENT-PROTOTYPE]] | Build brief for the agentic prototype: case agent, decision cards, WhatsApp |
| [[docs/AGENT-CHAT-RECORD-2026-11-10\|AGENT-CHAT-RECORD]] | 10 Nov 2026 chat record: positioning, and why WhatsApp is the front door |
| [[docs/WHATSAPP-USE-CASES\|WHATSAPP-USE-CASES]] | **WhatsApp status: dead end for now** (code done, no webhook approval; Telegram is the working channel). What the WhatsApp chat does and doesn't do: the 40-second rules, three must-haves, decisions |
| [[docs/WHATSAPP-PLAN\|WHATSAPP-PLAN]] | Implementation plan for the WhatsApp must-haves, built by a team of Orca workers with an eval agent |
| [[docs/TELEGRAM-PLAN\|TELEGRAM-PLAN]] | Implementation plan for Telegram as a second chat channel, built by one agent in order (the WhatsApp phone test is blocked by Meta's business verification) |

## Running & setup

| Note | What it is |
|---|---|
| [[docs/running-locally\|running-locally]] | Run and use MARSA on your machine: setup, passwords, first walkthrough |
| [[docs/SETUP\|SETUP]] | Mac-from-scratch install |
| [[docs/GOOGLE-SETUP\|GOOGLE-SETUP]] | Connecting Google mailboxes |
| [[docs/ZOHO-AND-IMAP-SETUP\|ZOHO-AND-IMAP-SETUP]] | Connecting a Zoho or other IMAP mailbox |
| [[docs/WHATSAPP-SETUP\|WHATSAPP-SETUP]] | **Blocked: no webhook approval.** Connecting the owner's phone to WhatsApp's Cloud API test number: Meta setup, the tunnel, linking the number |
| [[docs/TELEGRAM-SETUP\|TELEGRAM-SETUP]] | Connecting the owner's phone to a Telegram bot: BotFather, `.env.local`, reaching the web pages, linking the account |

## Extraction & OCR

| Note | What it is |
|---|---|
| [[docs/EXTRACTION-V2-EVAL-PLAN\|EXTRACTION-V2-EVAL-PLAN]] | How to evaluate extraction v2 on real documents, and when to switch it on |
| [[docs/OCR-BAKEOFF\|OCR-BAKEOFF]] | OCR engine comparison and choice |
| [[services/ocr/README\|OCR sidecars]] | The self-hosted OCR services |

## Ops & deploy

| Note | What it is |
|---|---|
| [[docs/PRE-DEPLOY-CHECKLIST\|PRE-DEPLOY-CHECKLIST]] | Before anyone real uses MARSA |
| [[docs/MIGRATIONS-RULE\|MIGRATIONS-RULE]] | Applied migrations are never edited, only added to |
| [[docs/DEV-DB-RESET\|DEV-DB-RESET]] | Is the dev database in line with the migrations; safe reset steps |

## Tools, fixtures & test corpora

| Note | What it is |
|---|---|
| [[tools/customs-lookup/README\|Customs lookup]] | The GCC tariff database and how it is built |
| [[tools/dev/mailtest/GUIDE\|Mail test guide]] | Test the mail workflow by hand, with no internet mailbox |
| [[tools/dev/mailtest/RESULTS\|Mail test results]] | Last self-check run |
| [[tools/dev/mailtest/REMOVE\|Remove mail test]] | Removing the mail test module |
| [[fixtures/synthetic-v2/README\|Synthetic v2 fixtures]] | Synthetic documents for the extraction v2 tests |
| [[test-corpus-synthetic/README\|Synthetic test corpus]] | MARSA synthetic test corpus |
| [[test-corpus-synthetic/ANSWER-KEY\|Synthetic answer key]] | Planted discrepancies in the synthetic corpus |
| [[test-corpus/README-AND-ANSWER-KEY\|Argus corpus]] | Argus Middle East lifecycle, reconstructed from a real B/L |

## Design: built check reports

UI mocks, reference and built screenshots and the doc-flow diagram live in `docs/design/`.

| Note | What it is |
|---|---|
| [[docs/design/built/checks\|checks]] | Browser checks (`tooling/e2e.ts`) |
| [[docs/design/built/connect-checks\|connect-checks]] | Connect a mailbox: browser check |
| [[docs/design/built/ui-clean-checks\|ui-clean-checks]] | UI clean-up: browser checks |
| [[docs/design/built/v2-checks\|v2-checks]] | Documents, review job, checklist, tracking |

## Archive

Build progress notes and finished plans, kept for history (`status: archived`).

| Note | What it is |
|---|---|
| [[docs/archive/BUILD-PROGRESS\|BUILD-PROGRESS]] | Build progress: UI, login, roles, visibility, email, sending |
| [[docs/archive/NEXT-OCR-AND-UI\|NEXT-OCR-AND-UI]] | Scanned-document OCR, then the demo-shaped UI |
| [[docs/archive/UI-AND-ACCESS-FINDINGS\|UI-AND-ACCESS-FINDINGS]] | UI, login, roles and visibility: Phase 0 findings |
| [[docs/archive/UI-AND-ACCESS-PLAN\|UI-AND-ACCESS-PLAN]] | UI, login, roles and visibility: Phase 1 plan |
| [[docs/archive/WHAT-I-NEED-FROM-YOU\|WHAT-I-NEED-FROM-YOU]] | Open questions for the owner |
