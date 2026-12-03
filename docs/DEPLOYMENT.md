---
type: plan
status: current
summary: "Plan to deploy the Sales module of MARSA to GCP me-central1: what is decided, what was verified, the phases, and what each person does. Written 1 Dec 2026 against main e537aa7; progress in section 8."
known-issues:
  - "Section 3 (Findings) is the state on 1 Dec 2026 and is partly out of date: since then the deploy files (Phase 1), Sales-only sign-up, the Sales end state, billing enforcement, the three operator additions (Phase 3) and the error contract and OpenAPI file (Phase 4) were built. Section 8 says what is done and what was verified."
  - "Phases 1 to 4 are merged to main and deployed to staging (project marsa-dev-515123). Staging answers at https://app.marsafreight.com (custom domain, see docs/guides/CUSTOM-DOMAIN.md); revisions on 2 Dec 2026: marsa-api 00006, marsa-web 00005, marsa-worker 00003."
  - "Vertex AI Claude in me-central1 (Doha) is unverified and probably unavailable."
  - "TRUST_PROXY is 3 on staging since the custom domain went on (Cloudflare Worker in front of Cloud Run). It is a reasoned hop count, not measured: sign in from two networks and read the session's ip."
aliases: ["Deployment plan", "Sales deployment"]
tags: [marsa/ops, marsa/deployment]
---
# Deploying the Sales module to GCP

Custom domain (marsafreight.com, Cloudflare, load balancer later): [[docs/guides/CUSTOM-DOMAIN]].

Goal: a Sales user at a beta company signs in and uses all of Sales, on GCP, region `me-central1` only. Other modules (`ops_docs`, `customs`, `transport`, `accounts`) ship later, as customers ask. The owner pays only for what is shipped, access is gated per module by licence, and the API has a clean, stable error contract.

Related: [[docs/END-CHECKLIST]] (section H, cloud deployment), [[docs/plans/PILOT-READINESS]], [[docs/reference/PRE-DEPLOY-CHECKLIST]], [[docs/records/DATA-RESIDENCY]], [[docs/records/LOAD-TEST]], [[docs/guides/MICROSOFT-SETUP]], [[docs/reference/COMPANY-LIFECYCLE]], [[docs/reference/DEPARTMENTS-AND-SALES]].

## 1. Decisions already made

- **One codebase, one stack, shared by all clients.** A modular monolith: web (Next.js), API (NestJS, 407 routes), worker (timers and BullMQ), Postgres 16 with row-level security, Redis, object storage, ClamAV. Modules are switched per company by licence, not deployed separately.
- **Region:** `me-central1` only.
- **Companies are created by the owner** (a beta list), not self-registered. Registration stays closed or Sales-only.
- **Mail:** Outlook (Microsoft Graph) is tested and works. Each user connects their own mailbox.
- **Runtime:** keep Node 22 with `tsx` for launch. Node cannot run the decorators and constructor parameter properties used in the code, so a build step or a transform is unavoidable. A bundled build (esbuild) boots faster (about 1.4 s against 3.4 s) and uses less memory, but needs externals and asset copies. It is optional later, with no source change.
- **Scanner:** keep the two ClamAV sidecars (API and worker) for launch. Both scan attachments. No managed GCP malware scanner was found; Google's reference design runs ClamAV on Cloud Run ([guide](https://docs.cloud.google.com/architecture/automate-malware-scanning-for-documents-uploaded-to-cloud-storage/deployment)). Cloud Run cannot host a shared `clamd` (HTTP and gRPC only).
- **Local compose is dev only.** `docker-compose.yml` is never deployed. Production images come from `deploy/Dockerfile`.

## 2. Access model (what exists)

Three levels, all built:

1. **Platform operator** (the owner): separate sign-in at `/operator`, own cookie `__Host-marsa_operator`, own `platform_audit`. Created only with `pnpm operator:create`. Pages: Companies, company detail, plans, LLM cost. Route `POST /operator/companies/:id/modules/:module` sets a module to activate, trial or off.
2. **Company admin = Owner** (has `team.manage`; Manager does not). Manages people, roles, mailboxes.
3. **Team members** in a department (a department covers one or more functions). Older roles remain (sales_manager, sales_coordinator, finance, viewer). A job in another department returns 404.

