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

## Start here: what blocks the first pilot, in order (22 Nov 2026)

Only items that need you are left, **in the order you set**. Everything else is built and recorded: the dependency upgrades, key versioning, the audit chain and its anchoring (off until you create the bucket, item 3), air and road enquiries by mail, the keyboard suite, the air settings screen, Arabic in the interface (as far as [[docs/records/ARABIC-UI]] says), `LLM_MODE=replay` as the default. The lettered sections below keep the detail and the exact Mac commands. The gate that uses this list is [[docs/plans/PILOT-READINESS]].

| # | Do | Why it comes here | Detail |
|---|---|---|---|
| 1 | **Decide D-08 in writing**: where model processing may happen, and whether real documents may go to a model | Until then every model call is on synthetic data only; items 5 and 6 wait on it | F "Decide before the first pilot", J |
| 2 | **Push all commits to doc-handler and upgrade its database** (it is at migration 0025; the upgrade to 0095 was rehearsed on a copy on 22 Nov and works) | Everything else runs on the code that is there | A |
| 3 | **Hosting, TLS, a production database with backups, an object store, and a restore you have tried, including the object store**; then **create the audit-anchor bucket with its retention policy** | Nothing real can run before this; the anchors only protect once the bucket is locked | H, [[docs/guides/runbooks]], [[docs/records/RESTORE-DRILL]], L |
| 4 | **Secrets: SMTP (`SYSTEM_MAIL_URL`), `MFA_KEY`, `MAIL_TOKEN_KEY`** in the secret manager (a copy of each where a backup restore can find it), **then turn two-step sign-in on** | Sign-in emails and two-step secrets need them; keys come before MFA | D, L |
| 5 | **Real scans (your ~50) and real air and road enquiry mail (30 to 50), then the real-scan eval and the routing calibration** (`LLM_ROUTING` from the numbers) | Every threshold, the OCR and escalation choices and the air/road reader are tuned on made-up data | F, F2, F14, K, M |
| 6 | **Native Arabic speaker review of all UI text**, then a **screen-reader pass** (VoiceOver, Arabic and English) and an **independent penetration test** | The Arabic is mine, unreviewed; the keyboard suite is automated, the rest needs people | N, [[docs/records/WCAG-AUDIT]], [[docs/records/ASVS-L2-REVIEW]] |
| 7 | **Confirm the air defaults with an airline or agent**: rounding up to the next 0.5 kg, charging at a higher break when it is cheaper, the volumetric divisor (6000) | They are my defaults, not their rule; set them on Quotes > Air freight settings | K |
| 8 | Customs rules and sanctions lists supplied by you (nothing is invented) | Needed before real shipments | F7, F8 |
| 9 | Mailbox connection for the pilot customer (Microsoft Entra application, access policy for shared mailboxes) | The customer's administrator | G, [[docs/guides/MICROSOFT-SETUP]] |
| 10 | Operator alerts (`OPERATOR_ALERT_EMAIL`, `OPERATOR_ALERT_TELEGRAM_CHAT`, `LLM_COST_CEILING_PER_REQUEST`), an error tracker or pager, a production malware scanner | Cost, audit-break and failure alerts reach no one until set | F14 item 4, L, PRE-DEPLOY-CHECKLIST |
| 11 | Billing numbers and payment route; the pilot company's rate sheets and quotation branding| Yours | F13, F9, F10 |
| 12a | **Email templates before the pilot**: an Owner reads the default templates (Settings > Email templates: document requests and reminders, handover, status updates, customs notices, chasers, partner, truck and supplier requests), edits the company's wording, locks any legal text or disclaimer, and has each person set a signature (it goes on every email they send). Quotations and invoices are still written by the code ([[docs/guides/email-templates]]). | Locked wording only protects what you have locked; people's own signatures are empty until they set them; an Arabic reply sent through Outlook's own reply-all goes as text only | email-templates |
| 12b | **Border posts and customs offices: pending declarant confirmation** (F10 item 4): the list of posts MARSA knows is what UN/LOCODE holds (no border-crossing entry exists for QA, SA, AE or OM in it), so a declarant confirms it and adds Ghuwaifat, Batha and the offices. | Until then a crossing at an unlisted post is recorded as typed, with no code | tracking |
| 12 | Channels you want on day one: Telegram, WhatsApp, tracking vendor, a TMS | Only those the pilot uses | B, C, I, F6 |

