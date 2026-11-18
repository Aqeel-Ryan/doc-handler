---
type: record
status: archived
summary: "Log of the Phase-1 build, 21-29 Oct 2026, slice by slice. Paths under tooling/ and scripts/ are now under tools/."
aliases: ["Build progress"]
---
# Build progress: UI, login, roles, visibility, email, sending

Unattended run started 21 Oct 2026 on branch `phase-1`. Updated after every slice so the work can resume after a context reset.
Inputs: the build brief (this run), [[docs/archive/UI-AND-ACCESS-FINDINGS]], [[docs/archive/UI-AND-ACCESS-PLAN]]. Where they conflict, the brief wins.

## Status

| Slice | State | Commit |
|---|---|---|
| S0 Baseline, test DB, test scripts | done | see `git log` |
| S1 Design foundations, sidebar, Today, Review | done | see `git log` |
| S2 Login | done | see `git log` |
| S3 Roles and permissions, Team page | done | see `git log` |
| S4 Participants and scope | done | see `git log` |
| S5 Duplicate upload, purge retention | done | see `git log` |
| S6a Manual .eml/.msg | done | see `git log` |
| S6b Google connect (read-only) | done | see `git log` |
| S6c Sending (Sandbox) and reply detection | done | see `git log` |
| S7 Role-aware Today, guided flow, cleanup | done | see `git log` |

## How to run (zsh)

```
export PATH=~/.local/node/bin:$PATH
pnpm dev:infra                 # postgres, redis, minio
pnpm db:migrate && pnpm db:seed
pnpm dev:api & pnpm dev:worker & pnpm dev:web   # http://localhost:3000
pnpm test                      # lint, typecheck, unit, db (marsa_test database)
pnpm test:golden               # golden corpus; only when asked
```

## S0 (done)

- Baseline commit of the untracked tree. `.gitignore` now also excludes `*.sqlite`, `*.sqlite3`, `*.dump`, `*.sql.gz`, `backups/`, `*.tsbuildinfo`, `.local-credentials`. **Excluded from git:** `.env`, `node_modules/`, `.next/`, `.cache/`, `.DS_Store`, and `customs lookup/marsa_customs_lookup.sqlite` (24 MB tariff database the app reads at runtime: a fresh clone needs it copied in or rebuilt with `customs lookup/build/`).
- Test database `marsa_test` (owner `marsa_owner`). `tooling/vitest.setup.ts` points every test project at `*_test` and refuses to run otherwise. `pnpm test:db:create` creates it.
- Tests refuse live calls unless `MARSA_RECORD=1`: model and OCR modes forced to cassette, API keys and Google credentials blanked, `fetch` to any non-local host throws.
- `pnpm test` = lint + typecheck + unit + db (unit and db run one after the other: the existing `classify.unit.test.ts` first case times out at 5 s when both run at once under load; alone it passes). `pnpm test:golden` is separate.
- Dev servers now bind to `127.0.0.1` by default (`HOST=0.0.0.0` to expose them, e.g. to try the phone camera from a real phone). Before: API and web listened on all interfaces (`*:4000`, `*:3000`); Docker publishes Postgres, Redis and MinIO on all interfaces (`0.0.0.0`), unchanged, on the pre-deploy checklist.

### Baseline test results (before any change)
- lint: pass · typecheck: pass · unit: 220/220 · db: 33/33 (against `marsa_test`)
- golden: 5/5 fail, already failing (empty `fixtures/llm-cassettes/`); no network call was made.

### App database facts recorded at S0
- 72 tenants: the demo tenant `00000000-0000-4000-8000-000000000001` and 71 test tenants left by earlier test runs (Phase 0 counted 63; its own test run at 06:49 added 9). Not deleted.

## S1 (done)

- Tokens as CSS variables in `apps/web/app/globals.css`; older variable names map onto them so every existing screen took the new look without a second styling system. Figtree 400/500/600/700 self-hosted from `@fontsource/figtree` (the Google Fonts link is gone).
- Components in `apps/web/components/ui`: Button, ButtonLink, Card, StatusPill, Chip, IconDisc, SectionHeader, WaitingRow, SearchInput, EmptyState, Details, Icon. `components/Sidebar.tsx` replaces the dark rail and its open-files list.
- Routes moved into an `(app)` group so sign-in pages render without the sidebar. New: `/help`, `/shipments/new`. `/review` now lists shipments with a count each; `/review?shipment=<id>` is the old queue table for that shipment; `/review/<document>` is unchanged.
- API: `GET /home` (Today read model, `apps/api/src/home.ts`), `GET /home/counts` (sidebar badges), `GET /me`, `?q=` search on `GET /shipments` (reference, booking, B/L, party names, container numbers read from documents).
- Shipment page: anchors `#finding-<id>` / `#draft-<id>`, document state as icon + word pills, upload drop zone with **Choose files** and **Take a photo** (`capture="environment"`), inline "Read it anyway" instead of the browser dialog for long documents, rule id and certainty behind **Details**, plain timeline labels. Review workbench: a **Show details** switch reveals field paths, certainty numbers, failed checks by id, processing time and the review timer; keyboard shortcuts unchanged.
- Test: `apps/web/test/design.unit.test.ts` (every token value, focus ring, self-hosted font, no external URL, no physical left/right).
- Screenshots: `docs/design/built/today-1360.png`, `today-390.png`, `review-1360.png`, `review-390.png` (S1 state, before sign-in existed: the user chip reads "web, Service login").

### Differences from the reference screenshots, and why
1. **Pills** read "N need you", "N waiting on others", "N with no open problems" (brief), not "ready to clear": MARSA does not assess clearance.
2. **Third group** is "No open problems" with one summary card and a "Show them" list; each shipment without a required-document list says "Required documents not checked", one with no documents says "No documents yet".
3. **Problem cards**: the second button reads "Ask the <party> to fix it" using the problem's owner (shipper, consignee…) from our data, not "customer". There is no separate "A message is ready for your OK" card: each problem already carries its message, so it would duplicate the problem (Phase 0 §3).
4. **Chips** show the shipment reference and "Fix by <date>" / "Overdue since <date>" / "No deadline yet". The route chip ("Shanghai to Hamad Port") and "Arrives in N days" are left out: they are not reliably in our data (never invent).
5. **Waiting on others** uses the brief's wording ("You approved a message on <date>. The problem is still open." / "You sent a message on <date>. No reply yet."). When someone else approved it, it says "Someone on your team" (S2 adds names). The reference's "A reminder is drafted for tomorrow at 9:00" is left out: nothing schedules reminders.
6. **Documents to check** (open review items) are listed under Needs you (5 shown, then "N more… see all in Review"), worded in plain language.
7. A small **Details** disclosure under each problem keeps the ranking explanation (urgency × severity × cost) that used to sit under each card.
8. **Sidebar** adds **Review** with a count (brief) and drops "Customers and team" (brief). On phones it stacks above the content, nav in two columns.
9. **Footer** text as the brief: "MARSA never sends a message by itself. You always press Send."

## S2 (done)

