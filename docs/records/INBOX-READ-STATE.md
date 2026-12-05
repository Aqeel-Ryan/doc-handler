# The read-state rule (decision 31), and how the live mail port reads each provider

Written 5 Dec 2026, step 3a (backend of the email-first inbox). The rule, from `docs/DECISIONS.md`:

> **31.** MARSA never changes a mail's read state by reading it. A mail becomes read only when the user opens it or marks it.

"Opens it" means the person's own click on the message in MARSA's inbox, which the web turns into the explicit call `POST /inbox/:mailboxId/messages/:id/read`. A `GET` of a message never does it, and neither does the intake sync.

## What the rule means in code

| | Reading (the inbox `GET` routes and the intake sync) | The person's explicit change (`POST .../read, unread, flag, unflag, archive`) |
|---|---|---|
| **IMAP** | `EXAMINE` (read-only) only; bodies and parts with `BODY.PEEK[...]` only (the list preview is `BODY.PEEK[TEXT]<0.1500>`); counts with `STATUS (MESSAGES UNSEEN)`; search with `UID SEARCH`. The client's command door (`assertImapCommandAllowed`, `packages/mail/src/imap.ts`) refuses `SELECT`, `STORE`, a bare `BODY[]`, `RFC822`, `MOVE`, `COPY`, `EXPUNGE` before a byte leaves the process. | A separate client opened with `mayManage` (only `@spot/mail/manage` does that): `SELECT`, then `UID STORE n +FLAGS.SILENT (\Seen)` / `-FLAGS.SILENT (\Seen)`, `(\Flagged)`, and for archive `UID MOVE n "<Archive>"` (else `UID COPY`, `UID STORE (\Deleted)` and `UID EXPUNGE n` of that one UID, needs UIDPLUS). One message at a time; never a range, never a plain `EXPUNGE`. The Archive folder is the one flagged `\Archive` or named Archive; none: a plain 409. |
| **Microsoft 365 (Graph)** | `GET` only. `GET /me/messages/{id}` does **not** mark a message read (only a client that opens it, or a `PATCH` of `isRead`, does). The shared Graph door refuses every other method. | `PATCH /me/messages/{id}` with only `isRead` or `flag`, and `POST /me/messages/{id}/move` to the well-known `archive` folder. Needs `Mail.ReadWrite`. |
| **Gmail** | `GET` only: `messages.list`, `messages.get` (`format=metadata` and `format=raw`), `threads.get`, `labels.list`, `labels.get`. `messages.get` does **not** remove the `UNREAD` label. | `POST /messages/{id}/modify` touching only `UNREAD`, `STARRED` and (archive) removing `INBOX`; never adding `INBOX`, never `TRASH` or any other label. Needs `gmail.modify`. |

The writes need three things at once: the mailbox's recorded **tier** is `manage` (migration `0037`, `mailbox.mail_tier`: what was granted, `read` or `manage`; recorded at connection from the granted scopes), the mailbox is **personal** (the common mailbox is shared, so one person's click never changes it for everyone: a database check keeps it on `read`), and a **grant made by a person's click** (`ManageGrant`, only `manage.ts` makes one). Otherwise the answer is a plain `409`: "This mailbox is connected read-only." (English and Arabic). A provider that refuses with 403 gives the same answer.

Nothing is sent, deleted or moved to the Trash by any of this. Sending stays behind the one Send route (decision 5).

## The existing intake sync: audited

Audited: `packages/mail/src/sync/{readers,poll,item,store}.ts`, `packages/mail/src/{imap,google,microsoft}.ts`, `fetchOriginal` and the IMAP, Gmail and Graph calls reachable from `apps/worker` and `packages/intake`.

Found marking mail read: **nothing.** IMAP already used `EXAMINE` and `BODY.PEEK[]` behind a whitelist; Gmail read `messages.get?format=raw` and Graph `GET /me/messages/{id}/$value`, behind GET-only doors. What this step changed there:
- the proof is now at the wire, per provider (below), where before only the door's text was unit-tested;
- the IMAP fake models a careless client (a non-`PEEK` body fetch on a read-write folder sets `\Seen`), so a regression would fail;
- one hardening: Gmail requests had no timeout; they now stop after `GMAIL_TIMEOUT_MS` (default 20 s).
What the intake stores is unchanged (step 3b re-sorts mail by rules).

## Test evidence (all against the in-process fakes; no real Microsoft, Google or IMAP account, no model call)

