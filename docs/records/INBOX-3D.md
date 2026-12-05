# INBOX-3D: the follow-ups (G1 to G6), the owner's answers, and step 3d

Written 6 Dec 2026. Marks: **[verified]** run or read in this repository today; **[unverified]** not run against a real provider.

## 0. What was NOT built in this run (read this first)

1. **The two review screens ("Check the request", "Review the price") and the click count.** Not built. They re-assemble about eight existing components (name and address confirmation, place field, duplicate decision, image confirmation, coverage dialog, chosen option, not-priced ticks, markup and terms) and change what three browser journeys press. Doing that half-way would risk a check being skipped silently (decision 23 says every check is still recorded on its own). The hook is ready: `nextStep()` already says `check_request` and `review_price`, and only its `target` changes (`packages/intake/src/inbox/nextstep.ts`). It needs its own run, with the journeys rewritten and counted. The click count was therefore not taken.
2. **Answer 10 (a forward to recipients all inside the company carries the original mail).** Not built; see `INBOX-3C.md` "Changes of 6 Dec 2026". A forward carries only the person's own words, and the draft screen now says so before Send.
3. **Changing an ask-once answer through Aqeel.** The server side exists (`saveChoice`, `PUT /me/choices/:key`), but the tool that lets Aqeel offer the change is not in the catalogue: the catalogue is frozen for the recording, every plan cassette key includes it, and the replay test fails until the planner cases are recorded again with a live key (`END-CHECKLIST.md` 4.7). Until then a person can answer an ask-once question once and cannot change it. **With Aqeel switched off for the company** a person has no way to change an answer (nothing was built for that, as instructed): the Admin cannot do it either.
4. Ask-once choices 1, 2, 3, 4 and 7 are on the list, can be asked and answered, but the things they control do not exist yet (see the `consumer` field in `packages/kernel/src/choices.ts`): they are read the day those steps are built. Choices 5, 6, 8 and 9 are read by code today. The screen asks 5 and 9 on the first reply or forward (and 5 only for mail in the common mailbox), 6 on the first quotation. Choice 8 is read by the questions-to-the-customer draft (for the assigned person) but **no screen asks it yet**: until asked, English is used, as before.

## 1. G1: tests that hold the decisions

- `apps/api/test/model-call-sites.unit.test.ts` (structural, like the no-auto-send test): every file that calls the model, and every file that calls the enquiry, classifier, attachment, image or mood reader, is on a list with how it is reached ("rfq" = an RFQ id is in hand, "click", or "not mail"); inside the intake the readers run only in `processInbound`, which is reached only after the sorter's verdict or by a person's click. A new call site fails by name. [verified]
- `docs/records/DECISIONS-TESTS.md`: each decision 1 to 38 with its tests or "no test" and the reason. [verified]
- From now on the "Checked against DECISIONS.md" line names every decision the round touched that has no test.

## 2. G2: Gmail quota

Figures from Google's quota page, read 6 Dec 2026: messages.get 20 units with format metadata or minimal and 60 with full or raw; messages.list 5; history.list 2; labels and profile 1; **6,000 units a minute per user**; over it, 403 "User rate limit exceeded" (some answers 429); Google recommends truncated exponential backoff.

