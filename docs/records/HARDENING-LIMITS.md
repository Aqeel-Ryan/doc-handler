# Hardening: limits (Round 11)

What a stranger can reach, what a signed-in person can send and how often, how sign-in is locked, and how long a session lives. Tests: `apps/api/test/limits.db.test.ts` (route limits, lock, sessions, body size), `packages/access/test/auth.db.test.ts` (sign-in delays and lock), `packages/access/test/mfa.db.test.ts` (two-step code lock), `apps/api/test/api.db.test.ts` ("every route needs a session except the public ones": the exact public list).

## Routes reachable without a session

| Route | What it does | Limit |
|---|---|---|
| `GET /health` | answers `{ ok: true }`; touches nothing | none (no database work; a limit would cost more than the route) |
| `POST /auth/sign-in` | password step | 60 attempts / 10 min per address (`SIGNIN_LIMIT_PER_10_MIN`), right or wrong; plus the failure limits below |
| `POST /auth/mfa` | two-step code | 30 / 10 min per address; plus 5 wrong codes per (account, source) or per known device per 15 min, and 10 per hour from unknown sources together (no account-wide code lock) |
| `GET /invites/:token` | shows an invite | 60 / 10 min per address (tokens are 32 random bytes: guessing is hopeless anyway) |
| `POST /invites/:token/accept` | accepts an invite | 20 / 10 min per address |
| `GET`/`DELETE /__e2e/outbox` | browser-test outbox | exists only when `E2E_FAKE_SEND=1` and not production; 404 otherwise |

There is no password-reset route (an Owner resets with `pnpm owner:reset` on the server). The one webhook is Meta's WhatsApp route (`/webhooks/whatsapp/:key`, since round 4.3): public, answered only after the line's key is found and the signature checked; limited per address, `POST` 600 / minute and the handshake `GET` 30 / 10 min (429 with `Retry-After`; tested in `apps/api/test/limits.db.test.ts`, round 5.4). The API sets `X-Content-Type-Options: nosniff` and `Cache-Control: no-store` on its answers and no `X-Powered-By` (round 5.4); port 4110 is never exposed to the internet. The mailbox OAuth `start` and `callback` routes need a session (the callback is bound to the session that started it) and are limited per person.

## Rate limits

`apps/api/src/common/rate-limit.guard.ts`: one table, `Controller.handler` -> limits; a global guard that runs after the sign-in check. A limit `per person` counts the signed-in person; on a public route it counts the client address (`x-spot-client-ip`, believed only with `INTERNAL_PROXY_SECRET`, else the socket address). The counter is the database one (`rate_hit`, fixed windows shared by every API instance; Redis is not needed for it). Over a limit: **429 `rate_limited`**, "Too many requests in a short time. Wait a few minutes, then try again." (Arabic in `apps/web/lib/ar-strings.ts`), a `Retry-After` header and `params.retryAfterSeconds`; nothing is done.
`SPOT_RATE_LIMIT_SCALE` multiplies every max: the test setup sets 1000 and the browser stack 20 (they act far more often than a person); production leaves it unset (1). The test `the limits table covers every route a stranger can reach, and names only real routes` fails when a public route has no limit or a handler in the table is renamed.

Other limits that already existed and stay: the mailbox hourly send cap (`company_setting.send_hourly_cap`, default 30, 429 `hourly_cap`), Aqeel's daily question and money allowance per person (`capState`, packages/aqeel/src/service/ask.ts), the mail sync daily cap per mailbox, and the model usage caps.

### Step 3b additions