Licensing: `MODULES = ['sales','ops_docs','customs','transport','accounts']`; statuses trial, active, grace, off. `ModuleGuard` (`apps/api/src/common/module.guard.ts`) returns 403 for an unlicensed module; `@InModule`, `@Core()`, `@InAnyModule`. Core is always on: Inbox and mail, document reading and review, Tasks, Jobs, customers and partners, people and roles, audit, assistant, WhatsApp and Telegram, sanctions, Insights. A licence gates screens, actions and scheduled work, never job data. Suspending or closing a company revokes its sessions.

Metering (`packages/module-workflow/src/phase9/billing.ts`) holds new requests on a cancelled plan and does not read them. Nothing reads `past_due`.

## 3. Findings that shape the work

**Deploy files (`deploy/`)**
- `gen-service-yaml.sh` makes Cloud Run YAML for `api` and `worker` only. No web or migrate definition.
- It hard-codes `REDIS_URL redis://10.137.65.43:6379` and `LLM_MODE live`, and passes only `DATABASE_URL` and `MAIL_TOKEN_KEY` as secrets.
- The production start guard (`assertSafeAuthConfig`, `packages/access/src/auth.ts`) also needs `SYSTEM_MAIL_URL`, `PUBLIC_BASE_URL` (https), `MFA_KEY`, and `MALWARE_SCANNER` not `noop`, with no `COOKIE_INSECURE_DEV` or `API_TOKENS`. The generated YAML lacks `SYSTEM_MAIL_URL`, `PUBLIC_BASE_URL` and `MFA_KEY`, so the API would refuse to start.
- `packages/db/bootstrap/roles.sql` has default passwords for `marsa_owner` and `marsa_app`. Replace them for Cloud SQL.
- `deploy/Dockerfile` runs `COPY . .` before `pnpm install`, so any change reinstalls everything, and `cloudbuild.yaml` rebuilds all four images every time.

**Behaviour**
- **D-08:** real customer mail and documents must not go to an LLM until the owner decides in writing ([[docs/reference/DECISIONS]]). The model must be off for real data.
- **Client address:** the API sets `trust proxy` to `'loopback'` only (`apps/api/src/app.module.ts:106`). Behind Cloud Run every user may look like one address, and sign-in is limited to 20 per 10 minutes per address. Untested; fix the proxy trust.
- **Connections:** `PG_POOL_MAX` defaults to 10, the API scales to 3 plus a worker, so up to about 40 connections. Check the Cloud SQL limit.
- **Guards:** each request makes about 10 to 14 database round trips in guards, and writes session last-seen. Combine or cache later.
- **Mail poll:** worker default is `MAIL_SYNC_SECONDS=120` (`apps/worker/src/main.ts:69`). Use 30 to 60 s at launch. Graph calls now have timeouts and retries on 429/502/503/504 (commit `2916d3a`).
- **Live Inbox cache (D-68):** the API holds a mailbox list for 20 s and an opened mail for 60 s in process memory only. With several instances a second request can miss; that costs speed, not correctness. `INBOX_LIVE_CACHE_SECONDS=0` turns it off. The owner should confirm D-68.
- **Load:** argon2 sign-in takes about 9 ms. A laptop test did 6,000 mails in 8.8 s (p95 39 ms). There is no load test on a real deployment.
- **End state:** `won` exists only as a type and read checks; nothing was found that sets it. Re-check before promising a Sales end state.
- **Registration:** `registerCompany` takes optional `modules`, and omitted means all on (`auth.ts:238`).
- **Error contract:** `CodedErrorFilter` adds `code` only when the message matches a template. An observed 401 had `"code":"Please sign in."`, an English sentence and not a stable id. `apps/api/src/openapi.ts` is stale (about 26 paths against 407 routes). There are 171 inline `.query(` calls in 27 API files with no repository layer; leave them alone.
- **Logging:** `consoleObservability` writes JSON with no `severity` field, so Cloud Logging cannot rank entries.
- **Operator console:** no live-activity view, no GCP cost code.
- **Web:** 277 `.tsx` files; one `globals.css` with logical properties only, so layout changes mirror in Arabic. 940 inline `style` blocks bypass the stylesheet. New text needs an English string plus an Arabic entry in `apps/web/lib/ar-strings.ts` (a lint rule and a parity test fail otherwise). A web-only change redeploys only the web service; sessions live in the database and survive it.