`packages/mail/test/inbox-read-state.db.test.ts` (21 tests: 7 for each of `microsoft`, `google`, `imap`), with the fake Graph, fake Gmail and fake IMAP server (`packages/mail/test/fake-*.ts`, extended with state: read, flag, labels, folders, search, attachments, `PATCH`, move, `modify`, `UID STORE`, `UID MOVE`):
- **(a) reads through the inbox port** (folders, list, search, message, conversation, attachment): all 3 mails still unread in the fake; the Graph and Gmail fakes saw no non-GET request; the IMAP wire shows only `CAPABILITY LOGIN LIST STATUS EXAMINE UID SEARCH UID FETCH LOGOUT`, every `UID FETCH` carries `BODY.PEEK`, none a bare `BODY[` or `RFC822`; the folder's unread count equals the fake's own.
- **(b) the intake sync** (`pollMailbox`, 3 new mails delivered, an attachment's bytes read): same assertions.
- **The person's own call:** read (count 3 to 2), unread (back to 3), flag, unflag, archive, per provider, with the fake's state asserted each time.
- **Read tier, or a provider grant that is read-only** (Graph 403, Gmail 403): refused, mailbox untouched. **Common mailbox:** the database refuses the manage tier; a call is refused.
- **Gone, down, refused:** an id that no longer exists is "not found"; a provider that is down (503s, a closed IMAP server, a slow call past the deadline) is "unavailable"; a refused token marks the mailbox "reconnect needed".

`apps/api/test/inbox-api.db.test.ts` (19 tests): the same, over HTTP through the real routes, plus: pages and cursors, search, thread, attachment headers (download by default, `Content-Disposition: attachment`, `nosniff`, `no-store`, a CSP that loads nothing; inline only for a picture or PDF judged by its bytes), the malware scan (a refused file is a 422), CSRF on every change, `Cache-Control: no-store` on every answer, the 404 for everyone who may not read the mailbox (another coordinator, the Manager, a plain Owner, the Admin, another company), and a check that after a full read nothing of a mail is in any database row.

Also: `packages/mail/test/inbox-sanitize.unit.test.ts` (24 XSS payloads and the image rule), `inbox-door.unit.test.ts` (the IMAP door, the Graph and Gmail grants), `apps/api/test/no-auto-send.unit.test.ts` (the write calls live only in `packages/mail/src/inbox/manage.ts`, imported only by the inbox routes; the read port and the sync hold none of the write words; the worker, intake, Aqeel and WhatsApp cannot reach it), and the access walk (`access-walk.db.test.ts`, `access-walk-ids.db.test.ts`, `limits.db.test.ts`).

## Not stored, not cached

Subjects, senders, previews and bodies are fetched from the provider for the one request and returned to the signed-in person: no table, no log line, no file, no cassette, no server cache (not even the allowed 60-second one). Every answer carries `Cache-Control: no-store`. Attachment bytes pass through memory only, after the same malware scan stored files get (fail closed: no scanner or no answer means nothing is sent). The only per-mailbox thing the process remembers is what it already did: Graph's folder ids for junk, deleted and drafts (hour-long, no mail text). The mailbox row's own state (tier, cursor, status) is the only thing written.

## Limits

25 mails a page (50 at most); 160-character preview; search text 100 characters; a message of 25 MB or more is not opened here; 25 MB per attachment; 30 messages per conversation; HTML 600,000 characters; inline pictures 1 MB each and 4 MB in all; each request 25 seconds at the most (`INBOX_DEADLINE_MS`); Graph's own timeout and retry rules (`GRAPH_TIMEOUT_MS`, `GRAPH_RETRIES`) apply under it. Rate limits per person: lists 120 a minute, opening 240 a minute, attachments 60 a minute, changes 300 per 10 minutes (`apps/api/src/common/rate-limit.guard.ts`).

## What is approximate, on purpose

- **IMAP "has attachments"** is read from the top-level content type (`multipart/mixed` or `signed`): a mail with no attachment sent as `multipart/mixed` shows a paperclip. The full mail, when opened, lists what is really attached. (A `BODYSTRUCTURE` fetch would be exact and costs more per row.)
- **Gmail "has attachments"** is the same rule on the message's top-level MIME type.
- **IMAP conversations** are found by `SEARCH` on Message-ID, References and In-Reply-To in the Inbox and the Sent folder (the IMAP `THREAD` command is not on every server). A thread whose root is in another folder shows what is in these two.
- **Graph search** returns its own relevance order and cannot be paged with `$skip`: each page is shown newest first, and the next page follows Graph's own link.
- **Graph folders**: the top level and one level of subfolders.


## Step 3b additions (5 Dec 2026)

**"What changed" never marks anything read.** `GET /inbox/:mailboxId/changes` (polled every 60 s while the inbox is open) uses only reads: Graph `GET` of the folder resource and of the folder's messages with `$select=id,receivedDateTime`; Gmail `GET` of the label resource and `users.history.list` (or `users.getProfile`); IMAP `STATUS (UIDNEXT UIDVALIDITY UNSEEN)` and, when UIDNEXT moved, `EXAMINE` and `UID SEARCH`. Proof per provider: `packages/mail/test/inbox-changes.db.test.ts`.
**"Open in Outlook".** Microsoft Graph's message resource has the property **`webLink`**: "The URL to open the message in Outlook on the web" (https://learn.microsoft.com/en-us/graph/api/resources/message). The Graph read port requests it with `$select` and returns it as `webLink` on the message, only when it is an https URL on an Outlook or Office host (never http, never a password in the URL, never another host). It is returned for meeting invitations too (they are messages). Gmail documents no stable per-message link (https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages), so none is returned; IMAP has none. The link is never stored.

## PDF "View" (step 3b web, 5 Dec 2026)

Checked in a browser (`e2e/specs/inbox-pdf.spec.ts`, Chromium in its new headless mode, through the real web proxy): "View" on a PDF attachment opens a new tab that draws the page, for a text PDF and for a scanned (image-only) PDF; a screenshot's pixels show a white page with ink on it, and a blank page fails the same check. The inline response keeps `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'; sandbox`, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store` and byte-sniffing: that policy did NOT blank Chrome's viewer here (Chrome 158 and Playwright's Chromium 1243, top-level tab), so it was not relaxed. Not checked: Safari and Firefox. What does fail: Playwright's default headless shell has no PDF viewer at all (the PDF becomes a download), so the spec asks for the full Chromium. HTML and SVG are never shown inline (a non-picture, non-PDF file is a download whatever `view=1` says; tested).

