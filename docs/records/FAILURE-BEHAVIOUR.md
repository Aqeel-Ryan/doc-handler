# Failure behaviour (Round 11 hardening)

What happens when something Spot depends on fails: the mail provider, the database part-way through, the model, file storage. The rule is the same everywhere: **nothing is lost, nothing is sent twice, the person is told plainly** (in English and Arabic: every message below is in `apps/web/lib/server-strings.ts` with its Arabic entry in `apps/web/lib/ar-strings.ts`).

All tests use fakes: a fake IMAP server, the FAKE send door (`E2E_FAKE_SEND=1`), an in-memory store that can be switched off, a model that always throws, and database triggers that fail on purpose. No real mail server, store or model is called.

## Summary of guarantees

| Area | Guaranteed | Not guaranteed |
|---|---|---|
| Incoming mail | Every mail the mailbox hands over ends as an RFQ, a link, noise or a card for a person, with a reason. None stays "received" longer than 10 minutes. A mail is never processed into two RFQs. | Mail the provider never hands over (deleted on the server before the next read) cannot be seen. |
| Sending | **At most once.** A message goes out only from the Send route, after a person's click, and only after an atomic claim (`draft` to `sending`). Spot never retries a send by itself. | **Not exactly once.** If the mail server times out after taking the mail, Spot cannot know whether it went. The person is told it *may* have gone and checks their Sent folder before choosing to send again. |
| Model | The rules always stand: intake, RFQ creation, partner replies and Aqeel's buttons work with no model. | Free-form Aqeel questions are not answered while the model is down. |
| File storage | The reply, the RFQ and the quotation record are never lost because storage is down. A quotation is never half made. | A file that arrived while storage was down is not kept by Spot. It is still in the partner's mail and can be added again. |

## 1. The mail provider is down while reading mail (intake)

| Situation | What happens | Test |
|---|---|---|
| The provider cannot be reached, or one mail fails to process | The mailbox keeps its cursor, records `failures`, waits with a backoff (1 min, then longer) and reads the same mail again. `last_error` holds a plain note. | `packages/mail/test/sync-poll.db.test.ts`: "a handler that throws leaves the cursor and sets the backoff; the mail comes again" |
| IMAP unreachable five times in a row | The mailbox asks for a reconnect (`reconnect_needed`, reason `unreachable`). | same file: "IMAP: five unreachable reads in a row ask for a reconnect" |
| The sign-in is refused | `reconnect_needed`, a plain reason, an audit entry. | same file: "a refused sign-in sets reconnect_needed, a plain reason and an audit entry" |
| Processing throws (a bug, bad data) | The mail becomes a card for a person (`processing_failed`) with the error, and the ledger says so. | `packages/intake/test/inbound.db.test.ts`: "a failure while processing is never silent..." |
| The database fails so badly that even the card cannot be written | The ledger row stays `received`; the mailbox reads the mail again (its cursor did not move) and it is **processed again** (fixed this round: before, the second delivery was treated as a duplicate and the mail waited for the sweep). The ledger row is locked first (`FOR UPDATE SKIP LOCKED`), so two deliveries at once make one RFQ. | `packages/intake/test/inbound-retry.db.test.ts`: "the ledger stays received, the mailbox read hands it over again and it becomes ONE RFQ then"; "two deliveries of the unfinished mail at the same moment make one RFQ" |
| Still unfinished after 10 minutes (`RETRY_MINUTES`) | It is not tried again; the stale-ledger sweep (worker, every 5 minutes) turns it into a card: "Processing did not finish. A person should look at it." | same file: "after the retry window it is not tried again: the sweep turns it into a card..."; `apps/worker/test/intake.db.test.ts`: "the unclaimed alert and the stale-ledger sweep run from the worker..." |

## 2. The mail provider fails during Send

The Send route (`apps/api/src/modules/send/send.controller.ts`) works in four steps: checks and the **claim** in one transaction (`draft` to `sending`; a second click gets 409 `already_sending`); build the mail; hand it to the door; record the outcome in a second transaction.