## 4. Services

| Need | GCP service | Note |
|---|---|---|
| Web, API, worker | Cloud Run | API with ClamAV sidecar, min 1 instance. Worker min 1, CPU always on. |
| Postgres 16 | Cloud SQL | Private IP or the socket; backups and a restore drill. |
| Redis | Memorystore | Check later whether Sales needs it at all. |
| Files | Cloud Storage | The GCS backend already exists. |
| Secrets | Secret Manager | Keys, passwords, Entra client secret. |
| Images | Artifact Registry | `me-central1-docker.pkg.dev/PROJECT/marsa`. |
| Builds | Cloud Build | Build only the images that changed. |
| Logs, alerts | Cloud Logging and Monitoring | Add `severity`; uptime check on `/health`. |
| System email | an SMTP provider (to choose) | Needed for `SYSTEM_MAIL_URL`. |
| GCP cost view | Cloud Billing export to BigQuery | [setup](https://docs.cloud.google.com/billing/docs/how-to/export-data-bigquery-setup), [table structure](https://docs.cloud.google.com/billing/docs/how-to/export-data-bigquery-tables/standard-usage). One shared stack, so cost per client is an allocation, not a measurement. |

## 5. Phases

**Phase 0: decisions (owner).** See section 6.

**Phase 1: make the repo deployable (code, no GCP needed). Done on branch `deploy/phase1`, see the notes under the list.**
1. Fix `gen-service-yaml.sh`: add `SYSTEM_MAIL_URL`, `PUBLIC_BASE_URL`, `MFA_KEY` from Secret Manager; remove the Redis IP; default the model off (D-08); add web and migrate definitions.
2. Fix client-address trust so the sign-in limit counts real users.
3. Add `severity` to the log lines.
4. Script to set the two database role passwords on Cloud SQL.
5. Lean images, keeping `tsx`: copy dependency files before source in the Dockerfile, tighten `.dockerignore`, `pnpm deploy --prod` per service, Next standalone output, and build only changed images.
6. Size `PG_POOL_MAX` against the Cloud SQL limit.
Before starting, re-check registration defaults, the module guard and the end-state gap on current code.

What Phase 1 did, and where it differs from the list:
1. `deploy/gen-service-yaml.sh` now makes `api`, `worker`, `web` and `migrate` (a Cloud Run job). Secrets: `DATABASE_URL`, `MAIL_TOKEN_KEY`, `MFA_KEY`, `SYSTEM_MAIL_URL`, `REDIS_URL` (the hard-coded Redis address is gone); `PUBLIC_BASE_URL` must be https. `LLM_MODE=replay` (model off, D-08). Worker poll 60 s.
2. `TRUST_PROXY` (`apps/api/src/trust-proxy.ts`): default `loopback` as before; the generated api YAML sets `2`.
3. Log lines carry `severity` (`packages/platform/src/observability.ts`).
4. `deploy/db-roles.sh` creates both roles with random passwords and writes `DATABASE_URL` and `DATABASE_OWNER_URL` to Secret Manager. `roles.sql` stays for local Docker only.
5. Dockerfile installs from the lockfile first (`pnpm fetch`, cached), the web image uses Next standalone, `.dockerignore` drops `e2e` and the working notes, and `deploy/changed-targets.sh` feeds `_TARGETS` to `deploy/cloudbuild.yaml` so only changed images build. **Not done: `pnpm deploy --prod` per service.** The code reads `fixtures/`, `test-corpus-*` and repo-relative paths at runtime (demo scenarios, cassettes, `worker-entry.mjs`), so a pruned install would break it. Revisit with the optional esbuild bundle.
6. Pools: api 8 per instance (max 3 instances) and worker 5, so up to 29 connections plus 1 for a migration run. Check that against the Cloud SQL tier's `max_connections` before choosing the tier.

**Phase 2: staging (owner, with scripts from Phase 1).** Staging GCP project; Cloud SQL; buckets; Memorystore; Secret Manager; service account; Artifact Registry; build and push; migrate job; `pnpm unlocode:import`; `pnpm operator:create`; deploy; smoke test with fake data only.

**Phase 3: Sales-only product (code).** Sales-only default plan and registration; set a Sales end state (won or done); enforce `past_due`, cancelled and suspension with a coded error; test a Sales-only user end to end; operator additions: live activity, GCP cost panel from BigQuery, an action to create a company with chosen modules and its admin.

**Phase 4: API contract (code).** Stable error identifiers (not sentences) and a generated OpenAPI file covering the real routes.

**Phase 5: before real customers.** Decide D-08; Outlook app in Entra (https redirect address, client secret in Secret Manager, publisher verification, each customer admin grants consent); SMTP and domain with TLS; Cloud SQL backups and a restore drill for the database and the bucket; alerting; plan prices; two-step sign-in; a penetration test; a load test on the real deployment.

**Later:** scanner approach, drop Redis if unused, split out Documents, optional esbuild bundling, Microsoft change notifications instead of polling.

## 6. What the owner must do

Needed before Phase 1:
1. Say which branch gets the deployment work. Recommended: merge the Inbox commits (`aqeel/inbox-outlook-phase1`) first, then branch from main.
2. Confirm the model is off by default in the Cloud Run config until D-08 is decided. Document reading and the assistant will not work for beta users until then.
3. Paste the `MAIL_SYNC_SECONDS` line if one is set. Never read `.env`; the owner pastes config lines.

Worth starting now because they are slow:
- A GCP project with billing; check that an organisation policy allows `me-central1` and that quota exists there.
- A domain name (for `PUBLIC_BASE_URL`, TLS and the Outlook redirect address).
- The Entra app registration and publisher verification.
- An SMTP provider account.
- `gcloud` installed and signed in.

Unverified, check early: that every service in section 4 is available in `me-central1`; Vertex AI Claude in Doha.

## 7. Defaults I will use unless told otherwise

- Redis becomes a setting; keep Memorystore for launch.
- `INBOX_LIVE_CACHE_SECONDS` stays at its default of 20, no session affinity.
- Worker mail poll 60 s in the deploy config.

## 8. Progress (2 Dec 2026)

**Phase 1: done and deployed.** Notes under Phase 1 above.

**Phase 2: staging deployed** to GCP project `marsa-dev-515123` (name `marsa-dev`), `me-central1`: Cloud SQL `marsa-db` (Postgres 16, db-g1-small, daily backup and point-in-time recovery, public IP with no authorised networks, reached by the Cloud SQL connector), Memorystore `marsa-redis` (basic 1 GB, `maxmemory-policy=noeviction`), bucket `marsa-dev-515123-documents`, Artifact Registry `marsa` and a Docker Hub proxy `dockerhub` (for ClamAV), service account `marsa-run`, six secrets (`SYSTEM_MAIL_URL` is a placeholder until an SMTP provider exists), migration job run, UN/LOCODE imported, operator created, services `marsa-api`, `marsa-web`, `marsa-worker` running. Things that were not in the plan and bit on the first deploy:
- **Services are private by default on Cloud Run.** `gcloud run services replace` does not set who may call. Web and API both need `roles/run.invoker` for `allUsers` (the web calls the API without a Google token; the app does its own sign-in). The worker stays private. If an organisation policy forbids `allUsers`, use `gcloud run services update --no-invoker-iam`.
- **The API checks its bucket at start** (`storage.buckets.get`). `roles/storage.objectAdmin` does not include it; the service account also needs `roles/storage.legacyBucketReader` on the bucket, or the API exits before it listens and Cloud Run reports only "failed to start and listen on the port".
- `deploy/db-roles.sh` ran as written against Cloud SQL through the Cloud SQL Auth Proxy.
- Reading logs: the app container is `labels.container_name="app"`; ClamAV logs are loud and hide it.
- Cost while it runs: the database, Redis, and two always-on services (API and worker, each with a 3 GiB ClamAV sidecar).

**Phase 3: built, merged to main and deployed to staging.**
- **Sales-only sign-up.** `REGISTER_MODULES` (default `sales`; `all`; `none` closes sign-up). The API refuses anything else with `module_not_open` or `signup_closed`; the form offers only what is open. `registerCompany` itself still defaults to every module (many tests rely on that); the limit is on the public route.
- **Sales end state.** `won` and `lost` now exist: `POST /jobs/:id/won` (needs the booking confirmed, and only for a company without Operations; one with Operations hands on and gets `hand_to_operations`) and `POST /jobs/:id/lost` (any open Sales job). Buttons on the job page.
- **Billing and company state** (`apps/api/src/common/plan-gate.ts`): changes are refused on a cancelled plan (402 `plan_cancelled`), on `past_due` after `PAST_DUE_GRACE_DAYS` (default 7; 402 `plan_past_due`), and for a suspended or closed company (403). Reading always works. Sign-in for a suspended or closed company is refused with `company_suspended` or `company_closed`. **Decision for the owner:** the 7-day grace and "reads stay open" are my defaults, not yours.
- **Operator console:** *New company* (chosen modules, internal plan by default, first Owner gets a one-time invite link, no password passes through the operator); *Live activity* (signed in now, jobs and requests in 24 h, mailboxes with trouble; counts only, refreshes every 15 s); *Cloud cost* (BigQuery billing export through the service account's own token, per service, and a per-company **allocation** by share of requests, labelled as an allocation). Cloud cost shows "not set up" until the billing export is switched on and `GCP_BILLING_TABLE` is set; the service account then needs BigQuery Job User on the project and Data Viewer on the dataset.
- A Sales-only company: the module and plan tests cover the sign-up, the Sales routes, the closed gate on other modules and the end state over HTTP. It has not been clicked through in a browser.

**Phase 4: built, merged to main and deployed to staging.** Every API error now has a stable `error_code` beside the unchanged `message`, `reason`, `code` and `params` ([[docs/reference/API-ERRORS]]). `GET /openapi.json` is generated from the real routes (all of them, with module, needs, path parameters and the error shape); request bodies are described only for the routes that had them written out, because the other handlers check their bodies inside the code.

**Phase 5: started 1 Dec 2026.**
- **Backup restore drill: done and passed (staging, 1 Dec 2026).** An on-demand backup of `marsa-db` was restored into a new throwaway instance with `gcloud sql backups restore`. The copy matched staging on every count checked (116,064 ports, 1 operator, 144 migrations, same last migration) and the `marsa_app` login worked on it. The throwaway instance was deleted. Backups: daily at 02:00 UTC, 7 kept, point-in-time recovery on, 7 days of logs. **Not tested:** a point-in-time restore to a chosen minute, and a restore of a database with real company data in it. Staging has no company yet.
- **Document bucket restore drill: done and passed.** A file was uploaded, deleted and restored from the bucket's 7-day soft-delete window with its content intact. The window is 7 days, not longer; there is no object versioning and no copy in another region.
- **Deletion protection is on for `marsa-db`.** To delete it on purpose: `gcloud sql instances patch marsa-db --no-deletion-protection`.
- **Gap found: the owner (operator) sign-in has no two-step sign-in.** Company users can turn it on; the operator account, which can create, suspend and see every company, is password only. Not built yet.
- **Custom domain: `app.marsafreight.com` is live on staging.** Cloud Run domain mapping does not exist in me-central1 or me-central2, so Cloudflare (free plan) sits in front through a Worker, and the services were redeployed with `PUBLIC_BASE_URL=https://app.marsafreight.com` and `TRUST_PROXY=3`. Steps, reasons and the later move to a Google load balancer: [[docs/guides/CUSTOM-DOMAIN]].
- **Landing page** for `marsafreight.com` is a separate repo (`marsa-landing`, static HTML and CSS) deployed from GitHub by Cloudflare. Notes in [[docs/guides/CUSTOM-DOMAIN]].
- **Still open:** D-08; Entra app and publisher verification; SMTP and a domain; alerting (no uptime check or log alert exists yet, and it needs an email or pager to notify); plan prices; a penetration test; a load test on the real deployment; Cloud SQL private IP.
