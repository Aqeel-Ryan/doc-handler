# INBOX-FOLDERS: which folders are read, and what proposal P3 would cost

Written 5 Dec 2026 (step 3b follow-up F3). A report only: nothing was built. P3 (DECISIONS.md, "Proposals"): *intake reads every folder except Sent, Drafts, Deleted and Junk.* The owner rules on the recommendation in section 6.

Marks: **[code]** read from the code today; **[docs, checked 5 Dec 2026]** read from the provider's page the same day; **[unverified]** from general knowledge or not tested against a real server. Nothing here was run against a real provider.

## 1. What is read today

Two separate readers exist, and they do not read the same folders.

| | Intake (the poll that makes RFQs) | New-mail check (`GET /inbox/:mailboxId/changes`, the pill) |
|---|---|---|
| Code | `packages/mail/src/sync/readers.ts`, `microsoft.ts` `listSince`, `google.ts` `listSince` / `historySince`; run by `apps/worker/src/main.ts` job `poll` | `apps/api/src/modules/inbox/inbox.controller.ts` `changes`; `packages/mail/src/inbox/{graph,gmail,imap}.ts` `changes` |
| Cadence | every `WORKER_POLL_SECONDS`, default **30 s**, one pass over all mailboxes, one pass at a time [code] | the web page asks every **60 s** while the inbox is visible, and on window focus [code: `InboxView.tsx` `pollNow`, `lib/inbox.ts`] |
| Microsoft 365 | `GET /me/messages?$filter=receivedDateTime ge ...` = **every folder** except Junk Email, Deleted Items and Drafts (ids found once per hour per mailbox, 3 calls) and any `isDraft`. **Sent Items and Archive are read.** [code] | **one folder**: the folder the person is looking at (the web always sends `folder`; with none the API falls back to the Inbox, after a full `folders()` listing). Calls: folder resource (`unreadItemCount`) + that folder's messages newer than the token. [code] |
| Gmail | `history.list` (messageAdded, whole mailbox, no `labelId`) and, for the first read, `messages.list q="after:<t> -in:chats -in:drafts"`. Skips messages carrying the labels DRAFT, SPAM, TRASH, CHAT. **SENT and every user label are read.** [code] | **one label**: the one in view (`labels.get` for `messagesUnread`, then `history.list` with `labelId=<that label>`). [code] |
| IMAP | **INBOX only** (`examine('INBOX')`, `UID SEARCH` after the last UID). The cursor is one UID plus the UIDVALIDITY. [code] | **one folder**: the one in view (`STATUS (UIDNEXT UIDVALIDITY UNSEEN)`, and `EXAMINE` + `UID SEARCH` only when UIDNEXT moved). [code] |

Finding in one line: **P3 is already how Microsoft 365 and Gmail behave** (plus they also read Sent, which P3 excludes). **Only IMAP differs** (INBOX only).

Sent mail is harmless today: the sorter's first rule is `own_mail` (sender equals the mailbox address, class "none", `packages/intake/src/sort/sort.ts`) [code]. A mail sent from another address of the same person (an alias, a shared mailbox) is not caught by that rule [unverified whether it matters].

## 2. A customer's mail that the user's own mailbox rule moves into a subfolder on arrival

