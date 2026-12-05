# Step 3b: the backend of the email-first inbox

Written 5 Dec 2026. Scope: `docs/DECISIONS.md` 5, 11, 13, 18, 19, 23 to 38 and `docs/plans/INBOX.md` ("Revised scope"). Migrations **0038** (`0038_inbox_3b_refs_and_purge.sql`) and **0039** (`0039_rfq_user_view.sql`). No web page was built (the next step does that); the types for it are in `apps/web/lib/inbox.ts`. No model was called by any code or test written here; no real provider was called (the fakes were used).

## 1. Rules-first sorting (decision 32): `packages/intake/src/sort/`

A pure, in-memory function (`sortMail`). Input: the subject, the sender, the conversation and Message-ID links (as lookups the caller supplies), the file names, the mailbox kind and the automatic-mail headers. Output: `rfq_linked`, `known_party`, `sign` or `none`, the sign codes, whether the body was opened and which rule settled it. `none` is ordinary mail.

| Rule (in order) | Opens the body? |
|---|---|
| `own_mail`, `automatic_header` (no-reply sender, List-Unsubscribe, Precedence bulk, Auto-Submitted, newsletter or auto-reply words in the subject: never a sign) | no |
| `link_keys` (conversation, a Message-ID it answers, `rfq_mail_ref`), `ref_in_subject` | no |
| `known_sender` (a customer contact or a partner), `subject_words` (shipping words, a route, cargo figures, an ask for a price; English and Arabic), `file_names` | no |
| `weak_in_common_mailbox` (invoice or statement words in the common mailbox) | no |
| `body_automatic`, `ref_in_body`, `body_words`, `body_only_attachment`, `body_invoice_words` | **yes** (the ONLY rules that read the text; the table is `SORT_RULES`, flagged `body: true`) |

Invoice or statement words and "only an attachment" count only with another sign or in the common mailbox. Tests: `packages/intake/test/sort.unit.test.ts` (29 tests) counts on a 25-mail fixture set that the head rules settle 16 and the body is opened for 9, once each.

`handleInbound` sorts FIRST, with reads only. `none`: it returns `noise` and nothing else happens: no ledger row, no triage row, no alert, no customer, no model call, no attachment or image read. Proof: `packages/intake/test/inbox-3b.db.test.ts` ("ordinary mail ('none'): nothing at all is stored...") runs seven ordinary mails through the whole intake path with a spy on the database client (no INSERT, UPDATE, DELETE or SAVEPOINT statement, no subject or text in any parameter), a model reader, an attachment reader and an image reader that fail if called, and the row counts of fourteen tables before and after.

## 2. What is stored, per class of mail (before and after)

| Class | Before | After |
|---|---|---|
| Ordinary mail ("none", automatic, our own) | `inbound_ledger` row with sender and subject (outcome `noise`) | **nothing at all** |
| Mail with a sign, not read as an RFQ | a card in `triage_item` with sender, name, subject and the reader's reason text; `mail_unhandled` alert after the unclaimed time; "Not read as RFQs" rows | a **Possible RFQ**: a `triage_item` row with the provider ref, a short rule code (`kind`), the sign codes (`signs`), the standard sentence of that code. No sender, name or subject. No alert (except `processing_failed`: one plain alert). Plus a ledger row without sender or subject |
| Mail that belongs to an RFQ, or makes one | ledger row with sender and subject; timeline `mail.arrived` with sender and subject | ledger row **without** sender or subject (provider ref, outcome, reason, intent, RFQ); `rfq_mail_ref` row (identifiers and time); timeline `mail.arrived` with only the role |
| A mail we send through the one Send route | `rfq_mail_link` hash | also an `rfq_mail_ref` row (role `sent`, direction `out`; the provider id when it can be fetched, else the Message-ID header) |
| "Not for us" | a state on the card | `possible_dismissal`: one row per person, a sha256 of mailbox id and provider id |
| A failure while processing | card with the error text | a Possible RFQ with `processing_failed`, no error text; one alert to the mailbox's person (the common mailbox: the coordinators) |

