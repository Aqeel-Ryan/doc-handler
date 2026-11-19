---
type: plan
status: archived
summary: "Plan that added Telegram as a second chat channel by long polling. Built and phone-tested on main (T-G2, 17 Nov); not wired on outlook-connector."
known-issues:
  - "Describes main's chat build (packages/agent, packages/channels), which outlook-connector left unwired: see docs/plans/STALE-CHAT-CODE"
aliases: [Telegram plan, Telegram adapter plan]
tags: [marsa/agent, marsa/plan]
---
# Telegram chat: implementation plan

16 Nov 2026 · Aqeel Ryan · Adds Telegram as a second chat channel next to WhatsApp, for the same chat built in [[docs/archive/WHATSAPP-PLAN]] and specified in [[docs/archive/WHATSAPP-USE-CASES]].

**Why.** The WhatsApp chat is built and its eval passes ([[docs/archive/WHATSAPP-EVAL]]). The owner's phone test is blocked: Meta locked the test WhatsApp Business Account until the business is verified (code 131031, event `BUSINESS_VERIFICATION_NEEDED`), and this is a demo with no company to verify. A Telegram bot needs no verification: it is created in @BotFather in a minute, and with long polling it needs no public URL.

**How.** One agent builds it, alone, in this order, verifying each task before the next. There is no team and no separate eval agent. The WhatsApp code stays as it is and stays the production target. Telegram is added beside it, and the chat logic (cards, intake, snapshot, push loop) is reused unchanged except for the fixes listed in task T1.

## Done looks like

The same 10 steps as the WhatsApp plan, run on the owner's phone in Telegram. Each one must hold.

1. The owner texts the bot. One waiting card arrives, not all of them. Answering it brings the next one.
2. The owner replies "1" to an older card. The answer lands on that card, not the newest one.
3. The owner forwards 3 synthetic MRS-4448 documents with the caption "MRS-4448". One reply says "Received 3 files. Reading them." When all 3 are read, the status snapshot arrives.
4. The owner forwards a file with no caption. A list of recent shipments plus "File it later on the web" arrives, as one button per row. Picking a shipment files it there; picking "File it later" puts it on the web's unfiled list.
5. A corrected packing list that fixes the gross weight (1 change) gets an Accept card. Accept replaces the document, reconciliation closes the problem, and the card goes.
6. A corrected packing list that changes 5 values, or changes the consignee, gets a card with Open document and Not now, and no Accept.
7. "status MRS-4448" returns the snapshot. Every number in it exists in the shipment record.
8. Check and send opens the signed-in confirm page on the phone, and the send goes to Sandbox.
9. A message from a Telegram account that isn't linked gets no reply. The same update delivered twice has one effect.
10. A "Check this reading" card arrives with a picture of the printed value and its buttons in one message. The owner can answer it from the picture alone.

Also: every button tap stops spinning straight away, and the snapshot and the next card arrive without the owner writing first (Telegram has no 24-hour window).

## Gate T-G1: what the owner confirms before work starts

The agent asks the owner these questions, records the answers in this section, and only then starts T1.

| Question | Proposed answer |
| --- | --- |
| Receive messages by long polling in the worker (no public URL), with the webhook as a later stretch task? | Yes |
| Link a Telegram account through a one-time deep link (`t.me/<bot>?start=<token>`) printed by `pnpm tg:link --user <email>`? | Yes |
| The bot ignores everyone who isn't linked. The one exception: someone who opens the bot with a valid link token gets a single "Linked to MARSA as <name>" reply. Is that acceptable? | Yes |
| Keep the spec's limits on Telegram (at most 3 buttons, 2-line cards, nothing sensitive on the lock screen), even though Telegram allows more? | Yes |
| Commit the WhatsApp work first (the open gate G4 in the WhatsApp plan), so the Telegram change is a separate diff? | Yes |

**Recorded 16 Nov 2026 (owner):** all five answers are Yes. On the last one, the WhatsApp code is already in HEAD (`git status` shows only untracked data files and screenshots), so there is nothing to commit first and Telegram stays a separate diff anyway.

## What Telegram changes, and what it doesn't