- Migration `0006_auth.sql` (backup first: `backups/marsa-before-0006-*.dump`, git-ignored): `app_user` (tenant RLS; last-Owner trigger), `auth_credential`, `auth_session`, `auth_token` (invites), `service_account`, `company_setting` (Sandbox on by default). Rollback: `packages/db/rollback/0006_auth.down.sql`.
- New package `@marsa/access`: permission table and `can()`, Argon2id (`@node-rs/argon2` 2.2.1; m=19 MiB, t=2, p=1), sessions (32-byte tokens, SHA-256 stored, 12 h idle / 7 d absolute), lockout (5 failures → 15 min), invites (single use, hashed, 7 days), dev reset, service logins.
- API: `AuthGuard` replaces the static-token guard. Session cookie `marsa_session` (httpOnly, Secure, SameSite=Lax; `__Host-` in production) and CSRF cookie `marsa_csrf` sent back as `x-csrf-token` on every changing request; per-IP sign-in rate limit (20 / 10 min). `x-user` is ignored. Routes: `/auth/sign-in`, `/auth/sign-out`, `/auth/sign-out-everywhere`, `/auth/password`, `/auth/invite/:token` (GET/POST), `/auth/dev-reset`, `/auth/config`, `/me`.
- Web: proxy forwards the cookie and CSRF header (and refuses cross-site Origin), no token held by the web any more; middleware sends visitors with no session to `/sign-in`. Pages: Sign in, Forgot password (development banner), Invite (role in plain words), Account (change password, sign out everywhere).
- Seed: `pnpm db:seed` creates owner@ / sales.a@ / sales.b@marsa.local with random passwords in `.local-credentials` (git-ignored, mode 600; never printed). No shipment is assigned to them. Refuses in production.
- [[docs/reference/PRE-DEPLOY-CHECKLIST]] created.
- Tests: `apps/api/test/login.db.test.ts` (17): same answer for wrong password and unknown email; cookie flags; Argon2id parameters; lockout and its expiry; deactivated user; idle expiry; `x-user` ignored; CSRF missing/forged; sign out everywhere; change password; invite plain-words role, single use, reuse refused, expiry, hash-only storage; dev reset refused in production and startup refusal; dev reset audit; legacy service token permissions.

## S3 (done)

