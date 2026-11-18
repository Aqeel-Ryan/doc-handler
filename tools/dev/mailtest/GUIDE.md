---
type: guide
status: current
summary: "Test the mail workflow by hand against a local mail server and webmail, with no internet mailbox."
aliases: ["Mail test guide"]
tags: [marsa/tools, marsa/mail]
---
# Test the mail workflow by hand, with no internet mailbox

A mail server and a webmail run on your Mac (Docker). MARSA connects to one of its mailboxes through the normal "Connect a mailbox" form. You play the customer, the shipper and the agent in the webmail. Nothing leaves your Mac: every port is bound to 127.0.0.1.

This module is separate from MARSA. To remove it, see [[tools/dev/mailtest/REMOVE]].

## The addresses

| What | Address |
|---|---|
| MARSA (sign in as Sales A, Sales B, Owner) | http://localhost:3000 (use `localhost`, not `127.0.0.1`: the sign-in refuses the other name) |
| Webmail (sign in as any test mailbox) | http://127.0.0.1:8025 |
| Mail server, reading (IMAP) | `127.0.0.1`, port **993**, SSL/TLS (or 143 with STARTTLS) |
| Mail server, sending (SMTP) | `127.0.0.1`, port **587**, STARTTLS (or 465 with SSL/TLS) |

## The accounts

Mailboxes on the test server (passwords: run `pnpm mailtest:credentials` in your own terminal; they are random and are not the MARSA passwords):