`rfq_message` (our own drafts and sent mail, our text) and the RFQ's own fields (customer address, thread subject on the RFQ, short supporting sentences of at most 300 characters) are unchanged: they belong to the RFQ.

## 3. The purge (decision 13), migration 0038

Runs once as the owner role, company by company (the table owner is filtered by row-level security too, so the migration walks `company_directory` and sets `app.tenant_id` for each). It sets `from_addr`, `subject` (ledger) and `from_addr`, `from_name`, `subject` (cards) to NULL on EVERY old row, replaces the `reason` of rows that belong to no RFQ (and of every card) with a generic sentence (an old reason could carry copied text), and keeps every row, id, count, outcome, time and provider ref. The RFQ page shows `from <customer address>` from `rfq.customer_email`, which is on the RFQ and untouched. The migration also makes `rfq_mail_ref` rows for old RFQ-linked mail (from ledger rows that kept a provider ref).
Proof (`packages/db/test/purge-3b.db.test.ts`): a database migrated to 0037, two companies seeded with old rows (6 ledger rows and 3 cards each, all with sender and subject, and "SECRET" text in reasons), then 0038 and 0039 applied: no sender, name, subject or copied text is left in either table; all 12 ledger rows and 6 cards remain; 3 `rfq_mail_ref` rows per company were made with the right roles; and the app role still cannot `DELETE` from `inbound_ledger`, `triage_item` or `rfq_mail_ref`.

## 4. RFQ bunches

`rfq_mail_ref(tenant_id, rfq_id, mailbox_id, provider_id, message_id_header, thread_id, role, direction, received_at)`, RLS forced, no text column (the test checks the column list). Written by intake (a new RFQ; a linked mail, with the role `customer`, `partner` or `inside` from the sender) and by the Send route. `GET /inbox/:mailboxId/messages` adds `rfq` {id, reference, state, role} and `possible` {reason, strong, probablyNot} to each row (ordinary mail gets neither; a mail on an RFQ the person may not see gets neither). `GET /inbox/bunch/:rfqId` returns the merged conversation oldest first, fetched live.
**Decision (mail of a mailbox the person may not read):** it is listed as `{kind:'other_mailbox', role, direction, receivedAt, mailboxOwner}` where `mailboxOwner` is the colleague's display name (a team member's name, not mail). No sender, no subject, no text, no preview; that mailbox's provider is never even opened (test). A mail the mailbox no longer has is `{kind:'gone'}`.
Visibility is unchanged: own and unassigned RFQs; a Manager reads the RFQ page but the bunch and the panel answer 404/403 (no mail).
Known limits: an IMAP mail we sent has no fetchable provider id, so it is found by Message-ID search in INBOX and Sent when the bunch is opened, but a list row for it carries no `rfq` mark (the list has no Message-ID); a mail in an IMAP folder other than INBOX has no intake id.

## 5. The panel, 6. To do, 7. Social intelligence (deterministic, RFQ bunches only, never about price)

