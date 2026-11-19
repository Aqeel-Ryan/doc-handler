---
type: plan
status: current
summary: "What is left after deleting main's unwired WhatsApp/Telegram chat code (19 Nov 2026): the five agent migrations and a few shared files to check for chat-only code."
known-issues:
  - "Migrations 0032_agent_cases, 0033_person_channels, 0034_chat_intake, 0035_telegram_channel and 0036_channel_cleared still exist; nothing uses their tables"
aliases: ["Stale chat code", "Chat cleanup"]
tags: [marsa/plan, marsa/chat]
---
# Stale chat code after merging main into outlook-connector

**Decision (2026-11-18):** when `main` was merged into `outlook-connector`, outlook-connector's WhatsApp bot won every conflict ([[docs/reference/DECISIONS|D-50]]). **Done (2026-11-19):** the unwired code was deleted: `packages/agent`, `packages/channels`, the API `agent` module, the worker chat loops, the `(agent)` web routes and the unfiled-files screen, their tests, scripts (`wa:link`, `tg:link`, `wa:tunnel`, `seed:agent-demo`, `holds-report`) and fixtures. The old chat notes moved to `docs/archive/`. It is in git history before that commit.

Kept on purpose: `fixtures/agent-cases/whatsapp/{files,pdf,make-pdfs}.ts`, which the kept `crop` and `wa-corrected-pdfs` tests import, and `storedCrops` in `packages/platform`.

## Still to do

- [ ] **Migrations 0032 to 0036** (agent ones; tables `agent_case`, `agent_decision`, `person_channel`, `channel_*`, `chat_intake`). Applied migrations are never edited ([[docs/reference/MIGRATIONS-RULE]]). They share numbers with outlook-connector's own migrations; the runner keys on the full file name, so it works. Either delete them, their rollbacks and `packages/db/test/{wa-migration-0034,tg-migration-0035}.db.test.ts` before the first deploy of this branch (only if no database has applied them), or keep them and add a migration that drops the unused tables.
- [ ] **Shared files main edited for the chat**: check `GenerateRequest` in `packages/kernel/src/ports.ts` and the matching code in `packages/platform/src/llm/`, `packages/mail/src/replies.ts`, the `via: z.enum(['web'])` comment in `apps/api/src/schemas.ts`, and `.gitignore` entries for chat-only code.
- [ ] **LLM cassettes** in `fixtures/llm-cassettes/`: delete any used only by the removed agent tests (the extraction tests share the folder).

When the list is empty, set `status: archived` and move this note to `docs/archive/`.