---

## A. Push the code to the doc-handler checkout and upgrade its database

*Unblocks: the doc-handler copy running the current code on its existing data.*

The doc-handler Postgres (Docker volume `doc-handler_pgdata`) is at migration **0025**. It holds 1 company, 3 users and 3 shipments. **The upgrade 0025 to current was rehearsed on a copy of that volume and works** (re-run on 22 Nov 2026 after migration 0095, on a throwaway copy of `doc-handler_pgdata`, the original untouched: 100 migrations in all, 0026 to 0095, the 1 company, 3 users and 3 shipments kept, and the 355 existing audit rows chained and verified unbroken; migration 0058 drops prototype tables that were empty). Re-run it before you do it for real: copy the volume (`docker run --rm -v doc-handler_pgdata:/from:ro -v dh_copy:/to alpine sh -c 'cp -a /from/. /to/'`), start `postgres:16.6` on the copy at another port, and run step 3 against that port.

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
7. **Customers by WhatsApp (blocked until step 1 is done).** Customer notices are drafted per the customer's channel (Clients page: email, WhatsApp or both), but sending to a customer is OFF. Only after Meta business verification clears, and the template in step 5 is approved, set `WA_CUSTOMER_SENDING=on`. Every message still needs a person's Send; outside the customer's 24-hour window only the template goes; with no template nothing is sent. Telegram is never a customer channel.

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

