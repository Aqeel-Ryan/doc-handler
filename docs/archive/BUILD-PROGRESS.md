# Build progress: UI, login, roles, visibility, email, sending

Unattended run started 21 Oct 2026 on branch `phase-1`. Updated after every slice so the work can resume after a context reset.
Inputs: the build brief (this run), `docs/archive/UI-AND-ACCESS-FINDINGS.md`, `docs/archive/UI-AND-ACCESS-PLAN.md`. Where they conflict, the brief wins.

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
- `docs/PRE-DEPLOY-CHECKLIST.md` created.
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
- `docs/GOOGLE-SETUP.md`, `docs/archive/WHAT-I-NEED-FROM-YOU.md`.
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
- `tooling/e2e.ts` (Chrome, headless, against the running dev app): 26 checks, all pass — keyboard-only sign-in and add-a-shipment, first visit opens the guided flow, 3 px focus ring, every token value on the live page, every visible control ≥ 44 px, no sideways scrolling at 390 px, invite page wording, Finance sees "Open" only. Results in `docs/design/built/checks.md`; screenshots of Sign in, Today, Review, Guided and Team at 1360 and 390 px plus Today as Finance in `docs/design/built/`.
- `next build` passes. README and `docs/DECISIONS.md` (D-26 to D-29) updated.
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
- `docs/SETUP.md`, followed end to end in a fresh clone with its own Docker volumes.
- `next build` passes. `tooling/e2e.ts`: 25 of 26 passed. "First visit opens the guided first shipment" fails only because Sales A finished the walkthrough in an earlier run (the redirect works for a new account). The e2e Finance account was deactivated.