| Situation | What the person sees | Message status | Test |
|---|---|---|---|
| Refused before the mail was taken (certificate, TLS, policy) | 502 "The mail server did not accept the message. Open it again to decide whether to retry." | `failed`, claim released | `apps/api/test/send.db.test.ts` |
| Sign-in refused | 409 "Your mailbox needs to be reconnected..." and the mailbox is marked `reconnect_needed` | `failed` | `apps/api/test/send.db.test.ts` |
| An error **after** the mail was handed to the server (timeout, dropped connection, unknown error) | 502 `send_unsure`: "The mail server did not answer properly, so the mail may have gone. Check your Sent folder before you open it again and send." (fixed this round: before, it said "The mail was not sent", which may be untrue) | `failed` with reason "The mail server did not answer properly: the mail may have gone. Check your Sent folder before trying again." | `apps/api/test/failure-behaviour.db.test.ts`: "an error after the mail was handed over: failed, with a reason that says it may have gone..."; `apps/api/test/send.db.test.ts`: "a failure is recorded short..." |
| Retrying | Spot never retries by itself. A `failed` message can be sent again only after a person presses "Open again" (`POST .../reopen`) and then Send, with the hash of the text they read. | | same tests |
| The hourly cap is reached | 429 "This mailbox already sent N messages in the last hour. Try again later." | stays a draft | `apps/api/test/send.db.test.ts`: "the hourly cap is per mailbox and answers 429" |

### A send that fails halfway

| Situation | What happens | Test |
|---|---|---|
| The server took the mail, then **our database write failed** | 500 `sent_not_recorded`: "The mail was sent, but Spot could not record it. Do not send it again: check your Sent folder. The message stays locked so it cannot go twice." The message **stays `sending`** (the claim is kept), so Send answers 409 and "Open again" answers 409. Exactly one mail left. The server log has the message id and the provider message id. (Fixed this round: before, the person got "Something went wrong on our side. Try again.") | `apps/api/test/failure-behaviour.db.test.ts`: "the person is told it went and not to send again; the message stays claimed; a second Send is refused; exactly one mail left" |
| The process dies between the server accepting and our record | The same: the message stays `sending`; it can never go again from Spot. | (same mechanism as above) |
| IMAP: the mail went, saving the copy to Sent failed | Recorded as sent; saving the copy never throws (`saveSentCopy` returns `failed`). | `packages/mail/src/send-door.ts` |
| Microsoft: sent, then finding the copy in Sent Items fails | Recorded as sent; the lookup never throws (`findSent`). | `packages/mail/test/outlook-calls.unit.test.ts` |

**What is guaranteed:** a message is put on the wire at most once per claim, and a claim is taken only by a person's Send. A message whose outcome Spot does not know is either kept locked (`sending`) or marked `failed` with a reason that says it may have gone; it is never put back to `draft` without a person.

**What is not guaranteed:** that a mail that timed out did not reach the recipient. Spot uses its own Message-ID on every mail (and the provider message id where the provider returns one) so a person can find it in Sent, but SMTP gives no way to ask "did you take message X?", so Spot does not guess.

**Fixed 5 Dec 2026 (owner item 5):** a message left in `sending` for 10 minutes (`packages/quoting/src/send/stuck.ts`) shows "This may or may not have gone: check your Sent folder" with two choices, **It went** (`POST /rfqs/:id/messages/:mid/mark-sent`: marked sent, nothing mailed) and **It did not go** (`.../release`: back to a draft with its text, then the normal Send route with all its checks). A person decides; nothing is retried by itself. Before the time both are refused (`too_early`).

## 2b. Sending ordinary mail from the inbox (step 3c)

Ordinary mail (not linked to an RFQ) is sent from the person's OWN mailbox through the compose routes (`apps/api/src/modules/inbox/compose.controller.ts`). **MARSA stores nothing about it**, so the unit of "at most once" is the provider's own draft: sending hands that draft to the provider, which consumes it.

