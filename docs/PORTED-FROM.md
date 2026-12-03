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
