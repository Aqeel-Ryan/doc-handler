---
type: plan
status: current
summary: "Main's WhatsApp/Telegram chat code was deleted on 19 Nov 2026. What is left: migrations that cannot be edited, and shared files to check."
known-issues:
  - "Shared files (GenerateRequest in packages/kernel/src/ports.ts and packages/platform/src/llm/, packages/mail/src/replies.ts, the comment in apps/api/src/schemas.ts, .gitignore entries) not yet checked for chat-only code"
  - "fixtures/llm-cassettes entries used only by the deleted agent tests are still there"
aliases: ["Stale chat code", "Chat cleanup"]
tags: [marsa/plan, marsa/chat]
---
# Stale chat code: what is left

**Done (19 Nov 2026):** deleted `packages/agent`, `packages/channels`, `apps/api/src/modules/agent`, the worker's chat push and Telegram poll, `apps/web/app/(agent)`, the agent-chat and unfiled-files components, the tests and scripts that went with them (`seed:agent-demo`, `wa:link`, `tg:link`, `wa:tunnel`, `holds-report`), `fixtures/agent-cases` and `fixtures/agent-demo`, the chat docs, and the dependencies and boundary entries. The reading-check picture helper `packages/platform/src/ocr/crop.ts` stays (it is reusable for showing where a value was read); its test now carries its own small image helper. [[docs/archive/AGENT-PROTOTYPE]] is archived.

What outlook-connector keeps: `apps/api/src/modules/whatsapp/*`, `packages/access/src/whatsapp.ts`, `apps/web/components/features/account/Whatsapp.tsx`, migration `0048_whatsapp`, and the `WA_*` env vars.

**Telegram** is rebuilt in Phase 2 as an internal-only channel on a new `packages/channels` (alerts, daily digest, approve drafts with an explicit two-step confirm through the ApprovalGate). The old code is not revived.

## Left to do

- [x] **Migrations** (done 19 Nov 2026, row counts checked first: all zero) `0032_agent_cases`, `0033_person_channels`, `0034_chat_intake`, `0035_telegram_channel`, `0036_channel_cleared` (and rollbacks). Applied migrations are never edited ([[docs/reference/MIGRATIONS-RULE]]). Migration `0058_drop_agent_prototype` dropped `agent_case`, `agent_decision` and `company_setting.agent_prototype` (and `channel_message.decision_id`, which pointed at them). `person_channel`, `channel_registry`, `channel_link_token`, `channel_message` and `chat_intake` are the Channels layer's ([[docs/guides/channels]]). `whatsapp_link`, `whatsapp_link_code` and `whatsapp_seen` (0048) are no longer read; dropping them needs a yes.
- [ ] **Shared files** main edited for the chat (listed in `known-issues`): check each for chat-only code.
- [ ] **Cassettes** under `fixtures/llm-cassettes/` that only the deleted agent tests used (check each; the extraction tests share the folder).
