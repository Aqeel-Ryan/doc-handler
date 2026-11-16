---
aliases: [Mac setup]
tags: [marsa/setup]
---
# Setting up MARSA on a new Mac

This guide takes a Mac with nothing installed to MARSA running in your browser. Allow about 20 minutes, most of it downloads.
Everything runs on your own machine. Nothing here needs a paid service, an API key or a Google account.

## 1. Install the tools

Open **Terminal** (Applications → Utilities) and run each block in turn.

**Apple's command-line tools** (git and python3):

```sh
xcode-select --install
```

A window opens. Click Install and wait for it to finish.

**Homebrew** (the installer for everything else; see https://brew.sh):

```sh
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
```

At the end it prints two "Next steps" commands that put `brew` on your PATH. Run them.

**Node 22 and Docker Desktop:**

```sh
brew install node@22
echo 'export PATH="$(brew --prefix node@22)/bin:$PATH"' >> ~/.zprofile
source ~/.zprofile
brew install --cask docker
```

**pnpm.** The repository pins its version (9.15.0), and Corepack fetches exactly that:

```sh
corepack enable
```

Check the versions:

```sh
node -v     # v22.x
pnpm -v     # 9.15.0 (the first run may ask to download it: answer Y)
```

**Start Docker:** open **Docker** from Applications once and accept its terms. Wait until the whale icon in the menu bar stops animating. Docker must be running whenever you use MARSA.

## 2. Get the code

```sh
git clone <repository address> marsa
cd marsa
pnpm install
```

## 3. Settings file

```sh
cp .env.example .env
```

The defaults work as they are on a laptop. They point at the local Postgres, Redis and file storage that Docker starts in the next step. The passwords in this file are local development values, not real secrets.

**Reading documents automatically.** With the defaults (`LLM_MODE=cassette`, `ANTHROPIC_API_KEY` empty), MARSA never calls a paid service. The repository holds no recorded model answers, though. So every uploaded document goes to "Needs a person to check", with the message "Automatic extraction is not configured on this environment. Enter the fields manually." Everything else works: upload, review, typing the values in, the shipment comparison.

To have documents read automatically, set these in `.env` and restart the API and worker:

```sh
LLM_MODE=live
ANTHROPIC_API_KEY=<your key>
```

This calls Anthropic for each document read, which is paid. Scanned pages and photos also need the OCR sidecar: see [[services/ocr/README]].

Google mailboxes stay "Not set up yet" until you follow [[docs/GOOGLE-SETUP]].

Never commit `.env`. It is git-ignored.

## 4. Start the databases

```sh
pnpm dev:infra
```

This starts Postgres 16 (port 5432), Redis (6379) and MinIO file storage (4566) in Docker. The first run downloads the images. Check that all three are up:

```sh
docker compose ps
```

All three should show `running`, and Postgres should show `(healthy)`. If a port is already taken, stop whatever else uses it (often a Postgres installed with Homebrew: `brew services stop postgresql`).

## 5. Create the database tables and the starting data

```sh
pnpm db:migrate
pnpm db:seed
```

`db:migrate` creates every table. `db:seed` adds reference data, a dev company and the dev accounts.

**Where the passwords land:** `db:seed` gives each dev account a random password and writes them to **`.local-credentials`** at the top of the repository. Only you can read it (mode 600), and it is git-ignored. To see it:

```sh
cat .local-credentials
```

Running `db:seed` again keeps existing passwords. It only creates any missing accounts.

## 6. Customs tariff lookup file

The tariff lookup reads a local file that is built from the two PDFs in `tools/customs-lookup/source/`. The file is not stored in git. Build it once:

```sh
python3 tools/customs-lookup/build/build_db.py packages/module-requirements/data/marsa_customs_lookup.sqlite
```

It takes a few seconds. Without this file the rest of MARSA works, but every tariff lookup shows an error.

## 7. Run MARSA

Use three Terminal windows or tabs, all in the `marsa` folder:

```sh
pnpm dev:api       # API on http://localhost:4000
pnpm dev:worker    # reads documents in the background
pnpm dev:web       # the app on http://localhost:3000
```

Open **http://localhost:3000** and sign in with an email and password from `.local-credentials`. The first time you sign in, MARSA walks you through your first shipment.

To stop, press Ctrl+C in each window. Then run `docker compose stop` to stop the databases. Your data is kept in Docker volumes.

## 8. Tests (optional)

```sh
pnpm test:db:create   # once: the separate marsa_test database
pnpm test             # lint, typecheck, unit and database tests
```

The tests never touch your dev data, and they refuse any live network call.

## When something goes wrong

| What you see | What to do |
|---|---|
| `pnpm: command not found` | Run `corepack enable` again, then open a new Terminal window. |
| `Cannot connect to the Docker daemon` | Open Docker Desktop and wait for it to finish starting. |
| `port is already allocated` on `pnpm dev:infra` | Something else uses 5432, 6379 or 4566. Stop it, then run `pnpm dev:infra` again. |
| `password authentication failed for user "marsa_owner"` | The Postgres volume was created before this setup. If nothing in it matters: `docker compose down -v`, then go back to step 4. **This erases the local database.** |
| Sign-in says the email or password is wrong | Copy them from `.local-credentials` again. Passwords are case-sensitive. |
| Tariff lookup shows "(HTTP 500)" | The lookup file is missing. Run step 6. |
| Every document says "Automatic extraction is not configured on this environment" | Expected with the default settings. See "Reading documents automatically" in step 3. |
| A document stays "being read" | Check that `pnpm dev:worker` is running. The worker re-queues stuck documents by itself after 10 minutes. |