1. **UN/LOCODE table: the import is built; run it on each deployed database.** `pnpm unlocode:import` downloads UNECE's official release (default tag 2025-1; `--release`, `--latest` or `--file` for others), loads about 116,000 places on top of the seed (the seed's names, time zones and every company's port aliases stay on top), records the version, source URL and checksum in `ref_dataset` and `ref_dataset_load`, and changes nothing when run again. Run it once on every database you deploy and again after UNECE's January and July releases. It was run on the development database on 25 Nov 2026 (2025-1). New places have no time zone: a deadline in an imported place still asks a person.
2. **Chromium on the API server** for the quotation PDF: **the `api` image now installs it** (`deploy/Dockerfile`, `PLAYWRIGHT_BROWSERS_PATH=/ms-playwright`); the CI job `container-pdf` builds that image and renders a bilingual quote inside it (`tools/scripts/pdf-smoke.ts`), and it was run locally on 21 Nov 2026 as the unprivileged `node` user (arm64; CI builds amd64). For any other host set `PDF_CHROMIUM_PATH`. Without it `GET /jobs/:id/quote.pdf` answers 503.
3. **Confirm suggested vessel MMSIs** on the Voyage panel: AIS discovery only suggests; nothing is watched or cross-checked until a person confirms.
4. **Border posts and customs offices: pending declarant confirmation.** Round 1 of docs/plans/DIVERSION-ROAD.md loaded what UN/LOCODE release 2025-1 holds for Qatar, Saudi Arabia, the UAE and Oman: no entry has the border-crossing function (B) in those countries, so the road terminals (function 3) were used: Abu Samra (QAABS), Salwá (SASAL), Sila (AESIL) and Hatta (AEHAT), and Fujairah (AEFJR). **Not in UN/LOCODE, so not loaded: Al Ghuwaifat, Batha, Khor Fakkan.** A declarant confirms the list (which posts, which side of the border, which customs office) and supplies the missing ones as company port aliases or as reference rows; nothing here is invented. Until then a crossing at a post the data does not hold is recorded with the place as typed and no code.
5. **Free-time clocks for jobs that had already arrived.** The clocks now start by themselves at every sea arrival at the port of discharge; nothing is back-filled. On each deployed database run `pnpm report:arrived-without-clocks > arrived.csv` once: it lists the open jobs that arrived with no clock (read-only), and staff add the days on each job (Job > Free time) from the shipping line's document.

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
3. **Calibrate the triggers on real scans.** Every threshold and trigger rule (what counts as a low-confidence field, `NOISY_ABOVE` as an escalation signal) is **uncalibrated: synthetic**. After the real scans of F are measured, run `pnpm test:golden` (the routing golden test; see [[docs/EVAL_REPORT]]) on them and set `LLM_ROUTING` to what the numbers support.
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
5. **Airports and places:** the UN/LOCODE table is the full release once `pnpm unlocode:import` has been run (F10); a lane in a place that is not in it is a question for a person.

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
   # Run with the policy UNLOCKED first (the commands above). Leave it for a week and confirm, every day: a new object under audit-anchors/<company id>/<date>.json
   #   (gcloud storage ls gs://$BUCKET/audit-anchors/**), and that `pnpm audit:verify` prints "anchors: gcs:..." and reports every company OK. Test a deletion is refused:
   #   gcloud storage rm gs://$BUCKET/audit-anchors/<company id>/<a date>.json   (it must fail while the retention period has not passed)
   # ONLY after a week of that, lock the policy. THIS CANNOT BE UNDONE: the bucket cannot be deleted and the period cannot be shortened until every object has aged out.
   gcloud storage buckets update gs://$BUCKET --lock-retention-period
   ```
   Until it is locked, anyone with bucket-admin rights can still remove the policy, so a lock is what makes the anchors worth having. Anchors hold only a company id, a date, a link number and a hash.
4. **Keys:** put `MFA_KEY` and `MAIL_TOKEN_KEY` in the secret manager and keep a copy of each old key for as long as an old backup might be restored. To rotate: [[docs/guides/runbooks]] "Rotating the encryption keys" (`MFA_KEYS=2027a=<new>`, `pnpm keys:status`, `pnpm keys:reencrypt --yes`, then drop the old key). Nothing needs doing until you rotate.
5. **`LLM_MODE` is `replay` in `.env` and `.env.example`** (changed 22 Nov 2026; before it was `live` here and a script that built a reader paid the model). `record`, `fill` and `live` are chosen per command: `LLM_MODE=record pnpm air-road:eval`. A typo in the value is an error, not a paid mode.

## M. Air and road enquiries by mail (D-59; migration 0095)

*Unblocks: trusting the reader on real mail.*

1. Send me **30 to 50 real air and road enquiries** (English and Arabic, with the customer's details removed). The 14 made-up mails in `fixtures/air-road/set.json` are what the rules were tuned on (100%) and the model was recorded on (95%); the real figure is unknown until then ([[docs/records/AIR-ROAD-ENQUIRY-EVAL]]).
2. Confirm **which Arabic place names** and **IATA codes** your customers write: the Arabic names are a short list in `packages/module-workflow/src/sales/enquiry.ts` and IATA codes are not mapped (no invented codes).
3. Say whether a road mail that names neither "full truck" nor "part load" should be asked (today: yes, the mode stays blank).

## N. Native Arabic speaker review of all UI text

*Unblocks: showing the Arabic interface to a customer.* **All Arabic text in MARSA (the interface, the emails and notices, the PDFs, the public tools, the onboarding) was written by me, a language model, and has not been read by a native speaker.** Expect wrong register, awkward logistics terms, inconsistent words for the same thing, and places where English left-to-right fragments sit badly in a right-to-left sentence.

1. Find a native Arabic speaker who works in freight or trade (Qatar or the Gulf). Give them the export of every string next to its English: `pnpm i18n:export` writes `tmp/i18n-review.csv` (key, English, Arabic, where it is used); they correct the Arabic column and send it back.
2. I apply their corrections (one file per language, `apps/web/lib/i18n.ts` and the server-side message tables), and re-run the suites; the parity test makes sure nothing is left without Arabic.
3. They also walk the product in Arabic once (the journeys in the browser suite are a list), looking at layout and wording together; the browser suite proves the layout is right to left and nothing overflows, not that it reads well.
4. Terms to decide with them, once, so every screen uses the same word: shipment, booking, quotation, bill of lading, consignee, notify party, demurrage, chargeable weight, Incoterm.

## O. Transshipment (migrations 0098 to 0100; docs/plans/TRANSSHIPMENT.md)

*Unblocks: trusting hub, rolled and dwell handling on real cargo.* Everything below is yours to confirm; nothing here was run against real documents.

1. **Confirm the dwell threshold.** A container at a hub with no connecting vessel raises a task after 72 hours (`company_setting.tracking_dwell_hours`; Settings > Tracking). Set what your hubs really take.
2. **Confirm the pallets-per-container limits.** Defaults 22 / 50 / 56 pallets for a 20' / 40' / 45' container (they allow for double-stacking: the check is a typo catcher and only warns). The Owner edits them in Settings > Pallets per container; every change is audit-logged.
3. **Supply the customs rules for goods passing through Qatar** (transshipment, transit, Hamad to Kuwait or Iraq). MARSA invents none: the screen says "No rule configured" until you upload yours (Customs rules, procedure "transit").
4. **Test on real transshipment documents**: a B/L with a port of transshipment, a booking confirmation with its full routing, an arrival notice from the feeder, an air waybill with two flights, an Arabic status mail from a hub agent. Record how the model reads them (F3) with extraction v2 switched on for that company.
5. **Decide whether customers want hub updates.** A hub discharge is drafted for a customer only if "transshipment updates" is on for them (default off). Delay drafts (rolled, hub changed, later connection) are always drafted.
6. **Native Arabic review (N)** now also covers the leg chain, the hub milestones, the delay drafts and the pallets finding.
7. **Extraction v2 as the default (not changed here).** What stands in the way, from docs/plans/EXTRACTION-V2-EVAL-PLAN.md and this work: (a) the v1-versus-v2 comparison on real scans and phone photos has not been run (its rule: v2 no worse than v1 on scans); (b) the cassette client has no `structureV2` (PRE-DEPLOY 29), so v2 cannot be replayed in the golden suites; (c) the leg-aware vessel checks, the transshipment fields and the per-container figures exist only in v2, so a company on v1 gets none of them; (d) v2 costs more model tokens per document, and no spend per document has been measured on real files; (e) re-reading old shipments with v2 needs an Owner's action and a note of the model calls it makes; (f) `MARSA_RECORD`, `MARSA_PRICE_IN` and `MARSA_PRICE_OUT` are not in `.env.example`.

## P. Operations and Documentation UI round (migration 0104; docs/plans/OPS-UI-STRUCTURE.md)

1. **Decide the Step 0 recommendations.** Keep jobs and shipment files as two records with visible cross-links (not built), and rename the "Bookings" sidebar entry to "Booking requests" (not renamed). Nothing was merged or renamed.
2. **Native Arabic review (N)** also covers the Tasks segments, the allocation and handover wording, and the assistant's docked chat.
3. **Real-device check of the review page and the assistant sheet** on a phone and a tablet (the browser checks used emulated widths: `pnpm exec tsx tools/dev/ops-ui-check.ts`).
4. **Alerts are folded into Tasks ("Everything else").** `/alerts` redirects there; every `user_alert` row and every Telegram/email delivery is unchanged. Say if you want the page back.
5. **Errors segment retries only where safe.** A failed document can be retried; failed sends, mailbox and TMS pushes link to where they are fixed (no automatic re-send).
6. **Review is no longer in the sidebar**; it is reached from Tasks (Needs review), the job and file pages, and direct links. On screens under 900 px wide the menu is hidden on the review screen (its Back link leaves).

## Q. UI clean-up round (migration 0106; docs/plans/UI-CLEANUP.md)

1. **Native Arabic review (N)** also covers: the step names (Enquiry … Invoice), Records / Settings / References / More details, Home ("What needs me now", "Jobs at risk"), the assistant (starters, New chat, status), the plain labels (Certainty High/Medium/Low, Vessel number, Port code), and "Documents not linked to a job".
2. **Decide the assistant's name.** The default is "MARSA Assistant" (Settings > Assistant name). The old on-screen name was "Aqeel"; "Alex" appeared only in code, the `/alex` address, tests and docs (no code was renamed).
3. **Documents archive** in Records opens the archived shipment files (there was no other archive page).
4. **Open question:** non-file departments (Sales, Transport, Accounts) still land on Jobs, not the new Home.
5. **Not done in this round:** hiding every empty field and "one primary button per screen" on every page; the "documents say X, job says Y" marker beside job values is only a link beside the route.

## F15. Customer thread, handover emails and document follow-ups (26 Nov 2026)

- [ ] **Test threading on each real mailbox provider** (Outlook / Microsoft 365, Gmail, Zoho): send two emails to a test customer from one mailbox, then one more from a second mailbox that was CC'd. All three must be ONE conversation in the customer's inbox. Outlook in particular: the reply-all with a new CC person added (the fake Graph accepts it; Microsoft's behaviour is documented but not yet tried here). See [[docs/guides/customer-thread]].
- [ ] **Confirm the follow-up defaults** (first reminder after 2 working days, then every 2, at most 3, then escalate; business hours 09:00-17:00; weekend Friday + Saturday) in Settings, or change them. See [[docs/guides/document-followups]].
- [ ] **Enter the Qatar public holidays** (Settings, Follow-ups): the list starts empty, and no reminder avoids a holiday until you enter it.
- [ ] **Record the model reading of customers' answers** against real replies (English and Arabic) with the usage log on, and check the rules' wording against what your customers actually write.
- [ ] **Set each important customer's time zone** (customer, More details) when it differs from the company's.
- [ ] **Confirm what CargoWise (and any TMS a pilot uses) requires for third-party access**: the eAdaptor endpoint and credentials, the query and shipment message formats from the customer's test environment, and whether webhooks exist. Until then the CargoWise and REST adapters run only against sandbox servers. See [[docs/guides/data-hub]].

## F16. Customs for Qatar, the UAE and Saudi Arabia (27 Nov 2026)

- [ ] **Load the official tariff of each country** (`pnpm tariff:import`, docs/guides/customs-countries.md): Qatar, the UAE, Saudi Arabia, each with its source and the date it takes effect. Until then every code is answered from the bundled tariff of unknown source and its rates are marked "source unknown – re-import from official tariff".
- [ ] **Confirm each country profile** (Settings > Customs countries): the starting values are not confirmed. Enter the source and date for each, especially the Saudi figures (declaration target, manifest timing, SABER Shipment Certificate date, status set). **Confirm the Saudi 48-hour pre-arrival rule** against the 72-hour target the procedure gives.
- [ ] **Enter each country's import VAT rate and customs currency check** (Settings > Customs countries: `import_vat_percent`, with its source and date). Without it the VAT line says it is not estimated. Fill `deemed_insurance_when_not_insured` only if the authority has a rule for goods that are not insured; empty means insurance must be entered.
- [ ] **Enter each country's permit authorities, required documents per regime and inspection lanes** (Settings > Customs countries); they start empty.
- [ ] **Benchmark the code suggestions on 50 or more real products**, measuring 6-digit and 12-digit accuracy separately, before anyone relies on them.
- [ ] **Confirm the UAE port-to-emirate table** (`PORT_REGIONS` in `packages/kernel/src/country-profile.ts`: Jebel Ali and Dubai to Dubai, Abu Dhabi and Khalifa Port to Abu Dhabi, Sharjah, Khor Fakkan and Fujairah, Ras Al Khaimah). It is a starting point: a wrong port gives the wrong emirate's rules until a person sets it by hand.
- [ ] **Review the Arabic goods descriptions the model drafts** for the first weeks: a declarant confirms every one, and the confirmed text is what the customer's library reuses.
- [ ] **Have a licensed declarant review the filing-pack field mappings** for Al Nadeeb, FASAH, Dubai Customs and Abu Dhabi ATLP (field names and order in `packages/kernel/src/filing-pack.ts`). Until then every pack says it is unreviewed.
- [ ] **Ask each customs authority (Qatar Customs, ZATCA, Dubai Customs and Abu Dhabi) whether a broker API exists**; direct filing refuses until credentials and an official API are confirmed.
- Module trial length (`MODULE_TRIAL_DAYS`, default 14) and the module-trial warning mails: confirm the number and the wording before any company is given a module trial.
- Demo per module (fictional TMS feed, people per module): review each demo before showing it to a prospect; the scenario player still offers all scenarios whatever modules the demo has.
- Which regimes need a guarantee in each country (MARSA asks for one for temporary admission, bonded entry and transit until a profile says otherwise), and the re-export reminder days.
- The airport table in `packages/kernel/src/shipped-from.ts` covers the GCC and common origins only: add the airports your customers ship from; an airport not in it is "not applicable", never guessed.
- Headless Chromium must be installed on the API server (as for the quotation) for the filing pack and audit pack PDFs.
