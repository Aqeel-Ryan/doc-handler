# Round 7.1: what exists today (written before the build)

Checked against DECISIONS.md (73, 74, 75 and the sign-in, two-step, session, company, row-level-security and audit decisions). Read from the code; nothing run for this report. Tags: [verified from code] = read in the file named.

## How a company is created today
- The only way is the command line on the server: `pnpm company:create -- --name "ABC Freight" --country QA --admin-email admin@abc.test` (`tools/scripts/company-create.ts`). There is no sign-up and no HTTP route [verified from code].
- It calls `createCompany` (`packages/access/src/company.ts`) as the app role (`spot_app`). In one company transaction (`withTenant`, the new id is made in code so `app.tenant_id` is set before the first insert) it inserts `company`, `company_setting`, `company_branding`, the starter port aliases, an audit entry `company.created`, and an ADMIN invite (`createInvite`, `packages/access/src/auth.ts`: 32-byte token kept only as SHA-256 in `auth_token`, valid 7 days) [verified from code].
- A trigger puts the company into `company_directory` (no row-level security; the workers walk it) [verified: migration 0001].
- The script prints the invite link once. The Admin opens `/invite/<token>`, sets name and password (`acceptInvite`), then must set up two-step sign-in before using the app (Admin and Owner require it; `needsStaffMfa`). The Admin invites the Owner, coordinators and managers (`packages/access/src/team.ts`); invites are copied by hand, never emailed [verified from code].
- There is no access period, no operator, no suspension: a company stays usable for ever once created [verified: no such table or column in migrations 0001 to 0075].

## How an Admin's or Owner's password is reset today
- A signed-in person changes their own password with `POST /me/password` (`changePassword`: current password required, other sessions ended, known devices forgotten) [verified from code].
- A person who lost password AND authenticator: the owner of MARSA runs `NEW_PASSWORD='...' pnpm owner:reset -- --email <admin or owner email> [--keep-mfa]` on the server (`tools/scripts/owner-reset.ts` -> `resetOwnerAccess`, `packages/access/src/owner-reset.ts`). It acts on an active Admin or Owner only, sets the password, turns two-step off unless `--keep-mfa`, signs the person out everywhere, clears the throttles and writes the audit entry `user.owner_reset`. It is never an HTTP route [verified from code].
- A coordinator's or manager's lost authenticator: an Admin resets it (`resetMfaForUser`, needs the Admin's own password and a code). Recovery codes (10, shown at set-up) exist for every account with two-step on [verified from code].
- "Forgot password" by email does not exist (decision 75, round 7.2) [verified: no route].

## What the operator account needs that does not exist
- Sign-in, sessions, two-step and the throttle all live in tables that carry a `tenant_id` and are written by `spot_app`. The operator belongs to no company, so the operator gets its own tables, its own session cookie, and a database role (`spot_operator`) that company code cannot use (round 7.1 builds these).
- The Owner's data export (DATA, round 1.4) exists: `POST /dataset/export` (`apps/api/src/modules/dataset/dataset.controller.ts`, Owner only, audited) [verified from code]. The read-only period reuses it.
