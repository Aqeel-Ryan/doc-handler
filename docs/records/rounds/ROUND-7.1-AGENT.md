# Round 7.1 (agent report): operator console and access period (decisions 73, 74)

Checked against DECISIONS.md (73, 74; sign-in, two-step, sessions, tenants, row-level security, audit, 47 for the dictionary). No conflict found. No commit was made (the main session commits). No live model call, no push, no `pnpm install`.

## Built (files)
- Report first: `docs/records/rounds/ROUND-7.1-EXISTING.md`.
- Data: `packages/db/migrations/0076_operator_console.sql` (operator tables with no company column and no RLS; `company_access`, `company_access_reminder` with RLS; role `spot_operator`; three SECURITY DEFINER functions `operator_health`, `operator_register_company`, `operator_change_access`; append-only `operator_action`). Dictionary entries in `packages/db/dictionary/*.json` (all class `never`). `packages/db/bootstrap/roles.sql`, `tools/dev/vitest.global-setup.ts` (creates the cluster role), `tools/dev/testkit.ts` (`operatorDb`), `.env.example`.
- Pure state function: `packages/access/src/access-period.ts` (active, not_started, read_only, suspended, closed; reminder steps; sentences). Reminders: `access-reminders.ts`. Sign-in refuses closed (after the right password); `sessionUser` carries `access`, closed = no live session (`auth.ts`).
- Operator: `packages/access/src/operator/{db,account,fixed,index}.ts` (two-step required, sessions, fixed count functions, add company via existing `createCompany`).
- API: `apps/api/src/modules/operator/{operator.controller,operator.guard}.ts` (own cookie `spot_operator`, own CSRF), `common/access.guard.ts` (read-only guard on every change), `/me` returns `access`, `deps.operatorDb`, `main.ts`, `app.module.ts` (operator routes exist only with the operator connection), WhatsApp press runner refuses when not active.
- Worker: `readableMailboxes` and `chaseAll` skip companies that are not active; hourly `access-reminders` job.
- Web: `/operator/sign-in`, `/operator` (list with actions), `/operator/companies/new`, `/operator/history`; `middleware.ts` gate, `lib/client.ts` (operator CSRF), `lib/api.ts` (`operatorApi`), banner in the company layout, alert kind, CSS block, Arabic and server strings.
- Scripts: `tools/scripts/operator-create.ts` (`pnpm operator:create`, password hidden or env, `--reset`), `tools/scripts/admin-invite.ts` (`pnpm admin:invite`).
- Docs: END-CHECKLIST item 8.0, HAND-CHECKS "Round 7.1", DECISIONS-TESTS rows 73 and 74, 15 W12 rows in REVIEW-LATER.

## Left
- `pnpm dictionary` (regenerate DATA-DICTIONARY.md/csv) after the migration is applied to the dev database; I did not migrate the owner's dev database (port 5442 `spot`), only gave it the `spot_operator` role by hand.
- Live inbox view after the end date, WhatsApp customer-line saving, and alert-only worker passes are not stopped (REVIEW-LATER, hand-check E).
- No browser spec (e2e) written; no Arabic screenshot check; Arabic text is AI-written, unreviewed.
- Round 7.2 delivers the Admin link by email; until then `pnpm admin:invite`.

## Decisions taken without the owner
See the 15 rows dated 2026-12-13, round 7.1, in `docs/records/REVIEW-LATER.md` (separate database role, role created by the administrator, Admin link never shown to the operator, `not_started` state, end date = first day without access in UTC, no period row = always active, read-only allowlist, what stops, reminder rule, no recovery codes, and others).

