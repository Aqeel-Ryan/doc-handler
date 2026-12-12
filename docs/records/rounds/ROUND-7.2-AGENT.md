# Round 7.2 (agent report): system email, sign-up link, Forgot password (decision 75)

Checked against DECISIONS.md (73, 74, 75, 76; sign-in, two-step, sessions, lockout, audit, row-level security, data dictionary 47). No conflict found. Nothing committed (the main session commits). No live model call, no push, no `pnpm install`; no git write command was run.

## Built [verified by the tests listed]
- **System sender.** Port and fixed texts in `packages/kernel/src/system-mail.ts` (`SystemMailer.send(to, subject, text)`, `FakeSystemMailer`, English and Arabic, one plain sentence plus the link, or one sentence and a date). SMTP implementation `packages/mail/src/system-mailer.ts` (nodemailer, already in the repo; exported as `@spot/mail/system`), configured by `SYSTEM_MAIL_FROM` and `SYSTEM_MAIL_SMTP_URL` (documented in `.env.example`; the URL holds the password and is never printed). `SYSTEM_MAIL_FAKE=1` is refused in production (`assertSafeAuthConfig` and `systemMailerFromEnv`). Not reachable from the Send route, compose, inbox or quotation code (structural tests added).
- **Sign-up links.** Adding a company emails the Admin's link at once (`operatorAddCompany` now returns `{ companyId, emailSent }`, never a link). `POST /team/invites` emails the link and does not return it; it returns the token only when no sender is set up or the server refused (`emailSent:false`), as before. Links: 7 days, one use, the address is fixed in the invitation.
- **Forgot password.** `POST /auth/forgot-password` (same body and status for any address, answer floor 0.4 s, mail sent in the background, per-address limit 3 an hour applied silently, per-source 10 per 10 minutes as the standard 429), `POST /auth/reset-password` (link 30 minutes, single use, bound to the person, stored as SHA-256 in new table `password_reset`, newer request cancels older; sets the password, ends every session, forgets known devices, audits; never touches two-step or the sign-in waits; closed company gets the sign-in sentence, ended or suspended may reset). Pages `/forgot-password` and `/reset-password/[token]` (public), a **Forgot password?** link under the sign-in form, English and Arabic.
- **Lost two-step device.** Recovery codes already existed (10, at set-up). `resetMfaForUser` existed with no route or screen: added `POST /team/users/:id/reset-mfa` (Admin; coordinator or manager targets only) and a **Reset two-step sign-in** button with a small form on the Team screen. Changed the library so an Admin without two-step gives their password alone (decision 76); with two-step on they also give a code.
- **Operator.** `POST /operator/companies/:id/admin-link` ("Send a fresh sign-up link to the Admin" in the console): to the registered address only, cancels the earlier link, answers `{ ok: true }`, logged as `admin_link.sent` in the operator log, refused with a plain sentence when no sender is set up or the Admin has signed up; a refused mail server changes nothing.
- **Reminders.** The worker's access-reminders pass now also emails the 14/7/1-day rows through the system sender to each active Owner and Admin ("Your MARSA Spot access ends on <date>."), marks `email_sent_at` before sending (never twice), and unmarks it when nothing could be sent.
- **Migration** `0077_password_reset.sql` (new file only; dictionary entries added). The reminder mark needed no column.
- **Docs.** `docs/END-CHECKLIST.md` item 1.4f (sending account, SPF/DKIM/DMARC, the two .env lines, a test send) and updated 2.9 and 8.0; `docs/FIRST-DAY.md`; `docs/guides/sign-in.md`, `operator-console.md`, `README.md`; `HAND-CHECKS-BATCH-7.md` "Round 7.2"; REVIEW-LATER W12 rows (16); DECISIONS-TESTS row 75; `ROUND-7.2-EXISTING.md`. The invite page's false two-step note was removed.

## Left
- The Team guide (`docs/guides/team.md` or equivalent) was not rewritten; the guides README says it needs a re-read. No new guide files were written.
- No mail tells a person their two-step was reset (the order limits the sender's texts); the audit log and the sign-out are the trace.
- `pnpm company:create` and `pnpm admin:invite` still only print (kept on purpose).
- Not run: browser checks, a real SMTP server, SPF/DKIM/DMARC (END-CHECKLIST 1.4f).

## Tests (run only what I changed; output kept under the scratchpad)
- New: `packages/access/test/account-mail.db.test.ts` (20 passed), `apps/api/test/account-links-api.db.test.ts` (8 passed).
- Changed and re-run: `no-auto-send.unit` (87 passed), `operator-structure.unit`, `migrations-locked.unit`, `migrations-tenant-data.unit` (all passed); `packages/access` (all files), `packages/db` dictionary and operator, `operator-api`, `limits`, `staff-mfa`, `access-walk`, `access-walk-5.4` passed. `operator.db.test.ts` passed on the second run; one guess-slowing case failed once (flaky, not from this round).
- Typecheck `tsc --noEmit -p .`: kernel, access, mail, api, web, worker, all clean.
- Failing and NOT from this round (the owner's 12 Dec work, left alone): `apps/web/test/page-gates` (`(app)/rfqs/page.tsx` gate), `i18n-parity` (unused entries "Ask about an RFQ, or how to do something" and "Success"), `access-walk-ids` (query names `category`, `page`, and `limit` of the operator history).
- The migration was applied to the development database on 5442 (`pnpm db:migrate` also applied 0076 there, which had not been applied).

## Decisions (W12): 16 rows added to REVIEW-LATER.md (sender transport, its own file, fake switch, no-sender behaviour, mail texts, forgot-password limits, what a reset touches, table choice, Admin without two-step, no mail on a two-step reset, link not shown when emailed, invitation language, same answer for closed/deactivated, reminder claim, refused fresh link, the invite note).

## Needs the owner
A sending account and domain with SMTP credentials (END-CHECKLIST 1.4f) before any mail is really sent; DNS records (SPF, DKIM, DMARC); the two `.env` lines in the API and the worker. No new dependency is needed. Arabic of the mails and screens is AI-written and needs the native review (END-CHECKLIST stage 8).

## Review fixes (after the W3 review, passed with no blocker)
- `resetMfaForUser` now refuses a target that is not a coordinator or a manager (`invalid`), inside the library; docstring says no mail is sent (the audit entry and the forced sign-out are the trace). Test in `account-mail.db.test.ts`.
- Per-user limits: `TeamController.invite` 20 per 10 minutes (LIMITS; tested with a 429); the operator's fresh Admin link 20 per 10 minutes per operator inside `operatorSendAdminLink` (the operator controller is not in the limits table; tested). 
- The worker's sweep now calls `purgeAccountTokens` (used, revoked and expired reset links a day old, forgot-password counters two hours old); migration 0078 grants DELETE on `password_reset`. Tested.
- Reminder mail: "Your MARSA Spot access ends in N days, on <date>." ("tomorrow" for 1; Arabic too); several unsent rows for one company send only the latest and mark the older ones delivered. Tested.
- REVIEW-LATER: four rows (per-address limit trade-off, no notice on a two-step reset, SYSTEM_MAIL_FAKE with NODE_ENV unset, the worker's own reminder schedule); END-CHECKLIST 1.4f says NODE_ENV=production must be set.
- Tests re-run: packages/access, account-links-api (9), limits, dictionary, no-auto-send, operator-structure, migrations-locked all pass; tsc clean (kernel, access, api, worker). The flaky guess-slowing case of `operator.db.test.ts` failed again when run together with other files and passes alone (20/20).