- Pacing: `GmailPacer` (`packages/mail/src/google.ts`), per mailbox, **3,000 units a minute**, look-back included, counted by the table above before each call. When the wait would be longer than 2 seconds the pass stops where it is (progress is saved) and the next pass goes on.
- Sorting uses **metadata** first (20 units): a mail the sorter's own first rule calls automatic (list header, auto-replied, no-reply sender, newsletter words in the subject) is never fetched in full. Full (60) is fetched for every other mail (the sorter, or the intake, needs the body or it is an RFQ).
- 403 with that reason and 429: waits of 1, 2, 4, 8 seconds (with a little jitter, at most 16, or Retry-After), then, if Google keeps refusing, the pass ends. The mailbox is **not** marked broken, `failures` stays 0, `last_error` stays empty, and nothing is lost. [verified: `packages/mail/test/gmail-quota.unit.test.ts`]
- **Test with a fake provider (virtual clock): a 7-day look-back of 600 mails finishes** (540 delivered; the 60 newsletters never fetched in full): 29 passes, 14.5 virtual minutes, 44,854 units in all (3,093 a minute on average counting the opening minute), **busiest minute 2,992, the pacer's rolling-minute peak 2,992**; 614 header fetches (20 each) and 540 full fetches (60 each). A re-fetch of the mail at the cursor's own millisecond (60 units each time a pass resumed) was found by this test and fixed. [verified]
- Not paced: the interactive inbox (a person's clicks); it uses the same backoff.
- `END-CHECKLIST.md` 3.9: read Google's Workspace API usage tiers (Standard Tier, changes on 1 April 2027) before the first Gmail customer.

## 3. G3: sorter set C

See `SORTER-HELDOUT.md` (the section dated 6 Dec 2026): the rule changes of answers 2, 3 and 5 as general rules, set B moved to the regression tests, set C run once untouched. **1 RFQ sorted as ordinary (limit 2), 0 ordinary mails sorted as an RFQ, 33 of 40 as expected.** The run went on to 3d.

## 4. G4: the Sent folder

**What reading Sent did before.** Microsoft 365 read it (every folder except Junk, Deleted Items and Drafts); Gmail read it (the SENT label was not skipped); IMAP never did (INBOX only). The sorter's first rule (`own_mail`: sender equals the mailbox address) made such a mail ordinary, so **a coordinator's answer from Outlook or Gmail was never linked to the RFQ**, and "who is waiting on whom" kept saying the customer waits on us until the customer wrote again (`waitingOn` counted only mail sent through MARSA).

**Sent mail that got past the own-mail rule:** a "send as" alias; a shared mailbox or "send on behalf" address; plus-addressing or a different case of the same address; a mail sent from another device with another From. Such a mail was sorted like any inbound mail: it could have made an RFQ or a Possible RFQ out of the person's own words.

**Rule built:** a mail read from Sent (Microsoft: its folder is Sent Items; Gmail: the SENT label and not INBOX; IMAP: the Sent folder) is marked `sent` by the reader; the sorter links it to an RFQ we hold (conversation, a Message-ID it answers, our reference in the subject) or leaves it ordinary (`sent_mail`), **never an RFQ or a Possible RFQ, and the body is never opened**. A linked one is recorded as role "sent", direction "out" (no reader runs on it, no alert), and "who is waiting on whom" counts it as our answer. In the list, the Sent folder's rows carry no live sign. Tests on all three providers: `sync-poll.unit.test.ts` (Gmail, Microsoft, IMAP reader marks), `sort.unit.test.ts`, `sent-mail.db.test.ts` (the intake path and the wait). [verified]

## 5. G5: IMAP folders

IMAP intake reads **every folder except Drafts, Trash and Junk**, found by the server's SPECIAL-USE flags (RFC 6154, https://www.rfc-editor.org/rfc/rfc6154: `\Drafts`, `\Trash`, `\Junk`, `\Sent`) with a name fallback (Drafts, Trash, Deleted Items, Bin, Junk, Spam...). Also left out: `\Noselect`/`\NonExistent` and the virtual folders that repeat others (`\All`, `\Flagged`, `\Important`: Gmail's "All Mail" would read every mail twice). **Sent is read too, only to link** (G4). The cursor is now per folder (UIDVALIDITY and last UID, `{v:2, f:{...}}`; a plain INBOX cursor from before goes on from its UID); a cheap `STATUS` (RFC 3501 6.3.10, UIDNEXT) skips a folder with nothing new. INBOX mail keeps its old id form `<UIDVALIDITY>:<UID>`; any other folder uses the inbox's id `<folder b64>.<UIDVALIDITY>.<UID>`, so "Make an RFQ from it" now works in every folder intake reads.

**The read-state rule holds: EXAMINE and PEEK only.** The wire test (`sync-poll.unit.test.ts`) records every command and allows only CAPABILITY, LOGIN, LIST, STATUS, EXAMINE, UID FETCH, UID SEARCH, NOOP, ID, LOGOUT, with no `BODY[` without PEEK and no flag changed. [verified against the fake server]

**Unread counts on all three providers.** The folder list already carried each folder's unread count from the provider: Graph `unreadItemCount`, Gmail `labels.get messagesUnread`, IMAP `STATUS (MESSAGES UNSEEN)`. But the 60-second check refreshed only the folder in view, so a mail that a rule filed into another folder showed nowhere until a click. **Added:** every third check (about three minutes) the whole folder list is read again. Nothing is stored. Cost per open inbox every three minutes: Microsoft one folder listing (plus child folders); Gmail about 8 units; IMAP one LIST and one STATUS per folder on one connection. [unverified against real servers]

Sizing is in `docs/plans/INBOX.md` (section 17, added line).

## 6. G6: small items

