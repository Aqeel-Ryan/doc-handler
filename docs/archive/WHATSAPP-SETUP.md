---
type: guide
status: archived
summary: "Meta test-number setup for main's chat (wa:link, wa:tunnel, simulator). Blocked on the webhook approval; the branch's link-code setup is in docs/reference/WHATSAPP-CHAT."
known-issues:
  - "Describes main's chat build (packages/agent, packages/channels), which outlook-connector left unwired: see docs/plans/STALE-CHAT-CODE"
  - "The scripts it names (wa:link, wa:tunnel) still exist in package.json but only serve the unwired code"
aliases: [WhatsApp setup]
tags: [marsa/setup, marsa/agent]
---
# Setting up WhatsApp on your own phone

> **Status (17 Nov 2026): WhatsApp is at a dead end for now.** The code is implemented and tested in the simulator, but we have no approval to set up the WhatsApp webhook, so the bot cannot receive messages from a real phone. **Telegram is working** and is the live chat channel ([[docs/archive/TELEGRAM-SETUP]]). Nothing below can be run on a phone until the approval comes through.

MARSA's chat runs on Meta's WhatsApp Cloud API with Meta's free **test number**. Your personal WhatsApp stays as it is: the bot is a new contact you chat with. Until the steps below are done, the webhook (`/webhooks/whatsapp`) answers 404 and only the development simulator (`/sim/whatsapp`) works.

The test number is free. It can message up to 5 phone numbers that you verify, and only within 24 hours of that person's last message (outside that window only a pre-approved template can go out).

Three rules for the whole test:

- **You put the values in `.env.local` yourself.** Never paste the token, the app secret or the verify token into a chat, a ticket or Claude Code. Never commit `.env.local`.
- **Synthetic documents only** (D-08). Anything you forward passes through Meta's servers and then the model API.
- **The web tunnel makes your dev web app reachable by anyone with its URL**, behind sign-in. Stop the tunnel (Ctrl+C) when you are done.

Allow about an hour for the first run. Later runs take five minutes (step 6 onwards).

## 0. Before you start
1. The dev stack runs in its own window: `pnpm dev`, with the demo seeded once: `pnpm seed:agent-demo --reset` (this also switches the agent prototype on).
2. `cloudflared` is installed: `cloudflared --version` prints a version. If not, install it from https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/ (Fedora: the `.rpm` on that page). No Cloudflare account is needed.
3. You can sign in to MARSA with your own account (its email is what you link in step 8).

## 1. Create the Meta app
1. Open https://developers.facebook.com/ and sign in with your Facebook account. If asked, register as a developer (a phone or card check).
2. **My Apps** → **Create app**. Name it `MARSA dev`.
3. Use case: **Connect with customers through WhatsApp** (in older consoles: app type **Business**, then **Add product** → **WhatsApp** → **Set up**).
4. Pick or create a **business portfolio** when asked. A new one named after you is fine. **Create app**.
5. Leave the app in **Development** mode. Nothing here needs it published.

## 2. The test number and your phone
1. The app → **WhatsApp** → **API Setup**. Meta has made a test number for the app: it shows under **From**.
2. Copy the **Phone number ID** shown under it (a long number, not the phone number itself). This is `WHATSAPP_PHONE_NUMBER_ID`.
3. Under **To** → **Manage phone number list** → **Add phone number**: your own mobile, with its country code. WhatsApp sends you a code; enter it.
4. Still on API Setup, **Send message** sends the `hello_world` template to your phone. A chat with the test number appears on your phone.
5. **Reply to it** from your phone (any text). That opens the 24-hour window, so the bot may answer you freely.

The temporary access token on this page lasts 24 hours. Don't use it: make a long-lived one in step 3.

## 3. A long-lived access token (a system user)
1. Open https://business.facebook.com/settings and pick the business portfolio from step 1.
2. **Users** → **System users** → **Add**. Name `marsa-dev`, role **Admin** → **Create system user**.
3. Select it → **Assign assets**:
   - **Apps** → `MARSA dev` → **Full control** (Manage app).
   - **WhatsApp accounts** → the test account Meta made for the app → **Full control**.
   → **Save changes**.
