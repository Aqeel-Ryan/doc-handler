---
type: plan
status: archived
summary: "Phase-1 plan for login, roles and per-shipment visibility (slices S1-S7). Built, with some details changed."
tags: [marsa/ui]
---
# UI, login, roles and per-shipment visibility: Phase 1 plan

Companion to [[docs/archive/UI-AND-ACCESS-FINDINGS]]. Nothing here is built. The defaults assume my recommended answers to Q1–Q8; any answer you change changes the matching part of this plan.

Ground rules for every slice: additive migrations only; no changes to OCR, extraction, matching, verification, reconciliation or consistency code; nothing sends itself; no paid services, runtime CDN or telemetry; logical CSS properties throughout.

---

## 1. Migrations (all new files, none edits an existing one)

| File | Slice | Contents |
|---|---|---|
| `0006_auth.sql` | S2 | `app_user` (id, tenant_id, email, email_verified_at, display_name, role, shipment_scope `all\|assigned`, amounts_visible bool, status `invited\|active\|deactivated`, onboarding_done_at, created_at/by) — tenant RLS like every table. **Credentials and sessions live outside tenant RLS** so sign-in can look up an email before the tenant is known: `auth_identity` (email unique, user_id, tenant_id, password_hash, failed_count, locked_until), `auth_session` (token_hash unique, user_id, tenant_id, csrf_hash, created/last_seen/expires/revoked_at, ip, user_agent), `auth_token` (purpose `invite\|reset`, token_hash unique, email, role, expires_at, used_at, created_by). `marsa_app` gets **no** direct grants on these three; it may only call `SECURITY DEFINER` functions (`auth_lookup(email)`, `auth_session_get(hash)`, `auth_token_consume(hash, purpose)` …) that take a hash or email and return the minimum. Check: the role is limited to the six listed values; a trigger refuses to demote or deactivate the last active Owner of a tenant. |
| `0007_participants.sql` | S4 | `shipment_participant` (id, tenant_id, shipment_id, user_id, source `creator\|manual\|email`, added_by, added_at, evidence jsonb, removed_by, removed_at); composite FKs; partial unique `(shipment_id, user_id) WHERE removed_at IS NULL`; index `(tenant_id, user_id) WHERE removed_at IS NULL`. Functions `app_current_user()`, `app_shipment_scope()` reading `app.user_id` / `app.shipment_scope`. **Restrictive** policies `shipment_visibility` on `shipment` (scope `all`, or an active participant row for the current user), and on `document`, `deadline`, `finding`, `suppressed_candidate` (via `shipment_id`), `document_version` (via document), `extracted_field`, `verification_result` (via version), `review_task` (via document). These are layered on, never replacing, `tenant_isolation`. |
| (none for S5) | S5 | No mail tables: email is not ingested (findings §4). The design waits for your OK. |

**Scope when unset.** Workers, migrations, seed and scripts run with `app.shipment_scope` unset, which means `all` *inside the tenant*: today's behaviour, unchanged. Tenant isolation still fails closed. The API never relies on that default: every authenticated request sets `app.user_id` and `app.shipment_scope` explicitly, and a request with a user but no scope throws. A DB test asserts this.

**How the user reaches `withTenant` without touching module code.** `@marsa/db` gets an `AsyncLocalStorage` principal. The API guard puts `{tenantId, userId, scope}` into it for the request, and `withTenant` adds two `set_config` calls when a principal is present. Signatures stay the same, and `module-consistency` is untouched.

**Rollback per migration:** the runner is forward-only, so each migration ships with `packages/db/rollback/000N_*.down.sql` (drop the new policies, functions and tables) plus a note that rolling back deletes users, sessions or participants. Existing tables are never altered except by adding policies, so the down scripts touch no existing data.

---

## 2. Permissions

One function in `kernel`: `can(principal, permission, resource?) → boolean`, **deny by default**, driven by a single table constant identical to your matrix:

`shipment.view` · `shipment.create` (+ `document.upload`) · `finding.resolve` · `message.draft` · `message.approve_send` · `amounts.view` · `data.export` · `audit.view` · `settings.templates_rules` (Manager: `templates` sub-scope only) · `assignment.manage` · `team.manage` · `records.purge`.

Resource rules on top of the matrix:
- Sales manager `message.approve_send`: only on a shipment they are on, and only when the recipient is the customer (Q6).
- `amounts.view` for Sales manager: off when `app_user.amounts_visible = false` (Owner toggles it).
- Existing actions mapped: tolerances → `settings.templates_rules` (rules part: Owner only); purge → `records.purge`; archive/edit/delete-empty shipment → `shipment.create` holders; review/triage/subtype/retry → `finding.resolve` holders; comment → `finding.resolve` or `message.draft`.
- Every denial returns 403 **only for in-scope resources**; an out-of-scope id is 404 before `can()` is consulted. Denials, role changes, invites, deactivations, resets and sign-in lockouts are audited with the actor `user:<uuid>`.
- The UI asks the API for the principal's permission list once per page and never renders a control the user cannot use. Finance and Viewer get "Open" only.

---

## 3. Login (S2)

