---
type: record
status: archived
summary: "27 Oct 2026 mail test self-check run: 51 of 51 passed. Written by hand; selfcheck.mjs does not update it."
aliases: ["Mail test results"]
tags: [marsa/tools, marsa/mail]
---
# Self-check results

Run 27 Oct 2026 on the dev stack (`LLM_MODE=cassette OCR_MODE=cassette MAIL_SYNC_SECONDS=15 pnpm mailtest:dev`, so no live model or OCR calls), from a wiped mail server (`pnpm mailtest:reset`), by `node tools/dev/mailtest/scripts/selfcheck.mjs` (Chrome driven by Playwright, database and `doveadm` reads). Screenshots of the run are in `.generated/selfcheck-shots/` (git-ignored).

**Result: 51 passed, 0 failed.** Server checks (`pnpm mailtest:check`): 18 passed, 0 failed.

## Test shipments created in the dev database (remove them when you like)

| Reference | id |
|---|---|
| MARSA-TEST-MVPP61XB-1 | 20d63b60-1d03-4333-b4d4-740b61d8c507 |
| MARSA-TEST-MVPP61XB-2 | 2c94ef1a-16e7-4711-a8a5-57fd24eac99f |
| MARSA-TEST-MVPPQ0D7-1 | 6fe36d2c-f40e-465a-87ef-a1c388370137 |
| MARSA-TEST-MVPPQ0D7-2 | b3873e90-507b-4e4a-adf7-aea61eb1b2b7 |

(The first pair is from the earlier, phase-by-phase run while building the script. Each `-1` also has the "Test only: live mailbox check" problem if you ran step 10.) Sales A's mailbox `sales.a@marsa.local` is left connected in the dev app.

## Notes on what was observed

- Back-off with the server stopped: waits of about 40 s, 109 s, 223 s, 472 s after failures 1 to 4; the 5th failure gave "Reconnect needed". To avoid waiting, the check cleared `backoff_until` in the dev database between tries; the growth is as read from the database before clearing.
- Inline image (`logo.png`, `Content-Disposition: inline`): the mail is linked and its attachment list shows it, but it is not filed as a document. Looks intentional, not verified in the code.
- Reply: the Owner's webmail reply (From `owner@marsa.local`, In-Reply-To the Sandbox message's Message-ID) marked the chase replied after the next check.
- Wrong password: both on the connect form and after connecting, the plain message is "The mail server did not accept the sign-in. Check your app password. If it is right, ask your administrator to allow IMAP for your mailbox."
- MARSA's own sign-in refuses the page when opened as `http://127.0.0.1:3000` (POST /auth/sign-in gives 403); `http://localhost:3000` works. Not touched; the guide says to use `localhost`.

## Full log