| | WhatsApp Cloud API | Telegram Bot API (10.4, Nov 2026) |
| --- | --- | --- |
| Setup | Meta app, test number, webhook verify, business verification | @BotFather `/newbot`, one token |
| Receiving | Signed webhook (`X-Hub-Signature-256`) | `getUpdates` long polling. A webhook with an `X-Telegram-Bot-Api-Secret-Token` header comes later (T9) |
| Who is the person | E.164 phone number | Numeric Telegram user id (equal to the private chat id). The bot never sees the phone number |
| Sending when MARSA chooses | Within 24 hours of the person's last message, otherwise a template | Any time once the person has pressed Start. No templates |
| Buttons | 3 reply buttons, 20-character titles | Inline keyboard. `callback_data` is at most **64 bytes**. A tap must be answered with `answerCallbackQuery` |
| Lists | Interactive list, up to 10 rows | None. One inline button per row |
| Quoted reply | `context.id` | `reply_to_message.message_id` |
| Message ids | Globally unique wamid | `message_id` is unique **only within one chat** |
| Files received | Media id, up to 25 MB (MARSA's cap) | `file_id` through `getFile`, up to **20 MB** on the cloud Bot API |
| Albums | One message per file, caption on the first | One update per file with a shared `media_group_id`, caption on one of them, no end marker |
| Card with a picture | Image header and buttons | `sendPhoto` with a caption (1024 characters) and an inline keyboard |
| Encryption | End-to-end to Meta's endpoint | Cloud chat, not end-to-end. Telegram stores the files |

None of this touches the product rules. Rules 1 to 8 of the spec hold as written, and the synthetic-only rule (D-08, D-33) still applies to every file sent to the bot.

## Contracts agreed before work starts

**Address.** For `kind = 'telegram'`, `person_channel.address` is the Telegram user id as decimal digits: `^[1-9][0-9]{0,19}$`. The registry hashes it like a phone number.

**Message ids.** The adapter makes every provider id unique across chats:

| What | Provider id |
| --- | --- |
| A message sent or received | `<chat_id>:<message_id>` |
| A button tap | `cb:<callback_query.id>` |

`replyTo` on an inbound message is `<chat_id>:<reply_to_message.message_id>`, so `resolveReply` and `sentCards` match it unchanged. A tap's `replyTo` is the id of the card it was tapped on.

**Button data.** Button ids stay as the chat builds them (`d:<uuid>:<option>`, `intake:batch:<uuid>:<uuid|later>`, `snap:<uuid>:<page>`). The adapter packs them into `callback_data` and unpacks them on the way back, with no storage:
- each UUID becomes `~` plus its 16 bytes in base64url (23 characters);
- the longest id, the intake row, packs to 60 bytes;
- a card button packs to `25 + option id` bytes, so option ids must stay at 39 characters or fewer.

A test checks every option id the cards module can produce. The adapter refuses a message whose packed data is over 64 bytes, loudly, through its own message check.

**Formatting.** Text goes out as plain text, with no `parse_mode`, so nothing needs escaping. The neutral `messageProblems` (WhatsApp's stricter limits) runs first. The adapter then checks Telegram's own limits: 4096-character text, 1024-character caption, 64-byte `callback_data`, a 10 MB photo.

**Layout.** One inline button per row, so labels are never cut off on a narrow phone. A URL button is used only for an `https://` address that isn't a loopback or private address. Otherwise the link goes into the text as a plain line (Telegram is likely to refuse `localhost` URLs in buttons; unconfirmed, the adapter falls back either way).

**Media.**
- Download `getFile`, then `https://api.telegram.org/file/bot<token>/<file_path>`, with a 20 MB cap. Telegram's own host is the only host allowed.
- The URL holds the bot token, so it is **never logged** and never stored.
- A photo uses its largest size, gets the name `photo-<file_unique_id>.jpg` and is marked `image/jpeg`.
- A document keeps the `file_name` and `mime_type` from the message.
- The "too large" reply quotes the limit of the source the file came from, not a fixed "25 MB".

**Link tokens.** A global table, keyed by hash like `channel_registry`, because the tenant isn't known when `/start` arrives:

`channel_link_token(token_hash PK, tenant_id, user_id, kind, expires_at, used_at)`

The token is 32 random bytes in base64url (43 characters), well within the 64-character deep-link limit. It expires after 15 minutes and works once. It is stored only as a hash.

**Configuration.** Values the owner puts in `.env` themselves:

| Name | Use |
| --- | --- |
| `TELEGRAM_BOT_TOKEN` | Switches Telegram on when set |
| `TELEGRAM_BOT_USERNAME` | Used in the deep link |
| `TELEGRAM_MODE` | `poll` by default, `webhook` after T9 |
| `TELEGRAM_WEBHOOK_SECRET` | T9 only |

## Tasks

Run them in order. A task is done when its checks pass and the full gate (`pnpm test`) is green. If a check fails, the agent fixes it inside the same task before moving on.

| ID | Task | Files | Done when |
| --- | --- | --- | --- |
| **T0** | Confirm T-G1 with the owner and record the answers above | This plan | Answers recorded |
| **T1** | **Fix what a third channel would break.** `windowOpen` holds only WhatsApp to the 24-hour window (today it holds every kind but the simulator). `viaFor` maps each kind to itself (today anything that isn't WhatsApp counts as the simulator). Add `telegram` to `ChannelKind`, `cockpit.ts` `Channel`, the `WHERE` labels ("on Telegram") and the web's `SURFACE` map. The envelope `source` and the provider-id prefix in intake follow the channel kind. `MediaSource` gains `maxBytes`, and intake uses it in place of `MAX_MEDIA_BYTES` and the fixed "25 MB" text | `packages/channels/src/types.ts`, `packages/agent/src/push.ts:50`, `chat.ts:56,144`, `cockpit.ts:34`, `intake.ts:124,223,239,242,318`, `packages/module-consistency/src/ingest/upload.ts:50`, `apps/web/components/features/agent-chat/types.ts` | New unit cases: Telegram's window is always open, a Telegram tap is recorded as `telegram`, and the limit text follows the source. Every existing WhatsApp test still passes unchanged |
| **T2** | **Migration 0035.** Add `telegram` to the `kind` checks on `person_channel`, `channel_message` and `channel_registry`, to `agent_decision.chosen_via` and to `ingest_envelope.source`. Add the Telegram address pattern to the address check. Create `channel_link_token`. Write the rollback | `packages/db/migrations/0035_telegram_channel.sql`, `packages/db/rollback/0035_telegram_channel.down.sql`, `packages/db/test/tg-migration-0035.db.test.ts` | The migration and rollback both apply. The checks accept a Telegram row and still refuse a Telegram row with a phone-shaped address, and a WhatsApp row with a numeric id |
| **T3** | **Send.** `TelegramBot implements PersonChannel`, pure `toTelegramRequest(msg)` that maps:<ul><li>a card to `sendMessage`, or to `sendPhoto` (multipart, bytes read from the store) when it has an image</li><li>a list to one button per row</li><li>a link to a URL button or a text line</li><li>a template to a refusal</li></ul>Also button-data packing and unpacking, `telegramConfigFromEnv`, and errors mapped to `ChannelError` (429 keeps `retry_after`). `answerCallback(id)` and `sendText` for the link reply sit beside the port | `packages/channels/src/telegram-bot.ts`, `telegram-ids.ts`, `index.ts` | Unit tests: every message type produces the exact request; packing round-trips every id format; an over-long id and an over-long caption are refused; a fake fetch shows nothing hits the network in tests |
| **T4** | **Receive.** Pure `parseTelegramUpdate(update)` maps:<ul><li>`message.text` to text</li><li>`document` and `photo` to a file (caption kept)</li><li>`voice` and `audio` to audio</li><li>`callback_query` to a button with its unpacked id</li><li>`reply_to_message` to `replyTo`</li><li>stickers, contacts, locations and edits to other</li></ul>Bot senders and non-private chats are dropped. `TelegramMedia implements MediaSource` | `packages/channels/src/telegram-updates.ts`, `telegram-media.ts`, `fixtures/agent-cases/telegram/updates/*.json` (text, reply, callback, document, photo, album of three, forwarded file, sticker, contact, voice, edited message, group message) | Unit tests on every fixture. The media test checks the host allowlist and the 20 MB cap, and that the token never appears in any error or log line |
| **T5** | **Link.** `pnpm tg:link --user <email>` makes a token and prints the `t.me` link. `claimLinkToken` checks the hash, expiry and single use, then calls `upsertPersonChannel(kind 'telegram', address = user id, verified)` | `tools/scripts/tg-link.ts`, `packages/channels/src/store.ts` (the claim, plus a neutral "address already registered" message) | DB test: a valid token links once; it fails a second time, after expiry, and for another company's registered account. An unlinked `/start` with no token, or a bad one, gets no reply |
| **T6** | **Poll loop in the worker.** `getUpdates` with `timeout=50` and `allowed_updates=["message","callback_query"]`. For each update, in this order:<ol><li>answer a callback straight away</li><li>handle `/start <token>`</li><li>parse</li><li>`handleInbound(deps, bot, msg, opts)`</li><li>advance the offset</li></ol>One bad update is logged and skipped. A 409 (a webhook is set, or another poller is running) logs a clear line and backs off. The Telegram adapter is added to `chatAdapters`, so the push loop sends through it | `apps/worker/src/telegram-poll.ts`, `apps/worker/src/chat-push.ts`, `apps/worker/src/main.ts` | Unit test with a fake Bot API: two pollers' worth of the same updates have one effect (duplicates are caught by the provider ids); the callback is answered before handling; the token is never logged |
| **T7** | **End-to-end in tests.** Make the WhatsApp walk-through harness take the channel as an input (a parser plus a fake phone), then run the 10 steps above through Telegram updates | `packages/agent/test/wa-harness.ts` (made channel-neutral), new `packages/agent/test/tg-check.db.test.ts` | All 10 steps pass on Telegram. Rule problems: 0. The no-auto-send check (`apps/api/test/wa-no-auto-send.unit.test.ts`) gains the worker's Telegram entry and still finds no path to `outbound.ts` |
| **T8** | **Setup guide.** Covers: creating the bot in @BotFather (name, username, `/setprivacy` not needed for private chats, `/setcommands` with `status`); the `.env` lines; running `pnpm tg:link`; and reaching the web pages from the phone (the web half of `pnpm wa:tunnel`, or the laptop's address on the same Wi-Fi) | `docs/archive/TELEGRAM-SETUP.md`, `.env.example` (commented lines), `docs/README.md` (link) | Every command in the guide runs as written |
| **T-G2** | **Owner's phone test.** The owner follows the guide and runs the 10 steps on the phone. The agent fixes anything that fails, adds a test for it, and reruns | (as needed) | The owner confirms all 10 steps |
| **T9** | *Stretch.* **Webhook.** `POST /webhooks/telegram` checks the secret-token header with a constant-time compare, answers the callback, then does the same as the poll loop. It is public in the auth guard, and `setWebhook` is called by a script, never at boot | `apps/api/src/modules/telegram/telegram.controller.ts`, `app.module.ts`, `apps/api/src/common/auth.guard.ts`, `tools/scripts/tg-webhook.ts`, `apps/api/test/telegram.db.test.ts` | DB test: a wrong or missing secret gets 401; a duplicate update has one effect; it is added to the no-auto-send entries |
| **T-G3** | **Commit.** The agent proposes the commit groups and a D-49 entry in [[docs/reference/DECISIONS]]: "Telegram as a second chat channel", why, and what it doesn't change. It asks the owner before committing | `docs/reference/DECISIONS.md` | The owner approves |

**What to verify after each task.**
- After every task: `pnpm lint`, `pnpm typecheck` and `pnpm test:unit`.
- From T2 on: `pnpm test:db` as well.
- Before T-G2 and T-G3: the full `pnpm test`.

## Working rules for the agent

1. **One agent, in order.** Finish and verify a task before starting the next. Report to the owner at T-G1, T-G2 and T-G3, and when stuck. Never at those three points proceed without an answer.
2. **No secrets.** Never read or edit `.env` or `.env.local`, and never print the bot token. If a value is needed, ask the owner. The `getFile` URL holds the token: it is never logged, stored or put in an error message.
3. **No git** until T-G3 is approved: no commits, pushes, stashes, branch changes or resets.
4. **Synthetic documents only** (D-08, D-33). The model allowlist in `tools/scripts/run-corpus.ts` is never widened.
5. **WhatsApp keeps working.** No WhatsApp test is changed to make a Telegram test pass. The only exception is the harness in T7, which is made channel-neutral, with every WhatsApp step still checked.
6. **Nothing leaves the company from the chat** (rule 4, D-35). The Telegram adapter only talks to the person's own chat. Every new entry point is added to the no-auto-send check.
7. **Ask, don't guess, on Telegram behaviour.** The research flagged some behaviour as unconfirmed (see below). Settle each point with the owner's real bot during T-G2, not by assumption, and write the answer into the setup guide.

## Known limits and open points

- **Telegram's developer terms** require four things:
  - data encrypted at rest;
  - deletion on request;
  - breaches reported;
  - explicit, revocable consent before user data is used in AI products (§4.3).

  MARSA reads documents with a model, so the bot's description and privacy policy must say so. For the synthetic demo, one line in BotFather covers it. For real customers, it is a product decision.
- **Not end-to-end encrypted.** Bot chats are Telegram cloud chats, and Telegram stores the files. Compliance-minded forwarders may object.
- **Gulf adoption.** WhatsApp is the working channel for Gulf freight staff, and Telegram is usually a second app. Telegram messaging works in Qatar, the UAE and Saudi Arabia (only Telegram's calls are blocked in the UAE). Telegram is for the demo and any customer who asks; WhatsApp stays the production target.
- **20 MB downloads.** A larger scan is refused with the limit named. Running Telegram's own Bot API server lifts it to 2 GB; that's not planned.
- **One poller per bot.** Two worktrees running the worker with the same token get 409s. Each worktree that runs Telegram needs its own bot.
- **Not built here:**
  - removing a card's buttons once it is answered (Telegram can edit a sent message; it would need a new optional port method);
  - `login_url` sign-in on the web pages;
  - linking from the account page (the token flow is ready for it).
- **Unconfirmed, to settle during T-G2:**
  - whether a comment typed while forwarding arrives as its own text message (intake already matches a reference typed around a batch, so either case should work);
  - which album item carries the caption (intake reads a caption on any file);
  - whether URL buttons accept non-public addresses;
  - whether there is a time limit on editing the bot's own messages.

Sources: [Bot API](https://core.telegram.org/bots/api), [Bot features](https://core.telegram.org/bots/features), [Bots FAQ](https://core.telegram.org/bots/faq), [Bot Developer Terms](https://telegram.org/tos/bot-developers), [Telegram privacy policy](https://telegram.org/privacy).