## Tests run (output in the scratchpad, failures read)
- `packages/access/test/access-period.unit.test.ts`: 18 passed.
- `packages/db/test/operator.db.test.ts`: 11 passed (grants, function shapes, append-only log). Dictionary and RLS db tests: passed. Migration unit tests (locked, tenant data): passed.
- `packages/access/test/operator.db.test.ts`: 16 passed. All other `packages/access/test` files, `api.db`, `dataset-api.db`, `staff-mfa.db`, `roles.db`: 119 passed.
- `apps/api/test/operator-api.db.test.ts` (access walk of the operator's routes only, flow, states): 22 passed. `operator-structure.unit.test.ts`: 12 passed.
- Regression: `access-walk.db`, `access-walk-5.4.db`, `limits.db`, worker db tests, `no-auto-send` (job list updated), design, alert-text, arabic-check: passed.
- Web: `operator-gate.unit.test.ts` 6 passed; csrf, session-cookie-gate, proxy passed; `tsc` clean for access, api, worker, web, scripts; eslint clean on new files; boundaries ok.
- Smoke on a throwaway database and separate ports (4150, 3150), now removed: operator created by script, sign-in with set-up, add company, list, end, history, company page refused with operator cookie; screenshots of sign-in and list looked right.

## Failures not caused by this round (found, not fixed)
- `apps/web/test/page-gates.unit.test.ts`: `(app)/rfqs/page.tsx` no longer carries `homeFor` (that file is unchanged by me; it is the 12 Dec work).
- `apps/web/test/i18n-parity.unit.test.ts` "no entry unused": "Ask about an RFQ, or how to do something" and "Success" (not mine; probably round 7.3 or the owner's work in progress).
- `ar-strings.ts`, `descriptions.json`, `export-classes.json`, REVIEW-LATER and HAND-CHECKS were also edited by the parallel 7.3 agent; I edited them by read-modify-write, so check the diff before committing.

## Conflicts with DECISIONS.md
None. One point for the owner: the list shows the Admin's email address to the operator (hand-check E).

## Owner ruling of 13 Dec (company two-step no longer required)
Checked: nothing built in round 7.1 assumes company users have two-step sign-in. I did not touch `packages/access/src/mfa.ts`, the company `mfa_required` default, the settings controller or any company MFA enforcement (the modified `settings.controller.ts` in the tree is not mine). The operator keeps two-step REQUIRED (`operator/account.ts`: the password alone never makes a session). My tests sign company people in the ordinary way and do not depend on company two-step. The only text of mine that mentions company two-step is the existing-state report `ROUND-7.1-EXISTING.md`, which describes the code as it was on 12 Dec and is now historical.

## W3 review fixes (13 Dec)
Blocking:
1. **No mailbox read from the provider once access has ended, is suspended or has not started.** One check, `assertMailReadable` (`packages/mail/src/access.ts`), now sits inside the real `withMailPort` and `fetchOriginal`, and in the API in `common/mail-access.ts` (`mailGate`), which turns it into 403 `access_read_only` with the plain sentence: the inbox controller's `viaPort` (folders, messages, message, thread, attachments, panel) and its two fetch-again routes, `rfqs/attachment-view.ts`, and Aqeel's `fetchOriginal`. The access-period functions moved to `packages/kernel/src/access-period.ts` (so the mail package can use them); `@spot/access` re-exports them. Stored RFQ data, RFQ pages, the export and the records are not mailbox reads and still work (tested).
2. **Mail provider sign-in by GET** (`/mailboxes/{google|microsoft}/{start|callback}`) is refused with `access_read_only` when the company is not active (`access.guard.ts`, `CHANGES_BY_GET`).
Non-blocking: (1) `inviteInfo` (used by `acceptInvite`) refuses an invitation of a company that is ended, suspended or closed, with the plain sentence. (4) `operatorAddCompany`: the two steps use two database roles and cannot share a transaction, so if the second fails the company's Admin invitation is revoked and `company.registration_failed` is audited (the company is left unusable, not listed); the operator is told to add it again. (8) Extend needs a new end after today. (5) Worker: unused imports dropped; `activeTenants` (kernel) now drives unclaimed, unhandled-mail and approval reminders, sweep, after-sales, LCL digest, the WhatsApp customer pass and the staff-line updates, so they skip a company that is not active; purges and the access reminders still walk everyone. (6)(7) The data-dictionary comments say the end date is a UTC calendar day and that model spend sums USD rows only; REVIEW-LATER has a row for the UTC-day choice. (9) Header comment of `operator.controller.ts` names the right test file. END-CHECKLIST 8.0: first operator sign-in at once after `operator:create`, own host name and separate browser profile. Also: `access.reminder` classified in `audit-area.ts` (a test needed it); the two new server sentences have Arabic.
Tests run: `apps/api/test/access-mail.db.test.ts` (new, 7 passed: inbox folders and messages 200 active, 403 ended, suspended and not started with no provider call; attachment and fetch refused; RFQ data still readable; OAuth start and callback refused), `packages/access/test/operator.db.test.ts` (20 passed, includes the invite, extend, failed-registration and `activeTenants` cases), operator API and structure tests, access, db, kernel, worker, aqeel, fake-inbox, limits: passed. Not mine and failing: `access-walk-5.4` section 5 (two-step required for Owner and Admin: the main session is changing that), `page-gates` (rfqs page), the i18n "unused" entries, and a type error in `packages/intake/test/enquiry.unit.test.ts` (round 7.3).
