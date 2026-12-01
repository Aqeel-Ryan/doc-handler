---
type: guide
status: current
summary: "Connect Gmail mailboxes: Google Cloud OAuth client, scopes, test users, .env keys. Not yet tried against real Google."
aliases: ["Google setup"]
tags: [marsa/setup, marsa/mail]
---
# Setting up Google sign-in for mailboxes

MARSA connects a Gmail / Google Workspace mailbox through Google's own sign-in page (OAuth). MARSA never sees the Google password. Until the steps below are done, **Account → Your email** shows "Connect Google · Not set up yet", and nothing else changes (saved emails can still be dropped on a shipment).

Nothing in this build has been tried against real Google. It was built and tested against a local fake of Google's endpoints.

## 1. Create a Google Cloud project
1. Open https://console.cloud.google.com/ and sign in with the Google account that will own the app (yours).
2. Top bar → project picker → **New project** → name it `MARSA` → **Create**. Make sure it is selected in the top bar.

## 2. Turn on the Gmail API
1. Left menu → **APIs & Services** → **Library**.
2. Search **Gmail API** → open it → **Enable**.

## 3. Consent screen (External, Testing)
1. **APIs & Services** → **OAuth consent screen** (in newer consoles: **Google Auth Platform** → **Branding** / **Audience** / **Data access**).
2. User type **External** → **Create**.
3. App name `MARSA`, user support email: yours, developer contact: yours → **Save and continue**.
4. **Scopes** (Data access) → **Add or remove scopes** → add:
   - `openid`, `.../auth/userinfo.email`
   - `https://www.googleapis.com/auth/gmail.readonly` (reading)
   - `https://www.googleapis.com/auth/gmail.send` (sending, only asked for when a person presses "Allow MARSA to send")
   → **Update** → **Save and continue**.
5. **Test users** (Audience) → **Add users** → add your own Gmail address (and anyone else who will try it) → **Save**.
6. Leave **Publishing status: Testing**. While in Testing, Google expires each person's access after about 7 days; MARSA then shows **Reconnect needed** and the person presses **Reconnect**.

## 4. Create the Web client
1. **APIs & Services** → **Credentials** → **Create credentials** → **OAuth client ID**.
2. Application type **Web application**, name `MARSA web`.
3. **Authorized redirect URIs** → **Add URI** → `http://localhost:3000/mail/google/callback`
   (for a deployed server, its own `https://<host>/mail/google/callback` instead).
4. **Create**. Copy the **Client ID** and **Client secret**.

## 5. Put them in `.env` (never commit `.env`)
```
GOOGLE_CLIENT_ID=<the client id>
GOOGLE_CLIENT_SECRET=<the client secret>
# 32 random bytes, base64: encrypts mailbox tokens at rest. Generate once:
#   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
MAIL_TOKEN_KEY=<the generated value>
# only if the web app is not at http://localhost:3000:
# GOOGLE_REDIRECT_URI=https://<host>/mail/google/callback
```
Restart the API and the worker (`pnpm dev:api`, `pnpm dev:worker`). The worker log says `mail reading every 120s`.

## 6. Try it
1. Sign in to MARSA → user menu → **Account** → **Your email** → **Connect Google** → choose your account → allow read access.
2. MARSA shows a dry run of your last 14 days (nothing stored). Choose **From now on** → **Start**.
3. Send yourself a mail that mentions a shipment reference, with a PDF attached. Within two minutes it shows in the shipment's timeline and the PDF is added.
4. To try sending: Account → **Allow MARSA to send from this mailbox** (a second Google consent), then open a problem → **Read and send**. The message goes to the real recipient, so try it first with an address of your own.

**The Inbox** shows your mail live from Google and stores none of it. So that the Inbox does not ask Google again on every click, the MARSA server holds the list for 20 seconds, and a mail you opened (with its files) for 60 seconds, **in its own memory only**: never in a database, a file, Redis or a log, and dropped when the mailbox is disconnected (D-68). `INBOX_LIVE_CACHE_SECONDS=0` turns this off, and **Refresh** in the Inbox reads the list again at once.

## Before customers (see docs/reference/PRE-DEPLOY-CHECKLIST.md)
Publishing the app and Google's verification of the Gmail scopes (restricted scopes need a third-party security assessment) are required before people outside the test-user list can connect.