4. **Generate new token** → app `MARSA dev` → **Token expiration: Never** → permissions:
   - `whatsapp_business_messaging` (send and receive)
   - `whatsapp_business_management` (read the number's settings)
   → **Generate token**. Copy it now (it is shown once). This is `WHATSAPP_ACCESS_TOKEN`.

## 4. The app secret and your verify token
1. The app → **App settings** → **Basic** → **App secret** → **Show** (Facebook asks for your password). This is `WHATSAPP_APP_SECRET`. MARSA checks Meta's signature on every webhook call with it.
2. Make the verify token yourself, on your laptop:
   ```
   openssl rand -hex 16
   ```
   This is `WHATSAPP_VERIFY_TOKEN`. You type the same value into Meta in step 7, and nowhere else.

## 5. Put them in `.env.local`
Open `.env.local` at the repo root in your editor (create it if there is none) and add:
```
WHATSAPP_PHONE_NUMBER_ID=<the phone number id from step 2>
WHATSAPP_ACCESS_TOKEN=<the system user token from step 3>
WHATSAPP_APP_SECRET=<the app secret from step 4>
WHATSAPP_VERIFY_TOKEN=<the openssl value from step 4>
# Optional. Leave unset unless you have reason to change them:
# WHATSAPP_GRAPH_VERSION=v23.0
# WHATSAPP_TEMPLATE_NAME=     # an approved utility template for outside the 24-hour window ({{1}} = how many decisions)
# WHATSAPP_TEMPLATE_LANG=en
```
Without `WHATSAPP_TEMPLATE_NAME`, nothing is sent outside the 24-hour window: cards wait until you next write.

Restart the dev stack (Ctrl+C in its window, then `pnpm dev`).

## 6. Start the tunnel
In a second window:
```
pnpm wa:tunnel
```
It starts two Cloudflare quick tunnels and prints:
```
  Meta callback URL   https://<words>.trycloudflare.com/webhooks/whatsapp
  Web app             https://<other-words>.trycloudflare.com

Set these two lines in .env.local (replace the existing WEB_ORIGIN line), then restart pnpm dev:
  WEB_ORIGIN=https://<other-words>.trycloudflare.com
  TRUSTED_ORIGINS=https://<other-words>.trycloudflare.com
```
- **The webhook tunnel passes only `GET` and `POST` on `/webhooks/whatsapp`** to the API. Every other API path answers 404 there.
- **The web tunnel is the whole web app**, so links in the chat ("Check and send", "Open document") open on your phone. The web app reaches the API on your laptop by itself (its `/api/proxy`), so your phone needs only this one address.
- `WEB_ORIGIN` is where the chat's links point. `TRUSTED_ORIGINS` lets you sign in and press buttons on the web app from that address.

Copy the two lines into `.env.local` (a `pnpm worktree:init` checkout already has a `WEB_ORIGIN=http://localhost:…` line: replace it). Then restart the dev stack once more. Leave `pnpm wa:tunnel` running: restarting the dev stack doesn't affect it.

A minute later the tunnel checks itself from the outside:
```
Checks from the outside:
  pass  Meta can reach the webhook, and WhatsApp is configured (a wrong verify token is refused)
  pass  only the webhook path is public (other API paths answer 404)
  pass  the web app opens through its tunnel (sign-in page)
```
A `warn` or `FAIL` line says what to fix; see Troubleshooting below.

**The addresses change every time the tunnel starts.** Each new run means: paste the new callback URL into Meta (step 7), and update the two `.env.local` lines and restart the dev stack.

## 7. Point Meta's webhook at the tunnel
1. The app → **WhatsApp** → **Configuration** → **Webhook** → **Edit**.
2. **Callback URL**: the `Meta callback URL` line from step 6. **Verify token**: your `WHATSAPP_VERIFY_TOKEN`. → **Verify and save**. Meta calls the URL once; MARSA answers only to your token.
3. **Webhook fields** → **Manage** → **messages** → **Subscribe**. Nothing else is needed.

## 8. Link your number
```
pnpm wa:link --user <the email you sign in to MARSA with> --number +<country code><number>
```
For example `pnpm wa:link --user you@example.com --number +97312345678`: the same phone you verified in step 2, with `+` and the country code, no leading 0. It prints one line per check and ends with `Linked: the webhook will hear this number.` Only linked numbers get a reply: a message from any other number is dropped without one.

If the same email has an account in two companies, it asks for `--tenant <company id>`.

## 9. Try it (Sandbox stays on)
1. From your phone, send `hi` to the test number. A waiting card arrives (one at a time).
2. Tap an option. The answer is recorded and the next card arrives.
3. Send `status MRS-4448`. The shipment's snapshot arrives.
4. Tap **Check and send** on a card that offers it. The confirm page opens on your phone; sign in there the first time. A send goes to Sandbox: only to the Owner's own address, with "[SANDBOX]" in the subject.
5. Forward a **synthetic** document (from `fixtures/`) with the caption `MRS-4448`. One reply says it was received; the snapshot follows once it is read.

## 10. When you are done
1. Ctrl+C in the `pnpm wa:tunnel` window. Both public addresses stop at once.
2. Put `WEB_ORIGIN` back to `http://localhost:3000` (or your worktree's web port) and remove `TRUSTED_ORIGINS`, then restart the dev stack. Otherwise links in the simulator point at the dead tunnel.
3. The `WHATSAPP_*` values can stay in `.env.local`. Without a tunnel, Meta can't reach your laptop, and its retries simply fail.

## Troubleshooting

| What you see | Why | What to do |
| --- | --- | --- |
| `cloudflared was not found on PATH` | Not installed, or not on this shell's PATH | Install it (step 0), then `cloudflared --version` |
| `The API does not answer at …` / `The web app does not answer at …` | The dev stack isn't running, or runs on other ports | Start `pnpm dev` first. The tunnel reads `PORT` and `WEB_PORT` from `.env.local` / `.env` |
| `Could not start the tunnels`, or no address within 60 seconds | Your network blocks Cloudflare, or a `~/.cloudflared/config.yml` exists (quick tunnels don't run with one) | Try another network, or rename that file while you test |
| `warn … the API has no WhatsApp settings yet` | One of the four `WHATSAPP_*` values is missing, or the dev stack wasn't restarted after step 5 | Check all four are in `.env.local`, then restart `pnpm dev` |
| `FAIL … the webhook answered 200 to a wrong verify token` | Something other than the MARSA API listens on the API port | Check `PORT` in `.env.local` / `.env` is the port `pnpm dev` prints as `api listening on …` |
| Meta: "The callback URL or verify token couldn't be validated" | The verify token in Meta differs from `.env.local`, the tunnel isn't running, or its URL changed | Use the callback URL from the current `pnpm wa:tunnel` run and the exact token; restart `pnpm dev` after any `.env.local` change |
| Webhook verified, but messages get no reply | Usually: the number isn't linked, the agent prototype is off, or **messages** isn't subscribed | Run `pnpm wa:link` again and read its checks (it warns when the agent prototype is off); check step 7.3 |
| Still no reply, everything above passes | The app secret is wrong: MARSA refuses unsigned or wrongly signed calls (401), and Meta's retries fail too | `WHATSAPP_APP_SECRET` is the **App secret** from App settings → Basic, not the token. Fix it and restart |
| A reply worked earlier, now nothing goes out | Outside the 24-hour window: without a template, nothing is sent until you write | Send any message from your phone; the waiting cards follow |
| Links in the chat open `localhost` or an old tunnel address | `WEB_ORIGIN` isn't the current web tunnel URL, or the dev stack wasn't restarted | Copy the lines from the current `pnpm wa:tunnel` run into `.env.local`, restart |
| Signing in on the phone says "Cross-site request refused." | `TRUSTED_ORIGINS` isn't the current web tunnel URL | Same as above |
| `wa:link` says `This number is registered to another company.` | Another company in this database already linked that number | Link it in that company, or use another number |
| `wa:link` says `No account with the email …` / `is not active` | The email isn't an active MARSA account in any company | Use the email you sign in with; ask an admin to reactivate the account |

**Errors from Meta.** When Meta refuses a message, MARSA stores its error on the message. To see the last ones:
```
node tools/dev/with-env.mjs docker compose exec -T postgres psql -U postgres -d marsa -c "SELECT created_at, error FROM channel_message WHERE status = 'failed' ORDER BY created_at DESC LIMIT 5"
```

| Meta error | Meaning | What to do |
| --- | --- | --- |
| `(#131030) Recipient phone number not in allowed list` | The test number may only message the numbers verified in API Setup | Add your number under **To** (step 2.3) |
| `(#131047) Re-engagement message` | More than 24 hours since your last message | Send any message from your phone |
| `(#190) … access token … expired` / `Error validating access token` | The 24-hour temporary token is in use, or the token was revoked | Make the system user token (step 3), put it in `.env.local`, restart |
| `(#132001) Template name does not exist` | `WHATSAPP_TEMPLATE_NAME` isn't an approved template on this account | Remove the line, or use the name exactly as approved in WhatsApp Manager |
| `Unsupported post request. Object with ID '…' does not exist` (code 100) | `WHATSAPP_PHONE_NUMBER_ID` is the phone number itself, or another app's | Copy the **Phone number ID** from API Setup (step 2.2) |

## Before customers
The test number is for this prototype only. A real deployment needs the company's own number, Meta business verification, approved templates and a stable webhook address (a named tunnel or a public server), not a quick tunnel. See [[docs/reference/PRE-DEPLOY-CHECKLIST]].