| Route | Limit |
|---|---|
| `GET /inbox/:mailboxId/changes` | 10 / minute per person (the screen polls once a minute while the inbox is open and on window focus; a person with two tabs makes 4 a minute, focus events on top) |
| `GET /inbox/panel`, `GET /inbox/bunch/:rfqId`, `GET /inbox/work`, `GET /inbox/rfqs` | 240, 60, 120 and 120 / minute per person (`inbox-open`, `inbox-bunch`, `inbox-list`, `inbox-list`); `GET /inbox/todo` was removed in round 3.2 |
| `POST .../make-rfq` | 30 / 10 minutes per person |
| `POST .../not-for-us` and `.../undo` | 300 / 10 minutes per person (with the other inbox changes) |

## Sign-in: delays, the attack state and known devices (no account enumeration; nobody is locked out by a stranger)

Built in round 2.1 of batch 2 from `docs/records/LOCKOUT-PROPOSAL.md`, which replaced the old rule "10 failures lock the account for 15 minutes for everyone". All counts are keyed on a hash of the address typed, so an address with no account is treated exactly like one with an account: same sentence ("Email or password is incorrect."), same waits, same refusal. Source = the trusted client address (`x-spot-client-ip` only with the proxy secret; IPv6 counted per /64).

| Layer | Rule | Message (429 `locked`) |
|---|---|---|
| pair (address, source) | 3 free tries, then the wait doubles (4 s, 8 s, ... 15 min); the right password clears that pair only | "Wait {seconds} seconds, then try again." / "Wait {minutes} minutes, then try again." |
| source | 30 failures across all addresses in 10 min stop that source (`SIGNIN_IP_FAILS_PER_10_MIN`); it does not apply to a known device | "Too many attempts from here. Wait a few minutes and try again." |
| known device | a browser holding the `spot_device` cookie (issued after a FULL sign-in, 60 days, HttpOnly, Secure, only its SHA-256 kept in `signin_known`) is counted on the device itself: the same delays, never slowed by anyone else | as above |
| attack state | 10 failures from NOT-KNOWN sources on one account (or address) in 15 min start it for 30 min, renewed by each such failure (`SIGNIN_ACCOUNT_FAILS_PER_15_MIN`); audited `auth.sign_in_attack_started`; it refuses nobody by itself | - |
| shared budget | during the attack state an unknown source on an account WITHOUT a second factor takes a turn from one budget: 10 password checks per hour and 240 per day for all unknown sources together; when it is used up the attempt is refused UNCHECKED (even a right password), audited once an hour `auth.sign_in_budget_exhausted`. A known device or known source is never held; an account WITH a second factor is not capped at the password step | "Too many tries on this account from new places. Sign in from a device you have used before, or try again later." |
| two-step code | 5 wrong codes per challenge; 5 per (account, source) or per known device per 15 min; 10 per hour from unknown sources together; a known device's counter is its own | "Too many wrong codes. Try again in 15 minutes." |
| signed-in code checks | Turning two-step off or resetting someone asks for the person's own code: 5 wrong per SESSION per 15 min, 10 per hour per account; these counters are never read by sign-in (no account-wide second-step lock) | "Too many wrong codes. Try again in 15 minutes." |
| told, in the app only | No email, by the owner's rule. The episode is recorded (`account_lockout`, migration 0034) and told once at the person's next sign-in ("Someone tried to sign in to your account N times from n sources. They did not get in; your own sign-in was not blocked."; `GET /me/lockout-notice`), with "You signed in from a new place." when it applies (`auth_session.new_place`, migration 0063), and as an in-app alert (kind `account_locked`) to the Admin | - |
| the way back | The Admin presses **Clear sign-in limits** beside a person on the Team page (`POST /team/users/:id/clear-sign-in-limits`, Admin only, audited `auth.sign_in_limits_cleared`): the delays, the state, the budget and the code counters go; known devices stay. A person refused as an unknown source signs in from a device or source they have used before, or waits (the state ends 30 minutes after the last failure, the budget each hour). An Admin or Owner who is shut out uses the server procedure `pnpm owner:reset` (END-CHECKLIST 2.9): it also clears the delays, the attack state, the budget, the code counters and every known device and source | - |