| Situation | What the person sees | What is left | Test |
|---|---|---|---|
| A second click on Send (after it went) | 409 `already_sent`: "This draft is not in your Drafts any more: it was most likely already sent." | nothing: exactly one message was sent | `packages/mail/test/compose.db.test.ts` (per provider), `apps/api/test/compose-api.db.test.ts` |
| The provider is down or slow at Send | 503 `send_failed`: "Your mailbox did not answer, so the mail was not sent. Your draft is still in Drafts: try again in a minute. If the draft is gone from Drafts, look in your Sent folder first." | the draft, unchanged | same tests ("with the provider down the draft stays") |
| "Send new" in one go fails | the same; the answer carries the draft id (`params.draftId`); the click key is released so the same click can be tried again | the draft | `compose-api.db.test.ts` |
| A double click on "Send new" with the same click key | the second is 409 `already_sent` (the key is held in memory for 10 minutes: one server process; with several processes the draft route, whose unit is the provider's draft, is the safe one) | one message | `compose-api.db.test.ts` |
| IMAP: the mail went, the draft could not be removed from Drafts | the person is told it went; the next click first looks in Sent for the draft's own Message-ID and finds it: "already sent", the draft is tidied away | the Sent copy | `packages/mail/src/compose/imap.ts` (`sendDraft`) |
| Graph and Gmail | `POST /me/messages/{id}/send` and `drafts.send` move the draft out of Drafts atomically: a second call finds no draft (404) | | `compose.db.test.ts` |
| The mailbox is read-only (not allowed to manage), or the common mailbox | 409 `manage_needed` "Allow managing mail first..." / `read_only`; nothing reaches the provider | | `compose.db.test.ts`, `compose-api.db.test.ts` |
| The mail belongs to an RFQ | 409 `rfq_mail` "This mail belongs to RFQ {reference}: send it from the RFQ." The server decides: the draft's In-Reply-To, References or thread links to an RFQ. Nothing is sent | the draft | `compose-api.db.test.ts` |

RFQ mail keeps everything in section 2: it goes only through the Send route (claim, hash, checks).

## 3. The model is down

| Situation | What happens | Test |
|---|---|---|
| Intake with a model that throws on every call | The rules read the mail; it still becomes an RFQ. | `packages/intake/test/inbound-retry.db.test.ts`: "a reader that throws on every call: the rules read the mail and it still becomes an RFQ; nothing is lost" |
| Outside the tests, no model configured | The rules read everything; a mail with no recording never throws mid-intake. | `packages/llm/test/reader.unit.test.ts`: "outside the tests, replay means no model at all..." |
| Partner reply, model reader throws | Counted as "nothing read": the reply is kept, a review alert goes to the assignee. | `packages/sourcing/test/service-replies.db.test.ts`: "...a reader that throws is the same as nothing"; `packages/sourcing/test/quote-model.unit.test.ts`: "a reader that throws counts as a failure" |
| Aqeel, model down | 200 with a plain answer: "I cannot read free questions right now. The buttons still work: ..." (Arabic: "لا أستطيع قراءة الأسئلة الحرة الآن..."). No card, no draft. | `apps/api/test/failure-behaviour.db.test.ts`: "Aqeel says plainly that it cannot read free questions, and points at what still works (en and ar)" |
| New RFQ typed on the form, model down | Made by the rules (201). | same file: "a new RFQ typed on the form is made by the rules..." |
| "Read an image" with no model | A plain message, the form stays open. | `apps/api/test/image-rfq-api.db.test.ts` |

## 4. File storage is down

| Situation | What happens | Test |
|---|---|---|
| Storage not configured at start | API and worker start anyway; partner replies are kept as text; quotation routes answer 503 "File storage is not available right now, so the quotation PDF cannot be kept." | `apps/api/src/main.ts`, `apps/worker/src/main.ts` |
| A partner reply arrives with files and the store fails | The reply (its text and the quote read from it) is **kept**; each file that passed type, limit and malware checks is recorded as `not_stored` with the reason "File storage was not available, so this file was not kept. It is still in the partner’s mail." The page shows "Not kept: file storage was not available...". (Fixed this round, migration `0033_reply_file_not_stored.sql`: before, the whole reply failed.) | `packages/sourcing/test/reply-storage-down.db.test.ts`: "the reply and its quote are kept; the files are marked not stored with the reason..." |
| Making a quotation when the store fails | 503 `storage_down`: "File storage is not answering right now. Nothing was lost: try again in a few minutes." The transaction rolls back: no quotation record, no draft mail. The same request works when storage is back. (Fixed this round: before, a generic 500.) | `apps/api/test/failure-behaviour.db.test.ts`: "making a quotation: a plain 503, nothing half made..." |
| Showing the quotation PDF or a reply file when the store fails | 503 `storage_down`, the same message. | same file: "showing the PDF: a plain 503..." |
| Sending a quotation whose PDF cannot be read | Nothing is sent. 502 "The quotation PDF could not be read from file storage. Nothing was sent. Try again in a few minutes." The message is `failed` with that reason and can be opened again and sent when storage is back. | same test |

The store wrapper is `apps/api/src/common/storage.ts` (`guardedStore`): any failure of the store becomes the plain 503; a missing object (`ObjectMissing`) and Spot's own coded errors pass through unchanged.
