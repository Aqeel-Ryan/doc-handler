# END-CHECKLIST: what the owner does before going live

Rewritten 5 Dec 2026, in the order to do things. Each item says **why**, **how**, **who** and a **time** estimate (work time; waiting time for a third party is given separately). `[x]` = done, with when. Every item of the earlier list is kept (the table at the end shows where each went). Sources: `docs/plans/SPOT-PLAN.md` (decisions, round findings), `docs/plans/AQEEL.md` (K Meta setup, L4 hand-off), `docs/LATER-ARABIC.md`, `docs/records/*`, `docs/ops/BACKUP-RESTORE.md`.

Who: **Owner** (you), **Developer**, **Arabic reviewer** (a native speaker who knows freight), **Lawyer** (privacy and sanctions compliance), **Quoting person** (someone who quotes exports).

**Start these first, they wait on others:** 3.1 Google verification (weeks, only if the app is External), 4.1 Anthropic terms, 5.4 lawyer review, 7.x Arabic reviewer (book them), 10.1 Meta business verification (days; only for Round 10, but can start any time).

Rough totals (work time): phase 0 half a day; 1 one day; 2 two to three days; 3 one to two days plus waits; 4 half a day; 5 one day plus lawyer; 6 half a day; 7 four to six days of reviewer time; 8 one to two days; 9 two to four weeks of calendar time; 10 two to three days plus Meta waits.

---

## Phase 0. Decisions to give the developer (no accounts needed)

