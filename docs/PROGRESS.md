---
type: plan
status: current
summary: "Running log of the Logentic-parity build: done, in progress, blocked, decisions needed."
aliases: ["Progress"]
tags: [marsa/plan]
---
# Progress

Phase plan and audit: [[docs/records/ARCHITECTURE-AUDIT]]. Updated at the end of each step.

## Decisions recorded (19 Nov 2026)

- Root repo is NewGenOS. Mail text: always keep extracted fields + source snippets; full body only for shipment mail that becomes an item; never non-shipment mail. Documentation merges into Operations. Sales coordinator is a separate role (margins hidden unless a tenant setting allows). Rules-first sorting with AI in shadow mode and an agreement report. Shared mailboxes on for pilots (document the Exchange Online application access policy). Auth: TOTP MFA + email verification in Phase 1, remove dev shortcuts; Entra SSO later. Old Telegram code deleted, rebuilt internal-only in Phase 2 on `packages/channels` through ApprovalGate. Tracking: Manual + email-status parsing + AISstream; vendor deferred. Stop for a pilot review after Phase 3.

## Phase 1 order

1. ApprovalGate — **done** (code + tests; db test not run, see blocked)
2. 8-module entitlements enforced on every route and job, with 403 tests
3. Roles (merge Documentation into Operations; Sales coordinator; declarant, auditor)
4. Task view
5. MFA + email verification; remove dev shortcuts
6. Golden/eval gate in CI (find out what D-33 blocked)
7. Tariff DB, corpora, PDFs to a private GCS bucket in me-central1 + fetch script
8. Delete dead chat code (STALE-CHAT-CODE)

## Blocked / needs attention

- This machine has no Docker or Postgres running and `pnpm install` is incomplete (`@google-cloud/storage`, `@marsa/agent` links missing), so **db tests and a full typecheck have not been run here**. Unit tests and typechecks of the packages I touched pass.

## Notes

- ApprovalGate covers the three mail adapters (compile-time grant argument + runtime check + structural test). Chat sends to a signed-in member of staff's own linked chat (alerts, replies) stay outside the gate for now; any send to a customer, TMS or customs system must take a grant. Telegram and customer WhatsApp are rebuilt behind the gate in Phase 2.
