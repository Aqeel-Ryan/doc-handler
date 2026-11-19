---
type: guide
status: current
summary: "Run MARSA on Google Cloud: four images from one Dockerfile, Cloud Build, Cloud Run services with a ClamAV sidecar, Cloud SQL, a versioned GCS bucket. Written from the deploy files; not yet re-run from this note."
known-issues:
  - "Written from deploy/ and the storage code, not from a fresh deploy: check each command against your project before relying on it"
  - "deploy/gen-service-yaml.sh makes the api and worker services only; the web service `marsa-web` has no generator (the script only assumes its address, `https://marsa-web-<project-number>.<region>.run.app`), and the web image needs API_URL set to the API's address"
  - "The Redis address is hard-coded in deploy/gen-service-yaml.sh (REDIS_URL, a private 10.x address): change it for your own instance"
  - "Cloud SQL users, secrets, the bucket and the service account are made by hand with gcloud; nothing here creates them"
aliases: ["Deploy to GCP", "Cloud Run deploy"]
tags: [marsa/ops, marsa/setup]
---
# Deploying MARSA on Google Cloud

Added in commit `51a6cb6` ("gcp deployment code"). Everything here lives in `deploy/` and `packages/platform/src/storage/gcs.ts`. For the list of things to change before real customers use MARSA, see [[docs/reference/PRE-DEPLOY-CHECKLIST]]. For running on your own machine instead, see [[docs/guides/running-locally]].

## What runs where

| Piece | On Google Cloud | Image target |
|---|---|---|
| API (`apps/api`) | Cloud Run service `marsa-api`, 1 to 3 instances, CPU throttled | `api` |
| Worker (`apps/worker`) | Cloud Run service `marsa-worker`, exactly 1 instance, CPU **not** throttled (it runs timers and mail reading) | `worker` |
| Web (`apps/web`) | Cloud Run service `marsa-web` | `web` |
| Migrations | A Cloud Run **job**, run once per deploy, with `DATABASE_OWNER_URL` | `migrate` |
| Postgres | Cloud SQL instance `marsa-db`, attached to the services | none |
| Redis | A private instance reached over the VPC (`private-ranges-only` egress) | none |
| Documents | A **versioned** Cloud Storage bucket `<project>-documents`, through the storage API as the Cloud Run service account | none |
| Malware scan | A ClamAV container beside the API and worker in the same Cloud Run service (a sidecar), port 3310 | `clamav/clamav:1.4`, pulled through a Docker Hub remote repository named `dockerhub` in your Artifact Registry |

The region used throughout is `me-central1` (Doha), the Artifact Registry repository is `<region>-docker.pkg.dev/<project>/marsa`.

## The image: `deploy/Dockerfile`

One Dockerfile, four targets: `api`, `worker`, `web`, `migrate`. Build from the repo root:

```bash
docker build -f deploy/Dockerfile --target api -t marsa-api .
```

- The API, worker and migrations run TypeScript through `tsx`, the way the repo runs them, so dev dependencies stay in the image.
- Secrets are never baked in: `.dockerignore` leaves out `.env`, `.env.*` (except `.env.example`) and `.local-credentials`. It also leaves out `docs/`, the test corpora and scans. `.gcloudignore` does the same for `gcloud builds submit`.
- Cloud Run needs every service to answer on `$PORT`. The API listens on `0.0.0.0` (`HOST`). The worker has no HTTP server, so `deploy/worker-entry.mjs` answers `200 marsa-worker ok` on `$PORT` and then starts the real worker.
- The web image runs `next build` at image-build time and `next start` on `$PORT`. `API_URL` is read when a request arrives, so one web image works for any API address.

## Build and push: `deploy/cloudbuild.yaml`

```bash
gcloud builds submit --config deploy/cloudbuild.yaml \
  --substitutions=_REPO=me-central1-docker.pkg.dev/<project>/marsa .
```

It builds the four targets on an `E2_HIGHCPU_8` machine (the API first, so the others reuse the install layer) and pushes `api`, `worker`, `migrate` and `web` as `:latest`.

## Create the services: `deploy/gen-service-yaml.sh`

```bash
deploy/gen-service-yaml.sh api    <project> <project-number> [region] | gcloud run services replace - --region=<region>
deploy/gen-service-yaml.sh worker <project> <project-number> [region] | gcloud run services replace - --region=<region>
```

The script writes the Cloud Run YAML (app container plus ClamAV sidecar; the app starts only after ClamAV is up). It sets:

| Setting | Value |
|---|---|
| Secrets (Secret Manager, `latest`) | `DATABASE_URL`, `MAIL_TOKEN_KEY` |
| Plain values | `REDIS_URL`, `STORAGE_BACKEND=gcs`, `GCS_BUCKET=<project>-documents`, `LLM_MODE=live`, `OCR_ENGINE=none`, `MALWARE_SCANNER=clamav`, `CLAMAV_HOST=localhost`, `WEB_ORIGIN`, `TRUSTED_ORIGINS`, `WA_WEB_URL` |
| Service account | `marsa-run@<project>.iam.gserviceaccount.com` |
| Cloud SQL | `<project>:<region>:marsa-db` |

Things the script does **not** set, which you add as secrets or values yourself when you use them: `ANTHROPIC_API_KEY` (needed with `LLM_MODE=live`), the Google and Microsoft mailbox keys ([[docs/guides/GOOGLE-SETUP]], [[docs/guides/MICROSOFT-SETUP]]) and the WhatsApp keys `WA_PHONE_NUMBER_ID`, `WA_TOKEN`, `WA_VERIFY_TOKEN`, `WA_APP_SECRET` ([[docs/reference/WHATSAPP-CHAT]]).

`OCR_ENGINE=none` turns the OCR sidecars off: scanned documents are not read on this deployment, only PDFs with a text layer. `MALWARE_SCANNER=clamav` is required: the `noop` scanner is refused when `NODE_ENV=production`.

## Storage: Google Cloud Storage, no stored keys

`STORAGE_BACKEND=gcs` makes `objectStoreFromEnv()` return `GcsObjectStore`, used by the API, the worker and `pnpm companies:purge`. Anything else is the S3 store (MinIO locally, `S3_*` keys in `.env.example`).

- It signs in as the Cloud Run service account. **No keys are stored**: the organisation blocks HMAC keys, which Google's S3-compatible interface would need.
- The bucket must exist **with object versioning on** before the first start; `ensureReady()` stops the process with a clear message if it does not.
- The version id MARSA records for a document is the object's **generation number**, the role S3's `VersionId` plays.
- Deleting by name on a versioned bucket only hides the live copy, so the company purge deletes **every generation** of the object ([[docs/reference/COMPANY-LIFECYCLE]]).

## Order of a deploy

1. Create, once: the Artifact Registry repository, the Cloud SQL instance `marsa-db` with the app and owner database users, the versioned bucket, the Redis instance, the service account with access to the bucket, Cloud SQL and the secrets, and the secrets themselves.
2. Build and push the images.
3. Run the `migrate` image as a Cloud Run job with `DATABASE_OWNER_URL` (it runs `pnpm db:migrate`). Applied migrations are never edited ([[docs/reference/MIGRATIONS-RULE]]); the runner checks each checksum.
4. Create or replace `marsa-api`, `marsa-worker` and `marsa-web`.
5. Set `WEB_ORIGIN` and `TRUSTED_ORIGINS` to the web service's address (the script derives it from the project number). For WhatsApp, give Meta `<api address>/webhooks/whatsapp`.
