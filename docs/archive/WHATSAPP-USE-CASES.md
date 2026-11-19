---
type: plan
status: archived
summary: "Spec of the agentic WhatsApp chat (use cases, 8 rules, must-haves). WhatsApp is blocked on Meta's webhook approval; outlook-connector kept a smaller linked-number bot instead."
known-issues:
  - "Describes main's chat build (packages/agent, packages/channels), which outlook-connector left unwired: see docs/plans/STALE-CHAT-CODE"
  - "The branch's own WhatsApp bot is described in docs/reference/WHATSAPP-CHAT"
aliases: [WhatsApp use cases, MARSA on WhatsApp]
tags: [marsa/agent, marsa/spec]
---
# MARSA on WhatsApp: use cases and rules

> **Status (17 Nov 2026): WhatsApp is at a dead end for now.** The code is implemented and tested in the simulator, but we have no approval to set up the WhatsApp webhook, so the bot cannot receive messages from a real phone. **Telegram is working** and is the live chat channel ([[docs/archive/TELEGRAM-SETUP]]). Nothing below can be run on a phone until the approval comes through.

16 Nov 2026 · Aqeel Ryan · Repo copy of the Claude Doc [MARSA on WhatsApp: use cases and rules](https://claude.ai/artifact/H7aqfQSKsk4xkBNVUcM4xQ), for agents that read the checkout. If the two differ, ask the owner which one is right. The build plan is [[docs/archive/WHATSAPP-PLAN]].

## Why WhatsApp

WhatsApp is a second way into MARSA for quick work away from the desk. It does not replace the web app.

- **How it is used today.** In GCC freight, WhatsApp is mostly for outreach and marketing. Documents sometimes arrive through a chat, usually from people who find attaching a file to an email hard.
- **Where the work is.** About 90% of a coordinator's work happens in email (field interview, 4 Nov 2026). The web app stays the place for detailed work.
- **Two jobs for the bot.** It takes in documents that arrive on WhatsApp, and it lets a person answer a quick question without opening the laptop.
- **Who it talks to.** The forwarder's own staff only, on verified numbers. Shippers, carriers and drivers never talk to the bot; a staff member forwards what they send.
- **One record.** Everything done in the chat shows on the shipment in the web app, and can still be done there. Nothing exists only in WhatsApp.

## The rules every WhatsApp feature must pass

A feature moves to WhatsApp only if every message in it can be read, understood and acted on in 40 seconds or less. The other rules make that test checkable.

| # | Rule | What it means in practice |
| --- | --- | --- |
| 1 | 40 seconds | At most 2 lines (about 50 words) of what happened, one decision per message, and one message at a time: the next card goes only after the last one is answered. Cards already enforce 2 lines of 160 characters. |
| 2 | Quick actions only | At most 3 buttons, or one list of up to 10 rows. Acting never needs typing. |
| 3 | No comparing documents | If deciding means looking at two documents, the message links to the web page instead of asking in the chat. |
| 4 | Nothing leaves the company from the chat | A message to an outside party is sent only from the signed-in confirm page (D-35). Release, payment, bank details, issuing or amending a document, customs filing and contacts are not in the chat at all. |
| 5 | Shipment first | Every message starts with the shipment reference, so it is clear what it is about. |
| 6 | Safe on a lock screen | No prices, margins or bank details in message text: a notification shows on the lock screen. |
| 7 | Nothing to learn | Forwarding a file and tapping a button need no commands. Typing and voice are optional extras. |
| 8 | Same record as the web | A tap in the chat shows on the shipment's timeline. A card already handled on the web says who handled it if it is tapped later. |

## Must have 1: a corrected document arrives

When a party answers a correction request, the person learns what they said, and accepts a corrected document with one tap once it has been checked against the other documents.

```mermaid
flowchart TD
  reply["Party replies by email"] --> attached{"Corrected document attached?"}
  attached -- no --> notice["Notice, no buttons<br/>What they said, in one line<br/>Dispute or unclear: a card, messages pause"]
  attached -- yes --> check["Checked in code<br/>against the other documents"]
  check --> matches{"Matches the other documents?"}
  matches -- no --> followup["Follow-up card<br/>Check and send · I’ll call them · Open document"]
  matches -- yes --> accept["Accept card<br/>Accept · Open document · Not now<br/>Accept only with 1 or 2 changed values"]
```

The person is asked only after code has compared the new version with the other documents. A reply with no document is a notice only.

The reply arrives by email, as today. It is labelled on arrival (sending now, will send later, dispute and so on), and any attachment is read and checked against the other documents before the person is asked anything (D-39). The comparison is done in code, so the person never compares documents in the chat (rule 3).

**The correction fixes the problem**

> MRS-4448 · Corrected packing list from Ningbo Hardware: gross weight is now 27,800.00 kg, matching the other 6 documents. Accepting it closes the problem.
>
> Buttons: Accept · Open document · Not now

**The correction is still wrong**

> MRS-4448 · Corrected packing list from Ningbo Hardware still shows 27,240.00 kg, against 27,800.00 kg on the other 6 documents.
>
> Buttons: Check and send · I'll call them · Open document

Check and send opens the signed-in confirm page with the follow-up message (rule 4).

**A reply with no document** is a one-line notice, with no buttons: "MRS-4448 · Ningbo Hardware replied: will send the corrected packing list later." A dispute or an unclear reply raises a card that links to the mail, and messages to that party pause.

**One or two changes, accepted in the chat.** A correction can be accepted from the chat when it changes one or two values, for example the gross weight and the package count; the card names each one. With more than two changed values the card has no Accept button: "MRS-4448 · Corrected packing list from Ningbo Hardware changes 5 values. Open it on the web to check them." Buttons: Open document · Not now. (Decided 16 Nov 2026.)

**Status:** replacement proposals exist in the product (`versions/replace.ts`). Labelling replies is Slice 2, and the chat card is not built.

## Must have 2: forward a document to the bot

A person forwards a PDF or a photo from any chat to the bot, and it goes through the same reading and checking as an upload on the web.

1. The person forwards one or more files. A caption is optional, for example "MRS-4448".
2. The bot answers within seconds, once per batch, not once per file: "Received 3 files. Reading them."
3. The bot finds the shipment: the reference in the caption first, then a booking, B/L or container number printed on the document.
4. If nothing matches, it sends one list message: the person's 5 most recent shipments, plus "File it later on the web". Creating a new shipment from the chat comes with the assistant (next phase).
5. The files are read and checked like a web upload, and the status snapshot follows (must have 3).

**Edge cases, each answered in one line**

- **A photo too dark or blurred to read:** "MRS-4448 · Photo of the delivery order is too dark to read. Send a clearer photo or a PDF."
- **The same file twice:** filed once, matched by its content.
- **Not a document** (a sticker, a voice note, a contact): one line saying only files and photos are read.
- **File types:** PDFs and photos first. Excel is not read yet anywhere in MARSA, so a spreadsheet is stored and flagged on the web.

**Data rule.** Synthetic documents only until data residency (D-08) is settled. A forwarded file also sits on Meta's servers.

**Status:** not built. The webhook treats files and photos as unknown messages today. The upload pipeline they would feed exists.

## Must have 3: a status snapshot

After forwarded documents are read, and whenever the person asks, the bot sends one short snapshot of the shipment: counts only, each with where to act.

> MRS-4448 · 3 documents read. 1 needs its type: scan_0042.jpg. 4 values to confirm on the packing list. 1 problem: packing list gross weight is 560 kg below the other 6 documents.
>
> Buttons: Open shipment · Confirm values

| Line in the snapshot | What the person can do | Where |
| --- | --- | --- |
| Documents read | Nothing: information only | Chat |
| A document whose type is unclear | Pick from the 2 likeliest types or Other: "Which document is scan_0042.jpg?" Packing list · Commercial invoice · Other. Other opens the web. | Chat, under 40 seconds |
| Values to confirm | Confirm values opens the review page. Several values on one document means looking at the document, so this stays on the web (rule 3). | Web |
| Problems | The problem cards follow, one at a time (see Already built). | Chat |

**Asking for it.** Typing the shipment reference ("MRS-4448" or "status MRS-4448") returns the same snapshot. Every number in it must exist in the shipment record, checked in code before it is sent.

**Who gets it.** Only the person who forwarded the documents. Who else sees it is role-based access, a business decision for later (16 Nov 2026).

**Status:** not built. The counts exist in the web app (review queue, problems). Typed questions are not read yet.

## Already built: decision cards

The cards built for the prototype (D-42, D-46) mostly pass the rules. One card type needs a picture to pass, and two delivery problems need fixing.

| Card | Buttons | Against the rules |
| --- | --- | --- |
| Problem on a party's document, contact known | Check and send · I'll call them · Not an error | Passes. Check and send and Not an error open signed-in pages, by design (D-35, D-42). |
| Problem on a party's document, no contact | Add contact · I'll call them · Not an error | Passes. Add contact opens the web (rule 4). |
| Problem on our own document | Upload corrected · Open document · Not an error | Passes. With must have 2, Upload corrected can become "forward the corrected file here". |
| Check this reading | Reading is right · Not on document · Open document | Fails rule 1 as it stands: the person cannot confirm a printed value without seeing it. Passes with a picture of that value attached to the card. |

**Two delivery problems to fix first**

- **A reply can land on the wrong card.** All waiting cards are sent at once, and a typed 1, 2 or 3 goes to the last card sent. WhatsApp says which message a person replied to, but that is not read yet (`packages/channels/src/webhook.ts`).
- **Too many cards at once.** Rule 1 says one at a time: the next card goes only after the last one is answered.

## Next, once the first three work

Each of these passes the 40-second test, but none is needed for the first demo.

- **Deadline warnings,** with the clock kept in code (SPEC C5): "MRS-4448 · SI cut-off in 6 hours; packing list still missing." Open shipment · I'll call them.
- **Look up by any number:** a B/L, booking or container number, not only the MRS reference.
- **A morning list:** what needs the person today, as one list message of up to 10 rows.
- **Voice notes:** instructions only, read back as text with every number written out, then a tap (Slice 4). A voice note never approves anything.
- **Field updates for Transport and Customs:** truck left, cargo released, and a proof-of-delivery photo (which is must have 2).

## Next phase: an assistant behind the chat

The next phase puts an assistant behind the chat: the person types what they want, and an agent does it with a small set of tools, inside the same rules.

1. A client sends a coordinator their documents on WhatsApp and asks for a new shipment.
2. The coordinator forwards the documents to the bot, then types: "Create a new shipment, reference MRS-4480."
3. The assistant reads the instruction back: "New shipment MRS-4480 with 4 documents: commercial invoice, packing list, booking confirmation, certificate of origin." Buttons: Create · Cancel.
4. On Create, the shipment is made, the documents are filed and read, and the status snapshot comes back (must have 3).

**How it fits what is built**

- **Tools.** Each action is a tool the agent can call. MCP is one standard way to expose them, so the same tools could serve the chat and other front ends. The model behind the agent can be any provider, through the existing model port.
- **Reading is not a separate tool.** Every upload is read and checked automatically, so the agent only files documents and the pipeline does the rest.
- **The gate stays.** The prototype's policy gate sits between the agent and every tool: the model plans, code decides what may run.

| Action | How it runs | Why |
| --- | --- | --- |
| Add a note to a shipment | At once | Internal and harmless |
| File a forwarded document on a shipment | At once | Same as must have 2 |
| Draft a message to a party | At once, as a draft | A draft never sends |
| Create a shipment | Readback, then one tap | Internal, but a misread instruction makes a wrong file |
| Send a message to a party | Signed-in confirm page only | Rule 4 and D-35: never from the chat |
| Remove a shipment | Web only | Hard to undo, and not a 40-second decision |
| Release, payment, bank details, issuing or amending a document, customs filing, contacts | No tool exists | Never-alone actions (AGENT-PROTOTYPE, rule 4) |

**Rules for the assistant**

- It answers only about the company's shipments and declines anything else. Meta's terms have barred general-purpose assistants on the Business API since 15 Jan 2026.
- What a client sent, documents or messages, can inform the agent but never authorise an action. Only the person's own tap does.
- Every typed or spoken instruction is read back, with numbers and references written out, before anything runs.
- It sees only what the person could see on the web.

**Status:** not built. This is the design for after the three must-haves.

## Never on WhatsApp

These fail at least one rule, so the chat only links to the web page for them.

- Comparing documents side by side, and seeing where each value came from (rule 3).
- Reviewing many values at once: the review queue.
- Writing or editing a message to an outside party (rule 4).
- Tables: receivables, charges, job profit, partner and haulier lists, the audit log.
- Setup: team, mailboxes, partners and hauliers, settings, rules.
- Adding or changing a contact.
- Prices, costs and margins (rule 6).
- Release, payment, bank details, issuing or amending a document, customs filing. The agent has no code path for these at all.
- Shippers, carriers or drivers messaging the bot directly. That needs the company's own WhatsApp number, their opt-in and approved templates (SPEC C2): a separate project.

## Decisions and open questions

| Question | Decision, 16 Nov 2026 |
| --- | --- |
| Accept a correction from the chat? | Yes, when it changes one or two values. More than two: a card saying several values changed, with a link to the web. |
| A forwarded document that matches no shipment? | Recent shipments plus "File it later on the web". Creating a shipment from the chat comes with the assistant (next phase). |
| Is "2 lines and one decision" the right measure of 40 seconds? | Not tested at this stage. The rule stands as written. |
| Who gets the snapshot after a forward? | Only the person who forwarded. Anyone else is role-based access, a business question for later. |
| The demo: whose phone? | The owner's phone only. |

**Still open**

- [ ] Reading checks (cards that ask whether a value was read right): attach a small picture of the printed value so the person can answer in the chat, or always send them to the web? Proposed: the picture. Example: "MRS-4453 · Booking cut-off reads “09/10/2026 16:00”; day and month order unclear." Reading is right · Not on document · Open document.
- [ ] A change to a name, an address or bank details: always to the web, even when it is the only change? Proposed: yes, since changed bank details and redirected deliveries are the usual fraud.
- [ ] Creating a shipment from a typed instruction: readback and one tap, or straight away? Proposed: readback and one tap.