```

── setup ──
PASS created test shipment MARSA-TEST-MVPPQ0D7-1 (201)
PASS created test shipment MARSA-TEST-MVPPQ0D7-2 (201)
PASS seed delivered its messages (Delivered 8 messages)
note: sales.a INBOX has 8 messages

── connect ──
PASS wrong password on the connect form shows a plain message (The mail server did not accept the sign-in. Check your app password. If it is right, ask your administrator to allow IMAP for your mailbox.)
PASS … and saves nothing
PASS manual form connects (127.0.0.1:993 TLS, 587 STARTTLS, certificate checked)
PASS dry run shows what would link (7 of 8 mails would link to 2 shipments)
PASS the dry run stored nothing (no mail_message, no mail_link, no unmatched, no documents)
PASS mailbox row after connect: password stored encrypted, not plain
PASS seeded mail is still unread after the dry run (0 seen of 8)
PASS Start switches reading on

── linked ──
PASS seeded mail is linked to the two shipments (6 on MARSA-TEST-MVPPQ0D7-1, 1 on MARSA-TEST-MVPPQ0D7-2)
note: linked: "Booking confirmation MARSA-TEST-MVPPQ0D7-1" rule=reference ref=MARSA-TEST-MVPPQ0D7-1 attachments=1 from=shipper@shipper.test cc=
note: linked: "Re: Booking confirmation MARSA-TEST-MVPPQ0D7-1" rule=reply ref= attachments=0 from=customer@client.test cc=
note: linked: "Re: Booking confirmation MARSA-TEST-MVPPQ0D7-1" rule=reply ref= attachments=0 from=shipper@shipper.test cc=
note: linked: "Please include sales.b: MARSA-TEST-MVPPQ0D7-1" rule=reference ref=MARSA-TEST-MVPPQ0D7-1 attachments=0 from=customer@client.test cc=sales.b@marsa.local
note: linked: "Delivery order MARSA-TEST-MVPPQ0D7-2" rule=reference ref=MARSA-TEST-MVPPQ0D7-2 attachments=1 from=agent@forwarder.test cc=
note: linked: "Re-sending the booking confirmation MARSA-TEST-MVPPQ0D7-1" rule=reference ref=MARSA-TEST-MVPPQ0D7-1 attachments=1 from=shipper@shipper.test cc=
note: linked: "Our logo for MARSA-TEST-MVPPQ0D7-1" rule=reference ref=MARSA-TEST-MVPPQ0D7-1 attachments=1 from=agent@forwarder.test cc=
PASS the reference mail is linked with only addresses, date, subject, Message-ID, matched reference, attachment list (matched_ref=MARSA-TEST-MVPPQ0D7-1)
PASS reply chain: replies without the reference in them link by In-Reply-To (reference=4 reply=2)
PASS the attachment arrived with source=email (TEST-booking-MARSA-TEST-MVPPQ0D7-1.pdf:email:review)
PASS identical bytes on the same shipment are kept once (second copy skipped silently) (1 document(s) named TEST-booking on MARSA-TEST-MVPPQ0D7-1)
PASS … with no extra review item or error caused by the skipped copy (review items never exceed documents) (1 review item(s) for 1 document(s))
note: inline image: not filed as a document
PASS sales.b added to the first shipment only (Cc rule) (sales.a@marsa.local/creator/ref1 sales.a@marsa.local/creator/ref2 sales.b@marsa.local/email/ref1)
PASS messages are never marked read (0 seen of 8)
PASS no mail body is stored anywhere in the database (seeded body text not found in a dump) (dump 3.1 MB)
PASS sales.b can see the first shipment
PASS sales.b cannot see the second shipment (list)
PASS sales.b cannot open the second shipment directly (404)

── unmatched ──
PASS unmatched mail appears in the Unmatched list
PASS … and can be linked to a shipment by hand (200)
PASS … after which the link exists

── send ──
PASS Allow sending runs the SMTP sign-in check and turns sending on
PASS … and sent nothing by itself
PASS Sandbox is ON
note: dev-test-finding: test problem added to MARSA-TEST-MVPPQ0D7-1
PASS "Check before sending" shows the Sandbox redirect to owner@marsa.local with [SANDBOX]
PASS "Send now" reports a Sandbox send (Sent (Sandbox): delivered to owner@marsa.local only, not to the customer. Back to MARSA-TEST-MVPPQ0D7-1)
PASS the message landed in owner@marsa.local with the [SANDBOX] prefix (1 message(s))
PASS exactly one copy sits in sales.a Sent (1 in Sent)
PASS the record says sent, sandbox, delivered to the Owner (sent {owner@marsa.local} copy=saved)
PASS the sent copy is marked read (as a real client does)

── reply ──
PASS webmail: owner@marsa.local signs in at http://127.0.0.1:8025 (certificates checked)
note: sales.a INBOX now has 9 messages
PASS a reply sent from webmail marks the chase as replied (reply messages matching "TEST": 8)
PASS the reply is read-only for MARSA: still unread

── password ──
PASS a changed password shows "Reconnect needed" at once (The mail server did not accept the sign-in. Check your app password. If it is right, ask your administrator to allow IMAP for your mailbox.)
PASS Account shows the plain state with Try again and the reason (The mail server did not accept the sign-in. Check your app password. If it is right, ask your administrator to allow IMAP for your mailbox. Nothing is read until it works again.)
PASS Try again after the password is right recovers

── outage ──
note: try 1: failures=1 status=connected wait≈40s | try 2: failures=2 status=connected wait≈109s | try 3: failures=3 status=connected wait≈223s | try 4: failures=4 status=connected wait≈472s | try 5: failures=5 status=reconnect_needed wait≈-s
PASS server stopped: failures counted with a growing wait (back-off) (try 1: failures=1 status=connected wait≈40s)
PASS after 5 failures in a row: "Reconnect needed" (try 5: failures=5 status=reconnect_needed wait≈-s)
PASS Account shows Reconnect needed with Try again
PASS server started again
PASS starting the server again and pressing Try again recovers (failures=0)

── uidvalidity ──
note: before: UIDVALIDITY 1793046729, saved 1793046729, mail_message 18, mail_link 18, documents 2
note: Mailbox sales.a@marsa.local recreated. UIDVALIDITY 1793046729 -> 1793047055
PASS recreating the mailbox changes UIDVALIDITY (1793046729 -> 1793047055)
PASS the mailbox is empty after recreation
PASS the same messages (same Message-IDs) are delivered into the new mailbox (8 messages)
PASS MARSA noticed the new UIDVALIDITY and re-read (1793047055)
PASS the re-read duplicated nothing (messages, links, documents, people unchanged) (before {"validity":"1793046729","cursor":"1793046729","links":"18","msgs":"18","docs":"2","parts":"4"} after {"links":"18","msgs":"18","docs":"2","parts":"4"})

```

## Server checks (`pnpm mailtest:check`)

```
PASS IMAPS 993 certificate verifies with the test CA for 127.0.0.1
PASS … and for the name localhost
PASS a wrong hostname is refused (ERR_TLS_CERT_ALTNAME_INVALID)
PASS without the test CA the certificate is refused (UNABLE_TO_VERIFY_LEAF_SIGNATURE)
PASS IMAP 143 offers STARTTLS and refuses plaintext LOGIN
PASS IMAP wrong password is rejected
PASS IMAP right password is accepted
PASS Sent folder is listed with the \Sent special-use flag (* LIST (\Sent) "." Sent)
PASS SMTP submission without signing in is refused (554)
PASS SMTP submission without TLS is refused (530)
PASS SMTP wrong password is refused (535)
PASS SMTP 465 (TLS from the first byte) signs in
PASS mail from shipper@shipper.test arrived in owner@marsa.local
PASS mail from shipper@shipper.test arrived in sales.a@marsa.local
PASS mail from shipper@shipper.test arrived in sales.b@marsa.local
PASS mail from shipper@shipper.test arrived in customer@client.test
PASS mail from shipper@shipper.test arrived in shipper@shipper.test
PASS mail from shipper@shipper.test arrived in agent@forwarder.test
```
