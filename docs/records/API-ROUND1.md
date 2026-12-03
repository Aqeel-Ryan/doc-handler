# Round 1 API contract (API server on :4110, web on :3110)

The browser talks only to the web app. The web app forwards `/api/proxy/<path>` to `API_URL/<path>`, passing the
`spot_session` cookie and the `x-csrf-token` header, and relays `Set-Cookie`. Server components call the API directly
with the request's cookie. JSON in, JSON out. Errors: HTTP status plus `{ "error": { "code": "invalid", "message": "plain English", "params": {} } }`.
A thing the person may not see answers **404**, never 403.

Cookie: `spot_session` (HttpOnly, SameSite=Lax, Path=/, Secure unless COOKIE_INSECURE_DEV=1). Every non-GET needs
header `x-csrf-token` (returned by `GET /me` as `csrf`), except sign-in, MFA step, invite accept.

## Auth
- `POST /auth/sign-in` `{email,password}` -> `{step:'signed_in'}` (cookie set) or `{step:'mfa',challenge}`; wrong email/password: 401 `invalid` with the one sentence "Email or password is incorrect."; throttled: 429 `locked`.
- `POST /auth/mfa` `{challenge,code}` -> `{step:'signed_in'}`
- `POST /auth/sign-out`
- `GET /me` -> `{ user:{id,email,displayName,handle,role:'owner'|'coordinator',language:'en'|'ar',sanctionsReviewer}, company:{id,name,country}, csrf, settings:{rfqVisibility,commonMailbox:string|null}, mfa:{enabled,pending,recoveryLeft,requiredByCompany} }` or 401
- `PATCH /me` `{displayName?,language?,handle?}`
- `POST /me/password` `{current,next}`
- `POST /me/mfa/start` `{password}` -> `{secret,otpauth}`; `POST /me/mfa/confirm` `{code}` -> `{recoveryCodes:[...]}`; `POST /me/mfa/disable` `{code,password}`
- `GET /invites/:token` -> `{email,role,companyName}` (404 if bad/expired/used); `POST /invites/:token/accept` `{displayName,password}` -> signs in.

## Team (Owner)
- `GET /team` -> `{users:[{id,email,displayName,handle,role,status,sanctionsReviewer,createdAt}],invites:[{id,email,role,expiresAt}]}` (coordinators may read the list of names/handles/roles only: `GET /team` for them omits emails of others? No: same shape; it is needed for "Pass on".)
- `POST /team/invites` `{email,role}` -> `{id,token,expiresAt}` (the Owner copies the link `/invite/<token>`; no email is sent)
- `DELETE /team/invites/:id`
- `PATCH /team/users/:id` `{role?,handle?,status?,sanctionsReviewer?}` (last Owner cannot be demoted or deactivated: 409 `last_owner`)

## Settings (Owner writes; everyone signed in reads the first)
- `GET /settings` -> `{ company:{name,country}, rfqVisibility, commonMailboxAddress, unclaimedAlertHours, workingDays, workingStart, workingEnd, timezone, defaultMarginPct, rfqWaitHours, quoteCurrency, quoteValidDays, paymentTermsEnabled, sanctionsMaxAgeDays, coordinatorsMayClear, blockedCountries, mfaRequired, mailViaGateway, domains:[{id,domain}], holidays:[{day,note}] }`
- `PATCH /settings` any subset of the scalar fields above (Owner). Audited with before/after.
- `POST /settings/domains` `{domain}` (a public webmail domain such as gmail.com/outlook.com/yahoo.com/hotmail.com/icloud.com is refused: 422 `public_domain`); `DELETE /settings/domains/:id`
- `PUT /settings/holidays` `[{day,note?}]`

## Mailboxes
- `GET /mailboxes` -> `[{id,kind:'personal'|'common',provider,address,status,statusReason,userId,ownerName,sendAllowed,paused,lastSyncAt,connectedAt}]` (a coordinator sees only their own personal mailbox and whether a common one exists; the Owner sees all)
- `POST /mailboxes/imap` `{kind,address,username?,password,imapHost?,imapPort?,imapSecurity?,smtpHost?,smtpPort?,smtpSecurity?,preset?}` -> tests the connection (net guard applies) and stores it sealed; `kind:'common'` is Owner-only and never sends
- `GET /mailboxes/google/start?kind=personal|common` -> `{url}`; `GET /mailboxes/google/callback`; same for `microsoft`
- `POST /mailboxes/:id/allow-send` `{allowed}` (personal only; its own consent; a common mailbox refuses with 409 `common_never_sends`)
- `POST /mailboxes/:id/pause` `{paused}`; `DELETE /mailboxes/:id` (disconnect)
- The IMAP setup response carries `insideMailNote`: "This mailbox does not tell us who really sent a mail, so mail from inside your company will go to a person." when provider is imap.

## RFQs (Round 1: only the visibility rule is real; the board arrives in Round 2)
- `GET /rfqs?scope=mine|unassigned|all&tab=todo|all` -> `{items:[],counts:{mine,unassigned,all,todo},banners:{unassigned,needPerson}}`
- `GET /rfqs/:id` -> 404 when not visible (always, in Round 1, because none exist unless seeded by tests)

## Timeline, audit, alerts
- `GET /rfqs/:id/timeline` (same visibility as the RFQ), `GET /audit?before=` (Owner), `GET /alerts`, `POST /alerts/:id/read`
- `GET /health` -> `{ok:true}` (no auth)