`GET /inbox/panel?mailbox&message` (or `?rfqId`): reference, state, route with flags (`country` for the flag), the eight fields each `from_mail | typed | confirmed | missing`, what is missing (the existing readiness check), who waits on whom (customer on us since X; us on the customer since X; us on N partners since X), ONE next step `{key: check_request | review_price | send_draft | read_reply | open, rfqId, target: {section, anchor}}` (the anchors are the existing RFQ page headings), who is who, what changed since this person last looked, the customer's habits, and `mood: null` (the documented extension point for `packages/signals`). A Possible RFQ: `{kind:'possible', reason, strong, probablyNot, actions:['make_rfq','not_for_us']}`. Ordinary mail: 204, nothing computed.
`GET /inbox/todo`: only RFQ work waiting on this person (the RFQs they hold: a reply to read, a request to check, a price to review, a draft to send, an approval declined), one item per RFQ with its reasons and next step. **Choice:** Possible RFQs are not To do items; only their counts are returned, split into `possibleStrong` (two of route, cargo figures, a price ask) and `possibleOther`; the screen may show "3 possible RFQs" above the list. Managers and everyone without mail get 403 (their list is on the board).
Signals built: (1) who is who, from the live participants of the selected mail against the RFQ's known addresses (customer contacts, partners, colleagues and company domains); an address in none of them is `new`; (2) waiting, from `rfq_mail_ref`, sent messages and `partner_reply`; (4) `rfq_user_view` (migration 0039): the time this person last looked; the summary is counts of timeline events since then by code (`partner_reply`, `customer_answer`, ...), never text or figures, and a person's own acts are not news; opening the panel or bunch sets it (`look=0` does not); (5) habits from the customer's own earlier RFQs, shown only with at least 3 that agree: the language of what was sent, the lanes asked for, email only; (6) drafts: `packages/kernel/src/draft-words.ts` (`greetingName`, `pickDraftLanguage`) is used by the questions draft, the quotation cover and the reminders: the greeting is the contact's name (never an email address), else the company, else none; the language is what was recorded on the customer, else the habit, else the mail's language (Arabic script), else English (ask-once choice 8 comes in 3d); tests for en, ar, both and unknown; (7) quiet by default: `docs/records/ALERTS-QUIET.md`; (8) the next step. (3) urgency and mood: not built here.

## 8. New mail in the open inbox

**Today (before this step):** a new mail appears in the open inbox only when the person presses Refresh or reopens a folder (nothing polls; no focus handler). `GET /inbox/:mailboxId/changes?folder&since=<token>` is added for the screen to call every 60 s while the inbox is open and on window focus. It answers `{token, newCount, newest (up to 25 list ids), unread}`. The token is opaque, in the client's memory only; nothing is stored.
Per provider, the cheapest read: Graph, the folder resource (its own `unreadItemCount`) and the folder's messages newer than the token's time with `$select=id,receivedDateTime` (no body); Gmail, the label resource (`messagesUnread`) and `users.history.list` from the token's history id (or `users.getProfile` for the first one); IMAP, one `STATUS (UIDNEXT UIDVALIDITY UNSEEN)` and, only when UIDNEXT moved, `EXAMINE` and `UID SEARCH` of the new UIDs. Tests (`packages/mail/test/inbox-changes.db.test.ts`, per provider against the fakes): the first answer is 0 new, a new mail is in the next answer with the same id the list shows, then 0 again; the fake's mail state is unchanged (nothing marked read), no non-GET request reached Graph or Gmail, and the IMAP wire shows only STATUS, EXAMINE and UID SEARCH (no STORE, no SELECT, no `BODY[` without PEEK); with nothing new the IMAP wire is one STATUS. Rate limit: 10 a minute per person (`InboxController.changes`): one tab polls once a minute, two tabs 4 a minute with focus events on top.

## 9. "Open in Outlook"

Graph's message resource has `webLink` ("The URL to open the message in Outlook on the web", https://learn.microsoft.com/en-us/graph/api/resources/message, read 5 Dec 2026). The Graph read port selects it and returns `webLink` on every message (meeting invitations are messages too) only when it is an https URL on an Outlook or Office host with no credentials; anything else is dropped (test with a foreign host, http, `javascript:` and a password link). Gmail: the Gmail API reference (https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages) documents no per-message web link, so none is returned. IMAP: none.

## Proof tests (names)

`packages/intake/test/sort.unit.test.ts`; `packages/intake/test/inbox-3b.db.test.ts` (none stores nothing; refs; roles; quiet alert; Possible RFQ keeps a code; processing_failed); `packages/db/test/purge-3b.db.test.ts`; `packages/mail/test/inbox-changes.db.test.ts`; `apps/api/test/inbox-3b-api.db.test.ts` (panel, marks, bunch, To do, changes); `apps/api/test/mail-visibility.db.test.ts` (who sees and acts on a mark); `apps/api/test/alerts-quiet.unit.test.ts`; `packages/intake/test/draft-language.db.test.ts`, `inbox-pure.unit.test.ts`; `packages/kernel/test/draft-words.unit.test.ts`; the access walk (`access-walk*.db.test.ts`) and `limits.db.test.ts`.