- [ ] **0.1 Access questions from the access walk.** Why: seven behaviours are as built but were never confirmed (company-wide customers and partners; a duplicate's reference shown to someone who cannot open it; reviewers see every sanctions hit; the Owner may start reading a coordinator's mailbox; the Owner may "Make an RFQ from it" on a colleague's personal card; old alerts keep their text; 503 before access check when storage is down). How: answer each in `docs/records/ACCESS-WALK.md` "Open questions". Who: Owner, then Developer for any change. Time: 1 hour (plus developer time per change).
- [ ] **0.2 Aqeel "polish" (model rewrites the user's note).** Why: in the re-recording 4 of 18 accepted rewrites changed a fact (quantity, reversed meaning, a term, an added claim) and the code checks cannot see these. How: decide keep (the person reads the draft before sending), switch off by default, or drop; `docs/records/AQEEL-RECORDING-RUN2.md`. Who: Owner. Time: 30 minutes.
- [ ] **0.3 Incoterm table.** Why: compare decides what an option must price from this table; a wrong cell means a quote that looks complete is not. How: a person who quotes exports reads `docs/plans/SPOT-PLAN.md` section 9 (buyer and seller columns, the D / U split, CPT/CIP carrying onward delivery for the seller, insurance under CIF/CIP stated not estimated) and marks every cell right or wrong. Who: Quoting person, Owner signs off. Time: 1 to 2 hours.
- [ ] **0.4 Model reader limits you accept for the pilot.** Why: on replies it had never seen the partner reader left 18 of 90 money values blank (a person decides) and took 0 wrong; coverage is the weakest field (always confirmed by a person); multi-line rate-sheet images often come back as "options". How: read the summaries in SPOT-PLAN "Partner-reader round" and "Round 8/9 findings"; say go or what must improve first. Who: Owner. Time: 1 hour.

## Phase 1. Accounts and secrets

- [ ] **1.1 A password manager or secret store the company owns.** Why: every key below must live somewhere other than a laptop `.env`, with an offline copy only the Owner holds. How: the host's secret manager for running services, plus a company password-manager vault for people. Who: Owner. Time: 1 hour.
- [ ] **1.2 Accounts in the company's name.** Why: whoever owns the account owns the data and the bills. How: create, with company billing and two-step sign-in: hosting provider (phase 2), domain registrar/DNS, Anthropic Console organisation (phase 4), Google Cloud project (phase 3), Microsoft Entra app registration in the company's tenant (phase 3), off-site backup storage (2.6); later Meta (phase 10). Who: Owner. Time: 2 to 3 hours.
- [ ] **1.3 A private git remote.** Why: the code exists only on one Mac plus bundle backups; the plan says the owner adds a private remote and the developer pushes after each accepted round. How: a private repository in the company's account; give the developer write access. Who: Owner, Developer. Time: 30 minutes.
- [ ] **1.4 Production keys generated and stored.** Why: `MFA_KEY` seals TOTP secrets, `MAIL_TOKEN_KEY` seals mailbox tokens; neither is in any database backup, and losing one means every user resets two-step sign-in or every mailbox is reconnected. How: for each, `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`; put in the secret store and the offline copy. Also `INTERNAL_PROXY_SECRET` (the web proxy's shared secret, any long random string), the two database role passwords, the bucket credentials. Never reuse development values. Who: Developer generates, Owner keeps the offline copy. Time: 1 hour.
- [ ] **1.5 Production settings that must be right.** Why: some switches are for tests only. How: `NODE_ENV=production`; `WEB_ORIGIN` = the public web address; never set `E2E_FAKE_SEND=1` (the browser-test send door keeps mail in memory; the API ignores it in production), nor `COOKIE_INSECURE_DEV`, nor `E2E_FAKE_*`; `LLM_MODE` per phase 4. Who: Developer. Time: 30 minutes.
- [ ] **1.6 `WA_*` variables stay commented out until the WhatsApp round.** Why: half-configured WhatsApp must not answer anything. How: check the production environment has no `WA_*` values until phase 10 (I did not read `.env`). Who: Developer. Time: 5 minutes.

## Phase 2. Hosting and database

- [ ] **2.1 Decide where it runs.** Why: data residency (phase 5), latency to mail providers, and the backup design depend on it. How: choose a provider and region for Postgres, Redis, the bucket, the API, web and worker; the region must match what the privacy text promises (2.1 with 5.1 and 4.2 together). Who: Owner decides, Developer advises. Time: half a day.
- [ ] **2.2 Hosting, domains, TLS.** Why: users, mail providers' OAuth redirects and (later) Meta's webhook need public HTTPS with a valid certificate. How: a domain for the web app and API, TLS certificates with automatic renewal, the API reachable only through the web proxy or with `INTERNAL_PROXY_SECRET` set. Who: Developer. Time: half a day to a day.
- [ ] **2.3 Managed Postgres 16 with point-in-time recovery, and the roles.** Why: tenant isolation is enforced by Postgres (`spot_app` NOBYPASSRLS, FORCE RLS on 49 tables). How: create `spot_owner` and `spot_app` as in `packages/db/bootstrap/roles.sql` (passwords from 1.4), TLS required, `pnpm db:migrate` with `DATABASE_OWNER_URL`; a separate backup role with BYPASSRLS (a dump as `spot_owner` fails under FORCE RLS: proved in the rehearsal). Check the provider allows BYPASSRLS before choosing it. Who: Developer. Time: half a day.
- [ ] **2.4 Redis, the bucket, malware scanning, Chrome for PDFs.** Why: the worker queue needs Redis; files go to a versioned bucket; partner files are scanned (the dev scanner is refused in production, `CLAMD_HOST`/`CLAMD_PORT` required); the quotation PDF is made by headless Chrome or Chromium on the API machine (without one, "Make the draft" is refused with that instruction). How: Redis (`REDIS_URL`); bucket with versioning and encryption (`S3_*`); a clamd service; `pnpm exec playwright install chromium` or Google Chrome, or set `PDF_CHROME_PATH` (the usual Mac and Linux places are tried first). Who: Developer. Time: half a day.
- [x] **2.5 PDF fonts are local files** (done in Round 4). `packages/quoting/assets/fonts/` holds Noto Sans and Noto Naskh Arabic (SIL OFL, licence beside them). If removed, the PDF falls back to system fonts with a warning in the API log and Arabic may not look right. Who: Developer keeps them in the deploy. Time: none.
- [x] **2.6a Backup and restore rehearsed locally, on copies** (5 Dec 2026). Scripts in `tools/ops/`, steps in `docs/ops/BACKUP-RESTORE.md`, real output in `docs/records/BACKUP-REHEARSAL-2026-12-05.md`: all nine checks passed, including onto a fresh server; object store 103 of 103 objects equal.
- [ ] **2.6 Backups on the real host.** Why: the earlier "hosting ... backups" item; and Aqeel conversations and partner mail live in the database. How: provider PITR (14 days or more), a daily logical dump with `tools/ops/db-backup.sh` run by the backup role, daily bucket mirror, encrypted off-site copy in delete-protected storage, retention as in BACKUP-RESTORE.md "What to change for the real host"; keep `MFA_KEY`/`MAIL_TOKEN_KEY` outside the backups. Who: Developer sets up; Owner owns the off-site account and offline keys. Time: 1 day.
- [ ] **2.7 Restore rehearsal on the real host, before go-live and every quarter.** Why: a backup never restored is a hope. How: restore the latest dump and a PITR minute into new instances, `tools/ops/db-verify.sh`, the key check, time it, write `docs/records/BACKUP-REHEARSAL-<date>.md`; agree the acceptable data loss and recovery time. Who: Developer runs, Owner signs off. Time: half a day each time.
- [ ] **2.8 Load the full UN/LOCODE table in each environment.** Why: place names resolve only against the full table (about 116,000 places; the seed has about 54). How: `pnpm unlocode:import` against the production database (downloads release 2025-1; a second run changes nothing). Done in development (116,010 places). Who: Developer. Time: 15 minutes.
- [ ] **2.9 Know the Owner-lockout procedure.** Why: there is no "forgot password" page for an Admin or an Owner by design. How: on the server, by a person who can reach the database: `NEW_PASSWORD='<10+ characters>' pnpm owner:reset -- --email <admin or owner email> [--keep-mfa]`. It acts on an active Admin or Owner only, sets the new password, turns two-step sign-in off (unless `--keep-mfa`), signs the person out everywhere, and writes `user.owner_reset` to the audit log naming `system:cli:<user>@<host>`. The person must set two-step sign-in up again at the next sign-in (it is required of the Admin and the Owner). Setup suggests a second Admin and a second Owner; it never requires one. Who: Owner reads, Developer runs if needed. Time: 10 minutes to read.
- [ ] **2.10 Monitoring and logs.** Why: a stopped worker means no mail is read and no chase is drafted, silently. How: uptime checks on API and web, worker heartbeat (its passes run every few minutes), alert on failed nightly backups, log retention that holds no mail text. Who: Developer. Time: half a day.

## Phase 3. Mail providers

- [ ] **3.1 Google: OAuth client and, if needed, app verification.** Why: Spot asks for `gmail.readonly` and `gmail.send`, which Google classes as restricted scopes. How: in the Google Cloud project create the OAuth client and consent screen. If only the company's own Google Workspace users connect, set the app to **Internal** (no Google review). If people outside that Workspace connect, the app must pass Google's verification for restricted scopes, which includes a yearly third-party security assessment (weeks and a fee; check Google's current rules before starting). Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`. Who: Owner (account, forms), Developer (technical answers). Time: 2 hours; waiting for External verification: several weeks.
- [ ] **3.2 Microsoft: app registration, consent, publisher verification.** Why: Spot asks for `Mail.Read`, `User.Read`, `offline_access` and, only when a person allows sending, `Mail.Send`. How: register the app in Entra (single-tenant if only the company's own Microsoft 365 connects; multi-tenant otherwise), add the redirect URI, create a client secret with a calendar reminder before it expires; many tenants block user consent, so the tenant admin grants consent once; a multi-tenant app shows "unverified" until publisher verification (needs a Microsoft partner id). Set `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET` (and `MICROSOFT_TENANT` if single-tenant). Who: Owner or the tenant admin, Developer. Time: 2 hours; publisher verification a few days.
- [ ] **3.3 Redirect URLs.** Why: OAuth fails on any mismatch. How: `GOOGLE_REDIRECT_URI` and `MICROSOFT_REDIRECT_URI` are `https://<web address>/api/proxy/mailboxes/google/callback` and `.../mailboxes/microsoft/callback`: `/api/proxy/mailboxes/...` (plural), the same strings in the provider consoles. Who: Developer. Time: 15 minutes.
- [ ] **3.4 IMAP mailboxes: name the company's mail server.** Why: an IMAP mailbox stamps no sender check, so without it no partner reply from it is read as a quote, and inside mail always goes to a person (accepted 3 Dec). How: set `TRUSTED_AUTH_SERVERS` to the company's receiving mail server's authserv-id. Who: Developer with the mail admin. Time: 30 minutes.
- [ ] **3.5 Real header samples for the "inside and verified" rule** (SPOT-PLAN, Research A). Why: rule (a) for Microsoft 365 is not built and ships behind a setting until real samples confirm it; until then inside mail without a provider-stamped pass goes to a person. How: for each case record `X-MS-Exchange-Organization-AuthAs`, `-AuthSource`, `-AuthMechanism`, `-MessageDirectionality`, `-SCL`, `X-MS-Exchange-CrossTenant-Id`, `X-MS-Exchange-CrossTenant-AuthAs`, `X-OriginatorOrg`, `Authentication-Results`, `Received-SPF`, `ARC-Authentication-Results`, `X-Forefront-Antispam-Report`:
  - (i) M365 user to M365 user, same tenant, read through Graph; also fetch `0x007D` and diff against `internetMessageHeaders`.
  - (ii) An outside message with a forged internal From (AuthAs must read Anonymous).
  - (iii) A forwarded message, a shared-mailbox message, a hybrid or gateway message.
  - (iv) Gmail internal and external, with Authentication-Results, Received-SPF, DKIM-Signature, ARC-*.
  - (v) IMAP samples from each provider.
  Who: Owner sends the mails (and says whether the company runs a gateway or hybrid relay), Developer extracts and writes the record. Time: 2 to 3 hours.

## Phase 4. AI provider and data-processing terms

- [ ] **4.1 Anthropic account, terms and data processing.** Why: customer mail text, partner replies, images and Aqeel questions are sent to Anthropic's API (in memory; Spot does not store mail text). How: an Anthropic Console organisation in the company's name; read and accept the commercial terms and the data processing terms; check the current API data-retention and training terms and whether zero-data-retention is available to you; set a monthly spend limit in the Console; create the production API key (`ANTHROPIC_API_KEY`) in the secret store. Who: Owner, Lawyer reads the terms. Time: 2 hours plus lawyer time.
- [ ] **4.2 Decide where model processing may run** (region, provider route). Why: decided for the build (3 Dec) that mail goes to the model; where it is processed must be decided before production. How: choose Anthropic's API directly or a cloud route in a chosen region if your residency needs it (a route other than the direct API is developer work: the model client is written for Anthropic's API); write the choice into the privacy text (5.1). Who: Owner, Lawyer. Time: 1 hour.
- [x] **4.3 Recordings made before switching a model on** (3-4 Dec 2026). Intake (75 calls, USD 0.022), customer answers (40 calls, USD 0.006), partner replies (46 of 57 re-recorded under the new design, USD 0.604), fresh held-out 30 (USD 0.394), images (22 + 18 calls), Aqeel (220 calls, USD 0.050, owner's go given). Records in `docs/records/`. Command for any re-record: `SPOT_RECORD=1 ANTHROPIC_API_KEY=... pnpm exec tsx tools/scripts/record-cassettes.ts` (and the per-set scripts).
- [x] **4.4 Re-record the 11 partner cases.** Done on 4 Dec 2026 (13 calls with the 2 fresh cases, USD 0.175); the partner-case replay test runs every case with no skip.
- [ ] **4.5 Switch the model on in production.** Why: without it the rules read everything (no model). How: `LLM_MODE=fallback` (or `live`) with the key; check the company caps: image reads per day (default 50), Aqeel 60 questions and USD 0.25 per user per day. Watch `llm_usage` cost in the first week. Who: Developer, Owner decides caps. Time: 30 minutes.

## Phase 5. Privacy text and residency

- [ ] **5.1 Privacy text in the product and for staff.** Why: "not stored" is not "not sent". How: write and place (sign-in page link, Mailboxes screen already has a short version): mail text and attachments are sent to the model (Anthropic); the rule, in these words: "the full text of customer mail is not stored; short sentences that support a value are" (300 characters at most each, enforced in code and database, also from customer images); what IS kept: sender, subject, time, outcome; details read into an RFQ; partner replies with their text and files; customer attachments are not stored; Aqeel conversations are kept 30 days (a setting) and remain in backups until those expire; where data and backups are held (2.1, 4.2); later, WhatsApp messages go through Meta (10.x). Who: Owner drafts, Lawyer approves. Time: half a day plus lawyer.
- [ ] **5.2 Residency check.** Why: the database, backups, bucket, model processing and (later) Meta may be in different countries. How: list each with its region; confirm against the data-protection law that applies to the company (for a Qatar company, Qatar's personal data law) and customers' contracts. Who: Lawyer, Owner. Time: 1 to 2 hours.
- [ ] **5.3 Backup retention matches promised deletion.** Why: deleted Aqeel conversations and data of a departed user live on in backups. How: set backup retention (2.6) no longer than the privacy text allows, or say so in the text. Who: Owner, Lawyer. Time: 30 minutes.
- [ ] **5.4 Lawyer review of the terms and the text together.** Why: one reading of 4.1, 4.2, 5.1 to 5.3 and the sanctions wording (6.x). Who: Lawyer. Time: lawyer time, book early.

## Phase 6. Sanctions lists

- [ ] **6.1 Choose and load the real sanctions lists.** Why: with no list loaded nothing is screened and every draft says "Sanctions lists are not loaded: this was not screened". Spot ships no list. How: decide with the compliance adviser which lists apply (for example UN Consolidated, OFAC SDN, and any national list); import each file on the sanctions lists screen (CSV, JSON, UN XML, OFAC XML). Who: Owner, Lawyer. Time: 2 hours.
- [ ] **6.2 Schedule the download.** Why: manual import only in this version; lists older than the company's age limit (default 7 days) warn on every send. How: until a scheduled download is built, a named person re-imports weekly (calendar reminder); or ask the developer to build the scheduled fetch (needs the list URLs). Who: Owner names the person; Developer if built. Time: 15 minutes a week.
- [ ] **6.3 The company's own blocked-country list.** Why: empty by default; Spot invents none. How: Settings; the screen says the list is the company's own. Who: Owner (with Lawyer). Time: 30 minutes.
- [ ] **6.4 Name the sanctions reviewer(s).** Why: only the Owner or a named reviewer clears a hit (`sanctions.review`; "coordinators may clear" is off by default). How: Team, mark the reviewer(s). Who: Owner. Time: 10 minutes.

## Phase 7. Native Arabic review

Book one native Arabic speaker who knows freight. Check PDFs by eye: Chrome's PDF text layer scrambles Arabic, so copy and paste is no test.

- [ ] **7.1 All web interface strings.** Why: AI-written, unreviewed. How: `apps/web/lib/ar-strings.ts` (about 570 strings) in the running app, screen by screen, in Arabic mode; also the items in `docs/LATER-ARABIC.md` that are not yet translated (API errors, readers' flags and questions, card reasons, timeline details, readiness sentences). Who: Arabic reviewer, Developer applies. Time: 2 days.
- [ ] **7.2 Customer-facing drafts.** How: the questions drafted to customers (`packages/intake/src/service/drafts.ts`), the quotation email (`docs/records/sample-quotation-email-ar.txt`), the company email templates. Who: Arabic reviewer. Time: half a day.
- [ ] **7.3 The sample quotation PDFs.** How: read `docs/records/sample-quotation-ar.pdf` and `sample-quotation-both.pdf` (synthetic data; the Arabic is AI-written). Who: Arabic reviewer. Time: 2 hours.
- [ ] **7.4 The exclusion wording and the other quotation lines.** How: "Destination charges not included" (رسوم الوجهة غير مشمولة) and the origin and freight versions, the routing words, payment terms lines, counted nouns (the `arCount` helper: 1 singular, 2 dual, 3 to 10 plural, 11+ singular). Who: Arabic reviewer. Time: 2 hours.
- [ ] **7.5 Aqeel's Arabic and the guides.** How: Aqeel's fixed texts (refusals, cap message, "open it in the app"), its answers in the recording, and the guides' Arabic keyword lines (`docs/guides/`). Who: Arabic reviewer. Time: 1 day.
- [ ] **7.6 The six WhatsApp templates in Arabic** (needed only for phase 10, but review with the rest). How: the five in `docs/plans/AQEEL.md` K1 and "You have {{1}} more updates in MARSA Spot." Who: Arabic reviewer. Time: 1 hour.
- [ ] **7.7 Arabic place names and forward headers.** Why: UN/LOCODE has no Arabic script; only a short list of Arabic place words is known; only Outlook's Arabic forward header is tested. How: add the company's Arabic aliases in Settings; forward one mail from each Arabic mail client the company uses and check it is read. Who: Arabic reviewer, Owner. Time: 2 hours.

## Phase 8. First company setup

- [ ] **8.1 Create the company and the Admin.** How: on the server, `pnpm company:create -- --name "<name>" --country QA --admin-email <admin email>`; open the printed invite link, set the password, set up two-step sign-in (required). The Admin then invites the Owner, the coordinators and any managers on the Team page, and may mark an Owner as also a coordinator. Add a second Admin and a second Owner (suggested, not required). Who: Developer runs, Admin accepts. Time: 30 minutes.
- [ ] **8.2 Company settings.** How: Settings: company domains (never a public webmail domain), common mailbox address, time zone, quote validity days, RFQ wait (48 h), default markup on cost (12%), list-age limit, volumetric divisor (6000), image reads per day, payment terms switch and policy, branding (logo, terms), Aqeel limits and retention (defaults decided 3 Dec: 60 questions, USD 0.25, 30 days). Who: Owner. Time: 1 to 2 hours.
- [ ] **8.3 Working hours, working days and holidays.** Why: the unclaimed alert and chase waits count working hours. How: Settings (Fri/Sat off by default; holidays are a manual list). Who: Owner. Time: 30 minutes.
- [ ] **8.4 Place aliases.** How: check the 25 starter place aliases (SPOT-PLAN, starter table; the earlier list said 28, three were removed) and edit them in Settings; add the company's own names for places UN/LOCODE does not hold (GCC border posts, Fujairah, Muscat/Port Sultan Qaboos). "Doha port" stays a question by design (QADOH or QAHMD). Who: Owner or a coordinator. Time: 1 hour.
- [ ] **8.5 Time zones for the places the company uses.** Why: the UN/LOCODE import does not carry them; deadlines at a place without a zone have none. Who: Owner. Time: 30 minutes.
- [ ] **8.6 Exchange rates.** Why: there is no feed and none is guessed; a pair with no rate is "not ranked". How: Exchange rates page, enter each pair with its as-of date; re-enter before the age limit (default 7 days). Who: Owner. Time: 30 minutes, then weekly.
- [ ] **8.7 Destination tariff, margin rules, partners and rate sheets.** How: Settings destination tariff and markup rules (Owner); partners and routes by CSV (coordinators; partners are screened at import); rate sheets CSV or Excel, draft then activate. Who: Owner, coordinators. Time: half a day to a day, depending on data.
- [ ] **8.8 Invite the team, handles, account owners, lane rules.** How: Team: invite coordinators; add each coordinator's short handle so `allot: sara` and `@sara` work; set account owners on customers (Customers) and lane rules (Settings) if wanted. Who: Owner. Time: 1 hour.
- [ ] **8.9 Signatures and sending permission.** How: each coordinator writes their signature (added at send; the person reads it before it goes) and allows sending on their own mailbox. The common mailbox never sends. Optional: the hourly send cap per mailbox (`company_setting.send_hourly_cap`, 30 by default) and the company's own email wording (Settings, Email templates). Who: each coordinator, Owner. Time: 15 minutes each.

## Phase 9. Pilot with real mail

- [ ] **9.1 Connect real mailboxes** (own login, common mailbox) and **try a send from each provider**. Why: reading and sending were tested only against local fake servers. How: one real Gmail, one real Microsoft 365 and one real IMAP mailbox; send one real quotation to an internal address from each. Who: Owner, a coordinator, Developer watching logs. Time: 2 hours.
- [ ] **9.2 Start reading, mailbox by mailbox.** Why: a mailbox reads nothing until **Start reading** is pressed; mail that arrived before that moment is never read (unless a look-back of 1, 3 or 7 days is chosen). How: Mailboxes page, start with the common mailbox, no look-back. Who: Owner. Time: 10 minutes.
- [ ] **9.3 Take a backup just before the pilot starts.** How: `tools/ops/db-backup.sh` plus the bucket mirror, kept apart from the routine ones. Who: Developer. Time: 15 minutes.
- [ ] **9.4 Run real RFQs end to end for two to four weeks.** Why: every reader was measured on synthetic mail. How: one lane first, then two-lane RFQs; check every partner price read against the mail, every coverage confirmation, every image read; note each wrong or blank reading. Real two-lane replies decide whether "which lane does this price cover" is taught to the reader (Round 8). Who: coordinators, Owner reviews weekly, Developer fixes. Time: calendar 2 to 4 weeks; 1 hour a week for the Owner review.
- [ ] **9.5 Watch cost and caps.** How: model usage per day and per user, image reads against the daily cap, the Anthropic Console spend. Who: Owner. Time: 15 minutes a week.
- [ ] **9.6 Go / no-go.** How: wrong prices taken (target 0), blanks a person had to fill, sanctions screening on real lists, sends, backups running, restore rehearsed (2.7). Who: Owner. Time: 1 hour.

## Phase 10. WhatsApp and Aqeel on WhatsApp (Round 10, later)

Not built yet. Meta's screens change often; `docs/plans/AQEEL.md` section K has the steps in order.

- [ ] **10.1 Meta business verification** for the company (takes days; start early). AQEEL K step 1. Who: Owner. Time: 1 hour; waiting days to weeks.
- [ ] **10.2 Developer app, WhatsApp Business Account, phone number, display name.** A WhatsApp Business Account and a phone number that is not in use on a personal WhatsApp (or de-registered); the display name approved. AQEEL K steps 2 to 5. Who: Owner. Time: 2 hours; waiting for display-name approval.
- [ ] **10.3 Ids, tokens and the webhook.** The webhook URL `https://<public API>/webhooks/whatsapp` and verify token set in Meta (`WA_VERIFY_TOKEN`), the app secret (`WA_APP_SECRET`), the phone number id (`WA_PHONE_NUMBER_ID`) and a system-user token (`WA_TOKEN`); optional `WA_WABA_ID`, `WA_API_VERSION` (confirm still supported); `WA_WEB_URL` (must be set in production); `WA_PHONE_KEY` (generate like `MFA_KEY`: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`, keep with the other keys). The exact list is in `docs/plans/AQEEL.md` K2. AQEEL K steps 6 to 10. Who: Owner, Developer. Time: 2 hours.
- [ ] **10.4 Do not submit any message template to Meta until the owner has confirmed the English and a native Arabic speaker has read the Arabic.** Six templates in all: the five in `docs/plans/AQEEL.md` K1 and "You have {{1}} more updates in MARSA Spot." (English and Arabic). Who: Owner (English), Arabic reviewer (7.6). Time: 1 hour.
- [ ] **10.5 Message templates submitted and approved** (English and Arabic, category Utility): needed for alerts outside the 24-hour window. Names and texts are in `docs/plans/AQEEL.md` K1. AQEEL K step 11. Who: Owner. Time: 1 hour; waiting for approval, resubmit if rejected.
- [x] **10.6 Decisions on "prices on WhatsApp" and conversation retention** (3 Dec 2026: defaults stand: prices off by default, conversations kept 30 days; both are Owner settings). Also decided: alerts are singles, at most 6 an hour and 30 a day per user, working hours only.
- [ ] **10.7 Meta pricing check.** Utility template prices and the free service window, in WhatsApp Manager. AQEEL K step 12. Who: Owner. Time: 30 minutes.
- [ ] **10.8 Privacy text and staff notice for WhatsApp:** messages go through Meta; prices are off on WhatsApp by default (add to 5.1). AQEEL K step 15. Who: Owner, Lawyer. Time: 30 minutes.
- [ ] **10.9 Test from your own phone, then switch alerts on.** Link, ask, forward an RFQ text, turn on one alert, check the template arrives outside the window (K step 13); set `WA_ALERTS=on` only after all template versions are approved (K step 14); ship with `whatsapp_enabled` off until tested. Who: Owner, Developer. Time: 1 hour.

---

## Where each item of the earlier list went

| Earlier item | Now |
|---|---|
| Header samples for "inside and verified" (i) to (v) | 3.5 |
| Connect real mailboxes and try a send from each provider | 9.1 |
| Decide where model processing may run | 4.2 |
| Privacy text: mail text is sent to the model; the full text of customer mail is not stored, short sentences that support a value are | 5.1 |
| Hosting, domains, TLS, backups, production secrets, MAIL_TOKEN_KEY | 2.1, 2.2, 2.6 (2.6a done), 1.4 |
| Load real sanctions lists; schedule the download | 6.1, 6.2 |
| Owner's blocked-country list | 6.3 |
| Owner names the sanctions reviewer(s) | 6.4 |
| Full UN/LOCODE table in each environment | 2.8 |
| Confirm exchange rates | 8.6 |
| Native Arabic review of all strings | 7.1 |
| Incoterm table confirmed by a person who quotes exports | 0.3 |
| Owner lockout: server-side reset | 2.9 |
| Starter place aliases and own names | 8.4 |
| Time zones for places | 8.5 |
| Start reading per mailbox | 9.2 |
| Try real Gmail, Microsoft 365 and IMAP | 9.1 |
| Record model answers, then `LLM_MODE` | 4.3 (done), 4.4, 4.5 |
| Working hours, days, holidays | 8.3 |
| Handles, account owners, lane rules | 8.8 |
| Meta business verification | 10.1 |
| WhatsApp Business Account, number, display name | 10.2 |
| Webhook URL, verify token, app secret, phone number id, token | 10.3 |
| Message templates submitted and approved | 10.5 |
| Prices on WhatsApp; retention | 10.6 (decided) |
| No template submitted before owner and native reviewer | 10.4 |
| `WA_*` stay commented until the WhatsApp round | 1.6 |
| Redirect URLs plural | 3.3 |
| IMAP needs `TRUSTED_AUTH_SERVERS` | 3.4 |
| Headless Chrome for the PDF | 2.4 |
| PDF fonts are local files | 2.5 (done) |
| Signatures and allow sending | 8.9 |
| Hourly send cap and email wording | 8.9 |
| `E2E_FAKE_SEND` never in production | 1.5 |
| Arabic read of the sample PDFs | 7.3 |
| Arabic read of the exclusion wording and quotation lines | 7.4 |
| AQEEL L4 hand-off (Meta steps, `WA_PHONE_KEY`, `WA_WEB_URL`, privacy text, cassettes, Arabic review, Aqeel settings) | 10.1 to 10.9, 5.1, 4.3, 7.5, 7.6, 8.2 |