- **"Scanned" for attachments** means the file's bytes go through the malware scanner (ClamAV's `clamd` in production, `DevScanner` in development; `packages/storage/src/malware.ts`) before a person is shown, sent or given it: viewing, downloading, attaching to a draft, forwarding, and the footer logo. It is **fail-closed**: no scanner, or a scanner that cannot answer, is a refusal (503) and nothing is shown or kept; a positive is a refusal (422). It is not a check of the file's meaning.
- **An ordinary reply carries the quoted original**: the provider's draft starts with a blank line, the footer, and the original mail quoted (HTML blockquote and "> " text lines), fetched live and never stored by MARSA. An RFQ reply or forward does not: its body starts empty and nothing of the customer's mail is copied (decision 13).
- **What the first connection grants:** reading only (Microsoft `Mail.Read`, Google `gmail.readonly`, an IMAP login read with EXAMINE and PEEK). Sending is its own consent; managing mail (read state, flag, archive, drafts) is a third, asked by the "Allow it" notice. **Writing ordinary mail does depend on the manage consent** (`manage_needed`, 409): the drafts live in the provider's Drafts folder. **Sending the mail of an RFQ does not** (it goes through the RFQ's Send route, which needs the send consent only). The once-only notice now says so: "Until you allow MARSA to manage this mailbox, it does not mark mail as read, and you cannot write ordinary mail from here. Sending the mail of an RFQ does not need it."
- **Operations doc:** `docs/ops/OPERATIONS.md`: rotating `MAIL_TOKEN_KEY` makes dismissed Possible RFQs appear again.

## 7. The owner's answers, one line each

1. PDF-only enquiries wait for a click: built (rule `body_only_attachment`; test). 2. Quiet bulk mark removed; three states; list headers ordinary; auto-replied ordinary; auto-generated with a subject sign Possible: built. 3. Invoice in the common mailbox ordinary unless the body asks for a rate: built; which rule makes it Possible is in `SORTER-HELDOUT.md`. 4. Partner replies that cannot be linked: nothing built. 5. Words never matched in an address or domain; "do you ship to X" is a Possible RFQ: built. 6. No alert when the coordinator withdraws their own request: as built; **not re-checked in this run that the request leaves the manager's list** [unverified]. 7. Microsoft bulk headers: the intake already asks for the headers in the same call as the body (`messageWithHeaders`); the list never opens a body, so it asks for none: nothing to change. 8. Folders: Microsoft 365 and Gmail read the folders they read; Sent is not on a skip list: kept. 9. Gmail: G2. 10. **Not built** (section 0). 11. "Continue in the RFQ draft": built (`POST /inbox/:mailbox/drafts/:id/continue-in-rfq`, a partner draft goes through the guarded writer). 12. Consent notice seen only on dismiss or grant: built (browser spec updated). 13. Footers: logo upload up to 5 MB shrunk to 600 x 200 and 150 KB and re-encoded with **sharp** (why: `INBOX-3C.md`); the warning when a partner draft's footer names the customer, with "Edit my footer"; the "-- " separator survives autosave; "Update my footer in this draft": not built. 14. Migrations 0022 and 0031: no corrective migration; recorded in `MIGRATIONS-RLS-AUDIT.md`. Accepted details: the "Make an RFQ from this mail" toolbar action and the audit counts: unchanged. Compose limit: 60 sends per 10 minutes: built.

## 8. P4 report

A manual "link this mail to an RFQ" action **does not exist today**. The inbox has "Make an RFQ from it" and "Not for us" on a Possible RFQ, and nothing that attaches a mail to an RFQ that already exists.

## 9. Step 3d: what was built

- Migration **0045** `user_choice` (RLS, one row per person and choice, codes only), pinned in the locked-migrations test.
- `packages/kernel/src/choices.ts`: the nine choices with question, options and one line per option in English and Arabic (AI-written Arabic: native review waits, `LATER-ARABIC.md`); `choiceValue` (the saved answer, else what the product did before), `saveChoice` (audits the two codes). Choice 5 **replaces `COMMON_CC_DEFAULT`** (`ccCommonByDefault` reads the answer; the constant is only the fallback). Choice 9 is the footer on replies and forwards (`footerOnReplies` reads the answer).
- API: `GET /me/choices/pending?keys=...` (the unanswered ones, and the values in force) and `PUT /me/choices/:key`; coordinators only (404 for others); not shown in settings.
- Screen: one inline question (`AskOnce`) before the first reply or forward (choices 9, and 5 for mail in the common mailbox) and in the quotation form (choice 6, which also sets the routing switch's starting position).
- Tests: `choices.unit.test.ts` (the list is complete, bilingual, every option safe, none of the forbidden kinds), `choices-api.db.test.ts`, the access walk and the limits table.
- **Click count: not taken** (section 0).
