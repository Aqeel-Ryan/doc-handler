# Round 7.2: what existed before the build

Checked against DECISIONS.md (73 to 76; sign-in, invites, sessions, lockout, audit, two-step). Read from the code at the start of round 7.2 (this file was written when the facts were gathered; the build followed). Tags: [verified from code].

## Invitations
- `createInvite` (`packages/access/src/auth.ts`) makes a 32-byte random token kept only as SHA-256 in `auth_token` (purpose `invite`), for ONE address and role, valid `INVITE_DAYS` = 7 days; a new invite for the same address cancels the open one; it refuses an address that already has an account. `inviteInfo` refuses a cancelled link (not found), a used one (used), an expired one (expired) and a company that has ended or closed. `acceptInvite` spends the token atomically and creates the user from the address stored with the token: the accept call takes a name and a password only, so a link can only register the address it was made for [verified from code].
- Nobody emailed it. The Admin copied the link from the Team screen (`POST /team/invites` returned `token`); `pnpm company:create` and `pnpm admin:invite` print one; the operator console added a company and dropped the link [verified].

## Email sending that exists
- `packages/mail`: SMTP through nodemailer (`smtp.ts` only verifies a login; `send-door.ts` sends a person's own RFQ mail after a Send press, with an approval grant; compose sends ordinary mail; Graph and Gmail doors). All of it is "a person's mailbox" mail, behind `apps/api/test/no-auto-send.unit.test.ts` (which names the only files allowed to call `.sendMail(`, import nodemailer, or build a transport). No "mail via gateway" path exists. None of it is usable for MARSA's own mail: it needs a company's mailbox row and an approval grant [verified].
- What could be reused: the dependency (nodemailer, in `packages/mail`) and the `smtpProblem`-style habit of never passing a server's words on. A new, separate file was needed.

## Lost two-step device
- Recovery codes: 10 codes shown once at set-up (`confirmMfaSetup`), stored hashed, each works once at sign-in [verified, tested in `mfa.db.test.ts`].
- `resetMfaForUser` (`mfa.ts`): an Admin resets another person's two-step (Admin's own password and a code from their own authenticator; sessions end; audit `auth.mfa_reset_by_owner`). The LIBRARY existed and was tested, but there was NO route and NO screen for it [verified: no caller outside the test]. It also required the Admin to have two-step on, which decision 76 made optional.
- The server reset for a person who lost everything: `pnpm owner:reset` (`owner-reset.ts`), Admin or Owner only [verified].

## Sign-in throttle and lockout
- `signin-throttle.ts` (LOCKOUT-PROPOSAL.md): per (address hash, source) wait that doubles from the 4th try, a per-source failure ceiling, a known-device counter, the attack state with a shared budget for unknown sources. Nobody is locked out by a stranger; an address with no account behaves like one with an account (keys are hashes). `rate_hit` (`@spot/db rateLimit`) holds the counters; route limits live in `apps/api/src/common/rate-limit.guard.ts` with `SPOT_RATE_LIMIT_SCALE`, and `limits.db.test.ts` demands a limit for every public route [verified].
- Forgot-password follows the same discipline: counts keyed on the address hash and the source, counted for registered and unregistered addresses alike, and it never touches `signin_fail`.

## Not there before
- No "Forgot password" (no route, no table, no page). `company_access_reminder.email_sent_at` existed (migration 0076) for the reminder email; no sender. No system sender, no `emailSent` flag, no operator "fresh link" [verified].
