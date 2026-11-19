---
type: reference
status: current
summary: "The WhatsApp bot on outlook-connector: a person links their own number with a one-time code, then asks about shipments and jobs. Read-only, runs as that person. Setup, commands, rules, env keys."
known-issues:
  - "Not tried against Meta's real servers: built and tested with a fake client. Meta's webhook approval for the demo is still missing (see the dead-end notes in docs/archive/WHATSAPP-SETUP)"
  - "Text and button taps only: files, photos and voice notes sent to the bot are ignored"
aliases: ["WhatsApp chat", "WhatsApp bot", "WhatsApp linking"]
tags: [marsa/chat, marsa/setup]
---
# WhatsApp chat: link your number, ask about your work

Added in commit `eaf8f7d`, migration `0048_whatsapp`. A person links their own WhatsApp number to their MARSA account, then asks the company's WhatsApp number for the status of a shipment or job. This is the chat that **outlook-connector keeps**. `main`'s larger chat (decision cards, files from the chat, Telegram) was removed from this branch: see [[docs/plans/STALE-CHAT-CODE]], and [[docs/reference/DECISIONS|D-50]] for why.

## What it is, and what it is not

- **It reads.** It answers from the same queries as the web, **as the linked person**: their role, department and shipment scope decide what they see, and a shipment or job they may not see is simply "not found". The only thing it changes is the person's own link (`unlink`).
- **It never sends to anyone else.** A reply goes to the number that wrote, nothing else. MARSA's rule that only a person's click sends to the outside world is untouched (`apps/api/test/no-auto-send.unit.test.ts`).
- **It does not confirm values.** Confirming document values needs the picture of the document, so the button opens the review page on the web (`/review?shipment=<id>`).
- **Text and button taps only.** Receipts, reactions and media are skipped.

## Linking a number

1. Signed in on the web, open **Account > WhatsApp** and choose **Get a link code** (`POST /whatsapp/link-code`). Only people can do this, not service logins.
2. The page shows an 8-character code (for example `K7QD-2MXP`) and, when Meta says what the business number is, an **Open WhatsApp** button that opens a chat with `link K7QD-2MXP` already typed. The code works **once** and for **10 minutes**; a new code cancels the earlier one. The alphabet has no 0, O, 1, I or L.
3. Send the code from the phone (`link CODE`, `/start CODE`, or the bare code). The Account page checks every 3 seconds and switches to "Linked to the number ending 1234".
4. The bot answers "Linked to MARSA as <name>" and shows the menu.

Rules the code keeps (`packages/access/src/whatsapp.ts`):

- Only a hash of the code is stored. One number belongs to one person and one person has one number: linking again replaces the earlier number, and a number taken by someone else replaces its earlier owner.
- A closed company's codes do nothing. A deactivated person, or one in a company that is not active, gets the "not linked" answer.
- Guessing is limited: 5 tries per number per hour and 100 in total per hour. A number that is not linked gets at most 3 replies an hour (a short pointer, not a conversation).
- Both link and unlink are written to the audit log with the last 4 digits of the number only.
- A webhook delivery repeated by Meta has one effect (`whatsapp_seen`, a message id handled once; rows older than 3 days are cleaned up).

## What a linked person can ask

| Send | Answer |
|---|---|
| `hi`, `help`, `menu`, `?` | The menu: 1 Status, 2 My jobs, 3 To confirm. Replying with the digit works too. |
| `1`, `status`, `shipments` | The open shipments this person can see (latest 10) to pick from |
| `status MRS-4448`, or just `MRS-4448` | One shipment: documents read, still being read, values to confirm, open problems. Buttons: Open shipment, and Confirm values when this person may confirm |
| `JOB-2026-0004` | One job: customer, route, which department holds it and at which stage. Button: Open job |
| `2`, `jobs` | This person's queue (latest 8) and a link to Jobs |
| `3`, `review`, `confirm` | Documents with values waiting, per shipment, and a link to Review. Only for people whose work includes document files |
| `unlink`, `disconnect` | Removes the link; a new code is needed to link again |

Several matches ask for one reference. Anything else gets "I did not get that". A reference the person cannot see gets the same "I found nothing for ..." answer as one that does not exist.

## Setup (once, by the company)

The bot needs Meta's WhatsApp Business Platform with the company's own number. Until the four required keys are set, **Account > WhatsApp** says it is not set up and the webhook answers `503`.

| Key (`.env`) | What |
|---|---|
| `WA_PHONE_NUMBER_ID` | The number's id in Meta's dashboard |
| `WA_TOKEN` | Access token used to send |
| `WA_VERIFY_TOKEN` | A string you choose; give it to Meta as the verify token |
| `WA_APP_SECRET` | The app secret; every webhook call must carry a valid `X-Hub-Signature-256` made with it, or it gets `401` |
| `WA_API_VERSION` | Optional, default `v21.0` |
| `WA_WEB_URL` | Optional: where links in messages point (default `WEB_ORIGIN`). A tappable button needs a public https address; otherwise the link is sent as text |

1. Put the keys in `.env.local` yourself. Never paste a token into a chat or a ticket.
2. In Meta's dashboard set the webhook to `<public https address of the API>/webhooks/whatsapp` with `WA_VERIFY_TOKEN`, and subscribe to **messages**. `GET /webhooks/whatsapp` echoes Meta's challenge only if the token matches.
3. The route is public but signature-checked on the raw body; the API answers Meta at once and does the work afterwards, because Meta redelivers a slow call.
4. A free text window rule of Meta's applies: outside 24 hours after a person's last message only an approved template can go out. The bot only ever replies, so this does not bite.

On Cloud Run the keys are secrets like the others: [[docs/guides/DEPLOY-GCP]].

## Where the code is

`apps/api/src/modules/whatsapp/` (`whatsapp.controller.ts` the routes, `handle.ts` link or answer, `bot.ts` the answers, `commands.ts` the parser, `client.ts` Meta's formats), `packages/access/src/whatsapp.ts` (codes and links), `apps/web/components/features/account/Whatsapp.tsx` (the Account card), tests `apps/api/test/whatsapp.unit.test.ts` and `whatsapp.db.test.ts`. Routes: `GET /whatsapp` (status, last 4 digits only), `POST /whatsapp/link-code`, `POST /whatsapp/unlink`, `GET` and `POST /webhooks/whatsapp`.

## Related

[[docs/archive/WHATSAPP-USE-CASES]] and [[docs/archive/WHATSAPP-PLAN]] describe the larger agentic chat built on `main` (cards, files from the chat, corrections), [[docs/archive/TELEGRAM-SETUP]] its Telegram twin, and [[docs/archive/AGENT-PROTOTYPE]] the brief both came from. None of that code exists on this branch any more.