Known devices and sources are forgotten when the password changes or the server reset runs. Every failure on a real account is audited `auth.sign_in_failed` (with `known` and the count), every full sign-in `auth.signed_in` (with `known_device`, `new_source`), every wrong or refused code `auth.mfa_failed`. An attempt is taken before the slow password check, atomically, so parallel guesses cannot multiply (tests: `packages/access/test/lockout-rule.db.test.ts`, `auth.db.test.ts`, `mfa.db.test.ts`, `apps/api/test/limits.db.test.ts`). Production refuses to start without `INTERNAL_PROXY_SECRET` (24 characters or more, the same in the API and the web service): without it every visitor counts as the proxy and every count merges. Residual risks are the proposal's seven (a genuine person on a new device and network, with no second factor, can be refused for up to 30 minutes while an attack lasts; a botnet still gets about 3 free first guesses per source; people behind one office address share a source).

## Sessions

- Idle: 12 hours without a request ends the session (`SESSION_IDLE_HOURS`). Absolute: 7 days from sign-in whatever the use (`SESSION_ABSOLUTE_DAYS`). Sign-out revokes the session; a password change revokes the others; deactivation revokes all.
- Cookie: `HttpOnly`, `Secure` (always in production; off only with `COOKIE_INSECURE_DEV=1` outside production), `SameSite=Lax`, `Path=/`, `Expires` = the absolute end; named `__Host-spot_session` in production. The token is stored only as a SHA-256.
- Every change needs the CSRF token (derived from the session token; 403 otherwise).
- Re-authentication: changing the password needs the current one; starting and turning off two-step sign-in need the password (each password offered while signed in is throttled on its own counter, so it cannot lock the person out of signing in).
- Round 11 fix: a new session's `last_seen_at` is the sign-in time on the caller's clock (it was the database's `now()`), so idle and absolute expiry are measured on one clock.

## Body sizes

The JSON parser takes 1 MB on every route. Three routes read more, each with its own parser mounted before the 1 MB one, and only for a request that carries a session cookie (without one it falls through to the 1 MB parser and the sign-in check):

| Route | Body | Decoded content |
|---|---|---|
| `POST /sanctions/lists/import` | 28 MB | file 20 MB |
| `POST /rates/sheets`, `POST /rates/sheets/preview` | 14.5 MB | .xlsx 10 MB |
| `POST /rfqs/read-image` | 35 MB | 5 images, 25 MB in all, or one scanned PDF |

Over the limit: 413 `too_large` with a plain sentence. The raised parsers read the body before the rate-limit guard runs, so a person over the limit still uploads once before the 429 (they hold a session; a stranger cannot reach the big parsers).

## Every route

GET and DELETE carry no body. "Session: none" routes are the public ones above.

| Route | Handler | Session | Body | Rate limit |
|---|---|---|---|---|
| `GET /alerts` | AlertsController.list | yes | - | - |
| `GET /alerts/count` | AlertsController.count | yes | - | - |
| `POST /alerts/read` | AlertsController.read | yes | 1 MB | - |
| `GET /rfqs/:id/answers` | AnswersController.list | yes | - | - |
| `POST /rfqs/:id/answers/:aid/handled` | AnswersController.handled | yes | 1 MB | - |
| `POST /rfqs/:id/amendments/:pid/apply` | AnswersController.apply | yes | 1 MB | - |
| `POST /rfqs/:id/amendments/:pid/dismiss` | AnswersController.dismiss | yes | 1 MB | - |
| `POST /rfqs/:id/cancellation/confirm` | AnswersController.confirm | yes | 1 MB | - |
| `POST /rfqs/:id/cancellation/resume` | AnswersController.resume | yes | 1 MB | - |
| `GET /aqeel/status` | AqeelController.status | yes | - | - |
| `POST /aqeel/ask` | AqeelController.ask | yes | 1 MB | 20 / 1 min per person; 300 / 1 h per person |
| `GET /aqeel/conversation` | AqeelController.list | yes | - | - |
| `DELETE /aqeel/conversation` | AqeelController.clear | yes | - | - |
| `GET /aqeel/cards/:id` | AqeelController.one | yes | - | - |
| `POST /aqeel/cards/:id/show-again` | AqeelController.again | yes | 1 MB | - |
| `POST /aqeel/cards/:id/dismiss` | AqeelController.dismiss | yes | 1 MB | - |
| `POST /aqeel/drafts/:messageId/use-typed` | AqeelController.typed | yes | 1 MB | - |
| `GET /aqeel/usage` | AqeelController.usage | yes | - | - |
| `GET /archive` | ArchiveController.list | yes | - | - |
| `GET /archive/stats` | ArchiveController.stats | yes | - | - |
| `POST /auth/sign-in` | AuthController.signIn | none | 1 MB | 60 / 10 min per address |
| `POST /auth/mfa` | AuthController.mfa | none | 1 MB | 30 / 10 min per address |
| `POST /auth/sign-out` | AuthController.out | yes | 1 MB | - |
| `GET /invites/:token` | AuthController.invite | none | - | 60 / 10 min per address |
| `POST /invites/:token/accept` | AuthController.accept | none | 1 MB | 20 / 10 min per address |
| `GET /me` | AuthController.me | yes | - | - |
| `GET /me/lockout-notice` | AuthController.lockoutNotice | yes | - | - |
| `PATCH /me` | AuthController.patchMe | yes | 1 MB | - |
| `POST /me/password` | AuthController.password | yes | 1 MB | 10 / 10 min per person |
| `POST /me/mfa/start` | AuthController.mfaStart | yes | 1 MB | 10 / 10 min per person |
| `POST /me/mfa/confirm` | AuthController.mfaConfirm | yes | 1 MB | 10 / 10 min per person |
| `POST /me/mfa/disable` | AuthController.mfaDisable | yes | 1 MB | 10 / 10 min per person |
| `GET /rfqs/:id/compare` | CompareController.one | yes | - | - |
| `POST /rfqs/:id/compare/run` | CompareController.runIt | yes | 1 MB | - |
| `POST /rfqs/:id/compare/choose` | CompareController.choose | yes | 1 MB | - |
| `GET /rfqs/:id/margin` | CompareController.margin | yes | - | - |
| `GET /margin-rules` | MarginRulesController.list | yes | - | - |
| `GET /margin-rules/preview` | MarginRulesController.preview | yes | - | - |
| `POST /margin-rules` | MarginRulesController.create | yes | 1 MB | - |
| `PUT /margin-rules/order` | MarginRulesController.order | yes | 1 MB | - |
| `PATCH /margin-rules/:rid` | MarginRulesController.patch | yes | 1 MB | - |
| `DELETE /margin-rules/:rid` | MarginRulesController.remove | yes | - | - |
| `GET /customers` | CustomersController.list | yes | - | - |
| `GET /customers/:id` | CustomersController.one | yes | - | - |
| `POST /customers` | CustomersController.create | yes | 1 MB | - |
| `PATCH /customers/:id` | CustomersController.patch | yes | 1 MB | - |
| `POST /customers/:id/contacts` | CustomersController.addContact | yes | 1 MB | - |
| `GET /fx` | FxController.list | yes | - | - |
| `POST /fx` | FxController.enter | yes | 1 MB | - |
| `GET /mailboxes` | MailboxController.list | yes | - | - |
| `POST /mailboxes/imap` | MailboxController.imap | yes | 1 MB | 10 / 10 min per person |
| `GET /mailboxes/:provider(google\|microsoft)/start` | MailboxController.start | yes | - | 20 / 10 min per person |
| `GET /mailboxes/:provider(google\|microsoft)/callback` | MailboxController.callback | yes | - | 20 / 10 min per person |
| `POST /mailboxes/:id/allow-send` | MailboxController.allowSend | yes | 1 MB | - |
| `POST /mailboxes/:id/allow-manage` | MailboxController.allowManage | yes | 1 MB | 20 / 10 min per person (with the sign-in start) |
| `POST /mailboxes/:id/revoke-manage` | MailboxController.revokeManage | yes | 1 MB | 20 / 10 min per person |
| `GET /inbox/notices`, `POST /inbox/notices/:key/seen` | NoticesController | yes | 1 MB | 120 / min reads, 300 / 10 min marks |
| `POST /inbox/:mailboxId/messages/:id/reply`, `/reply-all`, `/forward`, `POST /inbox/:mailboxId/drafts` | ComposeController.reply, replyAll, forward, newDraft | yes | 1 MB | 60 / 10 min per person together |
| `GET`, `PUT`, `DELETE /inbox/:mailboxId/drafts/:id`, `DELETE .../attachments/:aid` | ComposeController.getDraft, saveDraft, deleteDraft, detach | yes | 1 MB | 300 / 10 min per person together |
| `POST /inbox/:mailboxId/drafts/:id/attachments` | ComposeController.attach | yes | 28 MB (a 20 MB file as base64; the one raised parser, `compose-body.ts`) | 40 / 10 min per person |
| `POST /inbox/:mailboxId/drafts/:id/send`, `POST /inbox/:mailboxId/send-new` | ComposeController.send, sendNew | yes | 1 MB | **20 / 10 min per person together** (on top of the provider's own limits) |
| `GET /me/footer`, `GET /inbox/compose-hints` | FooterController.get, ComposeHintsController.hints | yes | - | 120 / min per person |
| `PUT /me/footer`, `DELETE /me/footer/logo`, `DELETE /me/footer` | FooterController.put, removeLogo, remove | yes | 1 MB | 60 / 10 min per person together |
| `POST /me/footer/logo` | FooterController.logo | yes | **300 KB** (a 150 KB picture as base64; its own parser, `footer-body.ts`, refuses a bigger body before reading it) | 20 / 10 min per person |
| `POST /me/footer/preview` | FooterController.preview | yes | 1 MB | 120 / min per person |
| `POST /rfqs/:id/messages/:mid/footer/refresh` | SendController.refresh | yes | - | 60 / 10 min per person (with mark-sent and release) |
| `POST /mailboxes/:id/pause` | MailboxController.pause | yes | 1 MB | - |
| `POST /mailboxes/:id/reading` | MailboxController.reading | yes | 1 MB | - |
| `DELETE /mailboxes/:id` | MailboxController.disconnect | yes | - | - |
| `GET /rfqs/:id/outcome` | OutcomeController.one | yes | - | - |
| `POST /rfqs/:id/outcome` | OutcomeController.record | yes | 1 MB | - |
| `POST /rfqs/:id/pause` | OutcomeController.pause | yes | 1 MB | - |
| `POST /rfqs/:id/resume` | OutcomeController.resume | yes | 1 MB | - |
| `POST /rfqs/:id/reopen` | OutcomeController.reopen | yes | 1 MB | - |
| `GET /rfqs/:id/handover.pdf` | OutcomeController.pdf | yes | - | - |
| `GET /rfqs/:id/handover.csv` | OutcomeController.csv | yes | - | - |
| `GET /partners` | PartnersController.list | yes | - | - |
| `GET /partners/template` | PartnersController.template | yes | - | - |
| `POST /partners` | PartnersController.create | yes | 1 MB | - |
| `PATCH /partners/:id` | PartnersController.patch | yes | 1 MB | - |
| `POST /partners/:id/routes` | PartnersController.addRoute | yes | 1 MB | - |
| `DELETE /partners/routes/:routeId` | PartnersController.removeRoute | yes | - | - |
| `GET /partners/:id` | PartnersController.one | yes | - | - |
| `POST /partners/import/preview` | PartnersController.preview | yes | 1 MB | 30 / 10 min per person |
| `POST /partners/import` | PartnersController.import | yes | 1 MB | 30 / 10 min per person |
| `GET /places/search` | PlacesController.search | yes | - | - |
| `POST /places/resolve` | PlacesController.resolve | yes | 1 MB | - |
| `POST /places/confirm` | PlacesController.confirm | yes | 1 MB | - |
| `GET /rfqs/:id/quotation` | QuotationController.one | yes | - | - |
| `POST /rfqs/:id/quotation` | QuotationController.make | yes | 1 MB | - |
| `POST /rfqs/:id/quotation/revise` | QuotationController.revise | yes | 1 MB | - |
| `DELETE /rfqs/:id/quotation` | QuotationController.withdraw | yes | - | - |
| `PATCH /rfqs/:id/quotation/message` | QuotationController.edit | yes | 1 MB | - |
| `GET /rfqs/:id/quotation/pdf` | QuotationController.pdf | yes | - | - |
| `GET /email-templates` | EmailTemplatesController.list | yes | - | - |
| `POST /email-templates/preview` | EmailTemplatesController.preview | yes | 1 MB | - |
| `PATCH /email-templates/:kind/:lang` | EmailTemplatesController.save | yes | 1 MB | - |
| `DELETE /email-templates/:kind/:lang` | EmailTemplatesController.restore | yes | - | - |
| `GET /rates/sheets` | RatesController.list | yes | - | - |
| `GET /rates/template` | RatesController.template | yes | - | - |
| `POST /rates/sheets/preview` | RatesController.preview | yes | 14.5 MB (file 10 MB) | 30 / 10 min per person |
| `POST /rates/sheets` | RatesController.create | yes | 14.5 MB (file 10 MB) | 30 / 10 min per person |
| `GET /rates/sheets/:id` | RatesController.one | yes | - | - |
| `POST /rates/sheets/:id/activate` | RatesController.activate | yes | 1 MB | - |
| `DELETE /rates/sheets/:id` | RatesController.discard | yes | - | - |
| `POST /rfqs/:id/sourcing/sheet-quotes` | RatesController.sheetQuotes | yes | 1 MB | - |
| `GET /rfqs` | RfqsController.list | yes | - | - |
| `POST /rfqs/read-text` | RfqsController.readText | yes | 1 MB | - |
| `POST /rfqs/read-image` | RfqsController.readImage | yes | 35 MB (images 25 MB) | 10 / 10 min per person |
| `POST /rfqs` | RfqsController.create | yes | 1 MB | - |
| `GET /rfqs/:id/parties` | RfqsController.parties | yes | - | - |
| `PUT /rfqs/:id/parties` | RfqsController.putParties | yes | 1 MB | - |
| `GET /rfqs/:id` | RfqsController.one | yes | - | - |
| `GET /rfqs/:id/image-attachment` | RfqsController.imageAttachment | yes | - | - |
| `PATCH /rfqs/:id` | RfqsController.patch | yes | 1 MB | - |
| `POST /rfqs/:id/claim` | RfqsController.claim | yes | 1 MB | - |
| `POST /rfqs/:id/pass-on` | RfqsController.passOn | yes | 1 MB | - |
| `POST /rfqs/:id/reassign` | RfqsController.reassign | yes | 1 MB | - |
| `POST /rfqs/:id/customer` | RfqsController.pickCustomer | yes | 1 MB | - |
| `POST /rfqs/:id/customer-name` | RfqsController.customerName | yes | 1 MB | - |
| `POST /rfqs/:id/customer-address/confirm` | RfqsController.confirmAddress | yes | 1 MB | - |
| `POST /rfqs/:id/release-hold` | RfqsController.release | yes | 1 MB | - |
| `POST /rfqs/:id/confirm-image` | RfqsController.confirmImage | yes | 1 MB | - |
| `GET /rfqs/:id/lanes-review` | RfqsController.lanesReview | yes | - | - |
| `POST /rfqs/:id/lanes` | RfqsController.addLane | yes | 1 MB | - |
| `PATCH /rfqs/:id/lanes/:laneId` | RfqsController.patchLane | yes | 1 MB | - |
| `DELETE /rfqs/:id/lanes/:laneId` | RfqsController.removeLane | yes | - | - |
| `POST /rfqs/:id/reviews/:rid/answer` | RfqsController.answer | yes | 1 MB | - |
| `POST /rfqs/:id/reviews/:rid/reopen` | RfqsController.reopen | yes | 1 MB | - |
| `GET /rfqs/:id/readiness` | RfqsController.readiness | yes | - | - |
| `POST /rfqs/:id/reply-to` | RfqsController.replyTo | yes | 1 MB | - |
| `PATCH /rfqs/:id/messages/:mid` | RfqsController.editMessage | yes | 1 MB | - |
| `GET /rfqs/:id/timeline` | RfqsController.timeline | yes | - | - |
| `GET /sanctions/lists` | SanctionsController.lists | yes | - | - |
| `POST /sanctions/lists/import` | SanctionsController.importFile | yes | 28 MB (file 20 MB) | 10 / 1 h per person |
| `GET /rfqs/:id/sanctions` | SanctionsController.rfqStatus | yes | - | - |
| `POST /rfqs/:id/sanctions/screen` | SanctionsController.screen | yes | 1 MB | - |
| `GET /sanctions/open-hits` | SanctionsController.openHits | yes | - | - |
| `GET /sanctions/hits/:id` | SanctionsController.hit | yes | - | - |
| `POST /sanctions/hits/:id/decide` | SanctionsController.decide | yes | 1 MB | - |
| `GET /__e2e/outbox` | E2eOutboxController.outbox | none | - | none (no database work) |
| `DELETE /__e2e/outbox` | E2eOutboxController.clear | none | - | none (no database work) |
| `GET /rfqs/:id/messages/:mid` | SendController.view | yes | - | - |
| `POST /rfqs/:id/messages/:mid/reopen` | SendController.reopen | yes | 1 MB | - |
| `POST /rfqs/:id/messages/:mid/send` | SendController.send | yes | 1 MB | 30 / 10 min per person |
| `POST /rfqs/:id/approvals/ask` | ApprovalsController.ask | yes | 1 MB | 60 / 10 min per person |
| `POST /rfqs/:id/approvals/:aid/withdraw` | ApprovalsController.withdraw | yes | - | 60 / 10 min per person |
| `POST /rfqs/:id/approvals/:aid/approve` | ApprovalsController.approve | yes | 1 MB | 60 / 10 min per person (shared with decline) |
| `POST /rfqs/:id/approvals/:aid/decline` | ApprovalsController.decline | yes | 1 MB | 60 / 10 min per person (shared with approve) |
| `GET /rfqs/:id/approvals` | ApprovalsController.state | yes | - | - |
| `GET /reports` | ReportsController.get | yes | - | - |
| `POST /dataset/export` | DatasetController.export | yes | 1 KB | 3 / hour per person (the Owner's dataset export, decision 47; audited as `dataset.exported`) |
| `POST /customers/:id/not-duplicate` | CustomersController.notDuplicate | yes | 1 KB | - |
| `POST /partners/:id/not-duplicate` | PartnersController.notDuplicate | yes | 1 KB | - |
| `GET /settings` | SettingsController.get | yes | - | - |
| `PATCH /settings` | SettingsController.patch | yes | 1 MB | - |
| `POST /settings/domains` | SettingsController.addDomain | yes | 1 MB | - |
| `DELETE /settings/domains/:id` | SettingsController.removeDomain | yes | - | - |
| `PUT /settings/holidays` | SettingsController.holidays | yes | 1 MB | - |
| `GET /settings/aliases` | SettingsController.aliases | yes | - | - |
| `POST /settings/aliases` | SettingsController.addAlias | yes | 1 MB | - |
| `DELETE /settings/aliases/:id` | SettingsController.removeAlias | yes | - | - |
| `GET /settings/assignment-rules` | AssignmentRulesController.list | yes | - | - |
| `PUT /settings/assignment-rules` | AssignmentRulesController.replace | yes | 1 MB | - |
| `GET /rfqs/:id/sourcing` | SourcingController.one | yes | - | - |
| `POST /rfqs/:id/sourcing/start` | SourcingController.start | yes | 1 MB | - |
| `PATCH /rfqs/:id/sourcing/drafts/:mid` | SourcingController.editDraft | yes | 1 MB | - |
| `POST /rfqs/:id/sourcing/drafts/:mid/discard` | SourcingController.discard | yes | 1 MB | - |
| `POST /rfqs/:id/sourcing/extend` | SourcingController.extend | yes | 1 MB | - |
| `POST /rfqs/:id/sourcing/close` | SourcingController.close | yes | 1 MB | - |
| `POST /rfqs/:id/sourcing/replies` | SourcingController.paste | yes | 1 MB | 60 / 10 min per person |
| `POST /rfqs/:id/sourcing/replies/:rid/reread` | SourcingController.reread | yes | 1 MB | 30 / 10 min per person |
| `POST /rfqs/:id/sourcing/replies/:rid/pick` | SourcingController.pick | yes | 1 MB | - |
| `POST /rfqs/:id/sourcing/replies/:rid/followup` | SourcingController.followup | yes | 1 MB | - |
| `GET /rfqs/:id/sourcing/replies/:rid/files/:fid` | SourcingController.file | yes | - | - |
| `POST /rfqs/:id/sourcing/quotes` | SourcingController.byHand | yes | 1 MB | - |
| `POST /rfqs/:id/sourcing/quotes/:qid/lanes` | SourcingController.lanes | yes | 1 MB | - |
| `POST /rfqs/:id/sourcing/revise` | SourcingController.revise | yes | 1 MB | - |
| `POST /rfqs/:id/sourcing/quotes/:qid/confirm-image` | SourcingController.confirmImage | yes | 1 MB | - |
| `PATCH /rfqs/:id/sourcing/quotes/:qid` | SourcingController.correct | yes | 1 MB | - |
| `GET /audit` | AuditController.audit | yes | - | - |
| `GET /alerts` | AuditController.alerts | yes | - | - |
| `POST /alerts/:id/read` | AuditController.read | yes | 1 MB | - |
| `GET /health` | HealthController.health | none | - | none (no database work) |
| `GET /tariff` | TariffController.list | yes | - | - |
| `POST /tariff` | TariffController.create | yes | 1 MB | - |
| `PATCH /tariff/:lid` | TariffController.patch | yes | 1 MB | - |
| `DELETE /tariff/:lid` | TariffController.remove | yes | - | - |
| `GET /team` | TeamController.list | yes | - | - |
| `POST /team/invites` | TeamController.invite | yes | 1 MB | - |
| `DELETE /team/invites/:id` | TeamController.revoke | yes | - | - |
| `PATCH /team/users/:id` | TeamController.patch | yes | 1 MB | - |
| `GET /triage` | TriageController.list | yes | - | - |
| `GET /triage/ignored` | TriageController.ignored | yes | - | - |
| `POST /triage/ignored/:id/make-rfq` | TriageController.makeFromIgnored | yes | 1 MB | - |
| `GET /triage/:id/mail` | TriageController.mail | yes | - | - |
| `POST /triage/:id/make-rfq` | TriageController.makeRfq | yes | 1 MB | - |
| `POST /triage/:id/not-for-us` | TriageController.notForUs | yes | 1 MB | - |
| `POST /triage/:id/reopen` | TriageController.reopen | yes | 1 MB | - |
