---
type: guide
status: archived
summary: "Create a Telegram bot and link your phone (long polling, no webhook). Worked on main; the worker loop and tg:link serve code outlook-connector left unwired."
known-issues:
  - "Describes main's chat build (packages/agent, packages/channels), which outlook-connector left unwired: see docs/plans/STALE-CHAT-CODE"
aliases: [Telegram setup]
tags: [marsa/setup, marsa/agent]
---
# Setting up Telegram on your own phone

MARSA's chat also runs on Telegram, as a bot you chat with. It needs **no business verification and no public webhook address**: you create the bot in a minute, and the worker fetches your messages by long polling. Built by [[docs/archive/TELEGRAM-PLAN]]; the chat itself is the same one as on WhatsApp ([[docs/archive/WHATSAPP-USE-CASES]]). **Status (17 Nov 2026): Telegram works end to end. WhatsApp is at a dead end for now:** its code is implemented, but we have no approval to set up the webhook, so Telegram is the only chat channel that can run on a real phone. WhatsApp stays the intended production target if the approval comes.

Three rules for the whole test:

- **You put the values in `.env.local` yourself.** Never paste the bot token into a chat, a ticket or Claude Code. Never commit `.env.local`.
- **Synthetic documents only** (D-08). A file you forward is stored by Telegram (a Telegram bot chat is a cloud chat, not end-to-end encrypted) and then goes to the model API.
- **One poller per bot.** Two worktrees running the worker with the same token fight over the updates (Telegram answers 409). Each worktree that runs Telegram needs its own bot.

Allow ten minutes.

## 0. Before you start
1. The dev stack runs in its own window: `pnpm dev`, with the demo seeded once: `pnpm seed:agent-demo --reset` (this also switches the agent prototype on).
2. You can sign in to MARSA with your own account (its email is what you link in step 4).
3. You have Telegram on your phone.

## 1. Create the bot
1. In Telegram, open **@BotFather** (the one with the blue check) and send `/newbot`.
2. Give it a **name** (shown in the chat, e.g. `MARSA dev`) and a **username** that ends in `bot` (e.g. `marsa_dev_yourname_bot`). The username is the address people use: `t.me/<username>`.
3. BotFather replies with the **token** (`123456:ABC…`). That is `TELEGRAM_BOT_TOKEN`. Anyone with it controls the bot: keep it to yourself. If it leaks, send BotFather `/revoke`.
4. Send BotFather `/setcommands`, pick your bot, then send these two lines:
   ```
   status - Status of a shipment, e.g. /status MRS-4448
   clear - Clear the chat and start the cards over
   ```