Self-hosted, no SaaS, boring primitives:
- **Argon2id** via `@node-rs/argon2` (prebuilt binaries; avoids the native-build trouble noted in D-23). OWASP parameters (m=19 MiB, t=2, p=1).
- **Session**: random 32-byte token in an `httpOnly; Secure; SameSite=Lax; Path=/` cookie (`__Host-` prefix in production; plain name on http://localhost). Only its SHA-256 is stored. 12 h idle / 7 d absolute expiry. "Sign out everywhere" revokes all of the user's sessions.
- **CSRF**: a double-submit token (per-session random, sent as a header by the proxy's client calls) plus an `Origin` check on every non-GET.
- **Rate limit and lockout**: per account, 5 failures → locked 15 minutes, counted in `auth_identity` (durable); per IP, a sliding window in Redis (already running). The same generic message for "no such user" and "wrong password".
- **Invites and resets**: 32-byte single-use tokens, hashed, invites expire in 7 days and resets in 1 hour, consumed atomically. The Owner copies the link (no mailer exists, Q5). The accept-invite page shows the role in plain words ("You'll be a Sales manager: you'll see the shipments you're on…").
- **Web**: `/sign-in`, `/invite/[token]`, `/reset/[token]`, `/forgot-password` (Q5 text). The proxy forwards the cookie and CSRF header instead of the static token. Server components forward the cookie.
- Demo users (one per role, two Sales managers) are added to `scripts/seed.ts` with generated passwords written to a git-ignored `.seed-users.local` file, never printed to the terminal.

---

## 4. Slice order

| Slice | Delivers | Stops for |
|---|---|---|
| S1 | Tokens in `globals.css`, self-hosted Figtree (+ self-hosted Plex Mono for codes and Plex Sans Arabic so the existing Arabic toggle keeps its font), components (Button, Card, StatusPill, Chip, SectionHeader, WaitingRow, Sidebar, SearchInput, EmptyState), new shell, Today on existing data (Needs you / Waiting on others / All good per findings §3), existing screens restyled in place. Technical values move behind Details. Same API, no behaviour change. | **Your review of the look** |
| S2 | Users, sessions, sign-in / out / everywhere, invite, reset, lockout, CSRF, seeded demo users | — |
| S3 | `can()`, server enforcement on every route, Team and roles page (people, invite, role change, deactivate, amounts toggle, scope toggle, role matrix), last-Owner protection, audit of all of it | — |
| S4 | Participants, RLS visibility, the visible-shipments path, "People on this shipment" panel, Unassigned filter, scoped search, duplicate-message fix, `no-store` on files | — |
| S5 | Manual only. The mail design stays a proposal (findings §4). Dry-run report of who *would* be added by "creator" backfill: expected to be empty, since existing actors are `user:web` and similar | your OK on mail |
| S6 | Role-aware Today for each role; Guided first shipment (4 steps, side panel "what is this document?", Take a photo + Choose files, "Don't have every document yet? That's fine."); shown on first sign-in to `shipment.create` holders, skippable, reopenable | — |
| S7 | Clean-up, README/DECISIONS update (new D-26…), full test run, screenshots at 1360/390 | — |

---

## 5. Test plan

| Slice | Tests |
|---|---|
| S1 | Existing suites green; a token test (CSS variables present with the exact values); a "no external URL" test over `layout.tsx` and the CSS; screenshots of Today at 1360 and 390 px; keyboard-only pass over Today |
| S2 | DB/API: wrong password; unknown email gives the same response; lockout after 5 failures and expiry after 15 min (clock injected); expired invite; reused invite; expired reset; reused reset; sign out everywhere kills other sessions; CSRF missing or mismatched gives 403; session cookie flags; password hash is Argon2id |
| S3 | **Table-driven `can()` test generated from the matrix** (6 roles × 12 permissions, plus resource rules); every API route listed with its permission, with a test that fails if a new route has none; last Owner cannot be demoted or deactivated; denials are audited |
| S4 | **Scope test:** Sales managers A and B; shipments only-A, only-B, shared, unassigned. A never gets B's shipment through: list, counts (Today and sidebar), search, direct id (404), document file link (404), review queue, provenance, finding actions, timeline/audit, export (when it exists), duplicate upload ("This file is already in the system." with no id), create with a clashing reference (generic message). An `all`-scope user sees the unassigned shipment. A person added later sees earlier documents, and the add is audited. RLS test: with the API principal set, raw `SELECT` on every child table returns only visible rows |
| S5 | Dry-run report test (no rows written). The email-assignment tests in your brief are written but marked `todo` until mail exists |
| S6 | Today per role (Owner, Sales manager, Finance, Viewer: buttons present or absent); guided flow end to end by keyboard; camera input has `capture` |
| S7 | Full run: lint, typecheck, unit, db, golden (if Q2), `next build`; browser screenshots of Today, Guided, Sign in, Team at 1360 and 390 px; keyboard-only sign-in and add-a-shipment |

---

## 6. Rolling back each slice

| Slice | Rollback |
|---|---|
| S1 | `git revert` the slice commit (CSS, components, layout only) |
| S2 | `git revert` + `psql -f packages/db/rollback/0006_auth.down.sql` (drops users and sessions). The web returns to the static-token proxy in the reverted code |
| S3 | `git revert` (code only; no schema) |
| S4 | `git revert` + `0007_participants.down.sql` (drops the policies first, then the table) → visibility returns to tenant-wide |
| S5–S7 | `git revert` |

Each slice is one commit (after the Q1 baseline commit), so the reverts don't interleave.
