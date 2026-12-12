# Security pass, 9 Dec 2026 (round 5.4)

> **Superseded in part, 13 Dec 2026 (owner, decision 76):** two-step sign-in is no longer required of the Admin and the Owner; it is each person's own choice and off by default. Findings below that describe the old requirement (S-items about forced set-up) are history.

The owner's order: "Security pass: dependency audit, a scan for secrets in the repo and its history, response headers, rate limits, and the checks from the earlier security audit list."

No product code was changed. No upgrade was made. No live model call. No secret value appears in this file (the scan reports files, counts and the rule only). `[verified]` = run or read in this pass; `[unverified]` = not run.

## Summary of findings

| # | Severity | Finding | Proposed fix |
|---|---|---|---|
| S1 | **High (go-live blocker; fails closed, no exposure)** | In production the API names the session cookie `__Host-spot_session` (`apps/api/src/common/auth.guard.ts` line 27), but the web gate (`apps/web/middleware.ts` line 34) only looks for `spot_session`. In production every page would redirect to sign-in even after a good sign-in. Not caught by any test (all tests run outside production). [verified by reading both files] | Make the gate accept both names (`__Host-spot_session` and `spot_session`), add a unit test that runs the gate with `NODE_ENV=production` and the prefixed cookie. Needs the owner's go-ahead only because it is product code. |
| S2 | Medium | `nodemailer` 10.0.16 (prod, `@spot/mail`, used to SEND over IMAP-mailbox SMTP) has three address-parser advisories fixed in 10.1.4 (a `>`, a `;` or a nested comment inside a quoted address ends the address early): a crafted address could send to a different recipient than shown. Reachable where a person types or an inbound header supplies a recipient for an SMTP mailbox. | Upgrade to `>=10.1.4` (a patch-level bump), and keep the send door's own recipient check (the sanctions and address checks run before nodemailer). Dev copy used by the test SMTP server is the same fix. |
| S3 | Medium | **Fixed in round 6.0** (was: enforced page CSP allowed inline scripts). The strict nonce policy is now the ENFORCED one on every page: `script-src 'self' 'nonce-<random per response>' 'strict-dynamic'`, no `'unsafe-inline'` for scripts, no Report-Only left, `report-uri /api/csp-report` kept. The app has no inline script or handler of its own (no `dangerouslySetInnerHTML`, `<script>`, `next/script`, `on*=`); Next.js's own inline scripts carry the nonce because every page is rendered per request (only `/icon.svg` is prerendered). `style-src` keeps `'unsafe-inline'` (Next.js); that is not a script risk. No page needed an exception. `CSP_SCRIPT_ENFORCE=0` is a rollback switch only. [verified: unit tests in `apps/web/test/csp.unit.test.ts` (enforced header, new nonce each response, no unsafe-inline in script-src, rollback); production build probed with `next start`: `/sign-in` 200 with the enforced strict header, 15 inline/external scripts all with a nonce, 0 inline handlers, a different nonce on each request.] [unverified: the signed-in screens and the Playwright suite in a browser: `pnpm test:browser` could not start here (the workspace links `@spot/*` are missing in `e2e/node_modules`, which needs `pnpm install`, not allowed to agents); the main session should run the pipeline's browser step and read the `/api/csp-report` lines, and END-CHECKLIST 2.11 is now only 'look at every main screen on the real host'.] | Done. On the real host look at every main screen once; if one is blank, set `CSP_SCRIPT_ENFORCE=0` and report the page. |
| S4 | Medium | `qs` 6.14.3 (prod, via Express 4 inside `@nestjs/platform-express` 10.4.22): five denial-of-service advisories (fixed in 6.16.1 or later). Reachable: Express parses every query string with `qs`. A request can make a handler throw or use CPU; no data exposure. The per-address limits and the 1 MB body cap help only partly (the query string is not a body). | Upgrade the NestJS 10 line (`@nestjs/*` to the newest 10.x, or to 11, which is a larger step), or add an overrides entry for `qs`. A decision for the owner (it touches the framework). |
| S5 | Low | The API itself sets no security headers: `X-Powered-By: Express` on every answer, no `X-Content-Type-Options` on JSON, no `Cache-Control` on private JSON (an `ETag` is sent). [verified, probe below] The public internet only reaches the web app, which sets them and whose proxy forces `Cache-Control: no-store` on every API answer and keeps `nosniff` and CSP on files; the API port must therefore stay private (loopback or internal network). | Call `app.disable('x-powered-by')` and add a small middleware setting `X-Content-Type-Options: nosniff` and `Cache-Control: no-store` on the API. Docs: state that port 4110 is never exposed. |
| S6 | Low | The route limit for Meta's webhook (`WhatsAppWebhookController.receive`, 600 per minute per address; `handshake` 30 per 10 min) had no test of the 429 itself (the limits table test only checks that a limit exists). A throwaway probe confirmed both (601st request gets 429 `rate_limited` with `Retry-After`; another address is unaffected). Note: the limit counts before the key is checked, so a flood from one address with random keys uses that address's budget only. | Add the probe as a permanent test in `limits.db.test.ts` (a test gap, no product change). |
| S7 | Low | `docs/records/HARDENING-LIMITS.md` says "There is no password-reset route ... and no webhook"; the WhatsApp webhook exists since round 4.3 (its limits are in the table below). `docs/plans/SPOT-PLAN.md` "Round 11" still says "10 failed sign-ins lock the account for 15 minutes" (superseded by the delays/attack-state rule in HARDENING-LIMITS). | Edit the two sentences (docs). Not done here: they are the owner's written records; listed. |
| S8 | Low | Dev-only dependencies: vitest 2.1.8 (critical advisories: RCE only when the Vitest UI/API server is listening and a malicious site is opened; vite path-traversal on the dev server), tsx/esbuild dev-server request issue, eslint/minimatch ReDoS. Nothing here ships or runs in production; `pnpm test` does not start the UI (`--ui`/`--api` unused). | Upgrade vitest (2.1.9 fixes the first; the others need 3.2.6 or 4.x, a major step) when convenient; never run `vitest --ui` on an untrusted network. |
| S9 | Low | Remaining prod advisories, not reachable by this app as built: `file-type` (Nest's upload pipes, not used: uploads are base64 JSON), `@nestjs/core` output injection (SSE, not used), `@stablelib/ed25519` (Anthropic SDK webhook verifier, not used), `uuid` buffer bound (v3/5/6 with a buffer, not used), `fast-xml-parser` and `@smithy/config-resolver` (AWS SDK parsing the object store's own answers). | Come free with a dependency refresh of `@aws-sdk/*`, `@anthropic-ai/sdk`, `@nestjs/*`. |
| S10 | Info | No real secret found in the working tree or in any of the 185 revisions of the history (see (b)). `.env` is ignored and was never committed. | None. |
| S11 | Info | The browser-test seed users (`e2e/specs/support.ts`) have fixed, known passwords. They exist only in the test stack; the seed must never run against a real host. | Add a line to END-CHECKLIST: the seed and `E2E_FAKE_SEND` are never set on the host. (Production start-up already refuses `SPOT_TEST_SKIP_STAFF_MFA`.) |

