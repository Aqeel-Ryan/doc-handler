---
type: guide
status: current
summary: "Connect Outlook / Microsoft 365 mailboxes read-only through an Entra app and Graph, .env keys. Tested only against a fake."
aliases: ["Microsoft setup", "Outlook setup"]
tags: [marsa/setup, marsa/mail]
---
# Setting up Microsoft sign-in for Outlook mailboxes

MARSA connects an Outlook / Microsoft 365 mailbox through Microsoft's own sign-in page (OAuth) and reads it through Microsoft Graph. MARSA never sees the Microsoft password. It only reads: it never sends from, deletes, moves or marks an Outlook mailbox, and it does not ask for permission to. Until the steps below are done, **Account → Your email** shows "Connect Outlook · Not set up yet", and nothing else changes.

Nothing in this build has been tried against real Microsoft. It was built and tested against a local fake of Microsoft's endpoints (`packages/mail/test/fake-graph.ts`).

Cost: registering the app and reading mail through Graph are free. The mailboxes need whatever Microsoft 365 (or free outlook.com) plan they already have.

## 1. Register the app
1. Open https://entra.microsoft.com/ (Microsoft Entra admin center) and sign in with an account that may register apps in your organisation. A personal Microsoft account works too, for trying it with personal outlook.com mailboxes.
2. **Identity** → **Applications** → **App registrations** → **New registration**.
3. Name `MARSA`.
4. **Supported account types**: *Accounts in any organizational directory and personal Microsoft accounts* (matches `MICROSOFT_TENANT=common`, the default). For your own company's mailboxes only, choose *this organizational directory only* and set `MICROSOFT_TENANT` to the **Directory (tenant) ID** shown on the app's Overview page.
5. **Redirect URI**: platform **Web**, `http://localhost:3000/mail/microsoft/callback` (for a deployed server, its own `https://<host>/mail/microsoft/callback`).
6. **Register**. Copy the **Application (client) ID** from the Overview page.

## 2. Client secret
1. The app → **Certificates & secrets** → **Client secrets** → **New client secret** → a description and an expiry → **Add**.
2. Copy the secret's **Value** now (it is shown only once). Not the Secret ID.
3. Put the expiry date in a calendar: when the secret expires, sign-in stops working until a new one is set.

