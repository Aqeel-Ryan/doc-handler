# Before customers use MARSA

Every test-only shortcut and open item that must be changed or confirmed first. Added to as the build goes.

| # | Item | Now (development) | Before customers |
|---|---|---|---|
| 1 | **Development password reset** (`/forgot-password`) | On by default outside production (`ALLOW_DEV_PASSWORD_RESET` unset or `=1`); sets a password with no identity check; audited as `auth.dev_password_reset` | Set `NODE_ENV=production` (the API refuses to start if the flag is `1` there). Decide the real recovery route (Owner-issued reset link, or email once a mailer exists) |
| 2 | **Seeded accounts** `owner@marsa.local`, `sales.a@marsa.local`, `sales.b@marsa.local` | Created by `pnpm db:seed` with random passwords in `.local-credentials`; their emails are marked verified by the seed | Do not run the seed against a customer database (it refuses in production). Deactivate them if they ever reached a shared environment. Delete `.local-credentials` |
| 3 | **Sandbox mode** | ON for every company (database default); sends go only to the Owner's own address | The Owner switches to Live (typed confirmation, audited) only after sending has been tried end to end |
| 4 | **Google OAuth app status and verification** | Not created yet (see `docs/GOOGLE-SETUP.md`). While the consent screen is "Testing", tokens expire about every 7 days and only listed test users can connect | Publish the app and complete Google's verification for the Gmail scopes (restricted scopes need a security assessment) |
| 5 | **Anthropic API key rotation and spend limit** | `.env` has a key and `LLM_MODE=live` | Rotate the key, set a monthly spend limit in the Anthropic console, keep it out of shared files |
| 6 | **Golden cassettes recorded** | `fixtures/llm-cassettes/` is empty, so `pnpm test:golden` fails (5/5) | Record once (`LLM_MODE=record pnpm corpus:argus`) and commit, so the golden gate guards extraction changes |
| 7 | **Purge retention confirmed with a broker** | Default 5 years from archive date (GCC guide control 5) | Confirm Qatar's own retention period for forwarders with a licensed broker |
| 8 | **Data residency (D-08)** | Local Docker | Deploy in-region as decided in D-08 |
| 9 | **Bind address** | API and web listen on 127.0.0.1 (`HOST` overrides). Docker publishes Postgres, Redis and MinIO on all interfaces (`0.0.0.0`) with default passwords | Put the app behind TLS; do not expose the database, Redis or object storage; replace every default password in `docker-compose.yml` / `.env` |
| 10 | **Cookies over plain http** | `COOKIE_INSECURE_DEV=1` exists for LAN phone testing | Never set in production (it is ignored there: cookies are always Secure and `__Host-` prefixed) |
| 11 | **Legacy API tokens** (`API_TOKENS` in `.env`) | Accepted as service logins with upload permissions | Replace with service logins created on the Team page; empty `API_TOKENS` |
| 12 | **Sign-in rate limit** | In memory, per API process | With more than one API process, move it to Redis |
| 13 | **Purge retention** | 5 years from the archive date by default; `PURGE_RETENTION_DAYS` in `.env` is no longer read | Remove `PURGE_RETENTION_DAYS` from any deployed `.env`; confirm the period (item 7) |
| 14 | **Mailbox token key** `MAIL_TOKEN_KEY` | Not set; Google connect shows "Not set up yet" | Generate per environment, store in the secret manager; rotating it disconnects every mailbox (tokens cannot be decrypted) |
| 15 | **Google redirect URI** | `http://localhost:3000/mail/google/callback` | Set `GOOGLE_REDIRECT_URI` to the deployed https URL and register it in the Google client |
