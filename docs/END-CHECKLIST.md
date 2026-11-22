---
type: plan
status: current
summary: "Everything that needs the owner's hands (accounts, tokens, live tests, pushes), with exact Mac commands and what each one unblocks. Built around: nothing here stops the build."
aliases: ["End checklist"]
tags: [marsa/plan]
---
# End checklist: the things only you can do

Working rule (19 Nov 2026): everything that does not need you is built; everything that does is recorded here, with the exact commands and what it unblocks. Tick as you go. All commands are for macOS Terminal, run from `~/Documents/NewGenOS` unless stated.

**Still asked about first, every time:** any destructive migration (even on zero rows).

---

## Start here: what blocks the first pilot, in order (21 Nov 2026, updated at the end of the security, quotes and accessibility session)

Only items that need you are left. **Done and no longer on this list** (each has a record): the dependency upgrades (sharp, postal-mime, multer, zod; no accepted high advisory, [[docs/records/ASVS-L2-REVIEW]]), encryption-key versioning and rotation (D-57, [[docs/guides/runbooks]] section 3), the hash-chained audit log with daily verification (D-58), air and road enquiries by mail with pieces, rounding and the break comparison (D-59), the keyboard-only suite and the dev-only variable guard. The lettered sections below keep the detail and the exact Mac commands. The gate that uses this list is [[docs/PILOT-READINESS]].

