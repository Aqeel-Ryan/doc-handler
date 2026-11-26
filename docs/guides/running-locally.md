---
type: guide
status: current
summary: "Install (including a new Mac), run, sign in, first walkthrough, tests, reset and troubleshooting on your own machine."
known-issues:
  - "\"LLM_MODE=record pnpm corpus:argus\" conflicts with D-33 (only synthetic documents may reach a model)"
aliases: ["Running locally", "Mac setup"]
tags: [marsa/setup]
---
# MARSA: how to run and use it locally

MARSA reads every document on a sea-freight shipment, compares them against each other, and turns each disagreement into a problem with an owner, a deadline and a drafted message. It never sends or files anything by itself.

This guide covers setup, passwords, running the app on your own machine, and a first walkthrough. For the architecture see [[README]]. On a Mac with nothing installed, start with [[#New Mac: install the tools first]].

## 1. What you need

| Tool | Version | Check |
|---|---|---|
| Node.js | 22 or newer | `node -v` |
| pnpm | 9.15.0 (pinned in `package.json`) | `pnpm -v` (run `corepack enable` if missing) |
| Docker with Compose | any recent | `docker compose version` |

Free ports: `5432` (Postgres), `6379` (Redis), `4566` (MinIO file storage), `8701` and `8702` (OCR), `4000` (API), `3000` (web).

### New Mac: install the tools first

Allow about 20 minutes, most of it downloads. Open **Terminal** (Applications → Utilities) and run each block in turn.

```sh
xcode-select --install   # Apple's command-line tools (git, python3); click Install in the window that opens
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"   # Homebrew, https://brew.sh
```

Homebrew ends by printing two "Next steps" commands that put `brew` on your PATH. Run them. Then:

```sh
brew install node@22
echo 'export PATH="$(brew --prefix node@22)/bin:$PATH"' >> ~/.zprofile
source ~/.zprofile
brew install --cask docker
corepack enable          # fetches the pinned pnpm (9.15.0)
node -v                  # v22.x
pnpm -v                  # 9.15.0 (the first run may ask to download it: answer Y)
```

Open **Docker** from Applications once and accept its terms. Wait until the whale icon in the menu bar stops animating. Docker must be running whenever you use MARSA. If you have a Postgres installed with Homebrew, stop it so port 5432 is free: `brew services stop postgresql`.

## 2. First-time setup

```bash
git clone <repository address> marsa
cd marsa
cp .env.example .env
pnpm install
```

### Several worktrees at once

Each extra checkout (git worktree) can have its own Docker stack, so branches never share a database:

```bash
pnpm worktree:init 1          # slot 1-9; writes .env.local (gitignored)
pnpm setup:dev && pnpm test:db:create
```

Slot N moves every port by N×100 (Postgres 5532 for slot 1) and the web and API by N×10 (web 3010, API 4010). The compose project is `marsa-wt<N>`, with its own `marsa` and `marsa_test` databases. Use a different slot per worktree. The main checkout has no `.env.local` and keeps the default ports. For Google sign-in on a moved web port, add the `GOOGLE_REDIRECT_URI` from `.env.local` to the OAuth client (docs/guides/GOOGLE-SETUP.md).

### Data files (not in git)

Sample documents and reference data are kept out of the repository. Git never ships them: a fresh clone does not have them, and you send them to each other outside git (shared drive, zip, etc.). Get them from a teammate and put them at these paths (all gitignored):

> [!warning] Pulling the commit that stopped tracking them deletes your copies
> The tariff database and the tariff PDFs used to be in git. The first `git pull` that includes the change removes them from your working copy. Before that pull, copy the `customs lookup/` folder somewhere safe. After it, put `marsa_customs_lookup.sqlite` in `packages/module-requirements/data/` and the two PDFs in `tools/customs-lookup/source/`. Pulls after that leave them alone.

| Path | What it is | Needed for |
|---|---|---|
| `fixtures/corpora/argus/`, `fixtures/corpora/synthetic/`, `fixtures/corpora/qa/` | Test corpora (sample shipments) | `pnpm corpus:argus`, golden and classification tests |
| `fixtures/pdf/05_packing_list.pdf` | The packing list the DB tests upload (a copy of `fixtures/corpora/argus/documents/05_packing_list.pdf`) | `pnpm test:db` |
| `packages/module-requirements/data/marsa_customs_lookup.sqlite` | GCC tariff lookup | The tariff panel and its tests. Or rebuild it: `python3 tools/customs-lookup/build/build_db.py packages/module-requirements/data/marsa_customs_lookup.sqlite` |
| `tools/customs-lookup/source/*.pdf` | The GCC tariff and customs guide the lookup was built from | Reference only |
| `fixtures/scans/*.jpeg` | Scanned bills of lading | `pnpm ocr:bakeoff` |

**Fetching them (from 19 Nov 2026).** They live in a private Google Cloud Storage bucket in `me-central1`. With access to it:

```bash
gcloud auth application-default login          # once; opens a browser
export MARSA_DATA_BUCKET=<bucket name>          # or put it in .env
pnpm data:fetch                                 # downloads what is missing, checks every SHA-256 against tools/data/manifest.json
```

A fresh clone then passes its tests. Whoever holds files the bucket does not yet have runs `pnpm data:manifest` (lists them with their hashes; commit `tools/data/manifest.json`) and `pnpm data:push` (uploads them; refuses a bucket outside me-central1). One-time bucket setup, for the owner:

```bash
gcloud storage buckets create gs://<bucket name> --location=me-central1 --uniform-bucket-level-access --public-access-prevention
gcloud storage buckets add-iam-policy-binding gs://<bucket name> --member=user:<developer email> --role=roles/storage.objectViewer
```

These can include real customer documents (the Argus corpus), so grant `objectViewer` per person, never public, and never to a build that publishes artefacts.

Run `cp .env.example .env` once. The defaults work on a laptop, including the S3 credentials (`marsa-dev` / `marsa-dev-secret`). If you have an older `.env` that says `S3_ACCESS_KEY=test`, change both S3 keys to match `.env.example`, or the API and worker crash at startup with `InvalidAccessKeyId`.

Optional: for MARSA to read documents automatically, set these in `.env`. This calls Anthropic and is paid, so use synthetic data only:

```bash
LLM_MODE=live
ANTHROPIC_API_KEY=<your key>
```

Without them, every uploaded document lands in "Needs a person to check" and you type the values in by hand. Everything else works.

## 3. Run the app

### Everything in the background (like `docker compose up`)

```bash
pnpm stack:up
```

This starts Postgres, Redis, MinIO and both OCR sidecars in Docker (the first run builds the OCR images and takes several minutes). It then migrates the database, seeds it, and starts the API, worker and web app under pm2.

| Command | What it does |
|---|---|
| `pnpm stack:up` | Start everything, then print the status |
| `pnpm stack:status` | Show containers (`docker compose ps`) and app processes (`pm2 status`) |
| `pnpm stack:logs` | Tail the logs of the API, worker and web app |
| `pnpm stack:down` | Stop the app processes and the containers (data is kept in Docker volumes) |

To restart one process: `pnpm exec pm2 restart marsa-api` (or `marsa-worker`, `marsa-web`). To read one log: `pnpm exec pm2 logs marsa-web`.

### Everything in one terminal

```bash
pnpm dev
```

The same setup, but the API, worker and web app run in the foreground with prefixed logs. Ctrl+C stops all three. The containers keep running; stop them with `docker compose --profile ocr down`.

### Step by step

```bash
pnpm dev:infra                    # Docker containers, including OCR
pnpm db:migrate && pnpm db:seed   # tables, reference data, dev company, dev accounts
pnpm dev:api                      # http://127.0.0.1:4000
pnpm dev:worker                   # reads documents in the background
pnpm dev:web                      # http://127.0.0.1:3000
```

Every step is safe to run again.

### What "up" looks like

| Service | Address |
|---|---|
| Web app | http://127.0.0.1:3000 |
| API | http://127.0.0.1:4000 |
| Postgres | `localhost:5432` |
| Redis | `localhost:6379` |
| MinIO (S3) | `localhost:4566` |
| OCR: Tesseract / PaddleOCR | `localhost:8701` / `localhost:8702` (`/health` returns `{"ok": true}`) |

All three of `marsa-api`, `marsa-worker` and `marsa-web` should show `online` in `pnpm stack:status`, with their uptime growing and no restarts. The dev servers listen on 127.0.0.1 only. Set `HOST=0.0.0.0` to open them to your network.

## 4. Passwords and signing in

### The seeded dev accounts

`pnpm db:seed` creates three accounts with **random passwords** and writes them to `.local-credentials` in the repository root. The file is git-ignored and readable only by you (mode 600). Never commit it.

```bash
cat .local-credentials
```

Each line is `key= email password`:

| Account | Email | Role |
|---|---|---|
| owner | `owner@marsa.local` | Owner: everything, including the Team page |
| sales.a | `sales.a@marsa.local` | Sales manager |
| sales.b | `sales.b@marsa.local` | Sales manager |

Sign in at http://127.0.0.1:3000/sign-in. Start with the Owner account. Sales managers see only the shipments they are assigned to.

Running `pnpm db:seed` again keeps the passwords already in `.local-credentials`. It creates missing accounts and only generates a new password for an account that exists in the database but not in the file.

### Set your own password

There are three ways to set a password you choose. A password must be **at least 10 characters** (at most 200).

1. **Change it while signed in.** Open the user menu, then **Account**, and use the change-password form. Other sessions can be ended with "sign out everywhere".
2. **Forgot password (development only).** On the sign-in page choose **I forgot my password**, enter the account's email and a new password. This does not check who you are. It works only while `ALLOW_DEV_PASSWORD_RESET=1` in `.env` (the default in `.env.example`) and `NODE_ENV` is not `production`. Every use is written to the audit log. Turn the flag off before real customers use MARSA.
3. **Invite a new person (Owner only).** Open **Team**, then **Invite**, pick a role, and copy the one-time link. Invites are not emailed. The link can be used once and expires after 7 days. The invited person opens it, enters a name and chooses their password.

### Sign-in rules worth knowing

- 5 wrong passwords lock an account for 15 minutes.
- Sessions end after 12 hours idle or 7 days in total.
- The same message is shown for a wrong password and an unknown email, on purpose.

## 5. Using MARSA: a first walkthrough

The first time you sign in, MARSA offers a two-minute guided tour. You can reopen it any time from **Help**.

1. **Add the shipment.** Give it your reference.
2. **Add the documents.** PDFs and phone photos both work, and you can add more later. Text PDFs are read directly. Scans and photos go through OCR (see below).
3. **MARSA checks them.** It extracts the fields from each document and compares quantities, weights, names and numbers across the set. Documents it cannot read confidently go to **Review**, where you type or confirm the values.
4. **Read and send.** When documents disagree, MARSA drafts a message for your OK. Nothing goes out until you press Send.

Main pages:

| Page | Use |
|---|---|
| Today | What needs you now, and what is waiting on others |
| Review | Documents a person has to check |
| All shipments | Search and filter every shipment; Owners can assign people |
| Shipment file | One shipment: documents, problems, messages, people, tariff panel |
| Team (Owner) | Invites, roles, deactivate people, service logins |
| Audit log | Who did what |
| Account | Change password, sign out everywhere |

Words used in the app: **Needs you** (a problem due soon, or a document to check), **Waiting on others** (you approved or sent something and it is not fixed yet), **Documents don't agree** (two documents show different values for the same thing), **Message ready for your OK** (a draft; nothing sends itself).

There is no Sandbox: a message goes to the recipients written on it (decision D-65). For local work use the mail test server ([[tools/dev/mailtest/GUIDE|guide]]), where every address is local. Google mailboxes stay "Not set up yet" until you follow [[docs/guides/GOOGLE-SETUP]].

### OCR

`pnpm stack:up` and `pnpm dev` start the OCR sidecars, but the app only calls them when `.env` has:

```bash
OCR_ENGINE=paddle-server
OCR_MODE=live        # default is cassette, which replays recorded fixtures
```

Restart the API and worker after changing it (`pnpm exec pm2 restart ecosystem.config.cjs`). To try an engine by hand:

```bash
curl -X POST --data-binary @scan.png "localhost:8702/ocr?lang=en,ar"
```

### Try it without the UI

```bash
pnpm corpus:argus                  # runs the 14-document Argus shipment, replaying recorded model output
LLM_MODE=record pnpm corpus:argus  # calls Claude and records new cassettes
```

## 6. Tests

```bash
pnpm test:db:create   # once: the separate marsa_test database
pnpm test             # lint, typecheck, unit and database tests
```

The tests do not touch your dev data and refuse live network calls.

## 7. Stop, reset, clean up

| Goal | Command |
|---|---|
| Stop everything, keep data | `pnpm stack:down` |
| Stop only the containers | `docker compose --profile ocr stop` |
| Wipe the local database and files | `docker compose --profile ocr down -v` (**erases everything**), then `pnpm stack:up` |
| Wipe the database, keep the containers | `pnpm db:reset --yes` (**deletes every row**; re-runs migrations, reseeds the dev tenant and empties the job queues; refuses non-local databases and production) |
| Back up the dev database first | `mkdir -p backups && docker compose exec -T postgres pg_dump -U postgres -d marsa -Fc > backups/marsa-$(date +%Y%m%d).dump`; restore with `docker compose exec -T postgres pg_restore -U postgres -d marsa --clean < backups/<file>.dump` |
| Test databases | Each DB test run makes its own database (`marsa_run<time>_test`), migrates it and drops it afterwards, so runs cannot slow each other down and test data never piles up; leftovers of a crashed run older than a day are dropped by the next run. `TEST_ADMIN_URL` (default `postgres:postgres` on `PG_PORT`) must be able to create databases; if it cannot, the run falls back to the shared `marsa_test`, one run at a time. `marsa_test` itself is no longer used by default and can be dropped. |
| Reset the test database | `docker compose exec -T postgres psql -U postgres -c "DROP DATABASE marsa_test" -c "CREATE DATABASE marsa_test OWNER marsa_owner"`; the next test run applies every migration |

Mail accounts connected in the app must be connected again after a wipe. After a wipe, `pnpm db:seed` creates new random passwords, or keeps the ones in `.local-credentials` for accounts that still match.

## 8. Troubleshooting

| What you see | Cause and fix |
|---|---|
| `port is already allocated` for 5432, 6379 or 4566 | Another container or service uses the port. Find it with `docker ps` or `ss -ltnp`, stop it, then re-run `pnpm stack:up`. If Postgres was created during the failed run it has no port mapping: `docker compose up -d --force-recreate --wait postgres`. |
| `ECONNREFUSED ... 5432` during `db:migrate` | Postgres is not published on the port. Same fix as above. |
| `Cannot find package '@marsa/access'` | Your `node_modules` is stale. Run `pnpm install`. |
| `pnpm: command not found` | Run `corepack enable` again, then open a new terminal. |
| `Cannot connect to the Docker daemon` | Start Docker (Docker Desktop on a Mac) and wait for it to finish starting. |
| `password authentication failed for user "marsa_owner"` | The Postgres volume was created before this setup. If nothing in it matters: `docker compose --profile ocr down -v`, then `pnpm stack:up`. **This erases the local database.** |
| Web app shows **error 500** | The API is down. Run `pnpm stack:status` and `pnpm exec pm2 logs marsa-api --nostream`. |
| API or worker crashes with `InvalidAccessKeyId` | `S3_ACCESS_KEY` and `S3_SECRET_KEY` in `.env` do not match MinIO. Set them to `marsa-dev` and `marsa-dev-secret`, then `pnpm exec pm2 restart ecosystem.config.cjs`. |
| Sign-in says the email or password is wrong | Copy them again from `.local-credentials` (case-sensitive), or use "I forgot my password". After 5 failures wait 15 minutes. |
| `pnpm up` does nothing useful | `pnpm up` is a built-in pnpm alias for `update`. Use `pnpm stack:up`. |
| Every document says "Automatic extraction is not configured" | Expected with the default settings. See section 2 for `LLM_MODE=live`. |
| A document stays "being read" | The worker is not running. Check `pnpm stack:status`. Stuck documents are re-queued after 10 minutes. |
| Tariff lookup shows "(HTTP 500)" | Build the lookup file once: `python3 tools/customs-lookup/build/build_db.py packages/module-requirements/data/marsa_customs_lookup.sqlite` |
| OCR containers use a lot of memory | PaddleOCR is limited to 3 GB. Stop the OCR sidecars if you do not need them: `docker compose --profile ocr stop ocr-paddle ocr-tesseract`. |

## 9. Before real customers

Local defaults are for development only. Before anyone real uses MARSA, work through [[docs/reference/PRE-DEPLOY-CHECKLIST]]. At minimum: turn off `ALLOW_DEV_PASSWORD_RESET`, replace every dev secret in `.env`, and never reuse the `marsa-dev` storage credentials or the seeded accounts.
