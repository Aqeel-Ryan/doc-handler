---
type: plan
status: current
summary: "Main's WhatsApp and Telegram chat code that the outlook-connector merge left unwired: what to delete, what cannot be deleted, and the tests that fail until it is gone."
known-issues:
  - "4 unit tests fail on the merge commit because they check main's chat code (listed below); they go when the code goes."
aliases: ["Stale chat code", "Chat cleanup"]
tags: [marsa/plan, marsa/chat]
---
# Stale chat code after merging main into outlook-connector

**Decision (2026-11-18):** when `main` was merged into `outlook-connector`, outlook-connector's WhatsApp implementation won every conflict, and `main`'s WhatsApp and Telegram chat code was dropped from the wiring (controllers, worker loops, env vars, Account page). The files below came across in the merge but nothing registers or starts them any more. Delete them, tick the box, and keep this note up to date so it never turns into permanent tech debt. When the list is empty, archive this note.

Why this branch won: [[docs/reference/DECISIONS|D-50]]. The branch's own bot is documented in [[docs/reference/WHATSAPP-CHAT]] (keep that note). When the files below are deleted, move the six older chat notes in `docs/` and `docs/evals/` to `docs/archive/` with `status: archived`.

What outlook-connector keeps: `apps/api/src/modules/whatsapp/*` (controller, bot, client, commands, handle), `packages/access/src/whatsapp.ts`, `apps/web/components/features/account/Whatsapp.tsx`, migration `0048_whatsapp`, and the `WA_*` env vars.

## Unwired, safe to delete

- [ ] `apps/api/src/modules/agent/agent.controller.ts`: not in `CONTROLLERS`; serves `/sim/whatsapp/*` and the decision cards
- [ ] `apps/worker/src/chat-push.ts`, `apps/worker/src/telegram-poll.ts`, `apps/worker/test/telegram-poll.unit.test.ts`: no longer started by `apps/worker/src/main.ts`
- [ ] `packages/agent/`, `packages/channels/` and the `@marsa/channels` dependency in `apps/api/package.json` (also the entries in `tools/dev/check-boundaries.mjs`, `tsconfig` paths and `apps/api/test/wa-no-auto-send.unit.test.ts`)
- [ ] `apps/web/app/(agent)/` (layout, `agent.css`, `sim/whatsapp`, `decisions/confirm`, `decisions/not-an-error`) and `apps/web/components/features/agent-chat/`
- [ ] `apps/web/app/(app)/mail/unfiled/page.tsx`, `components/features/account/UnfiledFiles.tsx`, `unfiled-view.ts`: main's "files forwarded to the chat" screen; it calls `/whatsapp/unfiled`, which outlook-connector's controller does not serve
- [ ] Tests: `apps/api/test/wa-no-auto-send.unit.test.ts`, `wa-replies.db.test.ts`, `wa-unfiled.db.test.ts`; `apps/web/test/decision-pages`, `sim-view`, `tg-link-args`, `unfiled`, `link-number` unit tests
- [ ] Scripts in `package.json` and `tools/scripts/`: `seed:agent-demo`, `wa:link`, `tg:link`, `wa:tunnel`
- [ ] Fixtures: `fixtures/agent-cases/`, `fixtures/agent-demo/`, and the `fixtures/llm-cassettes/` entries only the agent tests use (check each before deleting; the extraction tests share the folder)
- [ ] Docs: move `docs/WHATSAPP-PLAN.md`, `WHATSAPP-SETUP.md`, `WHATSAPP-USE-CASES.md`, `TELEGRAM-PLAN.md`, `TELEGRAM-SETUP.md` and `docs/evals/WHATSAPP-EVAL.md` to `docs/archive/` with `status: archived` (they are frontmattered and marked `stale` today; the unwired code and migrations 0032 to 0035 cite their current paths, so move them in the same change as the code, and fix the code comments, not the migrations); the chat row and the "agentic chat from `main`" paragraph in [[docs/README]]; D-46, D-48 and D-49 in [[docs/reference/DECISIONS]] already say they are history (D-50), never delete a decision; `docs/plans/AGENT-PROTOTYPE.md` is marked `stale`

## Cannot simply be deleted

- **Migrations** `0032_agent_cases`, `0033_person_channels`, `0034_chat_intake`, `0035_telegram_channel`, `0036_channel_cleared` (and their rollbacks). Applied migrations are never edited ([[docs/reference/MIGRATIONS-RULE]]). They share numbers 0032 to 0036 with outlook-connector's own migrations; the runner keys on the full file name, so it works, but on a database that already ran outlook-connector's migrations the agent ones are applied late. Either drop them before the first deploy of this branch (nothing has applied them if this branch's database is fresh) or leave them and add a new migration that drops the unused tables.
- **Shared files main edited for the chat** that are still in the tree: `GenerateRequest` in `packages/kernel/src/ports.ts` and the matching code in `packages/platform/src/llm/`, `packages/mail/src/replies.ts`, the `via: z.enum(['web'])` comment in `apps/api/src/schemas.ts`, and `.gitignore` entries. Check each for chat-only code once the packages above are gone.

## Tests that fail until this list is done

- `apps/api/test/wa-no-auto-send.unit.test.ts`: two checks (worker reaches the chat push loop and Telegram poll)
- `apps/web/test/tunnel.unit.test.ts`: expects the API route in `modules/whatsapp` with a `GET` and `POST` (outlook-connector's controller has a different shape)
- `apps/web/test/unfiled.unit.test.ts`: expects the Account page to link to the unfiled-files screen