| # | Blocks the pilot because | Do | Detail |
|---|---|---|---|
| 1 | **Where model processing may happen (D-08)** and real documents to a model | Decide in writing; until then synthetic documents only | F section "Decide before the first pilot", J |
| 2 | **Hosting and TLS** (Cloud Run `me-central1`), a production database with backups and a restore you have tried, an object store, **where the daily audit-chain head hash is kept outside the database** | Choose and set up; run `tools/dev/restore-drill.sh` against a copy of the production backup; run `pnpm audit:verify` on the restored copy | H; [[docs/guides/runbooks]]; [[docs/records/RESTORE-DRILL]]; L |
| 3 | **Real scans measured** (your ~50 scans and phone photos): every threshold and the OCR and escalation choices are tuned on made-up pages | Run the real-scan intake and eval; set `LLM_ROUTING` from the numbers | F, F2, F14 |
| 4 | **Sign-in emails** (an SMTP service) and the two keys, `MFA_KEY` and `MAIL_TOKEN_KEY`, in a secret manager | Set `SYSTEM_MAIL_URL`, `MFA_KEY`, `MAIL_TOKEN_KEY`; keep a copy of each key where a backup restore can find it | D, L |
| 5 | **Customs rules, sanctions lists** supplied by you; nothing is invented | Supply the data | F7, F8 |
| 6 | **Mailbox connection** for the pilot customer (Microsoft Entra application, access policy for shared mailboxes) | The customer's administrator | G, [[docs/guides/MICROSOFT-SETUP]] |
| 7 | **Operator alerts**: where the cost alert and the **audit-log break alert** reach you; an error tracker or pager | `OPERATOR_ALERT_EMAIL`, `OPERATOR_ALERT_TELEGRAM_CHAT`, `LLM_COST_CEILING_PER_REQUEST`; pick an error tracker (an implementation of the observability interface) | F14 item 4, L |
| 8 | **Billing numbers** (the plans' prices are yours) and the payment route | Fill plans | F13 |
| 9 | **Rate sheets and quotation branding** of the pilot company (sea, air and road); the **full UN/LOCODE table**; **real air and road enquiry mail** to measure the reader on (the 14 mails are made up and the rules were tuned on them) | Import their own sheets; load the table; send me 30 to 50 real enquiries | F9, F10, K, M |
| 10 | **Production malware scanning** (a no-op scanner in development, none chosen) | Choose (ClamAV or a service) | PRE-DEPLOY-CHECKLIST |
| 11 | **Accessibility by a person** (VoiceOver in Arabic and English, with an Arabic-reading tester) and **an independent penetration test** | Book both; the keyboard suite and the code review are done | [[docs/records/WCAG-AUDIT]], [[docs/records/ASVS-L2-REVIEW]] |
| 12 | Channels you want on day one: Telegram, WhatsApp, tracking vendor, a TMS | Only those the pilot uses | B, C, I, F6 |

---

## A. Push the code to the doc-handler checkout and upgrade its database

*Unblocks: the doc-handler copy running the current code on its existing data.*

The doc-handler Postgres (Docker volume `doc-handler_pgdata`) is at migration **0025**. It holds 1 company, 3 users and 3 shipments. **The upgrade 0025 to current was rehearsed on a copy of that volume and works** (re-run after migration 0083: 83 migrations in all, 0025 to 0083, the 1 company, 3 users and 3 shipments kept; the existing users keep signing in, no email confirmation is demanded of them).

1. Make the commit set and copy it (nothing is committed or pushed by either script). It covers everything since the Phase 1 starting commit `51a6cb6`:
   ```bash
   node tools/dev/push-set.mjs                       # writes ~/Desktop/marsa-push: commits, file lists, patches, a copy script
   bash ~/Desktop/marsa-push/apply-to-checkout.sh /path/to/doc-handler            # dry run
   bash ~/Desktop/marsa-push/apply-to-checkout.sh /path/to/doc-handler --do
   ```
   The batches (what each group of commits is) are listed at the end of this file.
   Then in the doc-handler checkout: `git status`, `git add -A`, `git commit`, `git push` (your usual).
2. **Back up the doc-handler database first:**
   ```bash
   docker exec <doc-handler-postgres-container> pg_dump -U postgres -Fc marsa > ~/Desktop/marsa-doc-handler-$(date +%F).dump
   ```
   (find the container with `docker ps --format '{{.Names}} {{.Image}}' | grep postgres`).
3. Upgrade, from the doc-handler checkout, with its Postgres up:
   ```bash
   cd /path/to/doc-handler
   pnpm install
   DATABASE_OWNER_URL=postgres://marsa_owner:marsa_owner@localhost:<its-port>/marsa DATABASE_URL=postgres://marsa_app:marsa_app@localhost:<its-port>/marsa pnpm db:migrate
   ```
   It prints `applied: 0026 ... 00NN`. Re-running prints nothing. Roll one step back (only if needed) with the matching file in `packages/db/rollback/` run as `marsa_owner`, then `DELETE FROM schema_migration WHERE name = '<file>';`.
4. Check: sign in as an existing user; open the shipments page; `docker exec <container> psql -U postgres -d marsa -Atc "select count(*), max(name) from schema_migration"` shows the new maximum.

Migrations that drop things are listed in each phase's notes; the ones applied so far dropped only prototype tables that were empty everywhere (0058) and the old WhatsApp link tables (0061, pre-approved).

## B. Telegram bot (internal team channel)

*Unblocks: Telegram in production and on your phone.*

1. In Telegram, message **@BotFather**, send `/newbot`, follow the two questions. Copy the token.
2. Put in `.env` (local) and in Secret Manager (production): `TELEGRAM_BOT_TOKEN=<token>`, `TELEGRAM_BOT_USERNAME=<the bot name without @>` (optional).
3. **Local development (polling):** `TELEGRAM_MODE=poll` (the default outside production), then `pnpm dev`. Link on the Account page. No public address needed.
4. **Production (webhook):**
   ```bash
   node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"   # put the output in TELEGRAM_WEBHOOK_SECRET (.env and Secret Manager)
   pnpm telegram:webhook set https://<your-api-address>/webhooks/telegram
   pnpm telegram:webhook info        # shows the address, queued updates and the last error
   ```
   Switching back to local polling: `pnpm telegram:webhook delete` first.

## C. WhatsApp (Meta)

*Unblocks: WhatsApp on a real phone.*

1. Complete Meta **business verification** for the company (business.facebook.com > Security Center). Nothing else works until it clears.
2. In the Meta developer app: add the WhatsApp product, note the **Phone number ID** and make a **permanent token**; note the **App secret**.
3. `.env` and Secret Manager: `WA_PHONE_NUMBER_ID`, `WA_TOKEN`, `WA_APP_SECRET`, `WA_VERIFY_TOKEN` (any long random string you choose).
4. In the app's WhatsApp > Configuration: callback URL `https://<your-api-address>/webhooks/whatsapp`, the verify token from step 3, subscribe to `messages`.
5. In WhatsApp Manager create one **message template** with one body parameter (for alerts and for replies after 24 hours); when approved set `WA_TEMPLATE_NAME` and `WA_TEMPLATE_LANG`. Meta bills template and out-of-window conversations beyond its free tier: check its current price list.
6. Test: Account > WhatsApp > make a code, send it from your phone.
7. **Customers by WhatsApp (blocked until step 1 is done).** Customer notices are drafted per the customer's channel (Clients page: email, WhatsApp or both), but sending to a customer is OFF. Only after Meta business verification clears, and the template in step 5 is approved, set `WA_CUSTOMER_SENDING=on`, and turn Sandbox off in Settings (WhatsApp has no Sandbox redirect). Every message still needs a person's Send; outside the customer's 24-hour window only the template goes; with no template nothing is sent. Telegram is never a customer channel.

## D. Sign-in emails and two-step sign-in

*Unblocks: new users confirming their email, password reset, MFA.*

1. Choose an SMTP service (your decision; may be paid). Put in `.env` / Secret Manager: `SYSTEM_MAIL_URL=smtps://user:password@smtp.example.com:465`, `SYSTEM_MAIL_FROM="MARSA <no-reply@yourdomain.com>"`, `PUBLIC_BASE_URL=https://app.yourdomain.com`.
2. Before any real customer data: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"` into `MFA_KEY` (Secret Manager), then turn the company requirement on (Account > Two-step sign-in > "require it for everyone", as the Owner, after setting it up for yourself).

## E. Private data bucket (tariff database, real documents) and CI

*Unblocks: a fresh clone that passes every test; CI that has the data.*

```bash
gcloud auth login
gcloud config set project <your-project>
gcloud storage buckets create gs://<bucket> --location=me-central1 --uniform-bucket-level-access --public-access-prevention
gcloud storage buckets add-iam-policy-binding gs://<bucket> --member=user:<developer email> --role=roles/storage.objectViewer
gcloud auth application-default login
export MARSA_DATA_BUCKET=<bucket>
pnpm data:manifest && pnpm data:push        # on the machine that holds the files
pnpm data:fetch                              # on any other machine
```
For CI to fetch it you also need a Google service account or workload identity for the GitHub repo; tell me and I will add the CI step.

## F. Real scans (your ~50 scans and phone photos)

*Unblocks: the first honest number for reading real documents, and every pre-processing decision after it.* Full guide: [[docs/guides/real-scan-intake]].

```bash
pnpm real:intake ~/Desktop/scans-to-add --batch customer-a-2026-11 --source "Customer A" --collected-by "Your Name"
# fill each fixtures/real-scans/<batch>/*.truth.json, then open batch.json: permission, tick the redaction items, complete: true
pnpm real:check
pnpm real:eval          # reads with the local OCR only; writes docs/REAL_SCAN_REPORT.md
```
Until you have run this, every accuracy number in the repo is labelled **synthetic only**.

### F2. Check scan clean-up on real photos

Each page is read cleaned and as it arrived, and the more confident reading is kept (never below no clean-up on the made-up matrix: [[docs/records/OCR-PREPROCESS-AB]]). Nothing here has met a real phone photo, and the engine's confidence may not track correctness there. After the real scans are in: run `pnpm real:eval`; then set `bestOf: false` and `preprocess: false` for a no-clean-up run (or `OCR_PATH_LOG=/tmp/paths.jsonl` to see which reading won per page) and compare. To change the default, edit `DEFAULTS` in `packages/platform/src/ocr/image-preprocess.ts` or `bestOf` in `image-ocr.ts`, bump `PREPROCESS_VERSION` (every OCR recording then misses), and re-record: `OCR_MODE=record LLM_MODE=fill MARSA_USAGE_LOG=/tmp/u.jsonl pnpm exec tsx tools/scripts/run-corpus.ts test-corpus-synthetic/shipments/MRS-4476_Hajar_scanned REC --fresh-tenant`, and the same on `test-corpus-parity` with `--v2` (local OCR; the model is asked only for what is missing). *Unblocks: knowing whether clean-up helps real phone photos.*

## Decide before the first pilot: where model processing may happen (D-08)

Today no real customer document goes to a model; only local OCR runs on them. Before a pilot reads real documents with a model, choose: (A) the direct Anthropic API, (B) Vertex `global`, (C) Vertex multi-region `eu` or `us`, (D) one Vertex region, (E) Doha if Claude turns out to be served there, or (F) a self-hosted model in `me-central1`, or (G) stay local-OCR-only for that customer. [[docs/records/DATA-RESIDENCY]] says what each means, what you can tell the customer, and which facts are verified. Then: for Vertex, create a Google project, enable the Claude models in Model Garden, and run one synthetic extraction first (`LLM_PROVIDER=vertex VERTEX_PROJECT_ID=... VERTEX_ENDPOINT=eu`, set `VERTEX_MODEL_MAP` to the ids Vertex publishes). The provider is OFF by default; nothing changes until you set it. *Blocks: a pilot with real documents.*

## F3. Record how a model reads the new document types

The CMR, air waybill, sea waybill, DG declaration, phytosanitary and health certificates and the VGM are covered by hand-written synthetic responses (the checks, schemas and cross-checks are tested), but no model has read a page of these types. When you have a few synthetic or real examples (a PDF each): copy them into a new folder, run the staged recording as for the other types (one first, report the tokens, then the rest) with `LLM_MODE=record`, and add them to the accuracy gate. *Unblocks: knowing how well a model reads these documents; until then "reviewed" for them means the catalogue and checks only.*

## F4. The mail sorter and real mail (decision D-08)

The sorter asks Haiku about each inbound mail when the worker runs with `LLM_MODE=live` and a key, which sends the mail's text to Anthropic: the same rule as the Sales reader (synthetic data only until the in-region decision in section J). In `shadow` mode (the default policy) the answer is only logged next to the rules; `GET /inbox/agreement` shows how often they agree. With `LLM_MODE=cassette` (CI, default) only recorded answers are replayed. To re-record: `LLM_MODE=record pnpm sorter:eval` (42 calls, about 28,000 input tokens). *Unblocks: real agreement numbers on real mail.*

## F5. Browser journeys on your machine and in CI

`pnpm e2e` builds the web app, makes its own database (`marsa_e2e`), starts the API, the worker and the web app on ports 4100 and 3100, and runs the journeys in English and Arabic with your installed Chrome. Needs Postgres, Redis and MinIO from `docker compose up -d`; stop anything listening on 3100 or 4100 first. Screenshots land in `e2e/.results`, the report in `e2e/.report`. CI runs the same as the `e2e` job (it installs Chromium itself). *Unblocks: knowing the screens work, not only the API.*

## F6. CargoWise (and any other TMS) for Bookings

Native mode, the file export and the generic REST push need nothing from you. For CargoWise: ask the customer's CargoWise administrator for the eAdaptor URL of their **test** environment, a test enterprise, server and company code, a service login, and one accepted example booking message. Then, as Owner: `POST /bookings/tms-settings` with `{"adapter":"cargowise","settings":{"url":"https://...","username_env":"CW_USER","password_env":"CW_PASS","template":"<the example message with {{reference}}, {{consignee}} ... where the values go>"}}`, and set `CW_USER` and `CW_PASS` in the API's environment (never in the settings). Push one test booking and check it in CargoWise before any live one. *Unblocks: bookings in CargoWise. MARSA does not invent the message: the placeholders it can fill are listed in `packages/module-workflow/src/bookings/tms.ts` (`fillTemplate`).*

## F7. Choose sanctions lists and supply customs rules (before real shipments)

*Unblocks: sanctions screening and the customs required-documents answer. Until then screening says "no lists" and Customs says "No rule configured".*

1. **Choose the sanctions lists** your company must screen against (your compliance advice decides which; MARSA chooses none). Get each list's file from its publisher, with its version and date.
2. Convert each to the CSV or JSON layout in [[docs/guides/customs-sanctions]] (or ask for an adapter for the publisher's own format), then Sanctions > Import. Check the preview, then import; every live shipment is screened at once.
3. **Name the sanctions officer(s)** who may release a hit: Team > tick "Can release sanctions hits" (the Owner can always).
4. Run MARSA's matcher on a few real names you know are on the lists, and on a few that are not, before trusting the threshold (Sanctions > threshold; default 0.88). It was tuned on synthetic names only.
5. **Supply the customs rules** your declarants rely on (documents and permits by HS code, direction and procedure) as a CSV: Customs rules > upload. Keep the source and date in the version field. MARSA ships none.
6. Decide the bonded-cargo warning window (default 7 days before the date the warehouse gave).

## F8. Confirm the migrated Qatar rules, and backups

1. **Confirm migrated Qatar rules.** Migration 0075 moved the four built-in Qatar import rules into your rules store, marked UNVERIFIED (provenance: [[docs/records/QATAR-RULES-PROVENANCE]]; no primary source is in the repo). Read them against the Al Nadeeb / customs requirements you rely on, then Customs rules > Confirm. New companies start with no rules.
2. **Backups.** After each phase run `pnpm backup`: a verified git bundle of all branches in iCloud Drive (`MARSA-backups`, newest 10 kept). If iCloud Drive is not available on the Mac, the command says so and writes nothing: set `MARSA_BACKUP_DIR` to another synced or external folder, or copy the bundle by hand. iCloud uploads the file in the background; check the cloud icon in Finder before relying on it.

## F9. Rate sheets and quotation branding

1. **Supply your rate sheets** (Quotes > Rate sheets): one Excel or CSV per freight partner, with its validity dates; then the surcharges sheet. Use the same port names as on your jobs ("Jebel Ali", "Hamad Port"). MARSA has none and fetches none.
2. **Quotation branding** (Quotes > Quotation branding): colour, name in Arabic, contact line, a PNG/JPEG logo under 200 KB, and **your own terms** in English and Arabic (MARSA writes none). Have an Arabic speaker read the PDF once.
3. **Margin rules** (Quotes > Margin rules): the margins you want suggested by customer, lane, line and mode.
4. Decide the **rate-expiry warning window** (default 14 days) on the Rate sheets page.
5. The PDF fonts (Noto Sans, Noto Naskh Arabic) are under the SIL Open Font License; the licence text is in `packages/module-workflow/assets/fonts/OFL.txt`.

## F10. UN/LOCODE table and the PDF engine

1. **Load the full UN/LOCODE table.** Only 38 ports are in `packages/kernel/src/reference-data/unlocode.csv`; every other port is a question until a person confirms it. Download the UNECE code list, convert it to that CSV (`code,country,timezone,names` with `|`-separated names) and re-run the reference seed.
2. **Chromium on the API server** for the quotation PDF: **the `api` image now installs it** (`deploy/Dockerfile`, `PLAYWRIGHT_BROWSERS_PATH=/ms-playwright`); the CI job `container-pdf` builds that image and renders a bilingual quote inside it (`tools/scripts/pdf-smoke.ts`), and it was run locally on 21 Nov 2026 as the unprivileged `node` user (arm64; CI builds amd64). For any other host set `PDF_CHROMIUM_PATH`. Without it `GET /jobs/:id/quote.pdf` answers 503.
3. **Confirm suggested vessel MMSIs** on the Voyage panel: AIS discovery only suggests; nothing is watched or cross-checked until a person confirms.

## F11. Phase 8 settings

1. **Plan limits and prices:** insert `plan_limit` rows (`key` = custom_field, saved_view, scheduled_report, alert_rule, notification_template; `included`, `unit_price`, `currency`) so Build with Alex can show what a setting adds. Until then proposals say "no price on file".
2. **Who approves settings:** the company Owner only. Check the Owner account is the right person.
3. **Supplier invoice access:** Accounts, Owner and Manager. Check each person's department.
4. **Worker:** `configEverywhere` runs with the other ticks; make sure the worker is deployed.
5. **Change requests:** review `change_request` rows regularly; they are never executed.

## F12. Before Phase 9

1. **Alert email and Telegram (D-52).** For alert email set `NOTICE_MAIL_URL` (or it uses `SYSTEM_MAIL_URL`) and `NOTICE_MAIL_FROM` on the **worker**. For Telegram alerts the worker needs `TELEGRAM_BOT_TOKEN`. Each person then turns alerts on in Account. Nothing is sent to anyone who did not.
2. **Telegram approval of drafts needs the production webhook** (`TELEGRAM_MODE=webhook`, `/webhooks/telegram` registered). The local polling worker cannot send. A person also needs their own mailbox connected with sending allowed (Account → Your email), as for the web Send.
3. **Alex and Build with Alex use the model.** In production they need `LLM_MODE=live` and `ANTHROPIC_API_KEY` on the **API** (Haiku, a few cents a day at normal use; an outage falls back to the rules). The question or request text is sent to the model (references, no documents). Leave it on `cassette` for rules only.
4. **Supplier invoices by email:** nothing to set; the worker reads them. Check **Accounts people have `department = accounts`** (they get the tasks), and that mail with a job reference is filed on its shipment.
5. **Chromium:** the `api` image now installs it; build and deploy that image, and watch the new `container-pdf` CI job. Without it quotation PDFs answer 503.

## F13. Phase 9: billing (the numbers are yours)

1. **Enter your plans** (`POST /operator/plans`, then `POST /operator/companies/:id/plan`): for each, the included requests, the price per month and per extra request with its currency, `bill` or `block` past the included, the user and mailbox limits, and which modules are included or add-ons with their prices. Nothing is invented: until you do, every page says "price not on file" and no invoice can be issued.
2. **Put your own and demo companies on the `internal` plan** (no limits, never held, never invoiced).
3. **Confirm the trial's one user and one mailbox** (my assumption, so trial data is visible to the trial user alone) or tell me the numbers.
4. **Decide how a payment will be collected.** Manual invoices work today. A card or debit provider is not built; name one and it goes behind `PaymentProvider`.
5. `REGISTER_TRIAL=off` on a private install that should not give each new company a trial.
6. **Forwarding to a unique address:** pick an inbound mail service and a domain (for example a subdomain such as `in.yourdomain`), set its MX records, and route every message to `POST <api>/webhooks/inbound-email` as `{ "recipient": "...", "raw_base64": "..." }` with the header `x-inbound-secret`. Set `INBOUND_MAIL_DOMAIN` and `INBOUND_WEBHOOK_SECRET` (24+ characters) on the API. Until then the Get started page says forwarding is not ready.
7. **Switch on the trial erasure (off by default).** On the **worker** set `TRIAL_ERASE_ENABLED=on` and give it `DATABASE_OWNER_URL` **from a secret** (Secret Manager mounted as an environment variable, never a file in the image). The grace is 7 days (`TRIAL_ERASE_GRACE_HOURS`, default 168). The warning emails (last trial day, 48 hours before erasure) need `NOTICE_MAIL_URL` (or `SYSTEM_MAIL_URL`) on the worker and are sent whether or not erasure is on. Give the worker the owner connection only when you are sure: it can delete every table of a company. `pnpm trials:erase` does the same by hand.
6. **Forwarding to a unique address:** pick an inbound mail service and a domain (for example a subdomain such as `in.yourdomain`), set its MX records, and route every message to `POST <api>/webhooks/inbound-email` as `{ "recipient": "...", "raw_base64": "..." }` with the header `x-inbound-secret`. Set `INBOUND_MAIL_DOMAIN` and `INBOUND_WEBHOOK_SECRET` (24+ characters) on the API. Until then the Get started page says forwarding is not ready.
7. **Schedule the trial erasure:** a Cloud Run job running `pnpm trials:erase --execute` with `DATABASE_OWNER_URL`, the object store and the notice mail settings, once an hour. Nothing erases a trial until it runs.

## F14. Model routing (D-54)

1. **Apply migration 0092** (adds `extracted_field.read_model`, `escalated_because`, `llm_usage.batch`; additive): `pnpm db:migrate` on every database you care about.
2. **Price defaults: verified** against Anthropic's pricing page on 19 to 21 Nov 2026 (the owner checked them; verified, not re-read by me). Re-check when Anthropic announces a change: Haiku 5.5 0.10/0.50 up to 100k prompt tokens, 0.50/2.50 above; Sonnet 5.5 2/10; Batch 50% off. Change them per environment with `LLM_PRICES` and `LLM_BATCH_DISCOUNT`, no code change.
3. **Calibrate the triggers on real scans.** Every threshold and trigger rule (what counts as a low-confidence field, `NOISY_ABOVE` as an escalation signal) is **uncalibrated: synthetic**. After the real scans of F are measured, run `pnpm eval:routing` (see [[docs/EVAL_REPORT]]) on them and set `LLM_ROUTING` to what the numbers support.
4. **Set the cost ceiling** `LLM_COST_CEILING_PER_REQUEST` (in the price currency) on the worker and API, and the two places the alert goes: `OPERATOR_ALERT_EMAIL` (needs `NOTICE_MAIL_URL` or `SYSTEM_MAIL_URL`) and `OPERATOR_ALERT_TELEGRAM_CHAT` (your own chat id; needs `TELEGRAM_BOT_TOKEN`). Mac: message your bot once, then `curl -s "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/getUpdates" | python3 -c 'import sys,json; print([u["message"]["chat"]["id"] for u in json.load(sys.stdin)["result"] if "message" in u])'`. Without them the alert is still a log line and an operator-audit row, and the audit row says no channel was set up.
5. **Batch API:** nothing to set (`LLM_BATCH=on` on an eval run). Run `LLM_BATCH=on LLM_MODE=record pnpm sorter:eval` once with a key to see it work end to end; until then the batch path has only been tested against a fake.
6. **Live Sonnet escalation needs `LLM_MODE=live` and an `ANTHROPIC_API_KEY`**, and real scans only after the data-residency decision (D-08).

## G. Exchange Online (a customer's Microsoft 365 administrator)

*Unblocks: shared mailboxes for a pilot, limited to the mailboxes you name.* Steps in [[docs/guides/MICROSOFT-SETUP]] section 4b. Have the administrator confirm them against Microsoft's current documentation.

## H. Cloud deployment (Cloud Run, `me-central1`)

*Unblocks: a running copy for customers.* The build files exist (`deploy/`). By hand: create the project resources and Secret Manager entries for every secret named in sections B to E, then `gcloud builds submit --config deploy/cloudbuild.yaml --substitutions=_REPO=me-central1-docker.pkg.dev/<project>/marsa .` and deploy the four images. Cloud Run notes that matter: set **minimum instances to 1 for the worker** (it runs timers); the API can scale to zero; `NODE_ENV=production` makes the API refuse to start with any development setting and makes Telegram use the webhook.

## I. Tracking vendor

*Unblocks: live container tracking.* Choose after a pilot customer exists: [[docs/records/TRACKING-OPTIONS]]. Until then manual dates, email-status parsing and AISstream are what run.

## J. Real-document model reading (decision D-08)

*Unblocks: measuring how well fields are read from real documents (not only OCR).* A decision, not a command: settle where model processing of real documents may happen (data residency), then record it in [[docs/reference/DECISIONS]]. Until then no real document is ever sent to a model.

---

## Commit batches for the doc-handler push

(Appended as each step finishes. The copy script above always copies everything up to the newest commit; these are just the groups, so you can push in pieces with `git format-patch` files from `~/Desktop/marsa-push/patches` if you prefer.)

| Batch | What | Last commit |
|---|---|---|
| 1 | Phase 0 audit, ApprovalGate, 8 modules, roles, task view, sign-in security, accuracy gate, data tooling, chat-code deletion, task owners, declarant, module homes | `7a75c31` |
| 2 | Real-scan intake, Phase 2 design | `7a436ac` |
| 3 | Channels layer (WhatsApp + Telegram), agent tables dropped | `63d64b6` |
| 4 | Telegram webhook, report labelling, pre-processing switches, evidence and examples (0061, 0062) | `6dc1c3d` |
| 5 | Phase 3: Inbox items and sorting (0063), six document types | `ad1aec9` |
| 6 | Inbox visibility (0064), document types to parity, mail sorter on the real model, Playwright journeys, Inbox parity (0065 to 0067) | `e107035` |
| 7 | Phase 4 Bookings: client master, bookings, push adapters, Bookings screens (0068) | `6509057` |
| 8 | Scan reading both ways, parity corpus in the gate, client import and merge (0069), bookings from chat, Vertex provider (off) | `5d5a264`, `4229b5d` |
| 9 | Phase 5: milestones, port events, pre-notifications (0070) | `8e03cc9` |

## K. Air and road quotes (migration 0093)

1. **Apply 0093** (additive; relaxes the mode checks to also allow AIR, FTL and LTL, adds `rate_line.basis/breaks`, `rate_surcharge.applies`, `job.pallet_count`, `company_setting.volumetric_divisor`; rollback refuses while rows use the new modes): `pnpm db:migrate` on every database you care about. **Applied and rolled forward on a restored copy of the dev database** ([[docs/records/RESTORE-DRILL]]).
2. **Import the haulier's and airline's own sheets** in Quotes > Rate sheets (mode column AIR, FTL or LTL; one row per weight break for air; a surcharge whose section says "border" applies only on a border-crossing lane). MARSA ships no rate and no border charge.
3. **Decide the three air settings** on the screen Quotes > Air freight settings (`/settings/air`), or by the command below: the volumetric divisor if your airlines do not use 6000, the rounding step (default: up to the next 0.5 kg; 0 turns it off) and the break comparison (default on: a higher break is used when it costs less). `curl -s -X POST -H "content-type: application/json" -b cookies.txt $API/rates/settings -d '{"volumetric_divisor":5000,"air_round_up_kg":0.5,"air_compare_next_break":true}'`. **The defaults are mine, not your airlines' rule: confirm them.**
4. **Apply 0095** (additive: `job.pieces`, `booking.pieces`, the two settings): `pnpm db:migrate`.
5. **Airports and places:** the UN/LOCODE table is partial (F10); a lane in an unlisted place is a question for a person.

## L. Encryption keys, the audit chain and the alerts (D-57, D-58; migration 0094)

*Unblocks: rotating a key without anyone signing in again; knowing if the audit log was tampered with.*

1. **Apply 0094 and 0095** on every database you care about: `pnpm db:migrate`. 0094 chains the audit rows that already exist (inserts only; nothing is changed or dropped) and takes about a second per 100,000 rows. **Already applied to the dev database on this machine (0092 to 0095, and `pnpm audit:verify` reads it as unbroken).**
2. **Check it:** `pnpm audit:verify` (exit code 1 on a break; reads only). The worker does the same once a day and alerts `OPERATOR_ALERT_EMAIL` and `OPERATOR_ALERT_TELEGRAM_CHAT` (set them: F14 item 4). Until they are set a break is only an operator-audit row and a log line.
3. **Anchor the daily head hash in a bucket nobody can rewrite (D-61).** The chain alone cannot catch someone who rewrites the whole database, head and checkpoints included; an anchor outside it can. The worker writes one small object per company per day and `pnpm audit:verify` compares with them; it is **off until `AUDIT_ANCHOR_BUCKET` is set**. Create the bucket with a retention policy (the commands are for a Mac with `gcloud` signed in; **I could not run or check them here, so read each with `--help` first**; the period is yours, 2 years is a suggestion):
   ```bash
   PROJECT=<your-gcp-project>; BUCKET=marsa-audit-anchors-$PROJECT; SA=<worker-service-account>@$PROJECT.iam.gserviceaccount.com
   gcloud storage buckets create gs://$BUCKET --project=$PROJECT --location=me-central1 --uniform-bucket-level-access --public-access-prevention
   gcloud storage buckets update gs://$BUCKET --retention-period=2y            # objects cannot be deleted or replaced for 2 years
   gcloud storage buckets describe gs://$BUCKET --format="default(retention_policy)"
   # the worker may create, read and list, and cannot delete:
   gcloud storage buckets add-iam-policy-binding gs://$BUCKET --member="serviceAccount:$SA" --role=roles/storage.objectCreator
   gcloud storage buckets add-iam-policy-binding gs://$BUCKET --member="serviceAccount:$SA" --role=roles/storage.objectViewer
   # set AUDIT_ANCHOR_BUCKET=$BUCKET for the worker, let it run one day, then check:  pnpm audit:verify   (it prints "anchors: gcs:...")
   # ONLY after that works, lock the policy. THIS CANNOT BE UNDONE: the bucket cannot be deleted and the period cannot be shortened until every object has aged out.
   gcloud storage buckets update gs://$BUCKET --lock-retention-period
   ```
   Until it is locked, anyone with bucket-admin rights can still remove the policy, so a lock is what makes the anchors worth having. Anchors hold only a company id, a date, a link number and a hash.
4. **Keys:** put `MFA_KEY` and `MAIL_TOKEN_KEY` in the secret manager and keep a copy of each old key for as long as an old backup might be restored. To rotate: [[docs/guides/runbooks]] "Rotating the encryption keys" (`MFA_KEYS=2027a=<new>`, `pnpm keys:status`, `pnpm keys:reencrypt --yes`, then drop the old key). Nothing needs doing until you rotate.
5. **`.env` on this machine has `LLM_MODE=live`**, so any script that builds a reader (including `pnpm air-road:eval`) calls and **pays** the model unless you pass `LLM_MODE=cassette` (replay) or `LLM_MODE=record`. The test runner forces cassette mode; scripts do not.

## M. Air and road enquiries by mail (D-59; migration 0095)

*Unblocks: trusting the reader on real mail.*

1. Send me **30 to 50 real air and road enquiries** (English and Arabic, with the customer's details removed). The 14 made-up mails in `fixtures/air-road/set.json` are what the rules were tuned on (100%) and the model was recorded on (95%); the real figure is unknown until then ([[docs/records/AIR-ROAD-ENQUIRY-EVAL]]).
2. Confirm **which Arabic place names** and **IATA codes** your customers write: the Arabic names are a short list in `packages/module-workflow/src/sales/enquiry.ts` and IATA codes are not mapped (no invented codes).
3. Say whether a road mail that names neither "full truck" nor "part load" should be asked (today: yes, the mode stays blank).
