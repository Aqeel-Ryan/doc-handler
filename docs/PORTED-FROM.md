# Ported from the old system

Source: the old MARSA repo (`~/Documents/NewGenOS`), committed tip of branch `security-fixes-2026-12`,
**commit `6c55d4ab953a295a4aef36248580d3f83ea1efe3`** (2026-12-03). Read with `git archive`/`git show`; never the working tree;
never modified; never imported at run time (lint and `tools/dev/check-boundaries.mjs` refuse any `@marsa/*` or `NewGenOS` import).

## Round 1

| Spot file(s) | From (old path) | Change |
|---|---|---|
| packages/db/src/migrate.ts, env.ts, runtime-role.ts, rate-limit.ts | packages/db/src/ | role names spot_*, advisory-lock text |
| packages/db/src/index.ts | packages/db/src/index.ts | shipment-viewer scope removed |
| packages/db/migrations/0001_spot.sql | 0001_core, 0006_auth, 0009/0010/0014/0025 (mailbox), 0052, 0094 (audit chain), 0141, 0144-0146 | consolidated and rewritten for Spot's model (no shipments, departments, modules) |
| packages/db/src/unlocode*.ts, tools/scripts/import-unlocode.ts | packages/db/src/unlocode-*.ts, tools/scripts/import-unlocode.ts | into `ref_unlocode` with functions and IATA |
| packages/kernel/src/keyring.ts (+test), net-guard.ts (+tests), llm-mode.ts (+test) | packages/kernel/src/ | as is |
| packages/kernel/src/audit.ts | packages/kernel/src/audit.ts | Spot tables |
| packages/kernel/src/ports/** | packages/kernel/src/{port-index,port-resolver,port-codes,ports}.ts | never guesses; loose "Port of X" match off; company alias table |
| packages/access/src/{auth,mfa,totp,lockout,signin-throttle}.ts | packages/access/src/ | two roles; no departments, modules, scopes, registration, operator, service accounts |
| packages/access/src/permissions.ts, team.ts, company.ts | packages/access/src/{permissions,team}.ts | rewritten for Owner/coordinator; sanctions reviewer is a permission |
| packages/mail/src/{secret,google,microsoft,imap,smtp,net-guard,autoconfig,parse,mime,html,html-sanitize,send-door}.ts | packages/mail/src/ | imports only; send-door is not wired |
| packages/mail/src/{mailboxes,mailbox-core,mailbox-oauth,imap-mailbox,replies,grant}.ts | packages/mail/src/{mailboxes,mailbox-core,...}.ts | Spot tables; common mailbox never sends; no sync/ingest yet |
| apps/web (shell, CSS, UI kit, i18n, CSP, proxy, lint rule) | apps/web/ | departments, modules, shipments, assistant, operator, tours removed; Arabic map rewritten (305 strings) |
| tools/dev/{keep-awake,vitest.keep-awake}.ts, vitest setup and global setup, backup script | tools/dev/ | per-run database spot_run*_test |
| apps/api/test/no-auto-send.unit.test.ts | apps/api/test/no-auto-send.unit.test.ts | source scan adapted to Spot |

Ported tests travel with their code; the new tests are listed in the round report.

## Round 2 (intake)

Same source: old repo commit `6c55d4ab953a295a4aef36248580d3f83ea1efe3`, read from a `git archive` export of that commit.

| Spot file(s) | From (old path) | Change |
|---|---|---|
| packages/intake/src/read/{text,forward,identifiers,ambiguity,triage}.ts and the enquiry rules (`enquiry-rules.ts`: pieces, per-unit weights, flags, Arabic route normaliser) | module-workflow/src/sales/{text,forward,identifiers,ambiguity,triage,enquiry}.ts, their tests | five modes on one lane; places through the Spot resolver; Arabic, French, German forward headers added; model values must appear in the mail |
| packages/intake/src/read/{allot,inside,plain-request,customer-match,duplicate,link,ground,route}.ts | none (new) | allot lines and recipients, the three shapes of inside mail, plain requests, customer matching, port-level duplicate guard, link keys, "every model value must appear in the mail" |
| packages/intake/src/service/inbound.ts | module-workflow/src/sales/inbox.ts (ideas only: `ledgerOf`, the failure-to-card path, `likelyDuplicate`) | rewritten: ledger row first, explicit outcomes, no mail text stored, link-first on hashed keys, inside/outside, assignment, duplicate guard |
| packages/intake/src/service/{rfq,assignment,drafts,unclaimed,sweep}.ts | none (new) | RFQ create/claim/pass on/reassign, first-match assignment, drafts addressed to the customer, once-only unclaimed alert in working hours, stale-ledger sweep |
| packages/kernel/src/working-time.ts | packages/kernel/src/working-time.ts | rewritten: working hours (not whole days), company calendar and holidays |
| packages/llm/** | packages/platform/src/llm/{claude-json,cassette*,usage*,routing,sampling}.ts and tests | batch, vertex, vision and escalation dropped; usage logged in the reader; replay is "no model" outside tests |
| packages/mail/src/sync/** | packages/mail/src/{sync,outlook-sync,imap-sync,live,find}.ts and the fake servers | no ingest, no document pipeline; ledger-driven; Microsoft raw headers exposed |
| apps/worker/src/{main,intake}.ts | apps/worker/src/sales.ts (mail hook, `senderCheck`) | BullMQ passes: poll, unclaimed alert, sweep |
| apps/api controllers (rfqs, customers, places, triage, assignment rules) | apps/api/src/modules/jobs/{sales,triage,tariff}.controller.ts (routes only) | rewritten for RFQs, lanes and two roles |
| apps/web screens (board, New RFQ, RFQ page, triage, customers, settings) | apps/web QuotesBoard, JobForm, TriageList, PortConfirm (structure) | written new against Round 1's shell |