## 3. API permissions (read only)
1. The app → **API permissions** → **Add a permission** → **Microsoft Graph** → **Delegated permissions** → add:
   - `Mail.Read` (read the person's mail)
   - `User.Read` (the person's address)
   - `offline_access` (keep reading without signing in again)
   - `openid`, `email`
   - `Mail.Send` (only needed to send: it is asked for when someone presses **Allow MARSA to send** on their Account page, a separate consent from reading. Add it here too, so an administrator can grant it for the whole organisation.)
   Do **not** add `Mail.ReadWrite`: MARSA does not use it, and sending works with `Mail.Send` alone (it uses Graph `sendMail` with the finished MIME, then reads the copy from Sent Items with `Mail.Read` to learn the ids replies are matched on).
2. In a company directory, an administrator may need to press **Grant admin consent for <organisation>**: many organisations do not let people approve mail access for an app themselves. Without it, people see "Need admin approval" on Microsoft's page.

## 4. Put them in `.env` (never commit `.env`)
```
MICROSOFT_CLIENT_ID=<the application (client) id>
MICROSOFT_CLIENT_SECRET=<the secret value>
# only for a single organisation (step 1.4):
# MICROSOFT_TENANT=<the directory (tenant) id>
# only if the web app is not at http://localhost:3000:
# MICROSOFT_REDIRECT_URI=https://<host>/mail/microsoft/callback
```
`MAIL_TOKEN_KEY` (shared with Google and IMAP, see docs/guides/GOOGLE-SETUP.md step 5) must be set too: it encrypts the stored sign-in.

Restart the API and the worker. The worker log no longer lists Microsoft under "not set up yet".

## 4b. Shared mailboxes: limit the app to the mailboxes you name (Exchange Online)

Shared mailboxes are on for pilots (company setting `shared_mailboxes_enabled`). A Microsoft app with application permissions can read **every** mailbox in the organisation unless an administrator restricts it. Do this before connecting a shared mailbox. It is done by the customer's Microsoft 365 administrator, in Exchange Online PowerShell (works the same on a Mac: `pwsh` after `brew install powershell`, then `Install-Module ExchangeOnlineManagement`):

```powershell
Connect-ExchangeOnline

# 1. A mail-enabled security group that holds exactly the mailboxes MARSA may read.
New-DistributionGroup -Name "MARSA Mailboxes" -Type Security -Members "shipping@customer.com","docs@customer.com"

# 2. Allow the MARSA app (its Application / client ID) to reach only that group.
New-ApplicationAccessPolicy -AppId <MICROSOFT_CLIENT_ID> -PolicyScopeGroupId "MARSA Mailboxes" -AccessRight RestrictAccess `
  -Description "MARSA reads only these mailboxes"

# 3. Check it. The first must say Granted, the second Denied.
Test-ApplicationAccessPolicy -Identity shipping@customer.com -AppId <MICROSOFT_CLIENT_ID>
Test-ApplicationAccessPolicy -Identity someone.else@customer.com -AppId <MICROSOFT_CLIENT_ID>
```

Policies can take up to an hour to take effect. Adding a mailbox later means adding it to the group. Microsoft's current guidance for this (Application RBAC for Exchange Online) may differ from the policy cmdlets above; have the administrator confirm against Microsoft's own documentation before relying on it. Until the policy is in place, connect shared mailboxes only for a pilot where the whole tenant is trusted with the app.

## 5. Try it
1. Sign in to MARSA → user menu → **Account** → **Your email** → **Connect Outlook** → choose your account → accept the read access.
2. MARSA shows a dry run of your last 14 days (nothing stored). Choose **From now on** → **Start**.
3. Send yourself a mail that mentions a shipment reference, with a PDF attached. Within two minutes (`MAIL_SYNC_SECONDS`) it shows in the shipment's timeline and the PDF is added.

What is read: every folder except **Junk Email**, **Deleted Items** and **Drafts** (Sent Items included, as with Gmail).

**The Inbox** shows your mail live from Outlook and stores none of it. So that the Inbox does not ask Outlook again on every click, the MARSA server holds the list for 20 seconds, and a mail you opened (with its files) for 60 seconds, **in its own memory only**: never in a database, a file, Redis or a log, and dropped when the mailbox is disconnected (D-68). `INBOX_LIVE_CACHE_SECONDS=0` turns this off, and **Refresh** in the Inbox reads the list again at once.

## When Microsoft is slow or throttles
Every read from Graph has a time limit, and a read that times out, cannot connect, or is answered 429, 502, 503 or 504 is tried again (waiting for Microsoft's `Retry-After`, at most 10 seconds). A refusal (401, 403) is never retried: it ends in **Reconnect needed**. A call slower than 2 seconds is logged as `[graph] slow GET …` with the message id hidden, so a spike can be traced to one call. All optional, defaults shown:
- `GRAPH_TIMEOUT_MS=15000`: how long one Graph request may take (a message download gets twice this).
- `GRAPH_RETRIES=2`: tries after the first; 0 turns retrying off.
- `GRAPH_SLOW_MS=2000`: the slow-call log threshold.
- `OUTLOOK_FOLDER_CACHE_SECONDS=3600`: how long MARSA remembers the ids of the Junk Email, Deleted Items and Drafts folders (which it never reads) for a mailbox, so the Inbox does not look them up on every visit; 0 turns it off.

## Reconnect needed
MARSA shows **Reconnect needed** when Microsoft stops accepting its sign-in: after a password change, when the person or an administrator removes MARSA's access, when sign-in rules change (for example multi-factor), or after about 90 days without any reading. The person presses **Reconnect**.

## Disconnecting
**Disconnect** deletes MARSA's stored sign-in. Microsoft has no way for an app to withdraw its own access, so to remove it on Microsoft's side as well: work or school accounts at https://myapps.microsoft.com (the app's permissions), personal accounts at https://account.live.com/consent/Manage.

## Before customers (see docs/reference/PRE-DEPLOY-CHECKLIST.md)
- Real customer mail goes through the extraction model: see decision D-08 (synthetic data only until an in-region deployment is chosen).
- For other organisations to connect without warnings, complete **Publisher verification** for the app (Entra → the app → **Branding & properties**).