## (a) Dependency audit [verified: `pnpm audit --prod --json` and `--dev --json`, 9 Dec 2026, no install, no change]

| Scope | Dependencies | Critical | High | Moderate | Low |
|---|---|---|---|---|---|
| Production | 402 | 0 | 0 | 13 | 2 |
| Development | 253 | 4 | 1 | 16 | 2 |

Both runs exit 1 (pnpm's code for "advisories found"). A patched version exists for every advisory except `@stablelib/ed25519` (no patched release).

**Production (15 advisories, 7 packages):**

| Package (installed) | Advisories | Severity | Fixed in | Path | Reachable? |
|---|---|---|---|---|---|
| `qs` 6.14.3 | 5 (stringify crash, array-limit bypass, isBuffer DoS, comma stringify) | moderate | 6.16.1 | api > @nestjs/platform-express > express | **Yes** (query parsing), DoS only: S4 |
| `nodemailer` 10.0.16 | 3 (address parser) | moderate | 10.1.4 | @spot/mail | **Yes**, sending: S2 |
| `file-type` 20.4.1 | 2 (ASF loop, ZIP bomb) | moderate | 21.3.2 | @nestjs/common | No: upload pipes unused |
| `@nestjs/core` 10.4.22 | 1 (output neutralisation) | moderate | 11.1.18 | api | No: SSE unused |
| `@stablelib/ed25519` 1.0.3 | 1 (signature malleability) | moderate | none | @anthropic-ai/sdk > standardwebhooks | No: SDK webhooks unused |
| `uuid` 9.0.1 | 1 (buffer bounds) | moderate | 11.1.1 | AWS SDK | No: random v4 ids only |
| `fast-xml-parser` 4.5.7 | 2 | 1 low, 1 moderate | 5.12.1 | AWS SDK | Marginal: parses the object store's own replies |
| `@smithy/config-resolver` 3.0.13 | 1 | low | 4.4.0 | AWS SDK | No |

**Development (23 advisories):** `vitest` 2.1.8 (3 critical, 1 moderate), `tinypool` 1.1.1 (2 critical: prototype pollution to code execution through worker options), `vite` 5.4.21 (1 high, 6 moderate, 1 low: all about the dev server or launch-editor on Windows), `@vitest/mocker` (2 moderate), `esbuild` via tsx and vite (1 moderate: any website can send requests to the dev server), `nodemailer` via the test `smtp-server` (3 moderate), `minimatch` (2 moderate), `@eslint/plugin-kit` (1 low). Dev machine only; S8.

No upgrade was made (order). Raw JSON is not kept in the repo (reproduce with `pnpm audit --prod` and `pnpm audit --dev`).

## (b) Secrets scan

**Method [verified].** Eleven rules run with `git grep -E` over the working tree (all tracked files, minus `pnpm-lock.yaml`) and over every revision (`git rev-list --all`: 185 revisions, in batches of 30; about 2 minutes): private key blocks (`BEGIN ... PRIVATE KEY`), `sk-ant-` keys, AWS `AKIA` ids, Slack `xox[bp]-` tokens, JWT triples, GitHub `ghp_` tokens, Google `AIza` keys, `Bearer` tokens of 20+ characters, `password`/`passwd` assigned a quoted literal of 8+ characters, `secret`/`token`/`api_key` assigned a quoted literal of 20+ characters, and `*_KEY` assigned 43+ base64 characters (a 32-byte key). Plus: every file ever ADDED to history whose name looks like an env file, key or credential file (`git log --all --diff-filter=A --name-only`). Untracked files were scanned for the private-key, `sk-ant-` and `AKIA` rules. The recorded-answer files (`fixtures/llm-cassettes`) are inside the scan. Values were never printed: output was reduced to rule, file and count.

**Result.**

| Rule | Hits (tree) | Hits (history, files) | Classification |
|---|---|---|---|
| private key, `sk-ant-`, AKIA, Slack, JWT, GitHub, Google, Bearer, 32-byte `*_KEY` | 0 | 0 | none found |
| `password` literal | 13 files (e.g. `apps/api/test/limits.db.test.ts` 11 lines, `e2e/specs/support.ts` 5, `packages/mail/test/fake-imap.ts` 2, plus 10 other test files and `tools/dev/testkit.ts`) | the same 13 plus `e2e/specs/intake-support.ts` (a browser-test helper; it matched in history only because the line was edited later) | **Synthetic test values**: sign-in bodies in API tests, the browser-test seed users, fake IMAP/SMTP servers' own passwords. None is a credential for a real system. |
| `secret`/`token` literal | 5 files (`apps/api/test/client-ip.unit.test.ts`, `packages/intake/test/inbound.db.test.ts`, `inbox-3b.db.test.ts`, `whatsapp-media-source.unit.test.ts`, `tools/dev/meta-standin/standin.unit.test.ts`) | same 5 | **Synthetic**: a test proxy secret, test webhook secrets and a stand-in for Meta's line. |

| Check | Result |
|---|---|
| Env or key files ever added to history | only `.env.example` and `.env.test.example` (templates: keys empty, database and object-store values are the local development ones on ports 5442/6389/4576). **`.env` was never committed** and is ignored (`.gitignore` line 4). |
| Real secret anywhere in tree or history | **None found.** |
| Files outside git | `.env` exists locally (ignored); not read in this pass. |

Limits of the scan: patterns catch known shapes; a secret in an unusual shape or inside a binary or an image would not be seen. Git history here has no remote ("no push": nothing has left this Mac except the iCloud bundle copy, which holds the same history).

## (c) Response headers [verified for the API by a probe through the real application with its own empty database; the web app's headers by calling its configuration and middleware; a built, running web server was not started]

**Web app (the only public surface).** Every response, `apps/web/next.config.mjs`:

| Header | Value | Verdict |
|---|---|---|
| `X-Content-Type-Options` | `nosniff` | ok |
| `X-Frame-Options` | `DENY` | ok |
| `Content-Security-Policy` (static part) | `frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'` | ok |
| `Content-Security-Policy` (per request, `middleware.ts`) | `default-src 'self'; img-src 'self' data: blob:` (also `https:` on `/inbox` and `/inbox/read` only: a mail's pictures load when it is opened, owner ruling 12 Dec 2026; the mail frame's own policy still allows only `data:` and `https:` images, no scripts, no referrer); `font-src 'self' data:`; `style-src 'self' 'unsafe-inline'`; `connect-src 'self'`; `frame-src 'self'`; `media-src`/`worker-src`/`manifest-src` same origin; `object-src 'none'`; `base-uri`/`form-action 'self'`; `frame-ancestors 'none'`; `script-src 'self' 'nonce-<per request>' 'strict-dynamic'` (enforced since round 6.0, with `report-uri /api/csp-report`; no Report-Only) | strong (S3 fixed) |
| Customer attachments (`/api/proxy/.../image-attachment`, mail attachments) | `default-src 'none'; frame-ancestors 'none'; sandbox` | ok |
| `Referrer-Policy` | `strict-origin-when-cross-origin` | ok |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=(), payment=(), usb=()` | ok |
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains` (no `preload`) | set by the app; only meaningful over https, which the deploy provides (TLS at the host). Not testable on http://localhost. |
| `X-Powered-By` | removed (`poweredByHeader: false`) | ok |
| `Cache-Control` on private data | the proxy (`app/api/proxy/[...path]/route.ts`) sets `no-store` on every API answer; file downloads carry `private, no-store`/`no-store` from the API | ok [verified by reading]. The cache headers of the rendered HTML pages themselves were not observed (needs a built server): [unverified]. They carry no data (the data comes from the no-store proxy calls). |
| CORS | none: the API sends no `Access-Control-*`; the browser only talks to its own origin; the proxy refuses a state-changing request whose `Origin` is not the site's own (403 `cross_site`, tested in `apps/web/test/proxy.unit.test.ts`) | ok |
| A page without a session | 307 to `/sign-in`, with the same CSP | ok |

**API (port 4110, meant to be private)**, probed on `/health`, `/me` (no session, and signed in), `/rfqs`, an unknown path, a preflight with a foreign `Origin`, and the sign-in answer:

- Headers sent on every answer: `content-type: application/json; charset=utf-8`, `etag`, `x-powered-by: Express`, connection and date. **None of** `Cache-Control`, `X-Content-Type-Options`, `Content-Security-Policy`, `Strict-Transport-Security`, `Referrer-Policy` (S5).
- CORS: a preflight `OPTIONS /me` from `https://evil.example` gets 404 and no `Access-Control-Allow-*`; a normal request from that origin gets 401 and no `Access-Control-*`: no cross-origin read is possible.
- Cookies on sign-in: `spot_session=<redacted>; Path=/; Expires=+7 days; HttpOnly; Secure; SameSite=Lax` and `spot_device=<redacted>; Max-Age=60 days; Path=/; HttpOnly; Secure; SameSite=Lax` (in production the names carry the `__Host-` prefix: S1).
- File answers (attachments, quotation PDF, dataset export) set `nosniff`, `no-store` and a policy that loads nothing in code (`inbox.controller.ts`, `rfqs.controller.ts`, `chats.controller.ts`, `quotation.controller.ts`, `outcome.controller.ts`).

**Compared with the docs:** `HARDENING-LIMITS.md` (cookie flags HttpOnly, Secure, SameSite=Lax, `__Host-` in production) matches except that the web gate does not know the production name (S1). `next.config.mjs` and `lib/csp.ts` match their own comments, including "scripts enforced later" (S3).

## (d) Rate limits [verified]

`apps/api/src/common/rate-limit.guard.ts`: one table `Controller.handler -> limits`; a global guard after the sign-in check; counter in the database (fixed windows shared by every instance); over the limit: 429 `rate_limited`, one plain sentence, `Retry-After`; `SPOT_RATE_LIMIT_SCALE` multiplies every maximum (tests 1000, browser stack 20, production 1). A person is counted by account where they have a session, otherwise by client address (believed only with `INTERNAL_PROXY_SECRET`).

| Route class | Limit | Counted by |
|---|---|---|
| Sign-in `POST /auth/sign-in` | 60 / 10 min (`SIGNIN_LIMIT_PER_10_MIN`), right or wrong; on top: pair delays 4 s doubling to 15 min, source 30 failures / 10 min, attack state, shared budget (HARDENING-LIMITS) | address |
| Two-step code `POST /auth/mfa` | 30 / 10 min (plus 5 wrong per challenge, per account and source 15 min) | address |
| Invite view / accept | 60 / 10 min; 20 / 10 min | address |
| Password change, two-step start/confirm/disable | 10 / 10 min each | person |
| Aqeel ask | 20 / min and 300 / hour | person |
| Model reads: read image, ChatsController.readMedia | 10 / 10 min | person |
| Pasted reply / reread | 60; 30 / 10 min | person |
| Uploads: rate sheets, partners import | 30 / 10 min; sanctions import 10 / hour | person |
| Owner dataset export | 3 / hour | person |
| Approvals ask, withdraw, approve, decline | 60 / 10 min | person |
| Mail send (`SendController.send`), mark sent / release / refresh | 30 / 10 min; 60 / 10 min | person (plus the mailbox hourly cap, default 30, 429 `hourly_cap`) |
| Compose: start 60, draft read/write 300, attach 40, send 60 (`sendNew` 20), per 10 min; footer read/preview 120 / min, change 60, logo 20 | as stated | person |
| Inbox reads: list 120 / min, open 240 / min, bunch 60 / min, changes 10 / min, attachment 60 / min; changes (read, flag, archive, not-for-us) 300 / 10 min; make an RFQ 30 / 10 min | as stated | person |
| WhatsApp customer line: webhook `receive` 600 / min, handshake 30 / 10 min | as stated | address (Meta, no session) |
| WhatsApp chats: reply 60 / 10 min, lists and opens as inbox, media 60 / min | as stated | person |
| Staff line: link code 10 / 10 min, alert switches 120 / 10 min | as stated | person |
| Mailbox connect: IMAP 10 / 10 min, OAuth start/callback/allow 20 / 10 min | as stated | person |
| Choices read 120 / min, change 60 / 10 min | as stated | person |
| `GET /health` | none (no database work) | n/a |

Not limited by this table: every other signed-in route (reads and edits by a person with a session; the 1 MB body cap and the access rules apply). Body sizes: 1 MB everywhere; raised parsers only for a request with a session cookie (28 MB sanctions, 14.5 MB rate sheets, 35 MB read-image, 28 MB attachments, 7.2 MB logo, 14.5 MB protection document), and 3 MB raw for the signed webhook.

**429 behaviour tested.**
- Login route: `apps/api/test/limits.db.test.ts` "sign-in: every attempt from one address counts (right or wrong); another address is unaffected": the next attempt gets 429 `rate_limited`, the exact sentence and a positive `Retry-After`. Ran and passed in the drill (full db project, 153 files) and again alone.
- Public webhook route: a throwaway probe (run in the restored copy, not committed) sent 605 POSTs to `/webhooks/whatsapp/<key>` from one address: requests 1 to 600 were answered by the route (404 for an unknown key), **request 601 got 429** with `rate_limited` and `Retry-After: 40`; a second address was not limited. Handshake: the 31st GET in the window got 429. The existing tests cover that a limit exists for every public route (`the limits table covers every route a stranger can reach`) but not this 429 (S6).

## (e) The earlier security audit list

There is no single file titled "security audit". The earlier list is the **Round 11 hardening findings** in `docs/plans/SPOT-PLAN.md` (lines 549 to 556 and the Security line near 609), with the detail in `docs/records/HARDENING-LIMITS.md`, `ACCESS-WALK*.md`, `FAILURE-BEHAVIOUR.md`, `MIGRATIONS-RLS-AUDIT.md` and the browser spec "admin.spec.ts: security". Each item with its evidence; every named test is in the database or unit project and passed in the restore drill (153 files, 1633 tests; unit project not re-run in this task).

| Item from the earlier list | Status | Evidence |
|---|---|---|
| Every public route limited, 429 with one sentence and `Retry-After`, nothing done | ticked | `limits.db.test.ts` (table coverage + per-route 429); webhook probe (d) |
| Sign-in: no account enumeration, nobody locked out by a stranger (replaces "10 failures lock 15 min") | ticked | `packages/access/test/auth.db.test.ts`, `limits.db.test.ts` attack-state tests, `LOCKOUT-PROPOSAL.md` |
| Sessions: 12 h idle, 7 days absolute, sign-out and password change revoke, cookie flags HttpOnly/Secure/SameSite | ticked | `limits.db.test.ts` sessions; flags observed in the probe (c). Production cookie name mismatch with the web gate: **S1, open** |
| CSRF token on every change; cross-site origin refused | ticked | `owner-rules.db.test.ts`, `round5.db.test.ts` (csrf), `apps/web/test/proxy.unit.test.ts` (foreign Origin gets 403) |
| Body limit 1 MB except named upload routes; 413 plain sentence | ticked | `limits.db.test.ts` body-size tests |
| Second sign-in factor required for Admin and Owner; the test switch refused in production | ticked | `apps/api/test/staff-mfa.db.test.ts`; `assertSafeAuthConfig` (`packages/access/src/auth.ts` line 214) |
| Cross-company and cross-user access (ids in bodies, queries, headers; every Aqeel tool argument) | ticked | `access-walk.db.test.ts`, `access-walk-ids.db.test.ts`, `ACCESS-WALK-2.md`, `ACCESS-WALK-3.md`; RLS: `MIGRATIONS-RLS-AUDIT.md`, and the drill's `db-verify` check 9 (as `spot_app`: no tenant sees 0 rows; one tenant sees only its own) |
| No auto-send anywhere, Aqeel included; no customer in partner text | ticked | `no-auto-send.unit.test.ts`, `partner-text-writers.unit.test.ts`, `partner-text-no-customer.db.test.ts` |
| Mail HTML: one allow-list sanitiser, remote pictures held back, links `noreferrer`, XSS payloads | ticked | `packages/mail/test/html-sanitize.unit.test.ts`, `inbox-sanitize.unit.test.ts` |
| Attachments: malware scan fail-closed, download-only headers (`nosniff`, `no-store`, CSP that loads nothing), judged by bytes | ticked | `image-attachment-api.db.test.ts`; headers read in the controllers (c) |
| Customer mail text is not stored | ticked | the ledger-search test named in SPOT-PLAN "Round 2 findings" (`packages/intake/test/inbound.db.test.ts`) |
| Failure behaviour: nothing lost, nothing sent twice, plain message; at-most-once send | ticked | `FAILURE-BEHAVIOUR.md`; its tests |
| Audit log split (Admin sees security and set-up, Owner business; unknown action seen by nobody) | ticked | `packages/kernel/test/audit-area.unit.test.ts`, `admin.spec.ts` |
| Backup and restore rehearsal | ticked again | `RESTORE-DRILL.md` (9 Dec 2026); the object store and keys remain outside |
| Secrets are sealed at rest (TOTP, mailbox tokens, files); keys not in backups | ticked (by design) | `docs/records/SEALING.md`; keys listed in `BACKUP-RESTORE.md`; keys never committed (b) |
| Response headers (added to the list by this order) | partly | (c): web strong, API bare (S5), script CSP not enforced (S3) |
| Dependency advisories (added by this order) | open items | (a): S2, S4, S8, S9 |
| "Open" item in the old list: a switched-off partner's pasted reply or typed quote is still accepted | **not covered here** | listed in `ACCESS-WALK-2.md`; not re-checked in this pass |
| "Open" item: a message stuck in "sending" has no release button | superseded | `SendController.release` exists with its limit in the table; not re-tested here |
| The 10-failure alert mail | by design not wired (no-auto-send); superseded by the in-app notice at next sign-in | HARDENING-LIMITS |

**Not covered by this pass (listed):** penetration testing of a deployed host (TLS, firewall, the API port being private, the real `INTERNAL_PROXY_SECRET`, host security headers added by a front end); browser-level confirmation of the CSP in a built production web server and of the page cache headers; the clamd malware scanner against a real daemon; Google/Microsoft OAuth scopes (END-CHECKLIST 3.1 and 3.6); the unit test project in this task; the "Arabic" or visual paths.

## For the owner

1. **S1 first**: the production cookie name; without it nobody can use a production deployment (it fails closed). A small fix with a test; say yes and it goes in the next round.
2. Decide the framework line: S4 (`qs` through NestJS 10 and Express 4) and S2 (`nodemailer` patch) are the only prod advisories that touch real traffic; the rest is a refresh.
3. Before go-live: enforce the strict script CSP (S3), keep port 4110 private (S5), confirm the offline copy of the six keys (RESTORE-DRILL), and set up the daily database dump and bucket mirror (the dump on disk is from 5 Dec).

Checked against DECISIONS.md: no decision touched (evidence and documentation only; no product code changed).
