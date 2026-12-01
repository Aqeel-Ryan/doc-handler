---
type: guide
status: stale
summary: "The Channels layer: how WhatsApp and Telegram reach MARSA, who a chat is, what the bot may do, the 24-hour WhatsApp rule, and how to set each channel up."
known-issues:
  - "PARKED (30 Nov 2026): Telegram and WhatsApp are not supported or used; development is stopped. The code in packages/channels still builds and is wired (send, demo, worker), and its tests still run."
  - "Not checked against the code since it was written; verify before relying on any detail."
aliases: ["Channels", "Channels layer"]
tags: [marsa/channels]
---
> [!warning] Parked
> Telegram and WhatsApp are parked: not supported, not in use, no further development. This note describes the code as it was built. Do not plan work on it without reversing that decision first.
# Channels layer (`packages/channels`)

One layer for chat. WhatsApp and Telegram are two **adapters**; everything else is the same for both. Mail stays in `@marsa/mail`.

## The split

| | Does | Where |
|---|---|---|
| **Adapter** (transport only) | verify an inbound request, read it into a normal `InboundMessage`, send a reply, fetch a file | `whatsapp.ts`, `telegram.ts` |
| **Identity** | who is on the other end | `identity.ts` |
| **Tools** | the fixed things the bot can do | `tools.ts` |
| **Handler** | the order of events for one message | `handle.ts` |
| **Delivery** | the WhatsApp 24-hour rule, templates, the message log | `deliver.ts` |
| **Intake** | files sent in a chat | `intake.ts` |

An adapter never decides what a message means. Adding a channel means writing one adapter.

## Who is on the other end

A phone number or a Telegram id is **not** a user. It becomes one only by being bound, once, to a person who proved who they are on the web:

1. The person, signed in, opens Account and chooses WhatsApp or Telegram. MARSA makes a one-time code (WhatsApp, 8 characters, 10 minutes) or deep link (Telegram). Only its hash is stored (`channel_link_token`).
2. They send it from the chat. That binds the chat to them (`person_channel`, found from a webhook by a hash in `channel_registry`).
3. From then on the chat speaks **as that person**: their role, department and shipment scope, nothing more. Their company comes from the binding, never from the message.

Until then a sender gets one short "link your account" reply (at most three an hour) and **no data, no tools, no files**. Guessing codes is limited (5 tries an hour per sender, 100 overall). A chat that is already linked is not silently moved: the person sends "unlink" first. A deactivated person, or a closed company, is treated as unlinked.

## What the bot may do

A **fixed** set of tools, each a read of the person's own freight data run as that person: `help`, `list_shipments`, `get_shipment_status(ref)`, `get_shipment_summary(id)`, `list_pending_docs(ref)`, `list_my_jobs`, `list_to_confirm`, `open_link`, `confirm_values_link`, `unlink`. The rules in `tools.ts` pick the tool from the person's words. Optionally a model may pick one for a sentence the rules do not understand (`llmToolChooser`), but it can only name one of those tools with arguments that pass that tool's schema; anything else is "unknown". It cannot name a table, a query or a company, and nothing it returns is run as SQL (a test fails if `tools.ts` ever builds SQL). There is no open-ended assistant: anything outside freight work gets the same short refusal. That is also what Meta's WhatsApp Business policy asks of a business bot.

Files: a document or photo sent in a chat is held until the person names the shipment (in the caption or the next message), then goes through the normal intake (scan check, OCR, extraction) like a web upload, only to a shipment they can see and may add documents to. The held copy is deleted once filed.

## WhatsApp's 24-hour rule

Free-form messages only within 24 hours of the person's last message to us. Outside the window only a pre-approved **template** may be sent. A reply to a message that just arrived is inside the window by definition; an alert MARSA starts itself (`sendNotice`) may not be. Outside the window MARSA sends the template (name in `WA_TEMPLATE_NAME`, the text as its one parameter), or, with none configured, sends nothing and logs why. Meta bills conversations beyond its free tier (the owner's note; check Meta's current price list before relying on a number). Telegram has no window.

## Sending to anyone but the person

Replies and alerts go to a person's own linked chat. Anything to an outside party is `external` and needs an ApprovalGate grant: the WhatsApp adapter demands it before touching the network, and **the Telegram adapter refuses it whatever the grant**: it is an internal team channel. No production code builds an external chat send yet ([[docs/records/ARCHITECTURE-AUDIT]], approval-gate test).

## Duplicates, logs, purge

Providers redeliver until they get a 200. `channel_seen` ignores a message id already handled (for every channel, even from an unlinked sender); `channel_message` is the append-only log with a unique provider id as a second guard. Purging a shipment blanks every chat message that names its reference.

## Setting up

- **WhatsApp:** `WA_PHONE_NUMBER_ID`, `WA_TOKEN`, `WA_VERIFY_TOKEN`, `WA_APP_SECRET`; give Meta `<public https address of the API>/webhooks/whatsapp` (unchanged) and the verify token. Every call must carry a valid `X-Hub-Signature-256`. Optional template: `WA_TEMPLATE_NAME`, `WA_TEMPLATE_LANG`. Blocked until Meta business verification ([[docs/reference/EXTERNAL_DEPENDENCIES]]).
- **Telegram:** create a bot with @BotFather and put the token in `.env` as `TELEGRAM_BOT_TOKEN`. Without it Telegram is off and the worker logs `telegram: disabled (TELEGRAM_BOT_TOKEN is not set in .env)`. Messages arrive one of two ways, chosen by `TELEGRAM_MODE`:
  - **Webhook (production, the default when `NODE_ENV=production`).** Telegram calls `POST /webhooks/telegram` and repeats the secret you registered in an `X-Telegram-Bot-Api-Secret-Token` header on every call; the API rejects anything else (401; 503 while the secret is unset), compared in constant time. The same handler and duplicate guard as every channel. The API does the work **before** it answers (capped at 15 s): on Cloud Run an instance can be slowed or stopped once it has answered, so work left for "after the response" could be lost, and Cloud Run may run several instances or none, which a poller cannot. Set it up once per deployment: `TELEGRAM_WEBHOOK_SECRET` (16-256 characters of `A-Za-z0-9_-`), then `pnpm telegram:webhook set https://<api>/webhooks/telegram` (also `info`, `delete`).
  - **Polling (local development only).** The worker long-polls (`getUpdates`), so a laptop needs no public address. It needs one process that stays up, so it is **refused in production**. Telegram allows one reader per bot: run it in one worker (`TELEGRAM_POLL=0` on any other), and run `pnpm telegram:webhook delete` first if a webhook was ever set, or Telegram answers 409.
- Tests use recorded-style fixtures and a fake network; no test calls Telegram or Meta.

## Not built yet

Alerts, the daily digest, and approving a draft by two taps in Telegram; customer WhatsApp sends and the template-management screen; per-customer channel preferences. The layer is ready for them (the grant path exists), they need the modules that raise the events.