- `packages/access/src/permissions.ts`: the brief's table as `MATRIX`, `can(principal, permission, resource)`, deny by default; conditional grants (Sales manager: customer messages on their own shipments; add people on their own shipments; Manager: templates only). `amounts.view` defined, granted to all, not enforced.
- API: every route declares `@Need(...)`, `@AnyUser()` or `@Public()`; `PermissionGuard` refuses anything undeclared; conditional grants decided in the handler with `requireCan()`. Every refusal writes `permission.denied` to the audit log (method, path, resource).
- Mapping of existing actions: edit/archive/delete shipment → shipment.create; re-check, review, triage, draft-or-final, retry, close problems → finding.resolve; comment → finding.resolve or message.draft; approve message → message.approve_send; tolerances: view → settings.templates_rules, change → rules part (Owner); purge → records.purge.
- Team and roles page (`/team`, Owner only, in the user menu): invite (all six roles, plain-words description, one-time link to copy, never emailed), change role and shipment scope, deactivate/reactivate (ends their sessions), cancel open invites, service logins (create with chosen permissions, secret shown once, new secret, revoke), role table. All audited (`user.invited`, `user.role_changed`, `user.scope_changed`, `user.deactivated`, `service.*`).
- Settings page by role: Owner edits tolerances and purge; Manager sees tolerances read-only and a "Message templates" card (no editable templates exist); others see "Nothing to change here".
- Web hides every control the role cannot use (Upload, edit/archive, close-problem buttons, approve, retry, Check it).
- Tests: `packages/access/test/permissions.unit.test.ts` (the brief's table as text, every cell × every situation, 72+ cases), `apps/api/test/routes.unit.test.ts` (every route declares a permission), `apps/api/test/roles.db.test.ts` (10: Finance/Viewer refused and audited, Sales manager cannot close problems, Manager cannot change rules, Owner-only purge/team, /me list, invites, role/scope audit, deactivation ends sessions, last Owner, service login lifecycle and audit actor, service cannot get team permission).

## S4 (done)

- Migration `0007_participants.sql` (backup `backups/marsa-before-0007-*.dump`): `shipment_participant` (user, source email|mailbox|manual|creator, added_by, added_at, evidence, removed_by/at; one active row per person). `app_shipment_visible()` and RESTRICTIVE policies `shipment_visibility_{select,update,delete}` on shipment, document, deadline, finding, suppressed_candidate, document_version, review_task, extracted_field, verification_result, calibration_event, layered on `tenant_isolation`. Unset scope = tenant-wide (workers, scripts). Rollback `packages/db/rollback/0007_participants.down.sql`.
- `@marsa/db`: `viewer` AsyncLocalStorage; `withTenant` sets `app.user_id` / `app.shipment_scope` when a viewer is present and refuses an invalid scope or an "assigned" scope without a user. `withoutViewer()` for the API's own writes after it checked visibility.
- API: `ViewerInterceptor` runs every signed-in request as its viewer, so every read (lists, counts, search, Today, Review, files, provenance, home, audit, export) is filtered by Postgres. Every changing route first looks the target up as the viewer (invisible → 404), then runs the existing domain function tenant-wide (calibration and dedupe unchanged). Creating a shipment adds the creator as a participant. Create-clash message is now generic ("That reference is already in use."). Document files are sent `Cache-Control: no-store`.
- Sales manager message approval: allowed only when they are on the shipment and the problem's owner is the customer (consignee on import, shipper on export).
- New routes: `GET /shipments/:id/people`, `POST /shipments/:id/people`, `POST /shipments/:id/people/:userId/remove`, `POST /shipments/assign` (Owner bulk), `GET /team/people`, `GET /audit` (scoped for "assigned" viewers), `GET /export/shipments.csv` (scoped, formula-safe, audited), `?unassigned=1` on `/shipments` (only for "all" scope).
- Audit actor display: real names for users, `service: <name>`, and **unverified** for `system:restore` (42 entries, one tenant, 18–19 Oct) and every old header-based actor (`user:t` 263, `user:golden` 84, `user:corpus-runner` 57, `user:web` 43, `user:admin` 35, `user:api` 28, `user:test` 27 in the dev DB). Nothing edited or deleted.
- Web: "People on this shipment" panel (add by name/email, remove for Owner/Manager/Documentation, "Invite them first" for the Owner), All shipments: Unassigned filter, Owner "Assign to…" with tick boxes, Export (CSV) link; Audit log page (user menu, `audit.view`).
- Existing shipments migrated as unassigned (no backfill): visible to "all"-scope people only.
- Tests: `apps/api/test/scope.db.test.ts` (14): lists, search (reference and party name), unassigned filter, direct id and every sub-route 404, document file / review / provenance / problem 404, Review, Today and counts, create-clash message, audit log and export for assigned viewers, raw RLS counts per child table, refused invalid viewer, Owner sees unassigned, add colleague → sees earlier documents and it is logged, Sales manager cannot remove, "Invite them first", Owner bulk assign, Sales manager customer-only approval.

## S5 (done)

- Migration `0008_duplicates_and_retention.sql`: replaces `UNIQUE (tenant_id, content_sha256)` on `document_version` with `UNIQUE (document_id, content_sha256)` (+ index); adds `company_setting.purge_retention_days` (default 1825). No row changed. **Backup note:** this migration was applied to the dev DB a minute before its backup was taken (`backups/marsa-after-0008-*.dump`); the pre-0007 backup holds the same data, since 0008 changes no rows. Rollback `packages/db/rollback/0008_*.down.sql`.
- **Duplicate upload.** Manual upload of a file uploaded before is never blocked. Another shipment: attached there as a new document pointing at the same stored object (bytes stored once), audited `document.duplicate_upload`; the person sees "This file was already uploaded." with a link to the earliest copy *they can see*, or no reference at all. Same shipment: nothing new is created ("already uploaded to this shipment"). Email ingestion: identical bytes already on the shipment are skipped silently (`skipIfOnShipment`). **Cache reuse:** the existing extraction cache (keyed by content, type, schema) is reused without code change, so the model extraction is not repeated; page text/OCR and classification run again for the new document (they are not cached by the existing code, which was not changed).
- Purge now keeps a stored file, and its cached extraction, while another document still uses it; pending deletes skip keys that are in use again.
- **Purge retention.** Before: archived shipments became deletable `PURGE_RETENTION_DAYS` (env, default 365) days after archiving; anyone with the app could purge. After: a company setting, default **5 years (1825 days) from the archive date** (no "cleared" date exists in our data, so the archive date is the clock), changed only by the Owner (Settings → Delete old records), "365 days (the old setting)" offered explicitly, any shortening needs a tick and writes `settings.purge_retention_changed` with `shortened: true`. The env variable is no longer read.
- Tests: `packages/module-consistency/test/duplicates.db.test.ts` (5), `apps/api/test/duplicates.db.test.ts` (2: no reference to an invisible earlier upload; retention confirm/audit/Owner-only). The existing purge tests now set the company to 365 days in their setup (that rule is now an explicit Owner choice); their assertions are unchanged.

## S6a (done)

- Migration `0009_mail.sql` (backup `backups/marsa-before-0009-*.dump`): `mailbox`, `mail_message` (addresses, date, subject, Message-ID, thread, attachment list; never a body), `mail_link` (rule reply|reference|manual, matched reference; visibility policy via the shipment), `mail_unmatched` (only a SHA-256 of the Message-ID).
- New package `@marsa/mail`: `.eml` parsing (`postal-mime` 3.0.1), `.msg` parsing (`@kenjiuno/msgreader` 1.28.0), address normalisation (trim, lowercase, no display name; plus-tags and dots kept), Authentication-Results check, linking rules (reply chain → our references in subject, body, attachment names and text attachments → manual), attachment filter (no inline images, no images under 10 KB, only PDF/PNG/JPG/TIFF), attachments through the normal upload path tagged `source=email`, people from the mailbox owner and verified team addresses in From (if authentication did not fail)/To/Cc, idempotent; a person ever removed from a shipment is never re-added by automation.
- References match only as whole references: `MRS-12` does not match inside `MRS-12-B` (found by the tests).
- API: `POST /shipments/:id/mail` (drop an .eml/.msg; document.upload; invisible shipment 404), `GET /shipments/:id/mail`. Web: the drop zone accepts .eml/.msg and says what happened; the timeline shows "Email from x: subject".
- Fixtures: `fixtures/mail/*.eml` (generated by `fixtures/mail/make-fixtures.ts`; fake addresses only).
- Tests: `apps/api/test/mail-assignment.db.test.ts` (11): normalisation; authentication rule; internal match in From and Cc with different case; external addresses ignored and not stored as people; unverified address ignored; attachment filtering; body not stored; same mail twice; reply chain; manual removal not undone; failed From authentication; same address in another tenant; container number with spaces; unmatched keeps only a hash; manual drop and its 404.
- **Not tested against a real Outlook file:** no `.msg` fixture could be produced here (no Outlook / OLE writer available). The `.msg` path is built on the library's documented API and typechecks; listed in WHAT-I-NEED-FROM-YOU.

## S6b (done)

- Migration `0010_mailbox_registry.sql` (ids only, no RLS) so the worker can find mailboxes across companies.
- `packages/mail/src/google.ts`: OAuth on Google's page (read scopes `openid email gmail.readonly`; send scope requested only in the separate "Allow MARSA to send" step), state bound to the session by HMAC, tokens AES-256-GCM encrypted with `MAIL_TOKEN_KEY`, a single `request()` door that refuses every Gmail call except GET and `POST /messages/send` *before* any network call. Endpoints configurable (fake server in tests).
- `packages/mail/src/sync.ts`: connect (mailbox owner's email becomes verified when the mailbox shows the same address), **dry run** (reads the last 14 days, stores nothing about mail), Start (from now, or the last 14 days if chosen), sync with a Gmail history cursor (resumes after restarts; if the cursor is too old or the account behind the token changed, starts again from the window, idempotently), skips drafts/spam/trash/chats and anything before the window, stops *before* a mail whose attachments would pass the daily cap (default 100) and continues next day, back-off 1→60 min on errors, **Reconnect needed** on a revoked/expired grant, Unmatched list read live (only hashes stored), manual link from it.
- Worker: reads every 120 s (`MAIL_SYNC_SECONDS`) when Google is configured, otherwise logs "mail reading off".
- API (`apps/api/src/mailbox.ts`): `/mail/status`, `/mail/google/connect`, `/mail/google/callback`, `/mail/preview`, `/mail/start`, `/mailboxes` (Owner: all), `/mailboxes/:id/pause|send-pause|limits|disconnect` (own, or any for the Owner), `/mail/unmatched`, `/mail/unmatched/link`.
- Web: Account → Your email (Not set up yet / Connect Google / connected-not-reading / Reading / Paused / Reconnect needed; the "visible to everyone who can see that shipment" notice), Google callback page, dry-run page with "From now on (recommended)" / "Also the last 14 days" and Start, Unmatched mail page, Settings → Connected mailboxes for the Owner.
- [[docs/guides/GOOGLE-SETUP]], [[docs/plans/WHAT-I-NEED-FROM-YOU]].
- Found and fixed by the tests: a corrupt PDF attachment threw from the existing page counter and would have stopped a mailbox forever (now that attachment alone is recorded as unreadable); the daily cap reset on every run (date column compared as text).
- Tests: `apps/api/test/google.db.test.ts` (13) against `packages/mail/test/fake-google.ts`: Not set up yet; read-only consent, session-bound state, encrypted token, email verified; dry run stores nothing; window from Start; drafts skipped; resume from cursor; expired cursor without duplicates; daily cap and next day; back-off; pause (Owner can, others 404); Unmatched list and manual link; no write request ever reached the mailbox; modify/trash/delete/labels/drafts/filters/batchDelete refused before the network; Reconnect needed and reconnect. **Nothing was verified against real Google.**

## S6c (done)

- Migration `0011_outbound.sql`: `outbound_message` (who, mailbox, recipients, subject, body, content hash, new recipients, sandbox, delivered_to/subject, provider message id, thread id, RFC Message-ID, replied_at); visibility via the shipment.
- `apps/api/src/send.ts` is the only place that sends. `GET /findings/:id/compose`, `POST /messages/prepare` (records exactly what will be sent and its hash, Sandbox redirection, recipients never seen on this shipment), `POST /messages/:id/send` (a person only; same hash or refused and audited; new recipients need a tick; idempotency key + atomic claim so a double click or retry sends once; hourly cap per mailbox, default 20; "Pause sending"; policy gate `assertMayMessage` re-checked; Sandbox mode re-checked), `GET /shipments/:id/messages`, `POST /settings/sandbox` (Owner, typed "SEND TO CUSTOMERS" for Live, audited both ways).
- Sending needs a separate Google consent ("Allow MARSA to send from this mailbox", scope `gmail.send` only then).
- Sandbox is the database default for every company; no environment variable or seed sets it.
- Reply detection (`packages/mail/src/replies.ts`, a read-path hook used by the worker): a mail whose In-Reply-To/References names a sent message (or same thread from someone else) marks it replied (`message.reply_received`); its attachments go through the normal upload path via the reply-chain link.
- Today: "You sent a message on <date>. No reply yet." for sends without a reply.
- Web: "Read and send" on each message → compose (To prefilled from the party's contact when on file) → "Check before sending" (From, To, Cc, Subject, full body, Attachments: None, Sandbox notice, new-recipient warning with tick) → **Send now**; Edit returns to writing (new confirmation). Account → Allow MARSA to send / Pause sending. Settings → Sending: Sandbox or Live (Owner). Amber banner "Sandbox: messages go to you, not to customers." for people who can send. The existing Approve (copy and send yourself) stays as "Approve · I'll send it myself".
- Tests: `apps/api/test/no-auto-send.unit.test.ts` (5: Gmail send called only by the Send route; send route imported only by the app; nothing reachable from the worker or the draft/finding code can send; only the Send route creates outgoing messages; nothing inserts scheduled actions), `apps/api/test/sending.db.test.ts` (14: separate send consent; prepare sends nothing; service logins refused; Sandbox default regardless of env; Sandbox delivers to the Owner with [SANDBOX] and records the send; Waiting wording; double click/retry sends once; reused key refused; changed hash and tampered row refused and audited; known recipient needs no tick; hourly cap; pause by Owner and by the person; Live only by Owner with exact phrase, audited, then real recipient; mode change between prepare and send refused; reply detected, chase marked replied, attachment filed; no other mailbox write).

## S7 (done)

- Guided first shipment (`/guided`, own top bar like the reference): 1 Add the shipment → 2 Add the documents (Choose files, Take a photo, "Added so far" with Read / Reading now / Try again / Doesn't agree, "Don't have every document yet? That's fine.") → 3 MARSA checks them (updates by itself) → 4 Read and send (each message → Read and send). "Not sure what a document is?" panel. Shown automatically on the first visit to Today for people who can create shipments; "Save and finish later" skips it; "Take the 2-minute tour" reopens it. API `POST /auth/onboarding`.
- Role-aware Today confirmed in the browser and by API tests: Finance and Viewer get the same lists as the Owner with "Open" only; Sales managers see their own shipments.
- `tooling/e2e.ts` (Chrome, headless, against the running dev app): 26 checks, all pass — keyboard-only sign-in and add-a-shipment, first visit opens the guided flow, 3 px focus ring, every token value on the live page, every visible control ≥ 44 px, no sideways scrolling at 390 px, invite page wording, Finance sees "Open" only. Results in [[docs/design/built/checks]]; screenshots of Sign in, Today, Review, Guided and Team at 1360 and 390 px plus Today as Finance in `docs/design/built/`.
- `next build` passes. README and [[docs/reference/DECISIONS]] (D-26 to D-29) updated.
- **Dev data created by these checks:** two shipments `KB-…` created by Sales A through the keyboard test, and one `finance.e2e.…@marsa.local` account (deactivated again). Sales A's first-visit flag was reset twice so the first-visit check could run.

## Final test totals (last run)
- lint pass · typecheck pass · unit 407/407 · db 121/121 · `next build` pass · browser checks 26/26
- golden 5/5 fail, unchanged from before this work (no cassettes; recording needs live calls, not allowed in this run)

## Decisions and assumptions (running list)

1. S0: dev servers bind to loopback by default (safer, reversible with `HOST`).
2. S0: golden stays failing; cassettes are not recorded (no live calls allowed in this run).
3. S1: new screens are English only; the Arabic toggle (now in the user menu) still switches direction, and Arabic strings remain on the screens that had them. Plex Sans Arabic / Plex Mono are no longer loaded (they came from the CDN); Arabic text falls back to the system font, codes to the system monospace.
5. S2: an unrelated, empty `tenant_setting` table exists in the dev database (not created by any migration in the repo, probably an earlier draft of 0003). Left untouched; the new settings table is `company_setting`.
6. S2: credential, session, invite and service-login tables have no RLS (they are read before the tenant is known) and hold hashes only; the app role can read/insert/update but not delete them.
7. S2: "verified email" = proven by connecting that mailbox (S6b); the development seed marks the seeded accounts verified. Invites do not verify an email (the link is copied, not emailed).
8. S2: legacy `API_TOKENS` stay valid as service logins `env-token-N` with shipment.view, shipment.create, document.upload. The worker acts as `service:mail-worker` (S6b).
9. S2: "Email me a sign-in link" from the reference is left out: there is no mailer and the brief says not to email.
10. S2: an intermittent hydration warning on the Account page under headless Chrome (password fields) could not be reproduced reliably; most likely the browser's password manager touching the inputs.
11. S4: `shipment_participant` has only the tenant policy (a visibility policy on it would recurse); it is read only after the shipment itself was found visible. It holds ids, not shipment content.
12. S4: the API's writes run tenant-wide after a visibility check, so shared logic (rule calibration over all of a rule's findings, duplicate detection) behaves exactly as before.
13. S4: an "Audit log" item was added to the user menu for people with `audit.view` (the brief defines the permission but names no screen).
14. S5: a manual upload of bytes already on the *same* shipment does not create a second identical document (it would only duplicate every comparison); it reports "already uploaded to this shipment".
15. S5: retention clock = archive date (we hold no customs-cleared date).
16. S6a: PDF attachment *contents* are not searched for references (only subject, body, attachment names and plain-text attachments); reading PDFs would mean running the OCR/extraction path, which this build must not change.
17. S6a: a manually dropped mail is linked only to the shipment it was dropped on (rule "manual"), even if it mentions others.
18. S6b: the dry run refreshes the access token if needed (token storage only; nothing about mail is stored before Start).
19. S6b: the daily attachment cap counts per UTC day.
20. S6c: a sent message has no attachments (the brief: none unless the user adds them; adding attachments is not built, the confirm screen says "Attachments: None").
21. S6c: "recipients seen on this shipment" = its people, the addresses on its linked mails, earlier sends, and contact emails of parties named in its documents.
22. S6c: the Sandbox banner shows on every page for people who can send while Sandbox is on (not in the reference screenshot).
4. S1: Today's "Needs you" count = problems due within 72 h without an approved/sent message + documents with open review items; the Review badge counts documents.

## Skipped (running list)

(none yet)

## After the run: UI pass (21 Oct 2026)

- Pages now fill the window beside the sidebar (the 1120 px cap is gone); forms and reading pages keep a readable width.
- Review list for a shipment: the action ("Set the type", "Confirm values", …) is a button on the right; rows stack on a phone.
- Review screen: the document's problems sit in the right-hand column above the values, the document stays in view, and the page no longer jumps down on load.
- Documents stuck "being read" (their reading job was lost, e.g. Redis reset): the worker queues them again on start and every 5 minutes (migration 0012 adds `tenant_directory` so it can find companies); after 3 minutes the card says so and offers "Try reading again". OCR-SMOKE-9496's two stuck documents were picked up: their stored files are missing from file storage, so they now ask a person instead of spinning.
- Fixed: "Try reading again" sent no CSRF token and was always refused; the phone layout scrolled sideways on All shipments and Team; audit log showed raw action codes.
- `tooling/ui-audit.ts`: read-only screenshots of every page at given widths, reporting sideways scrolling and console errors.

## Follow-up checks (21 Oct 2026, evening)

- Corrupt or cut-short PDF: 422 with "This file could not be opened. Try uploading it again or take a new photo." (was a 500). Test in `apps/api/test/duplicates.db.test.ts`.
- Low-certainty type shows "We think this is a <type>. Please confirm." (`reasonText` in `apps/web/lib/format.ts`; the stored pipeline text in `extract/run.ts:141` is unchanged).
- CSRF: all 36 places in the web app that change data go through `apiFetch`. It now also reads the production cookie name `__Host-marsa_csrf` (before, every change would have been refused once deployed). `apps/web/test/csrf.unit.test.ts` fails on any other way of calling the API.
- Stuck documents: at most 3 automatic tries (`READ_SWEEP_MAX_ATTEMPTS`), 10 minutes apart, then "Needs a person to check" with a review item (migration 0013, additive).
- [[docs/guides/running-locally#New Mac: install the tools first|Mac setup]], followed end to end in a fresh clone with its own Docker volumes.
- `next build` passes. `tooling/e2e.ts`: 25 of 26 passed. "First visit opens the guided first shipment" fails only because Sales A finished the walkthrough in an earlier run (the redirect works for a new account). The e2e Finance account was deactivated.

## Zoho Mail and other IMAP/SMTP hosts (run started 25 Oct 2026)

Branch `phase-1`, local commits only. Scope: Zoho first, then any host with IMAP/SMTP and a password or app password. Nothing for Outlook/Microsoft, forwarding addresses, AI suggestions or Google (the Google connector's behaviour is unchanged; its 13 + 14 tests pass as before).

| Slice | State |
|---|---|
| Z1 IMAP/SMTP connector | done (local; live Zoho at Gate Z) |
| Z2 Sending | done (local; live Zoho at Gate Z) |
| Z3 Tests | done |
| Z4 Docs | done |
| Gate Z live Zoho check | waiting for the live run |

### Z1 (backend)

- `MAIL_TOKEN_KEY` was missing from `.env`: generated (32 random bytes) and written there without printing it. Tests never use it: `tooling/vitest.setup.ts` blanks it and each test makes its own.
- Migration `0014_imap_mailbox.sql` (backup `backups/marsa-before-0014-*.dump`): mailbox gets IMAP/SMTP host, port, security (`tls`/`starttls`), username, `password_ciphertext` (AES-256-GCM, MAIL_TOKEN_KEY, same format as Google tokens), preset, `save_sent_copy` (default on), `sent_folder`, `status_reason`; the provider and mail source checks widened to include `imap`; `outbound_message.sent_copy` and `in_reply_to`. Rollback `packages/db/rollback/0014_imap_mailbox.down.sql`.
- Shared modules, moved out of the Google code without changing it: `secret.ts` (the encryption Google already used), `mailbox-core.ts` (read gate, back-off, pause, browser-safe fields). `connector.ts`: one `MailConnector` interface (connect, preview/dry run, start, sync, pause, disconnect, status, Unmatched), implemented by `googleConnector` (wraps the existing functions) and `imapConnector`. Sending is deliberately outside it (see Z2).
- `imap.ts`: a small IMAP client written for MARSA so every command passes one door, `assertImapCommandAllowed()`, before anything is sent: CAPABILITY, NOOP, LOGIN, LIST, EXAMINE, STATUS, UID SEARCH, UID FETCH (only UID, FLAGS, INTERNALDATE, RFC822.SIZE, BODY.PEEK[…]), LOGOUT, STARTTLS before login, and APPEND only to the Sent folder from the send path of a mailbox that allowed sending. TLS required (implicit or STARTTLS; a server without STARTTLS is refused), TLS 1.2+, certificate always checked against the typed name; no option to turn checks off (`MAIL_EXTRA_CA` adds a trusted CA outside production, for local servers and tests).
- `net-guard.ts`: in production every resolved address of a host is checked; private, loopback, link-local, CGNAT, multicast, reserved, documentation, IPv4-in-IPv6 and cloud-metadata (169.254.169.254, fd00:ec2::254, 100.100.100.200, metadata.google.internal) are refused, and the connection is pinned to the checked address. Applies to IMAP, SMTP and the autoconfig lookups. In production the form also accepts only ports 993, 143, 465, 587, 2525. Test connection is limited to 10 per person per 10 minutes.
- `imap-sync.ts`: connect (tests the sign-in, then saves; the person's email becomes verified), dry run (INBOX, last 14 days, stores nothing), Start (shared), sync (INBOX only; cursor = last UID, `cursor_validity` = UIDVALIDITY; a change re-reads from the window start, de-duplicated by Message-ID hash and the upload path's content hash; window compared at INTERNALDATE's one-second precision; daily attachment cap; back-off 1→60 min; wrong password / IMAP off / certificate → "Reconnect needed" at once; 5 failures in a row → "Reconnect needed"), Unmatched list (live, hashes only), manual link, disconnect (deletes the stored password).
- `autoconfig.ts`: presets (Zoho personal/free org `imap.zoho.com:993`, `smtp.zoho.com:465|587`; Zoho paid org `imappro.zoho.com:993`, `smtppro.zoho.com:465|587`; other Zoho region; other host). Provider detection by MX, prefill by draft-ietf-mailmaint-autoconfig-06 and RFC 6186/8314 SRV (lookups and sources listed in the file and in Assumptions below).
- API `apps/api/src/imap-mailbox.ts`: `POST /mail/imap/detect`, `POST /mail/imap/connect` (Test connection), `POST /mailboxes/:id/retest` (Try again), `POST /mailboxes/:id/allow-send`, `POST /mailboxes/:id/sent-copy`. Problems come back as 400 with a plain message and a `reason` (auth, imap_disabled, certificate, unreachable, tls_required, blocked), never an error page. Existing routes (preview, unmatched, link, pause, disconnect) now go through the mailbox's connector.
- Worker: reads Google and IMAP mailboxes every `MAIL_SYNC_SECONDS` (120) when MAIL_TOKEN_KEY is set; Google ones only when Google is set up. Polling, not IDLE (see Assumptions).
- Libraries (all permissive, all versions published at least two weeks before use): `nodemailer` 10.0.16 (MIT-0, SMTP client); test only: `smtp-server` 3.19.17 (MIT-0, fake SMTP), `selfsigned` 5.5.0 (MIT, test certificates), `@types/nodemailer` 8.0.2, `@types/smtp-server` 3.5.13 (MIT). No maintained in-process IMAP server library exists (hoodiecrow is unmaintained, WildDuck needs MongoDB), so `packages/mail/test/fake-imap.ts` is our own; it behaves like a real server where it matters (SELECT + BODY[] marks \Seen).

### Z2 (backend)

- "Allow MARSA to send from this mailbox" for IMAP is MARSA's own consent: it tests the SMTP sign-in (nothing sent), finds the Sent folder, audits `mailbox.send_allowed`. Owner of the mailbox only.
- `send.ts`: everything before delivery is the existing flow (confirm screen, content hash, idempotency, 20 per hour, pause, Sandbox to the Owner with "[SANDBOX]", new-recipient tick, timeline record). Delivery for IMAP: our own MIME and Message-ID (on the mailbox's domain), From = the mailbox address, In-Reply-To/References on a follow-up for the same finding (earlier sends and their replies, in the order MARSA received them), SMTP through `@marsa/mail/send` (`send-door.ts`, not exported from the package index; only the Send route imports it), then "Save a copy in Sent" (per mailbox, default on: APPEND to the SPECIAL-USE \Sent folder, else Sent / Sent Items / Sent Mail / Sent Messages / INBOX.Sent, marked \Seen; a failed copy never fails the send; recorded as `sent_copy`).
- Reply detection: the existing hook, fed by the IMAP read path; In-Reply-To/References matched against our recorded Message-IDs.

### Z3 (tests so far)

- `packages/mail/test/imap.unit.test.ts` (79): every whitelisted command allowed, 28 forbidden ones refused (SELECT, STORE, EXPUNGE, COPY, MOVE, IDLE, ID, ENABLE, AUTHENTICATE, FETCH BODY[]/RFC822…), APPEND only to the named Sent folder; SSRF addresses (17 blocked, 3 public allowed), production-only refusal including mixed DNS answers and metadata names; autoconfig parsing (plain servers ignored, placeholders); MX patterns; detection for Microsoft 365, Google (set up or not), Zoho personal/org/EU, autoconfig, well-known, ISPDB, MX domain, SRV; the client against the fake: EXAMINE + BODY.PEEK leave flags unchanged, a forbidden command never reaches the server, STARTTLS order and refusal, certificate from an untrusted CA or for another name refused before LOGIN, wrong password vs IMAP off, unreachable, non-ASCII password by literal.
- `apps/api/test/imap.db.test.ts` (27): presets; Zoho detected from MX; Microsoft 365 refused; wrong password, IMAP off, bad certificate: plain states and nothing saved; SSRF guard in production (private, loopback, metadata; autoconfig fetch too); password encrypted and never returned; dry run stores nothing; window from Start; linked mail keeps only addresses, date, subject, Message-ID, matched reference, attachment list; PDF through the upload path as source=email; owner on the shipment; body never stored; only whitelisted commands used and no flag changed; UIDVALIDITY change without duplicates; daily cap; pause; Unmatched; changed password → Reconnect needed → Try again; server down → back-off → Reconnect needed after 5; allow-send sends nothing; Sandbox send (To the Owner, [SANDBOX], From the mailbox, our Message-ID, one copy in Sent marked \Seen); double click sends once; hash mismatch refused and audited; hourly cap; pause sending; reply detected, chase replied, attachment filed, follow-up answers the conversation; Save a copy off; APPEND only to Sent; disconnect deletes the password; a log capture over the whole file (with MAIL_DEBUG on) never contains the password.
- `apps/api/test/connector-contract.ts` + `.db.test.ts`: the one contract suite, passed by both the IMAP and the Google connector (11 checks each).
- `apps/api/test/no-auto-send.unit.test.ts`: SMTP `sendMail`, `appendTo` and `mayAppend: true` occur only in `send-door.ts`, imported only by the Send route, unreachable from the worker.
- Found by the tests: `localhost` resolves to ::1 first on macOS (now IPv4 first); a mail arriving in the same second as Start was skipped (INTERNALDATE has whole seconds); the Google test relied on `.env` having no MAIL_TOKEN_KEY (testkit re-loads `.env`), now blanked in the test setup.

### Z1/Z2 screens

- `/mail/connect` (Connect a mailbox, or Mailbox settings when one is connected): email address first; on leaving the field MARSA looks up the domain's MX and either shows the Microsoft 365 / Google wording instead of the form, or picks the Zoho preset (personal for zoho.com/zohomail.com, paid organisation for a custom domain on mx.zoho.com, "another region" with a note naming the data centre otherwise) or fills the servers from autoconfig/SRV with where they came from and any server domain to check. Presets always editable; server, port, encryption (SSL/TLS or STARTTLS) for IMAP and SMTP; username follows the address until edited; app password masked with Show, never filled back (settings: "Leave empty to keep the saved one"). Zoho steps beside the form (below it on a phone): turn on IMAP Access, app password (Zoho Accounts → Security → App Passwords → Generate New Password, shown once, no spaces), organisation policy, Server Configuration Details for other regions; and what MARSA does and does not do. Test connection → the existing dry-run page → Start.
- Account → Your email: "Connect Zoho or another mailbox" next to Connect Google (also when Google is not set up). For an IMAP mailbox: Reconnect needed shows the plain reason with **Try again** and **Change settings or app password**; "Allow MARSA to send from this mailbox" runs the SMTP check; **Save a copy in Sent** switch (with the folder name); Mailbox settings; after Disconnect, how to revoke the app password in Zoho. Settings → Connected mailboxes shows the provider.
- Browser check `tooling/connect-check.ts` at 1360 and 390 px: 16 of 16 (no sideways scrolling, every control ≥ 44 px, password masked, four presets, zoho.com prefill, steps shown). Results [[docs/design/built/connect-checks]], screenshots `connect-mailbox-1360.png`, `connect-mailbox-390.png`. It never presses Test connection.

### Z4 (done)

- [[docs/guides/ZOHO-AND-IMAP-SETUP]]: turning on IMAP Access, the organisation policy, the app password (Zoho Accounts → Security → App Passwords → Generate New Password, shown once, no spaces; checked against Zoho's help pages on 25 Oct 2026), the presets and regions, what each error means, sending and Save a copy in Sent, what MARSA can and cannot see, pause / disconnect / revoking the app password, and technical details for an IT person.
- [[docs/plans/WHAT-I-NEED-FROM-YOU]] (2b: Zoho), [[docs/reference/PRE-DEPLOY-CHECKLIST]] (14: MAIL_TOKEN_KEY now also encrypts app passwords, with a key rotation plan; 16: SSRF guard in production, no MAIL_EXTRA_CA; 17: Zoho region per customer; 18: Save a copy in Sent default; 19: autoconfig lookups send the domain to Mozilla's ISPDB; 20: test-connection rate limit per process).

### Preparing the live Zoho check

- Sandbox delivers to the Owner's address, and the seeded Owner is `owner@marsa.local` (cannot receive mail). `scripts/dev-set-email.ts` (development only, audited, keeps the password) gives the Owner the real Zoho address.
- In Sandbox the message comes back to the sender's own inbox and the reply comes from the same address, which the reply hook ignored (it treated all mail from the mailbox itself as our own copy). For IMAP mailboxes only, a mail from the mailbox's own address now counts as a reply when it names a message we sent and is not that message itself (test added; Google keeps its rule).
- `.env` has `LLM_MODE=live` and `OCR_MODE=live`. To keep this run free of calls to Anthropic or an OCR service, the dev servers for the live check run with `LLM_MODE=cassette OCR_MODE=cassette` (environment override; `.env` unchanged). The test PDF therefore goes to "enter the values by hand", so the shipment has no problem to write about: `scripts/dev-test-finding.ts` adds one problem titled "Test only: live mailbox check" (development only, audited) so a message can be drafted.
- Tests after these changes: unit 498/498, db 179/179, lint and typecheck clean.

## Local mail test server (27 Oct 2026)

Branch `phase-1`, one local commit "Add removable local mail test module". Everything is in `tooling/mailtest/` (compose file, scripts, certificates, webmail config, own `package.json`, [[tools/dev/mailtest/GUIDE|GUIDE.md]], [[tools/dev/mailtest/RESULTS|RESULTS.md]], [[tools/dev/mailtest/REMOVE|REMOVE.md]]). Outside it only the `mailtest:*` lines in the root `package.json` and this entry changed. Nothing under `apps/` or `packages/`, no `.env`, no main compose file.

| Slice | State |
|---|---|
| L1 Server (docker-mailserver 15.1.0: Postfix + Dovecot; amd64 and arm64 images) | done |
| L2 Local CA, server certificate (localhost, 127.0.0.1), `pnpm mailtest:dev` wrapper (NODE_EXTRA_CA_CERTS) | done |
| L3 Roundcube webmail at http://127.0.0.1:8025 (certificate checked against the test CA) | done |
| L4 Scripts: up, down, status, reset, credentials, dev, send, seed, recreate-mailbox, check | done |
| L5 Self-check through Chrome + database: 51 of 51; server checks 18 of 18 | done ([[tools/dev/mailtest/RESULTS]]) |
| L6 Guide | done ([[tools/dev/mailtest/GUIDE]]) |

- Nothing needed from the user was skipped, so [[docs/plans/WHAT-I-NEED-FROM-YOU]] is unchanged (it is outside the module).
- No bug found in the connector or send flow. Oddities in existing code (not changed): the web sign-in answers 403 when opened as `127.0.0.1:3000` (use `localhost`); `classify.unit.test.ts` first PDF test times out at the default 5 s on this slow Intel Mac (passes with `--testTimeout=30000`); inline images are linked but not filed as documents.
- This Mac is Intel (x86_64), not Apple Silicon. Both images are multi-arch, so Apple Silicon also works.
- Tests before: lint and typecheck clean, unit 498/498 (with the longer timeout), db 179/179. After: see the isolation proof in the final report.

## UI clean-up (27 Oct 2026)

Branch `phase-1`, local commits. Design language unchanged (docs/design/). Before screenshots: `docs/design/built/before/`; after: `docs/design/built/after/`. Wording guide and every changed string: [[docs/reference/WORDING]].

| Slice | State |
|---|---|
| U6 + U4 backend: confirming never blocks; HS format is problem R9; review items close properly | done (commit 8edddff) |
| U8 backend: delete with reason, senior notices, restore, Recently deleted, 30-day removal, archive rights | done |
| U3 + U5 backend: Clear today, saved time zone, tour box on the server; Bcc, attachments, saved draft, Copy | done |
| Web: guided review, Today, compose and one send dialog, New shipment + inline edit, More menu, Recently deleted, wording | done |
| Browser check (`tooling/ui-clean-check.ts`): 73 of 73 | done ([[docs/design/built/ui-clean-checks]]) |

- **Root cause of the review loop:** saving re-parsed every confirmed value, and an HS code (or container number) the document prints in a form the parser refuses ("123", a typo'd container) made the whole save fail with a 400. Nothing was saved, the screen stayed, and the same item showed again. Confirming now records what the document says (value and a lenient normal form); the HS-code format check (digits, accepted lengths, existing chapter) runs after confirmation as rule R9 and creates a normal problem "HS code <code> on <document> has <n> digits; expected <m>". Also: "could not be checked" tasks for a confirmed value now close, and the screen advances to the next item instead of re-rendering the same one.
- Migrations 0015 (time zone, tour box, deletion columns, notices, saved drafts, Bcc/attachments on sent messages) and 0016; rollbacks in `packages/db/rollback/`. Backup `backups/marsa-before-0015-*.dump`.
- Rule R9.hs_code_format added (R4's content unchanged). `is_free_zone` (an existing column nobody could set) is now settable on New shipment and Edit.

### Alerts (27 Oct 2026, replaces the Today notices)
- Migration 0017: `user_notice` became `user_alert` (`dismissed_at` → `read_at`). Sidebar item **Alerts** below Review with an unread badge; page lists alerts newest first with who, what, when and reason, Unread/All filter, Mark as read, Mark all as read, and Restore while still possible. Read state is per person on the server. General list (`kind`), only deletion alerts exist. Alerts never appear on Today.
- API: `GET /alerts?filter=unread|all`, `GET /alerts/count`, `POST /alerts/:id/read`, `POST /alerts/read-all`. Audit action for creating them: `shipment.deletion_alerted` (recipients recorded).
- Tests: `apps/api/test/lifecycle.db.test.ts` 34 (alert hierarchy per role, ordering, counts, per-person read state, restore clears Unread); browser check 77 of 77.

## Documents, versions, review that finishes the job, checklist, tracking (Oct 2026 build)
Baseline before this build: unit 538 passed; db 237 passed, 3 failed (`requeue.db.test.ts`, "documents stuck being read": these time out at about 60 s on this machine and failed before any change).

### S1 State of documents (done)
[[docs/archive/STATE-OF-DOCUMENTS]]: how documents, values, problems, requirements, chases and vessel data are modelled today. Findings: versions already exist in storage (`document_version`) but a same-type upload silently becomes the next version; invoice lines and containers exist as lists, packing lines and journey legs do not; no keyed matching or totals; requirements exist for Qatar mainland imports only.

### S2 Catalogue and data model (done)
- `packages/kernel/src/catalogue.ts`: per document type EXPECTED / OPTIONAL / not on the document (everything else); groups `commercial.lines`, `packing.lines`, `routing.legs`, `cargo.containers` with a key each; master and house B/L variants. [[docs/reference/DOCUMENT-FIELDS]] is generated from it (`pnpm docs:fields`) and a test fails when it is stale. The seven types the owner named are written out and marked for review; the others keep their v1 list as optional.
- ISO 6346 check digit moved to the kernel (`iso6346.ts`); the verifier uses it unchanged.
- Migration 0018 (+ rollback): `company_setting.extraction_v2` (default false), review task kind `pairing`, table `pairing_decision`. Nothing is moved: groups are stored like containers already were (indexed paths), so old extraction results stay as they are and v2 results sit beside them (`extraction.schema_version` v2.0.0).

### S3 Extraction v2, OFF by default (done, never run against a model)
- `packages/module-consistency/src/extract-v2/`: `spec.ts` (schema, validator, guide from the catalogue), `model.ts` (lines, legs, containers from stored values; a document with only single vessel/port values gives one synthetic leg), `match.ts` (lines by line no., then HS code + description, then quantity; legs by sequence then ports; containers by number, one-character-off reported as near; totals), `checks.ts` (V2.* checks: line weights, packages and amounts add up; invoice line against packing line; per-container packages and weight across B/L, packing list and arrival notice; B/L vessel against the booking's legs; arrival notice against the final leg), `pairing.ts` (questions become one open `pairing` task per packing list; answers stored in `pairing_decision`), `admin.ts` (switch, re-read on request with a cost note).
- Wiring: `extract/run.ts` uses v2 only when the company switch is on and the provider has `structureV2`; otherwise the v1 path is unchanged. `reconcile/run.ts` runs the V2 checks only when the switch is on. API: `GET/POST /settings/extraction-v2` (Owner), `GET/POST /shipments/:id/reextract` (Owner, never automatic), `POST /documents/:id/pairing`.
- Tests: `packages/kernel/test/catalogue.unit.test.ts`, `packages/module-consistency/test/extract-v2.unit.test.ts` (29), `extract-v2.db.test.ts` (6), `synthetic-scans.unit.test.ts` (3). Fixtures: `fixtures/synthetic-v2/` (made-up documents, hand-written model responses, noisy / skewed / blurred scans; `pnpm fixtures:v2`).
- Evaluation kit: `pnpm eval:extraction` (refuses without `MARSA_RECORD=1`; spend cap). Plan: [[docs/plans/EXTRACTION-V2-EVAL-PLAN]]; added to the pre-deploy checklist (item 25) and WHAT-I-NEED-FROM-YOU.
- Dev servers for browser checks run with `LLM_MODE=cassette OCR_MODE=cassette ANTHROPIC_API_KEY=` (the `.env` has `LLM_MODE=live`; no live call is made in this build).

### S4 Versions and one-click replacement (done)
- Migration 0019 (+ rollback): `document_version.replaced_at / replaced_by_version_id / replaced_by`, `document.merged_into_document_id`, table `replacement_proposal`. Nothing is deleted: "Replace" moves the incoming file in as the next version of the slot and marks the version it replaces; the incoming document keeps a shell row (status rejected, pointing at the slot).
- A same-type upload used to silently become the next version. It no longer does: it is always a document of its own and, if the shipment already has one of that type, is **proposed** as its replacement (`versions/replace.ts`): `chase_thread` (it arrived as the reply to a message sent for a problem on that document), `same_number` (same document number), else `same_type` ("Does this replace…?"). Proposals are refreshed after upload and again after reading.
- One click on the shipment page: Replace / Keep both / Not related (`POST /replacements/:id/decide`, audited, answered once). Earlier versions show read-only under the document: "v1 · file · Replaced by v2 on <date> · upload/email".
- Checks run again after Replace. A problem that now agrees closes "Resolved by v2"; one that is still wrong stays the same problem (same id, same thread) and shows the new value.
- Each problem already records the document (`subject_document_id`), the field (`field_path`), the disagreeing values (`evidence`) and the responsible party (`owner_party_role`, the issuer of the document).
- Tests: `apps/api/test/versions.db.test.ts` (8). Known limit: a mail attachment list that points at a folded document id opens nothing (the shell has no file of its own).

### S5 Review that finishes the job (done; browser check in S8)
- **Catalogue in Review:** only fields the catalogue allows for the document type are listed (others are dropped from the list and from "to confirm"). An expected field that was asked for and not found reads "Not on document" (never a bare dash); optional ones that are absent are not shown; a document nothing was read from keeps "Not read: type it in". "Not on document" is only claimed for fields the extraction actually asked for (v2: every catalogue field; the current extraction: its own list), so documents read by the current extraction never get false claims.
- **Groups as tables:** invoice and packing lines, legs and containers are one compact table each; a cell is a value (select it to confirm, correct, skip or mark wrong).
- **Per value:** Confirm, Correct (we misread it), Skip for now, **Wrong on document** (key `w`): the value is confirmed as read and becomes a problem on that document (`MANUAL.wrong_on_document`, owner = the issuer, same value never makes two).
- **Pairing step:** "Which packing list line matches invoice line 3?" with the candidate lines and "None of these" (`POST /documents/:id/pairing`).
- **The job:** steps shown in the progress header (segmented item bar unchanged): 1 Confirm values, 2 Decide on problems (Ask for correction / Accept with note / We will fix it; `POST /findings/:id/handling`), 3 Send request, 4 Summary. Steps 2-4 appear only when the document has open problems after the save; otherwise Save and next goes straight on as before. Step 3 drafts ONE message per responsible party listing every problem marked for correction (`GET /documents/:id/request-drafts`); To comes from the shipment's contacts (`shipment_contact`, saved with `POST /shipments/:id/contacts/:role`); with none known you pick one or type an address and it is saved to the shipment. Send / Edit / Copy are the existing compose, one-confirmation dialog and copy; a request naming several problems carries `also_finding_ids` so each shows as waiting on the same reply. Anything skipped returns to Today.
- Migration 0020 (+ rollback): `finding.handling*`, `outbound_message.also_finding_ids`, `shipment_contact`.
- Tests: `apps/api/test/review-job.db.test.ts` (8), `apps/web/test/review-job.unit.test.ts` (5), additions to `packages/kernel/test/catalogue.unit.test.ts`.

### S6 Documents checklist on the shipment page (done; browser check in S8)
- `packages/module-consistency/src/checklist.ts` (pure): required documents from the existing requirement rules (or the company's lane checklist) plus what a person added; each row Missing · Received · To review · Problem · Complete, with version and source (email or upload). No rules for the shipment (for example an export): the received documents are listed, nothing is called missing, and the panel says "Required documents not set for this shipment type". Nothing is invented.
- Panel near the top of the shipment page: "5 of 7 received", a thin bar, rows that need attention by default and "Show all". "Add expected document" (a manual entry for this shipment; `POST/DELETE /shipments/:id/expected-documents`; migration 0021 + rollback). The old "not received" placeholders under Documents were removed (the panel shows them).
- Live: the shipment page refreshes every 5 s while documents are being read and every 20 s otherwise (paused while the tab is hidden), so mail, reviews and closed problems show up on their own.
- Tests: `packages/module-consistency/test/checklist.unit.test.ts` (8) and a checklist case in `apps/api/test/versions.db.test.ts`.

### S7 Vessel tracking (done; browser check in S8)
- `packages/module-tracking` (own module; depends only on the db and kernel packages), behind a company setting (`tracking_enabled`, default off; Owner switches it in Settings > Optional features). Migration 0022 (+ rollback): `shipment_leg`, `leg_time_history`, settings columns, alert kind `arrival_moved`.
- Providers: **Manual** (a person enters or updates the dates) and **Fake** (tests); a `TrackingProvider` interface for a live one later. **No live provider.** Research, three kinds compared, recommendation and the setup list: [[docs/records/TRACKING-OPTIONS]] and WHAT-I-NEED-FROM-YOU. Prices are mostly unpublished and Hamad Port coverage could not be confirmed: stated there.
- Voyage panel on the shipment page (vessel, IMO when known, voyage, ports, scheduled and latest times, last update and source; legs come from the documents until dates are entered; "Update dates"; history of time changes). API: `GET /shipments/:id/voyage`, `POST /shipments/:id/voyage/legs/:n`, `POST /shipments/:id/voyage/refresh`, `GET/POST /settings/tracking`.
- Alerts: an arrival that moves by more than the threshold (12 hours, configurable) alerts the people on the shipment (the Owners when nobody is assigned) in the Alerts tab; every departure and arrival change is kept in the history. Today: "Arrives in 3 days · 2 documents missing" when the final leg arrives within 72 hours and the Documents checklist has missing documents.
- Tests: `apps/api/test/tracking.db.test.ts` (11).

### S8 Tests and checks (done)
- Unit: 616 passed (20 files). Database suites: 274 passed (23 files), including all the earlier requeue tests that had timed out under load at the start. `pnpm lint`, typecheck of every package and `next build`: clean. Unit test timeout raised from 5 s to 20 s in `vitest.workspace.ts` (the first PDF load in `classify.unit.test.ts` takes about 5 s on this machine under load; no assertion changed).
- Browser check `tooling/v2-check.ts` (Owner and Sales A, 1360 and 390 px, extraction v2 off and on with stubbed stored results, nothing extracted, nothing sent): 107 of 108 passed; the one failure is an intermittent React hydration warning on the shipment page and Today in dev mode that I could not reproduce in isolation (see the report). Results: [[docs/design/built/v2-checks]]; screenshots: `docs/design/built/after-v2/`.
- End of run: dev servers stopped, `next build` run, servers restarted (model and OCR forced to cassette mode; the `.env` has `LLM_MODE=live`), `tooling/e2e.ts` run once: 25 of 26 passed (the one failure, "first visit opens the guided first shipment", was already failing before this build because the dev owner has finished the tour); its Finance test account was deactivated again (cleanup check passes).
- `tooling/ui-clean-check.ts` (earlier build): the review-walk checks pass; the same three checks fail as before this build (HS problem needs the worker, "From is the connected mailbox" needs the mail test server), then it stops in the send flow.
- Test shipments created by these checks (V2CHK-*, MARSA-UI-*) were purged from the dev database afterwards.

## Follow-up fixes (29 Oct 2026)
Baseline before the fixes: unit 616 passed; db suite re-run (see the final report).

### F1 Migrations edited after they were applied (done)
- Rule: [[docs/reference/MIGRATIONS-RULE]] (applied migrations are never edited, only added to). Dev database comparison and the safe reset steps: [[docs/archive/DEV-DB-RESET]] (0018-0022 match; older drift from an early 0003 is described there).
- The runner stores a SHA-256 per migration (`schema_migration.checksum`) and refuses to run when an applied migration's text changed (`packages/db/src/migrate.ts`); tests: `packages/db/test/migrate-checksum.unit.test.ts` and `.db.test.ts`.

### F2 Hydration warning (done)
- Could not be reproduced in isolation (3 attempts at 1360 and 390 px, Owner and Sales A). Every place the server and the browser can print differently was made the same: dates, times and weekday and month names no longer come from `Intl` text (Node and Chrome ship different ICU data: "Sept", "Thursday, 29 October"); they come from fixed tables over numeric parts (`apps/web/lib/format.ts`: `fmtInZone`, `fmtDay`, `fmtShort`, `fmtWeekdayDate`); the Today greeting starts from the moment the server rendered instead of a second `new Date()`; the Voyage panel uses the shared formatters. Test: `apps/web/test/format.unit.test.ts`.
- Browser check that fails on any hydration warning: `tooling/hydration-check.ts` (Today, Review, Alerts and two shipment pages, 1360 and 390 px, Owner and Sales A, several loads each, tracking on).

### F3 e2e "first visit opens the guided first shipment" (done)
- The test was wrong, not the app: "first visit" is a state of the Sales A account, and other checks (and people) had already finished the tour for it. `tooling/e2e.ts` now reopens the tour for Sales A through the app's own call before it signs in with the keyboard. 26 of 26 pass.

### F4 Review: preview and labels (done)
- Empty preview causes: images were handed to the PDF reader (an error and nothing shown); a missing stored file showed a raw reader message; a second render on the same canvas (React's double effect in development, a page change) drew nothing and the error was swallowed; the page was drawn once at the width it first measured and never again. The viewer now shows PDFs and images, follows its box, renders one at a time, and when it cannot show a file it says why in plain words with **Open original** (`apps/web/components/PdfViewer.tsx`, `lib/preview.ts`). Browser check `tooling/preview-check.ts`.
- Field labels: one style (sentence case, "no." with the full stop, "Bill of lading no.", fixed abbreviations), in [[docs/reference/WORDING]]; tests `packages/kernel/test/labels.unit.test.ts`, `apps/web/test/preview.unit.test.ts`.

### F5 Decisions for the owner (done): WHAT-I-NEED-FROM-YOU section 8.

### F6 Purge of a shipment with sent messages (done)
- Still broken before: the purge did not remove sent-message records, which point at the shipment, so the shipment could not be deleted. Now (migration 0023 + rollback) the purge removes the shipment's sent-message records and saved drafts, and the purge record keeps who, when, why (`purge_reason`) and counts (documents, findings, messages). `purgeShipment`, `purgeAllDue`, `purgeDeletedDue` take an optional `at` so tests judge "due" without touching the database by hand. Test: `apps/api/test/purge-messages.db.test.ts` (archive then purge; delete with a reason then purge; not-due stays).