5. Send `/setdescription`, pick your bot, and send a line that says what it does with data, for example: `Demo bot. Reads synthetic shipping documents with an AI model.` (Telegram's bot terms ask that a bot reading documents with AI says so; for this synthetic demo one line is enough.)
6. `/setprivacy` is **not needed**: the bot only talks in private chats, and ignores groups.

## 2. Put the values in `.env.local`
Open `.env.local` at the repo root in your editor and add:
```
TELEGRAM_BOT_TOKEN=<the token from step 1.3>
TELEGRAM_BOT_USERNAME=<the username, with or without the @>
# Optional:
# TELEGRAM_MODE=poll           # poll (the default); webhook is a later option and needs a public address
```
Restart the dev stack (Ctrl+C in its window, then `pnpm dev`). The worker's log now says `telegram polling on (long poll, 50s)`. Without `TELEGRAM_BOT_TOKEN` it says `telegram off: TELEGRAM_BOT_TOKEN is not set` and nothing else changes.

## 3. Reach the web pages from the phone
Links in the chat ("Check and send", "Open document") open the signed-in web pages, so the phone must reach them. Pick one:

**A. The tunnel** (works anywhere). In a second window:
```
pnpm wa:tunnel
```
It prints a `Web app` address and the `WEB_ORIGIN` and `TRUSTED_ORIGINS` lines to put in `.env.local`; restart the dev stack after pasting them. Ignore the webhook line and any `warn` about WhatsApp settings: Telegram needs no webhook. The address changes every time the tunnel starts, and anyone with it can reach your dev web app (behind sign-in), so stop it (Ctrl+C) when you are done. Details are in step 6 of [[docs/archive/WHATSAPP-SETUP]].

**B. The same Wi-Fi.** Find the laptop's address and open the web port on the firewall for now:
```
hostname -I
sudo firewall-cmd --add-port=3000/tcp
```
Then in `.env.local`, with the first address `hostname -I` printed (for example `10.0.0.12`):
```
WEB_ORIGIN=http://10.0.0.12:3000
TRUSTED_ORIGINS=http://10.0.0.12:3000
```
Restart the dev stack. The firewall change lasts until the next `sudo firewall-cmd --reload` or reboot.

Either way, Telegram shows a link button only for a public `https://` address. With the tunnel you get a button; on the same Wi-Fi (plain `http://` to a private address) the link arrives as a line of text in the message that you tap.

## 4. Link your Telegram account
```
pnpm tg:link --user <the email you sign in to MARSA with>
```
It prints:
```
you@example.com · company <id>
Open this on your phone and press Start (works once, 15 minutes):
https://t.me/<your_bot>?start=<token>
```
Open that link on your phone (send it to yourself, or scan it), then press **Start**. The bot answers `Linked to MARSA as <your name>.` The link works once and expires after 15 minutes; run the command again for a new one. If the same email has an account in two companies, it asks for `--tenant <company id>`.

Only linked Telegram accounts get a reply: a message from anyone else is dropped without one. The one exception is an opened link with a valid token.

## 5. Try it
1. Send `hi`. A waiting card arrives (one at a time).
2. Tap an option. The button stops spinning at once, the answer is recorded and the next card arrives.
3. Send `status MRS-4448` (or `/status MRS-4448`). The shipment's snapshot arrives.
4. Tap **Check and send** on a card that offers it. The confirm page opens on your phone; sign in there the first time. A send goes to Sandbox: only to the Owner's own address, with "[SANDBOX]" in the subject.
5. Forward a **synthetic** document (from `fixtures/`) with the caption `MRS-4448`. One reply says it was received; the snapshot follows once it is read. Send a file with no caption to get the list of recent shipments, one button per row.
6. Telegram needs no 24-hour window: the snapshot and the next card arrive without you writing first.
7. Send `/clear` to start over. The bot deletes the chat's last 48 hours (Telegram allows nothing older) and sends the waiting card again, or says none is waiting. Files still waiting in an unfinished batch go to the unfiled list on the web. Answers already given stay given, and the server keeps its message log.

Files up to **20 MB** are read (Telegram's limit on bots). A larger one is refused with that number named.

## 6. When you are done
1. Stop the tunnel if you started one (Ctrl+C in its window).
2. Put `WEB_ORIGIN` back to `http://localhost:3000` (or your worktree's web port) and remove `TRUSTED_ORIGINS`, then restart the dev stack.
3. Remove `TELEGRAM_BOT_TOKEN` from `.env.local` to switch Telegram off. If the token may have leaked, `/revoke` it in BotFather.

## Troubleshooting

| What you see | Why | What to do |
| --- | --- | --- |
| Worker log: `409 Conflict: a webhook is set …` | Another worker (another worktree or an old process) polls with the same token, or a webhook is set on the bot | Stop the other worker, or make a separate bot for this worktree. The loop retries every 30 seconds by itself |
| The bot never answers | The account isn't linked, the agent prototype is off, or the worker isn't running (`telegram polling on` is missing from its log) | Run `pnpm tg:link` again; check `.env.local` and restart `pnpm dev` |
| `/start` does nothing | The link was used already, expired (15 minutes), or is not the whole line | Run `pnpm tg:link` again for a new link. A `/start` with a bad token gets no reply on purpose |
| `Linked` never appears and the bot says `This Telegram account is already registered` | This Telegram account is linked to someone else, or to another company | Link it in the company that has it, or use another Telegram account |
| `tg:link` says `TELEGRAM_BOT_USERNAME is not set` | The username line is missing from `.env.local` | Add it (step 2) |
| `tg:link` says `No account with the email …` / `is not active` | The email isn't an active MARSA account in any company | Use the email you sign in with |
| Worker log: `poll failed (Telegram … did not reach Telegram)` | No internet from the laptop, or Telegram is blocked on that network | The loop retries with a growing wait. Try another network |
| Worker log: `Unauthorized` | The token is wrong or was revoked | Copy it again from BotFather (`/mybots` → your bot → API Token) |
| A file gets `This file is over 20 MB` | Telegram bots can download at most 20 MB | Upload that file on the web |
| A button seems to do nothing | A tap answers within a second. If the spinner stays, the worker isn't polling | Check the worker log and step 2 |
| Links open `localhost` or an old tunnel address | `WEB_ORIGIN` isn't the current address | Fix `.env.local` (step 3), restart |
| Signing in on the phone says "Cross-site request refused." | `TRUSTED_ORIGINS` isn't the current address | Same as above |

**Errors from Telegram.** When Telegram refuses a message, MARSA stores its error on the message. To see the last ones:
```
node tools/dev/with-env.mjs docker compose exec -T postgres psql -U postgres -d marsa -c "SELECT created_at, error FROM channel_message WHERE kind = 'telegram' AND status = 'failed' ORDER BY created_at DESC LIMIT 5"
```

## Settled on the real bot
The first phone test (T-G2) settles these. Each is noted here once it is known.

| Question | Answer |
| --- | --- |
| Does a comment typed while forwarding arrive as its own text message? | _not yet settled_ |
| Which item of an album carries the caption? | _not yet settled_ |
| Does a URL button accept a non-public address? | _not yet settled_ (the adapter puts the link in the text for those either way) |
| Is there a time limit on editing the bot's own messages? | _not yet settled_ (nothing here edits a message) |

## Before customers
Telegram's bot terms ask for data encrypted at rest, deletion on request, breach reports, and explicit, revocable consent before user data goes into an AI product. MARSA reads documents with a model, so a real deployment needs a privacy policy that says so, and Telegram chats are not end-to-end encrypted. For real customers that is a product decision; see [[docs/reference/PRE-DEPLOY-CHECKLIST]].