| Mailbox | Use it as |
|---|---|
| `sales.a@marsa.local` | **the mailbox MARSA connects to** (Sales A's) |
| `owner@marsa.local` | the Owner. MARSA's Sandbox sends land here |
| `sales.b@marsa.local` | Sales B |
| `customer@client.test`, `shipper@shipper.test`, `agent@forwarder.test` | the outside parties. Send and reply as them in the webmail |

The MARSA sign-ins for Owner, Sales A and Sales B are the ones in `.local-credentials` (from `pnpm db:seed`), with the same email addresses as the mailboxes above.

## Steps

1. **Start Docker Desktop** and wait until it says it is running.
2. **Start the usual MARSA services** if they are not running: `pnpm dev:infra` (Postgres, Redis, MinIO).
3. **Start the mail test server:** `pnpm mailtest:up`. The first run downloads two images (a few minutes) and makes the test certificates and passwords. Check with `pnpm mailtest:status`.
4. **Start MARSA:** `pnpm mailtest:dev`. It starts the normal API, worker and web commands, with the test certificate authority trusted (`NODE_EXTRA_CA_CERTS`). MARSA's certificate and hostname checks stay on.
   - MARSA reads the mailbox every 2 minutes. To wait 20 seconds instead: `MAIL_SYNC_SECONDS=20 pnpm mailtest:dev`.
   - **Cost note:** your `.env` has `LLM_MODE=live` and `OCR_MODE=live`, so the small test PDFs go through MARSA's normal document reading and may call the live model. The seed set has only 3 tiny PDFs, but if you want no live calls at all: `LLM_MODE=cassette OCR_MODE=cassette pnpm mailtest:dev` (the PDFs then ask a person to enter the values, which is fine for this test).
5. **Create two test shipments.** Sign in to MARSA as **Sales A** (`sales.a@marsa.local`). Click **New shipment** and create `MARSA-TEST-1`; do it again for `MARSA-TEST-2`. (Any references work; use them in step 6.)
6. **Put mail in the mailbox:** `pnpm mailtest:seed --ref MARSA-TEST-1 --ref2 MARSA-TEST-2`. It delivers 8 messages to `sales.a@marsa.local`:
   - a mail with `MARSA-TEST-1` in the subject and a small PDF marked TEST;
   - two replies to it (no reference typed in them);
   - a mail with `sales.b` in Cc about `MARSA-TEST-1` only;
   - a mail about `MARSA-TEST-2` without sales.b (with its own small PDF);
   - a mail with no reference;
   - the same PDF again (identical bytes);
   - one tiny inline image.

   Look at them in the webmail (sign in as `sales.a@marsa.local`) to see what MARSA will see.
7. **Connect the mailbox in MARSA** (still Sales A): *Account → Your email → Connect Zoho or another mailbox*. Type exactly:

   | Field | Value |
   |---|---|
   | Email address | `sales.a@marsa.local` |
   | Your mail provider | **Another mail host** |
   | IMAP server | `127.0.0.1` |
   | IMAP port / Encryption | `993` / SSL/TLS |
   | SMTP server | `127.0.0.1` |
   | SMTP port / Encryption | `587` / STARTTLS |
   | Username | `sales.a@marsa.local` |
   | App password | the `sales.a@marsa.local` password from `pnpm mailtest:credentials` |

   Press **Test connection**. *Should happen:* the dry-run page, "7 of 8 mails would link to 2 shipments". Nothing is stored yet. (Try a wrong password first if you like: you get a plain message and nothing is saved.)
8. **Start reading:** on the dry-run page choose **Also the last 14 days** and press **Start**. (The seeded mail is already in the mailbox, so "From now on" would skip it.) Wait for the next check (up to 2 minutes, or what you set in step 4).
9. **See what MARSA did:**
   - Open `MARSA-TEST-1`: the linked mails are listed (sender, date, subject, never the text); the PDF is on the shipment (arrived by email); the second copy of the PDF is not added; Sales B is now on the shipment. Open `MARSA-TEST-2`: its mail and PDF, no Sales B.
   - Sign in as **Sales B**: `MARSA-TEST-1` is there, `MARSA-TEST-2` is not.
   - As Sales A: *Account → Unmatched mail*: "Quick question about next month" is listed. Choose a shipment and **Link** it.
   - In the webmail, `sales.a@marsa.local`'s messages are all still **unread**: MARSA never marks anything read.
10. **Send a message (Sandbox):**
    - Account → Your email → **Allow MARSA to send from this mailbox**. (Nothing is sent.)
    - A shipment needs a problem to write about. Make a clearly labelled test one: `pnpm exec tsx tools/scripts/dev-test-finding.ts MARSA-TEST-1` (an existing development helper; it adds "Test only: live mailbox check").
    - Open `MARSA-TEST-1`, find that problem, press **Read and send**. Type `customer@client.test` in *To* if it is empty. **Review before sending** → **Check before sending** shows the Sandbox note → **Send now**.
    - *Should happen:* "Sent (Sandbox)". In the webmail, `owner@marsa.local` has the message with `[SANDBOX]` in the subject. `sales.a@marsa.local` has one copy in **Sent**. The customer got nothing.
11. **Reply as someone else:** in the webmail sign in as `owner@marsa.local`, open the `[SANDBOX]` message, press **Reply**, write something, **Send**. After the next check, the chase on `MARSA-TEST-1` is marked as replied.
12. **More things to try**
    - Act as an outside party: in the webmail, as `customer@client.test`, write to `sales.a@marsa.local` with `MARSA-TEST-1` in the subject and an attachment. Or from the terminal: `pnpm mailtest:send --from customer --to sales.a --subject "Update MARSA-TEST-1" --body "hello" --attach some.pdf` (add `--cc sales.b`, `--in-reply-to "<message id>"` as needed).
    - Wrong password after connecting: `docker exec marsa-mailtest-server setup email update sales.a@marsa.local somethingelse`. At the next check Account shows **Reconnect needed**. Set the real password back the same way, then press **Try again**.
    - Server down: `docker stop marsa-mailtest-server`. MARSA backs off with longer and longer waits and after 5 failed tries shows **Reconnect needed**. `docker start marsa-mailtest-server`, wait 15 seconds, press **Try again**.
    - Rebuilt mailbox: `pnpm mailtest:recreate-mailbox sales.a` (all its mail is deleted and the mailbox gets a new UIDVALIDITY). Delivering the seed again with `--stable-ids` (same message ids) must not duplicate anything in MARSA. (For this, the first seed must also have used `--stable-ids`.)

## Reset and start again

- **Wipe the mail, keep the accounts:** `pnpm mailtest:reset`. Then in MARSA press **Disconnect** on *Account → Your email* and connect again from step 7 (the saved reading position no longer matches an empty mailbox).
- **Stop everything:** Ctrl-C in the `pnpm mailtest:dev` terminal; `pnpm mailtest:down` (mail and accounts are kept).
- The test shipments stay in MARSA's development database. Archive or remove them in MARSA (references starting `MARSA-TEST-`).

## All commands

`pnpm mailtest:up` · `down` · `status` · `reset` · `credentials` · `dev` · `check` (checks the server itself) · `send` · `seed` · `recreate-mailbox <user>`

`node tools/dev/mailtest/scripts/selfcheck.mjs` is the automated version of this walkthrough (it drives Chrome); the results of its last run are in [[tools/dev/mailtest/RESULTS]].

## What this proves, and what it does not

**It proves:** MARSA's own handling of the IMAP and SMTP protocols (sign-in, TLS with a certificate check, STARTTLS, reading without marking mail read, UIDVALIDITY changes, back-off and "Reconnect needed"), and the workflow on top (linking by reference and by reply, adding people from Cc, visibility, attachments through normal document reading, Unmatched, Sandbox sending, a copy in Sent, reply detection).

**It does not prove:** how real providers behave (Zoho, iCloud and others have their own app passwords, limits, folder names, regional servers and quirks); real certificates from a public authority (this uses a private test authority, so a real certificate chain is not exercised); company Microsoft 365 setups (not covered by this connector); the SSRF guard that blocks local addresses in production (it is off outside production, so 127.0.0.1 works here); or mail volume and speed.
