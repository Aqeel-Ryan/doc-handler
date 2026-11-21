---
type: guide
status: current
summary: "Phase 9 billing and metering: what one request is (and the edge cases: threads, duplicates, forwards, auto-replies, chat), plans and limits as data with no price invented, quota and overage, the 3-day 25-request trial, usage page, manual invoices and the payment-provider interface."
known-issues:
  - "No plan with a price exists until the owner enters one (docs/END-CHECKLIST.md F13): the usage page and a manual invoice say 'price not on file'. Only the technical trial and the internal plan come with the system."
  - "No payment provider is built. PAYMENT_PROVIDER=manual (the default) is the only value that works; a person issues an invoice and records the payment."
  - "The operator manages plans, limits, trials (extend, end now) and manual invoices on /operator/plans and each company's page (English only), over the tested /operator API."
  - "The trial's end, its erasure and its extension are in docs/guides/trials.md."
---
# Billing and metering (Phase 9)

## What is one request
**One request is one inbound email or chat message that MARSA was asked to process, counted once.**

| Case | Counted? |
|---|---|
| A new inbound email read from a connected mailbox (Gmail, Outlook, IMAP), forwarded to the company's own address, or dropped as an .eml on a shipment | **Yes, 1** |
| The same email seen again: a resync, a second mailbox that also got it, a second drop. It is matched by its Message-ID (case-insensitive) | **No** (duplicate); a kind never matters, a drop after a mailbox read is the same request |
| A **thread**: each inbound reply is its own message | **Yes, 1 each** (a thread of five inbound messages is five requests) |
| A **forward** by a colleague of a customer's mail | **Yes, 1** (the forward). If the original later arrives with the same Message-ID it is the same request |
| **Attachments**, however many; **recipients**, however many | They never multiply it |
| Our own mail (sent from the mailbox's own address), automatic replies ("Automatic reply", "Out of office", Arabic equivalents), bounces (mailer-daemon, postmaster, "Undeliverable") | **No**, recorded with the reason, and still handled as before |
| A carrier's "no-reply" mail such as an arrival notice | **Yes**: it is real work, so "no-reply" alone is not an exclusion |
| A chat message (WhatsApp, Telegram) with **files**, or one that **starts a booking** | **Yes, 1 per message** (not per file) |
| A chat question that is only a lookup, a link code, "help" | **No**: nothing was processed into work |
| A request **held** (a trial that is used up or ended, a plan that blocks, a cancelled plan) | **No**, and it is **not read**: recorded as "held", shown on the usage page. A held mail is read later, once, when the cap allows (an upgrade, an extension); a drop is refused in words; a chat message is answered "not read" |

A company with **no plan** is unmetered (usage is recorded, nothing is limited or billed): that is how every company before Phase 9 behaves. Code: `packages/module-workflow/src/phase9/billing.ts` (`countRequest`, `exclusionReason`).

## Plans are data
`plan` (requests included, overage price, overage policy `bill` or `block`, user and mailbox limits, trial days), `plan_module` (modules included, add-on price) and `tenant_plan` (the company's plan, billing day, trial window, add-on modules) are rows the operator enters (`POST /operator/plans`, `POST /operator/companies/:id/plan`). **No price is built in.** A price left empty is "price not on file": the usage page and a manual invoice say so and show no amount. A price needs its currency. Assigning a plan puts the company's modules on what it includes plus its add-ons. The billing period is monthly from the day the plan started (clamped to short months). Policy `bill`: requests over the included ones are processed and counted as overage; `block`: they are held.

Plans that come with the system: **trial** (25 requests, 3 days, one user, one mailbox, every module, no price: your numbers; the one user and one mailbox are my assumption, so the trial data is visible to the trial user alone) and **internal** (every module, no limits, never held, never invoiced; for your own and demo companies). `REGISTER_TRIAL=off` stops a new registration from starting a trial (a private install).

## Limits
Users (open invites count) and mailboxes (a new one; replacing or upgrading one the person already has is allowed) are checked at invite and at connect, with a plain refusal ("Your plan allows N people, and M are in use").

## Usage page
`/billing` (Owners, Managers, Finance and Accounts) shows the plan, the period, requests used, included, left, over, **held** and not counted, by kind, the limits, the modules (on or off, add-on), the trial countdown, and issued or paid invoices (a draft is the operator's). EN and AR.

## Manual invoices and the payment provider
The operator drafts an invoice for a period from the plan rows only (`POST /operator/companies/:id/invoices/draft`): the base price, the requests over the included, the add-on modules. A line whose price is not on file has no amount and the draft is **incomplete: it cannot be issued** until the prices are entered. One per period. Then issued, then paid (with a reference), or void; every step is audited. A payment provider sits behind `PaymentProvider` (`requestPayment`); `manual` is the only one and only says a person must; any other `PAYMENT_PROVIDER` is refused until one is written.