| | Does intake see it? | Does the sorter judge it? | Does the list show it? | Does the new-mail pill notice it? |
|---|---|---|---|---|
| Microsoft 365 (an Inbox rule "move to folder X") | **Yes.** The rule runs at delivery, the message sits in X, and `/me/messages` covers X. It is read unless the rule's target is Junk, Deleted Items or Drafts. [code; rule timing unverified] | Yes, the same rules as any mail; an RFQ becomes a card. | Only when the person opens folder X (it is not in the Inbox list). In X it carries the live "Possible RFQ" mark or the RFQ mark. [code: `marksForPage`] | **No**, unless the person is looking at X. The check reads the viewed folder only. |
| Gmail (a filter "skip the Inbox, apply label X") | **Yes.** The message arrives in the mailbox with label X and no INBOX label; `history.list` without `labelId` reports it. Not read when the filter deletes it (TRASH) or marks it spam (SPAM). [code] | Yes. | Only when the person opens label X; marks as above. | **No**, unless viewing label X. The Inbox check uses `labelId=INBOX`. |
| IMAP (a server-side Sieve or similar rule, delivered straight into folder X) | **No.** Only INBOX is examined. | **Never.** No ledger row, no card. | Folder X is listed when opened, but a row outside INBOX gets **no mark at all** (`intakeIdOf` returns null for any IMAP folder but INBOX) [code]. | No, unless viewing X. |
| IMAP (a rule run by the person's own mail program after download) | Only if intake polled before the program moved it (30 s window); then the mail has left INBOX and, after the move, a new UID in X is never read. Otherwise no. [unverified; depends on the program] | Possibly, by luck. | As above. | No. |

So today a customer RFQ filed by a rule is **missed silently for IMAP only**; for Microsoft 365 and Gmail it becomes a card but the inbox's new-mail pill does not announce it (the card and "To do" do).

## 3. Cost: assumptions

A mailbox with **20 folders**: Inbox, Sent, Drafts, Deleted, Junk and 15 others, all top level. P3 therefore reads 16 folders (Inbox + 15). Each extra parent folder with subfolders adds one `childFolders` call on Microsoft 365 (the inbox port already does that, up to 20) and nothing on Gmail. A mailbox with no new mail ("idle"); every new mail then costs: Microsoft 2 calls (`messages/{id}?$select=...` and `/$value`), Gmail 1 call at 60 quota units (`messages.get format=raw`), IMAP a `UID FETCH` of the header and one of the body.

Daily figures: 60 s check = 1,440 per day per open inbox; 30 s poll = 2,880 per day per mailbox.

## 4. Cost per provider

### Microsoft 365 (Graph)

Limits [docs, checked 5 Dec 2026]: per app and mailbox **10,000 requests per 10 minutes**, **4 concurrent requests**, 150 MB of uploads per 5 minutes; over the limit Graph answers 429 with `Retry-After`. https://learn.microsoft.com/en-us/graph/throttling-limits#outlook-service-limits and https://learn.microsoft.com/en-us/graph/throttling . The code already retries a throttled GET (`GRAPH_RETRIES`, waits `Retry-After`, capped at 10 s) [code].

| | Calls now | Calls for P3 done the cheap way (what the code already does) | Calls for P3 done per folder with delta |
|---|---|---|---|
| Intake poll (30 s) | 2 (`/me`, one `/me/messages` page) = 5,760/day; + 3 calls an hour for the skip-folder ids | **same: 2** (add Sent Items to the skip list: 4 lookups an hour) | 1 `/me` + 1 `mailFolders` + 16 `messages/delta` = **18** = 51,840/day; **360 per 10 min = 3.6 %** of the cap |
| New-mail check (60 s) | 2 (folder + folder messages) = 2,880/day | 2 (one `/me/messages` `$select=id,parentFolderId` for "anything new anywhere" + the folder resource for the unread count of the folder in view) | 1 `mailFolders` (unread counts of all 16, top level) + 16 `messages/delta` = **17**; 170 per 10 min = 1.7 % |

Notes: `delta` needs a stored `deltaToken` per folder (a new cursor shape; the `mailbox.cursor` text column could hold a JSON map, **[unverified]** whether it is wide enough) and a first full pass per folder. The single `/me/messages?$filter=receivedDateTime ge ...` the code uses needs neither. Docs: https://learn.microsoft.com/en-us/graph/api/user-list-mailfolders , https://learn.microsoft.com/en-us/graph/api/message-delta , https://learn.microsoft.com/en-us/graph/api/user-list-messages . Sequential calls keep within the 4-concurrent limit.

### Gmail

Gmail has labels, not folders: one message carries several (INBOX, CATEGORY_PROMOTIONS, UNREAD, IMPORTANT, STARRED, a user label...). "Every folder except Sent, Drafts, Deleted and Junk" means **a message that carries none of SENT, DRAFT, TRASH, SPAM** (the code also drops CHAT). Everything else, including a message that carries only a user label because a filter skipped the Inbox, is read. As a query: `-in:sent -in:drafts -in:trash -in:spam` (`in:trash` and `in:spam` are also excluded by default unless `includeSpamTrash=true`) [docs: https://support.google.com/mail/answer/7190 , unverified for the exact default]. One hazard: a mail the person sent to themselves carries SENT and INBOX; `-in:sent` would drop it.

Limits [docs, checked 5 Dec 2026, https://developers.google.com/workspace/gmail/api/guides/quotas]: **6,000 quota units per minute per user per project** (1,200,000 per project). Units: `getProfile` 1, `labels.get` 1, `labels.list` 1, `history.list` 2, `messages.list` 5, **`messages.get` 20, and 60 when `format` is `full`, `raw` or `html`**. Intake reads with `format=raw`: **60 units a mail**, so 100 mails in a minute is the whole per-user allowance (a first-read backfill of 5,000 mails is 300,000 units, at least 50 minutes at the cap). This is not caused by P3; it is a finding about today [the code's handling of a Gmail 429 was not checked: `request()` throws a plain error and the poll backs off].

| | Units now | P3 |
|---|---|---|
| Intake poll (30 s) | `getProfile` 1 + `history.list` 2 = **3** = 6 per minute (0.1 % of the cap); 8,640 per day | **unchanged**: history already covers every label. A first read by `messages.list` with the query above is 5 units a page of 100 |
| New-mail check (60 s) | `labels.get` 1 + `history.list` 2 = **3** per minute (0.05 %); 4,320 per day (the first call is `getProfile` 1) | to cover all 16 labels' unread counts: 16 `labels.get` + 1 `history.list` (no `labelId`) = **18** per minute (0.3 %); 25,920 per day. Or keep 3 and add nothing |

Docs: https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.history/list , https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.labels/get , https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/list .

### IMAP

No provider-wide quota in the standard; servers set their own limits on logins, connections and bandwidth, and they differ [unverified for any named provider; check the customer's server]. The code opens **a new connection and logs in for every poll and every check** [code: `openImap` per call, `this.with`].

Commands (one connection each time):

| | Now | P3 (16 folders) |
|---|---|---|
| Intake poll (30 s) | connect, (STARTTLS), CAPABILITY, LOGIN, EXAMINE INBOX, UID SEARCH, (FETCH if new), LOGOUT = about **6** idle = 17,280/day | connect, CAPABILITY, LOGIN, **LIST** (1), **STATUS x 16** (UIDNEXT UIDVALIDITY; 16), then EXAMINE + UID SEARCH for the folders where UIDNEXT moved (2 each), LOGOUT = about **21** idle = 60,480/day, 2,880 logins either way |
| New-mail check (60 s) | connect, LOGIN, STATUS, LOGOUT = about **4** = 5,760/day | connect, LOGIN, LIST, STATUS x 16, LOGOUT = about **19** = 27,360/day (or keep the one-folder check at 4) |

Reductions [unverified server support]: LIST cached for an hour (-1); `LIST ... RETURN (STATUS (...))` (RFC 5819) folds LIST and the 16 STATUS into one command; special-use flags `\Sent \Drafts \Trash \Junk` (RFC 6154) identify the four excluded folders, with the name guesses the code already uses in `findSentFolder` as a fallback; a multi-mailbox SEARCH (RFC 7377 MULTISEARCH) is rarely offered. The cursor must become one UID and UIDVALIDITY per folder, and a new folder (or a changed UIDVALIDITY) starts that folder from the window start (the handler is idempotent, so a re-read is safe). Gmail and Microsoft mailboxes connected over IMAP also expose "[Gmail]/All Mail"-style folders: reading every non-excluded folder there would read a mail several times [unverified; the ledger's unique message key makes it harmless, but not free].
Docs: https://www.rfc-editor.org/rfc/rfc3501 (LIST, STATUS, EXAMINE), https://www.rfc-editor.org/rfc/rfc5819 , https://www.rfc-editor.org/rfc/rfc6154 , https://www.rfc-editor.org/rfc/rfc7377 .

## 5. Summary of numbers (20 folders, idle)

| Provider | Intake poll now, per 30 s | Intake poll P3 | Check now, per 60 s | Check over 16 folders |
|---|---|---|---|---|
| Microsoft 365 | 2 calls | 2 (cheap) or 18 (delta) | 2 calls | 2 (cheap) or 17 (delta) |
| Gmail | 3 units | 3 units | 3 units | 18 units |
| IMAP | about 6 commands | about 21 | about 4 | about 19 |

Against the limits: Microsoft 3.6 % of the 10-minute cap in the worst case; Gmail 0.3 % of the per-minute cap; IMAP depends on the customer's server.

## 6. Recommendation for the owner

1. **Rule yes on P3 for intake, as "no change" for Microsoft 365 and Gmail** (they already read every folder except the junk, deleted and drafts ones) and add Sent Items / the SENT label to the skip list so the rule is the stated one. Cost: about one more lookup an hour.
2. **Build P3 for IMAP only**: LIST once an hour, STATUS per folder on each poll, special-use flags first and names as fallback, one cursor per folder. About 15 more commands per poll. To keep the load low, poll IMAP every 60 s instead of 30 s (decision for the owner; it halves the cost and delays an IMAP RFQ by up to 30 s more). This is the only provider where a rule-moved customer mail is lost today.
3. **Leave the new-mail pill as it is** (the folder in view, 60 s). Widening it to every folder costs 17 to 19 calls a minute per open inbox on every provider for a pill the person can do without; the RFQ card and "To do" already announce an RFQ that arrived in a subfolder. If the owner wants the pill to cover subfolders, use the cheap Microsoft form (2 calls) and the Gmail form (18 units); IMAP is the expensive one.
4. State the rule the owner is accepting in plain words: *"RFQs are found in every folder except Sent, Drafts, Deleted and Junk; the Inbox list and its new-mail pill show the folder you are looking at."*

Unverified and worth a real-mailbox check at the end: that an Exchange Online rule delivers straight to the subfolder (Microsoft), that a Gmail "skip the Inbox" filter mail appears in `history.list messagesAdded` with its user label (Gmail), the Sieve/IMAP behaviour, the IMAP servers' login and connection limits, and the length of the `mailbox.cursor` column for a per-folder IMAP cursor.
