# The Inbox: plan (documents only, no code written)

Written 5 Dec 2026 against the owner's Inbox spec (decisions 11, 13, 18, 23 to 29 in `docs/DECISIONS.md`). Companion plans: `docs/plans/ROLES.md` (roles, signs, approvals), `docs/plans/LEARNING.md`, `docs/plans/AFTER-WON.md`. Tags: **[verified]** = read in the file or the provider page named; **[unverified]** = recalled, inferred, or the page could not be read in full. Platform claims were checked on 5 Dec 2026 against the provider pages linked in section 18; where a page did not settle a claim it is marked.

Files read: `docs/DECISIONS.md`, `docs/plans/{ROLES,LEARNING}.md`, `docs/records/{DRIFT-AUDIT,MODEL-RECORDING-COST}.md`, `docs/END-CHECKLIST.md` (3.1, 3.2), `packages/mail/src/{google,microsoft,imap,mailboxes,mailbox-core,send-door,sync/*}.ts`, `packages/intake/src/{read/triage,read/enquiry,service/inbound}.ts`, `packages/llm/src/prices.ts`, `packages/db/migrations/{0001,0003}*.sql`, `apps/worker/src/main.ts`, `apps/web/app/(app)/{rfqs,triage}`, `apps/web/components/{layout,features/triage,features/rfqs}`, `apps/web/app/globals.css`.

**Checked against DECISIONS.md.** Conflicts found in the code as it stands (the plan fixes each):
- Decision 13: every mail, including "noise", gets an `inbound_ledger` row with sender and subject (`inbound.ts:124-126,295`; table `0003_intake.sql`), and "Not read as RFQs" lists it. The plan stores nothing for Other.
- Decision 25: the mail package is read-only by design (Gmail write whitelist allows only `POST .../messages/send`, `google.ts:10,160`; Graph asks only `Mail.Read`, `Mail.Send`, `microsoft.ts:18-22`; IMAP opens read-only, `imap.ts:365`; the common mailbox never sends, table check `mailbox_common_never_sends`). A mail client needs write scopes (section 7).
- Decision 12 and the role definitions: nothing new conflicts; section 14 keeps the visibility rules.
No other conflict. **Not covered by a decision (for the owner to accept, section 19):** sending ordinary (non-RFQ) mail from the product; changing mail state (read, flag, archive) in the user's provider mailbox; the 8 signals' stored fields.

---

## Revised scope (5 Dec 2026, third batch)

The owner's third-batch rulings (decisions 13, 30 to 35 and the "other third-batch rulings" line in `docs/DECISIONS.md`) make the Inbox simpler. They replace the sections marked **SUPERSEDED** below; those sections stay for the record. What now holds:

- **One ordinary list**, in the mailbox's own order. No "Partners" or "Other" group. Mail of one RFQ is bunched per RFQ; nothing else is grouped. The right-hand panel ("What Aqeel found") shows only for RFQ mail.
- **"Possible RFQ" mark** on a mail with a sign of being an RFQ that was not read as one. Selecting it shows a short panel with "Make an RFQ from it" and "Not for us". This replaces "Mail that needs a person" and "Not read as RFQs". "To do" holds only RFQ work waiting on this user.
- **Sorting is by rules**: subject, sender and conversation first; the body is opened by the rules only when those do not settle it. The model reads only RFQ mail.
- **Nothing is stored about non-RFQ mail**: no ledger row for it (intake stops writing one), and the sender and subject already stored on old non-RFQ rows (`outcome='noise'` and the like) are purged once (this is Q4, now decided by decision 13).
- **Read state is never changed by reading** (decision 31). Each provider is read without marking: Graph `GET /me/messages/{id}` does not set `isRead`; Gmail `messages.get` does not remove `UNREAD`; IMAP uses `BODY.PEEK[]`, never `BODY[]`. A mail becomes read only when the user opens it in the product or marks it (a single-id write, so the Manage tier of section 7 is needed for that). A test per provider fetches a mail and checks the flag is unchanged.
- **Out (decision 35)**: calendar, mail rules, contact sync, offline use, categories, shared calendars. A meeting invitation shows as an ordinary mail with an "Open in Outlook" link. Q1 is answered.
- **Social-intelligence signals reduced** to what the panel needs: the RFQ's state with who is waiting on whom (signal 2) and one next-step button (signal 8, `nextStep()`), with signal 1 (who is who) only as far as the panel needs it to name the party. Signals 3 to 7 and the proposals P1 to P8 wait for the owner's word. Never about price (decision 19) still holds.
- **Sending**: RFQ mail goes through the one Send route with every check; other mail is sent plainly by the second door of section 10 (unchanged).
- **Real-time sync** (webhooks, Pub/Sub, IDLE, SSE) is not in this scope: the 30-second poll and a refresh on open and on action are enough for the first version.

### New sizes (one developer, days include tests; provider verification and native Arabic review are outside)

| Step | Work | Days | State (5 Dec 2026) |
|---|---|---|---|
| 3a | Inbox list and conversation live from the mailbox, with the read-state rule (live mail port, tier and consent, single-list shell, conversation pane, search, RTL and responsive, read-state tests) | 20 | done |
| 3b | RFQ bunching and the "What Aqeel found" panel with "Possible RFQ": backend (`rfq_mail_ref`, bunch API, To-do query, rules-first sorting, no storage of ordinary mail, purge, the panel, `nextStep()`, who waits on whom, quiet alerts, change polling, `webLink`) about 7; web (RFQ chip and bunches, panel, Possible RFQ buttons with Undo, To do, new-mail pill and polling, Open in Outlook, mood labels and their one wiring, PDF "View" check, English and Arabic specs, clean-up of the old triage screens) about 5 | 12 | **done** (planned 12, took 12) |
| 3c | Reply, reply all, forward, new mail, attachments, drafts, signature: RFQ mail through the one Send route, other mail through the plain door with its guard and the extended no-auto-send test, 8 (the original 3c, unchanged). **Added 5 Dec 2026 (fourth batch), not in the 8:** (a) **the consent flow for the manage permissions** (moved here from 3a by the owner's ruling on step 3a: Microsoft `Mail.ReadWrite`, Google `gmail.modify`, and for IMAP the explicit opt-in by that mailbox's own user; "Reconnect to allow changes", the Admin's Mail tier raised, the admin-consent-required and Gmail-internal-only cases, English and Arabic, specs) 3; (b) **each coordinator's own footer, decision 36** (their details, the company's details and a logo they upload themselves; a table and the file store for the logo, the upload and preview screen in English and Arabic, the footer on every mail the product drafts: RFQ drafts, replies, forwards and new mail, through both Send doors, the logo inlined; until ask-once choice 9 exists it goes on everything; it replaces the plain signature line, which is why 1 of its 4 days is the signature work already in the 8) 4 less 1 = 3 | 14 | done (6 Dec 2026: part 1 the backend and the consent flow, part 2 the footer, part 3 the web screens) |
| 3d | The ask-once mechanism (8 starting questions, English and Arabic) and the two review screens inside the panel 10; then count the clicks by running the three journeys of section 17 (counter, budget test) 2 | 12 | remains |
| | Keyboard shortcuts, accessibility pass, e2e rework 3; performance guard (quota, throttling priority) 1 | 4 | remains |
| | **New total** | **62** | 46 done, **16 remain** (3d 12, shortcuts and performance 4) |

**Notes on the sizes (5 Dec 2026, after step 3b; 3c marked done 6 Dec 2026, remaining 16 of 62).**
- **3c re-sized from 8 to 14 days.** The 8 days never held the consent flow for the manage permissions or the footers of decision 36 (the row named only the signature). Confirmed by reading the 3c row as it stood and the fourth-batch ruling that moved the consent flow to 3c. Estimates: consent flow 3 days (Microsoft 1.5, Google 1, IMAP opt-in 0.5, with the Admin screen copy and specs shared across them), footer 4 days less 1 for the signature work it replaces. [estimate, not measured]
- **Effect on 3d: none.** The 3d row (the ask-once mechanism with its 8 starting questions, the two review screens, the click count) never contained consent work, so there is nothing to take out of its 12 days. The consent flow had been priced inside item 3 of the superseded table ("Tier model, consent and reconnect UX, Admin Mail tier", 3 days), which sat in 3a; the tier model and the Admin setting were built there (migration 0037), the consent flow was not, and 3a's 20 days stay as spent. So the whole of the consent work is new to 3c: **total 56 to 62, remaining 24 to 30.** Ask-once choice 9 (footer on replies and forwards or only on new mail) stays in 3d's ask-once list.
- **Step-3b follow-ups F1 to F6** (the code, fixtures, records and documents asked for after the step 3b report: the folders report F3, the skipped tests F4 and the migrations audit F5 are documents and one test, about 1.5 days; F1, F2 and F6 are the code and fixtures work of the same round, about 2.5 days [estimate; the author of this note did not see F1, F2 or F6]) take **about 4 days** in all. They are **not in 56 or 62**, like the proposals; if they are charged to the plan, the remaining 30 days become 34.

Against the 88-day plan (section 17) this drops 26 days (32 before the consent flow and the footers were added to 3c): real-time sync (8), signals 3 to 7 (about 11 of the 16), the Partners and Other groups and the "This is an RFQ" recovery path for Other (part of items 1 and 5, about 4), single-key shortcuts beyond the basics and some migration work (about 3), and the leaner shell (about 6); the 12 days of proposals P1 to P8 are also out and are not part of either total. Build order: 3a, 3b, 3c, 3d as the owner ordered; roles and signs from `docs/plans/ROLES.md` (items 1 to 5) remain a prerequisite. Section 17's click target (7/8/8 or fewer) is unchanged and is measured at the end of 3d.

---

## 1. What exists today (the starting point) [verified unless marked]

- Reading: a worker pass `poll` every 30 s (`WORKER_POLL_SECONDS`, `apps/worker/src/main.ts:29`) calls `pollMailbox` per mailbox. Gmail reads by history id (`messageAdded` only; first read by `q=after:`), Microsoft by `GET /me/messages?$filter=receivedDateTime ge ...` (no delta, no webhook), IMAP by the last INBOX UID plus UIDVALIDITY. No push anywhere. Each mail goes in memory to a handler; the mailbox row keeps cursor, counters, errors. A daily cap (default 500 per mailbox) stops reading.
- Mail bodies are fetched again on demand by provider id (`fetchOriginal`, "Show mail"), never stored.
- Intake is already rules first: `noiseReason`, `looksLikeEnquiry`, `mightBeEnquiry` (`triage.ts`, `enquiry.ts:218`); the model is called only when "the cheap gate says it could be an enquiry" (`enquiry.ts` header comment), with at most 8,000 characters of text (`enquiry.ts:198`). Link-first (thread and Message-ID hashes in `rfq_mail_link`, reference in subject) runs before any reading (`inbound.ts:~130-165`).
- Stored per mail today: `inbound_ledger` (hash of provider id, `from_addr`, `subject` up to 300, time, outcome, reason) for ALL mail; `triage_item` (sender, name, subject, `provider_ref`, kind, state) for cards; `rfq_mail_link` (hashes only); `rfq_message` (our own drafts and sent mail, body stored: it is our text).
- Scopes today: Microsoft `openid email offline_access User.Read Mail.Read`, plus `Mail.Send` as a separate consent; Google `openid email gmail.readonly`, plus `gmail.send` separately. Sending uses Graph `sendMail` with the MIME we built (code comment: creating a message first would need `Mail.ReadWrite`, which is not asked), Gmail `messages.send`, or SMTP plus an APPEND to Sent for IMAP.
- Web: `/rfqs` is the home (board, banners, Mine/Unassigned/Passed on, To do/All); `/rfqs/[id]` is the long RFQ page that stacks `RfqActions`, `Lanes`, `Drafts`, `Sourcing` (836 lines), `ComparePanel`, `Quotation`, `ApprovalPanel`, `OutcomePanel`; `/triage` holds the cards and the "Not read as RFQs" list. Design tokens are in `globals.css` (`--ground --surface --ink --accent #0B6B73 --need-bg --wait-bg --ok-bg --chip-bg --focus --r-card 16px --control 44px`; `<html dir="rtl">` already follows the language, `app/layout.tsx:18`). The three-pane layout uses these tokens only.

## 2. The product in one paragraph

The Inbox (`/inbox`) is the coordinator's home. Three panes: list (To do / All, search, bunched by group), conversation (reply, reply all, forward in place), and "What Aqeel found" (the fields read, what is missing, one next-step button). The two merged review screens of decision 23 open from that button. Mail that is not business (Other) is shown live from the user's own mailbox and the product keeps nothing about it. The RFQ page `/rfqs/[id]` stays as the full workspace and as every deep link (alerts, Aqeel cards, links in drafts). Managers keep `/rfqs` (RFQs, not mail; plus approvals); the Admin sees no mail; the Owner sees reports.

## 3. Groups ("bunches") and how mail gets in

> **SUPERSEDED (5 Dec 2026, third batch): no Partners or Other groups and no Possible RFQs group; one list, RFQ mail bunched per RFQ, a "Possible RFQ" mark inside the list (decisions 13, 30). Plan A (rules first) stands; sorting is by subject, sender and conversation, then the body.**

| Group | What it holds | Where the list comes from |
|---|---|---|
| RFQs | one bunch per RFQ: the customer's mail, partner replies, our drafts and sent mail, later WhatsApp (decision 27) | `rfq` plus `rfq_mail_ref` (section 11) plus the live thread from the provider |
| Possible RFQs | mail with a sign of business (section 4) not read as an RFQ; replaces "Mail that needs a person" and "Not read as RFQs". Items keep "Make an RFQ from it" and "Not for us" | `triage_item` (exists; gains `signs`) |
| Partners | mail from a known partner (`freight_partner.emails`) that is on no RFQ | live list, grouped at read time by sender address; nothing stored |
| Other | everything else; shown to its user only; no card, alert, review or learning (decision 13) | live list; nothing stored |

**Sign-up path, plan A (recommended, rules first).** Every mail passes, in memory, an ordered rule pass at no cost: (1) link keys (thread, Message-ID, our reference in the subject: exists); (2) sender is a known customer contact, partner, or colleague (queries exist); (3) the signs of section 4. Only mail with at least one sign goes on to the existing reader (rules first, then the model through the existing gate). Mail with no sign is classified Other in memory, nothing is written, no model sees it. Automatic-mail markers alone are not a sign (they are today's `noiseReason`, which keeps winning when no sign accompanies it).

**Plan B (alternative, the model reads every mail).** Cost per 1,000 mails, from the recorded runs: run 1 of `MODEL-RECORDING-COST.md` was 69 live calls, 130,804 input and 14,612 output tokens, USD 0.020390, that is about 1,896 in and 212 out per call, USD 0.000296 per call, **about USD 0.30 per 1,000 mails** on Haiku 5.5. Price used: `packages/llm/src/prices.ts`: USD 0.10 per million input and 0.50 per million output (Haiku 5.5, "Anthropic's page as read 19 to 21 Nov 2026"; not re-read today [unverified]). Long mail (the 8,000-character cap is about 2,000 tokens, plus the instruction) is about USD 0.38 per 1,000. On Sonnet 5.5 at USD 2 and 10 per million (same file): about USD 6 per 1,000. These recordings are synthetic enquiries (76 cases), so real personal mail will differ [unverified]; attachments are excluded (the reader can add up to 5 files of 20,000 characters, `inbound.ts` attachment branch). Plan A's cost is the same call count times the share of mail with a sign: if 10 to 25 percent of a coordinator's mail shows a sign [assumption, unmeasured], USD 0.03 to 0.08 per 1,000. **Cost is not the argument; privacy is.** Plan B would send to the model: banking and card statements, medical, HR and legal mail, family mail, one-time codes and password resets, private attachments' text; it makes decision 28's name shielding unreliable (a shield only works for names we know); it makes decision 13 ("nothing learned from Other, nobody reviews it") unenforceable in practice; and for Gmail it widens what Google's review of restricted scopes looks at (section 7; Google's Limited Use rules default to no human reading and allow transfer to a third party only to provide user-facing features with the user's consent [verified, link in section 18]). **Recommendation: plan A.**

Plan A needs the owner's ruling on one gap (Q3): a mail with no sign today is classed Other even if it IS an RFQ in unusual words ("what would it cost to bring 3 pallets"). The existing `mightBeEnquiry` is deliberately inclusive about shipping vocabulary and Arabic; reuse it as sign S1 so the miss rate is today's. Every Other item has a one-click "This is an RFQ" (acts as "Make an RFQ from it", a person's decision, logged as a review R5 in LEARNING) so a miss is recoverable. Measure the miss rate in the first two weeks with the user's consent: count only, no text [see 17].

## 4. Signs of an RFQ (owner's answer F), as a rules table

| Sign | Rule (reuse where it exists) | Counts alone? |
|---|---|---|
| S1 shipping words | `looksLikeEnquiry`, `mightBeEnquiry` word lists, English and Arabic | yes |
| S2 a route | `findRoutes` with the place resolver ("from X to Y" with a place we know) | yes |
| S3 cargo figures | the container, weight, volume, Incoterm patterns in `mightBeEnquiry` | yes |
| S4 an ask for a price | the "quote / rfq / how much / price for" pattern | yes |
| S5 known sender | `customer_contact.email` or `freight_partner.emails` match | yes |
| S6 "invoice" or "statement" words | only together with S1 to S5, or in the common mailbox | no |
| S7 the mail is only an attachment | only together with S1 to S5, or in the common mailbox | no |
| automatic-mail marker | `NO_REPLY`, `NOISE` regexes | never a sign |

The result is a small set of sign codes (`signs text[]`), stored only for mail that becomes a Possible RFQ or an RFQ (ROLES.md item 5 adds the column to `inbound_ledger`; this plan moves it to `triage_item` too). Codes only, no text.

## 5. What Other stores: nothing

> **SUPERSEDED (5 Dec 2026, third batch): widened by decision 13: nothing is stored about any non-RFQ mail, and old rows are purged of sender and subject (Q4 answered yes). See the revised scope above.**

- No `inbound_ledger` row for Other (today's rows carry sender and subject for all mail). Idempotency is not needed: the classification is a pure function with no side effects, and the cursor already prevents rereads. If the owner wants a counter, one daily integer per mailbox ("mails seen: n, with a sign: m"), no addresses.
- The list, previews, unread state, flags, folders, search and the conversation come live from the provider on every request. What the product keeps for an RFQ-linked or possible-RFQ mail: the provider ids it needs (section 11). For Other: nothing, not even ids.
- No server-side cache of Other text. The browser keeps the current page in memory only. A short-lived server cache would cut Gmail quota use (section 9) but is a copy of mail text; default no, ask in Q5.
- Aqeel has no tool that reads Other (the catalogue exposes RFQ tools only; add a test that none reads a mailbox listing).
- Existing noise rows: ROLES.md Q12 already proposes hiding them; add a one-time purge of `from_addr` and `subject` on rows with `outcome='noise'` older than the 14-day window (question Q4).

## 6. Mail client scope

> **SUPERSEDED (5 Dec 2026, third batch): Q1 answered by decision 35: the OUT list is confirmed; a meeting invitation shows as a mail with "Open in Outlook".**

**IN** (mail only): read, reply, reply all, forward, new mail, attachments (view, download, attach), search, read and unread, flag, archive, folder list, signatures, conversation view, drafts.
**OUT, for the owner's yes (Q1):** calendar, mail rules, contact sync, offline use, categories, shared calendars. Also left out unless asked: permanent delete, junk and spam handling, out-of-office settings, read receipts, S/MIME, snooze, labels editing (Gmail labels show as folders only), a second account in one window.
Notes: (a) "Signatures": Graph has no API for Outlook signatures that I could confirm [unverified]; Gmail has `settings.sendAs` signature (needs `gmail.settings.basic`, not asked here); so the product keeps its own signature text per user (a user preference, our text, not mail). (b) "Delete" as move to Trash is a tiny addition on every provider; proposal P7.

## 7. Provider permissions (least privilege), review burden, and who consents

Three tiers, asked separately so a user never grants more than the feature they switch on:

| Tier | What it lets the product do | Microsoft 365 (delegated Graph scopes) | Google (scopes) | IMAP/SMTP |
|---|---|---|---|---|
| T1 Read (today) | read, list, search, thread | `openid email offline_access User.Read Mail.Read` (`Mail.ReadBasic` is the least privileged for list and delta, but the product needs bodies: keep `Mail.Read`) | `openid email gmail.readonly` (restricted) | login with read |
| T2 Send (today, optional) | send, reply, forward | + `Mail.Send` (reply, reply all, sendMail need only this: "Mail.Send, higher privileged: not available" [verified, message-reply page]) | + `gmail.send` (sensitive) | SMTP AUTH |
| T3 Manage (new) | read/unread, flag, archive/move, drafts, folders, attachments for new mail | replace `Mail.Read` by `Mail.ReadWrite` (message update and move need it: "Mail.ReadWrite" is the only listed permission for message update [verified, message-update page]) | replace `gmail.readonly` by `gmail.modify` (restricted; "read, compose and send, not immediate permanent deletion" [verified, scopes page]; it covers send too, so T2 would be redundant for Gmail) | write rights: STORE flags, MOVE, APPEND |

Notes and burdens:
- **Microsoft.** `Mail.ReadWrite` delegated: whether it needs admin consent by default I could not confirm (the permissions reference page was too long to read in full) [unverified]; many tenants block user consent anyway (END-CHECKLIST 3.2), so plan for the tenant admin to grant once for the whole organisation. A multi-tenant app shows "unverified publisher" until publisher verification (END-CHECKLIST 3.2). Subscriptions (webhooks) need only the read scope for the resource (`Mail.Read` / `Mail.ReadBasic`) [verified, outlook-change-notifications page]. Do not request `.Shared` scopes: the common mailbox is connected as its own signed-in mailbox, as today. Do not request `MailboxSettings.ReadWrite`, `Calendars.*`, `Contacts.*`.
- **Google.** `gmail.readonly` and `gmail.modify` are both restricted; `gmail.send` is sensitive [verified]. The product is already in the restricted class today (`gmail.readonly`), so T3 changes the burden from "read" to "read and modify" rather than adding a class. If every user is inside one Google Workspace organisation and the project and consent screen are "Internal", no Google review is needed (app may still need the org admin's approval); if anyone outside connects, restricted-scope verification and a security assessment (CASA, by an approved assessor) are required, repeated "at least every 12 months", and adding a new restricted scope can need a reassessment [verified, restricted-scope page]. The page names no price [verified: not stated]; assessor fees are separate [unverified, get a quote]. A Workspace admin may also have to allow the app in Admin console API controls [unverified]. Limit-use rules: restricted data only for user-facing features; humans do not read it without the user's agreement [verified, user data policy page]. Start the verification now: END-CHECKLIST 3.1 already says "weeks".
- **IMAP/SMTP.** There are no scopes: a login is the whole mailbox, so read-only cannot be enforced on a password. Gmail IMAP needs an app password or OAuth; for Microsoft 365, Basic authentication for IMAP is disabled in all tenants and app passwords are unusable there, so M365 over IMAP must use OAuth [verified, deprecation page]; SMTP AUTH Basic is announced for retirement, timeline changing, so M365 users should use the Graph path, not IMAP/SMTP [verified, same page]. Recommendation: IMAP stays for non-Google, non-Microsoft hosts (T1 and T2 as today; T3 optional with a clear warning that the password grants full control). The current IMAP code opens read-only (`imap.ts:365`) and never writes except the Sent APPEND; T3 needs STORE, MOVE (RFC 6851) and APPEND to Drafts [unverified: server support varies].
- **What the Admin consents to / does:** Entra: grant tenant-wide consent for the Graph scopes of the tier switched on (or allow user consent), keep the client secret current; Workspace: trust the OAuth client, and keep the project Internal if possible; the Admin picks the tier company-wide (new Admin setting "Mail tier": Read / Read and send / Manage; default Read and send, today's behaviour) so the least-privilege posture is the Admin's decision, not the user's. The common mailbox stays at T1 always (it never sends and is shared; see section 13).
- The code changes: the Gmail write whitelist becomes a short allow-list (`messages/send`, `messages/{id}/modify`, `drafts*`, `threads/{id}/modify`, never `delete`); the Graph client gets PATCH, POST move, drafts, reply, replyAll, forward; each is a separate named function and the existing "no automatic send" test is extended so the new send doors are reachable only from the Send routes (section 12).

## 8. Search

- **Provider-side search (recommended).** Graph `$search` on messages: KQL properties (from, to, subject, body, attachment, hasAttachments, received, participants...), up to 1,000 results, sorted by date; the default fields are from, subject and body [verified]. Combining `$search` with `$filter`/`$orderby` on messages is not allowed as far as I recall [unverified, test]. Gmail `messages.list q=`: "same query format as the Gmail search box", and `q` cannot be used with only the `gmail.metadata` scope [verified]. IMAP `SEARCH` (server-dependent speed; body search may be slow or unsupported on some hosts) [unverified]. JMAP (RFC 8621) would give one query model but is offered by few hosts [unverified]; not planned.
- **Local index: not recommended.** An index of mail text would be a stored copy of customer mail, which the storage rule forbids (only short supporting sentences of at most 300 characters are kept) and, for Other, decision 13 forbids any storage. A narrow exception is sound and costs nothing: the search box also queries our own structured fields (RFQ reference, customer, route, partner, state) from the database, and shows those RFQ bunches above the provider's results. That index holds only fields that are already stored.
- Search chips (proposal P4): `waiting on me`, `has attachment`, `ref:`, `customer:`. Those that map to provider syntax are translated per provider.

## 9. Sync: latency, throttling, what changes

Today: polling every 30 s with a filter on received time (Graph) or history (Gmail) or UID (IMAP). It works for new mail, not for read/unread, flag or archive done elsewhere (Outlook, phone). A client needs state too.

| | Today | Planned | Limits [verified unless marked] |
|---|---|---|---|
| Microsoft | `$filter=receivedDateTime ge`, 30 s | per-folder delta on Inbox and Sent Items (`GET /me/mailFolders/{id}/messages/delta`; least privilege `Mail.ReadBasic`; filter only on `receivedDateTime`, no `$search`; read/unread changes and moves appear as extra entries, handle `@removed`); plus change-notification subscriptions on `/me/mailFolders('inbox')/messages` to trigger a delta at once | notifications: average latency under 1 min, max 3 min for messages; subscription lifetime under 7 days (10,080 minutes), under 1 day with resource data; renew by timer and handle lifecycle notifications; up to 1,000 subscriptions per mailbox; delivery needs a public HTTPS endpoint (webhook) or Event Hubs/Grid. Outlook throttling: 10,000 requests per 10 minutes and **four concurrent requests per app per mailbox**; 150 MB uploads per 5 minutes; honour `Retry-After` (the client already retries 429/5xx with `Retry-After`, `microsoft.ts:113-173`) |
| Google | history `messageAdded` only | `users.watch` to a Pub/Sub topic (grant `gmail-api-push@system.gserviceaccount.com` publish rights), then `history.list` with `messageAdded, messageDeleted, labelAdded, labelRemoved` to learn about read, star, archive | watch expires after 7 days (renew daily); at most one notification per second per user, extra dropped; notifications can be delayed or dropped, so also poll `history.list` after a quiet period [verified]. Quota: 1,200,000 units per minute per project and **6,000 per user per minute**; `messages.list` 5, `messages.get` 20 (60 for full/raw), `history.list` 2, `messages.send` 100, `messages.modify` 5, `threads.get` 40 (120 full), `watch` 100 [verified]. A list page of 25 items with `format=metadata` costs 5 + 25x20 = 505 units, so about 11 pages a minute per user: fine for one person; the cost of a store-nothing design |
| IMAP | UID poll | `IDLE` on INBOX (RFC 2177: reissue at least every 29 minutes, server pushes EXISTS/EXPUNGE/flag changes) with the poll as the fallback; `CONDSTORE/QRESYNC` (RFC 7162) for flag changes where offered [unverified per host] | one long connection per mailbox; hosts drop idle ones |

Design: the intake pass stays (it is the part that makes RFQs); a new lightweight "state" channel keeps the open Inbox page fresh through Server-Sent Events (SSE) from the API (page refetches only the changed ids). A webhook endpoint is a new public surface: it must validate the Graph `validationToken` handshake, check `clientState`, and carry no mail data (use basic notifications, not rich ones, so no mail text passes the endpoint). Fallback is always the 30-second poll, so a missed notification costs at most 30 s. The daily cap (500) must not apply to state refreshes. [All three providers' latency claims: Graph and Gmail verified above; IMAP IDLE per RFC 2177.]

## 10. Sending (decision 5: a person's click, every time)

- **Mail linked to an RFQ** (a reply in a bunch, partner request, quotation) goes through the product's one Send route (`apps/api/src/modules/send/send.controller.ts`, content hash, sanctions, address confirmation, approvals, hourly cap). Unchanged. The conversation pane's Reply on an RFQ bunch opens the existing draft (`rfq_message`), not a free editor, unless the owner decides otherwise (Q8: default: a free-form reply on an RFQ thread is allowed but still goes through the same Send route, so every check runs).
- **Ordinary mail** (Other, Partners with no RFQ, new mail) goes by a second, plain door `POST /mail/send` from the user's own mailbox only, never the common one. Microsoft: Graph `reply`, `replyAll`, `forward` (native, threads and quoting correct, Mail.Send only, saved to Sent Items automatically [verified for reply]) or `sendMail` with our MIME as today; Google: `messages.send` with `threadId` and `In-Reply-To`/`References` (as today); IMAP: SMTP plus APPEND to Sent (as today, `save_sent_copy`).
- The plain door must refuse (409 "use the RFQ route") when the thread, Message-ID, reference in the subject, or a recipient on an open RFQ thread resolves to an RFQ (`rfq_mail_link` lookup), so an RFQ mail can never skip the checks. It is imported only by the plain-send route; `apps/api/test/no-auto-send.unit.test.ts` is extended to scan it too (the worker, Aqeel and draft generator cannot reach it). Aqeel never sends ordinary mail.
- Recipients of ordinary mail are not sanctions-screened (decision 22 is about parties of an RFQ) [Q9, default: not screened].
- Replying from the common mailbox: the common mailbox never sends; a reply to common-mailbox mail goes from the user's own mailbox with the common mailbox in Cc by default (ask-once question 5, decision 18).

## 11. Data model (new migration; applied migrations are not edited)

- `rfq_mail_ref` (new): `tenant_id, rfq_id, mailbox_id, provider_id` (the provider's immutable id where offered), `message_id_header` (<=300), `thread_ref` (provider conversation/thread id, opaque), `direction` (in/out), `party` (customer/partner/colleague/other), `received_at`. Why: `rfq_mail_link` holds only hashes, so the product cannot ask the provider "show me this thread" from it; the conversation pane for an RFQ bunch (customer thread plus partner threads plus sent mail) needs the provider ids. They are identifiers, not text. For Graph use immutable ids (`Prefer: IdType="ImmutableId"`, so a move to Archive keeps the id [unverified, test]); for IMAP the UID changes on move, so fall back to a Message-ID search. Written when the mail is linked or an RFQ is made, and when we send. Not written for Other.
- `triage_item` + `signs text[]`, + `group` kept as is; states stay `open|made_rfq|not_for_us`. "Not for us" stays Undo-able for 10 minutes.
- `bunch_seen(tenant_id, user_id, bunch_key, seen_at, seen_last_ref)` (new): per user, RFQ id or triage id; powers "since you looked" and "a reply to read". No text. Needed also because the common mailbox must not be marked read for everyone (section 13).
- `todo` is not a table: it is a query over `rfq` stage/status, `rfq_message.status='draft'`, `approval_request.status='pending'` (ROLES.md 7.2), `triage_item.state='open'` and `bunch_seen`. A to-do item = (bunch, reason code, since). Counting is one SQL per tab.
- `mail_signal(tenant_id, rfq_id, message_ref_id, kind, sentence (<=300), rule_code, created_at)` (new, signal 3) and `rfq_participant(tenant_id, rfq_id, address, role, first_seen_at)` (new, signal 1). Both are removed with the RFQ's retention, never created for Other.
- `inbound_ledger`: stop writing sender/subject for outcome `noise` (and do not create a row for Other); keep the unique key for RFQ and Possible rows. `mailbox`: `tier text` (read|send|manage) per mailbox, `state_cursor` (delta link, watch history id), `push_expires_at`.
- `app_user`: `inbox_prefs jsonb` (shortcuts on/off, density, signature text, reading pane). Our own settings, not mail.
- Ask-once answers (decision 18): a code-level list with the 8 starting questions, each with its question, options and one line on what each does, in English and Arabic; answer saved per user (a `user_choice(user_id, key, value, answered_at)` table; ROLES/AQEEL plans may already define it [unverified: not found in code]).

## 12. How the three panes fit the existing RFQ page

- Route `/inbox` (with `?tab=todo|all&group=&q=&sel=`), layout `grid-template-columns: minmax(300px, 380px) 1fr minmax(280px, 340px)`, logical properties only so RTL mirrors for free. `Sidebar` gets Inbox first. `homeFor` sends a coordinator to `/inbox`; manager to `/rfqs`; owner to `/reports`; admin to `/team`.
- The RFQ page stays at `/rfqs/[id]`: every alert, Aqeel card and email link points there, and from the right pane "Open" goes there. The long page keeps `Sourcing`, `ComparePanel`, `OutcomePanel`, `Lanes`, `RfqEdit`, hand-over. `/rfqs` (the board) stays for managers (RFQs of their coordinators, read-only, with approvals) and as "All RFQs" search for coordinators. `/triage` and the ignored list redirect to `/inbox?group=possible`.
- **The two review screens** reuse the existing components (they are re-assembled, not rewritten): "Check the request" = `NameConfirm` + `AddressConfirm` (merged into one confirmation) + `PlaceField` + duplicate decision + `ImageRead` confirm, with one button "Looks right, ask the partners" that also makes the drafts (DRIFT-AUDIT, merge 1). "Review the price" = chosen option + `CoverageDialog` + the not-priced ticks + image figures + `Quotation` markup/terms, with one button "Make the draft at X%" (merge 3); Compare opens by itself (merge 2). Every check inside is still recorded on its own (each keeps its own audit/timeline line and its LEARNING `recordReview`), the merge removes presses, not checks; Send of the partner request and Send of the quotation stay separate and the sanctions review stays a decision with a note (merge 4). They open in the middle pane (replacing the conversation, with a "Back to the mail" link) and fill the screen on a phone.
- Ask-once questions appear inside these screens the first time they apply, as one inline question with its options (1 when a booking counts as confirmed, 2 shipper contact details in the booking confirmation, 3 a plain yes from the customer: record Won at once or ask, 4 when the partner deadline passes: compare automatically or wait, 5 common mailbox in Cc by default, 6 quotation shows routing, 7 quotation one total or lines, 8 draft language when unknown). Never a choice: anything in decision 18's excluded list.
- Right pane "What Aqeel found": reference and state chip, route with flags, fields read (customer, shipper, consignee, mode, route, Incoterm, cargo, ready date) with their source (the supporting sentence is shown on hover or tap, never stored beyond 300), what is missing, and the single next-step button by a deterministic function `nextStep(rfq, bunch)` returning one of: `Check the request`, `Review the price`, `Send the draft`, `Read the reply`, `Decide on this mail` (Possible RFQ), `Approve` (manager), `Open`. Unit-tested as a table; never model-chosen. For Other items the pane shows only "Not an RFQ" and one button "This is an RFQ".

## 13. Visibility, privacy, and the common mailbox

- A user sees their own mailbox and the common mailbox only. Every `/mail/*` route resolves the mailbox through `mailbox.user_id = viewer` or `kind='common'` for a coordinator, and answers 404 otherwise. A manager sees RFQs, not mail (their Inbox shows only approvals and the read-only RFQ pane); the Admin sees no mail (address and status only, as `listMailboxes` does) and the Admin's token for the common mailbox is never usable by an Admin request. The Owner sees none. The access-walk generator of ROLES.md section 5 gains the `/mail/*` routes and cases for Other (A cannot list B's mailbox; D, M, O get 404).
- The common mailbox is shared, so its provider-side state (read, flag, archive) must not be changed by one person for all. Default: common-mailbox mail uses per-user `bunch_seen` and "Done" instead of provider read/archive; replying goes from the user's own mailbox. The common mailbox stays on T1 (Read). Cost: a user who also keeps the common mailbox open in Outlook sees it unread there.
- Storage rule unchanged: full customer mail text is not stored; short sentences (<=300) that support a value are. Other: nothing.
- Logging: no mail text in logs (the mail package already keeps errors generic).

## 14. Small features (decision 29): the 8 signals

> **SUPERSEDED (5 Dec 2026, third batch): only signals 1, 2 and 8 are built, as far as the panel needs them; the rest, and proposals P1 to P8, wait for the owner (third-batch ruling).**

Rule for all: **never about price (decision 19).** No signal reads, compares, rates, or advises on a price, markup or discount; no label says a price is high, low, fair or likely to win; a sentence is not labelled or quoted when its subject is price (words: price, rate, quote, discount, cheaper, markup and their Arabic forms), it is shown plainly in the conversation instead; "what changed" says "a partner price arrived" with no figure and no comparison; urgency may mention a date but never a rate. A unit test feeds price sentences through every signal and expects no label and no text.
All signals work only on mail already in an RFQ bunch, or addresses of an RFQ's parties. Nothing is computed for Other.

| # | Signal | Method | Data kept | Privacy notes | Size |
|---|---|---|---|---|---|
| 1 | Who is who (customer, someone new copied in, a partner, a colleague) | rules: address against `customer_contact`, `freight_partner`, company users and domains; new address = not in any | `rfq_participant` (address, role, first seen) | business addresses of an RFQ's parties; removed with the RFQ; one-click "add as contact of X" is a person's action | S 2 d |
| 2 | Who is waiting on whom, how long | rules over timestamps: last in/out mail per party, partner requests sent without a reply; business hours via the existing working-hours function | none new (derived) | "Customer waiting 2 days", "Waiting on 2 partners"; counts only | S 1.5 d |
| 3 | Urgency and mood (urgent, third reminder, unhappy) as a label with the sentence | **rules first**: word lists EN/AR (urgent, ASAP, "reminder", "still waiting", "not acceptable"); "third reminder" is counted from unanswered customer mails in the thread (no words needed). No model in v1. A later optional model pass is allowed only on RFQ-linked customer mail, after name shielding (decision 28), behind an Admin switch, and may only add a label, never a score or a number | `mail_signal` (kind, sentence <=300, rule code, time) | a judgement about a person's mood is sensitive: shown to the user only, never to the customer, never in Owner reports, deleted with the RFQ; no "unhappy about price" (price rule); Arabic word lists need the native review of decision 9 | M 4 d |
| 4 | What changed since you last looked (1 or 2 lines) | rules over the RFQ timeline events newer than `bunch_seen.seen_at` ("A partner replied", "Customer answered", "Approval granted") | `bunch_seen` | no mail text; no figures | S 2 d |
| 5 | The customer's habits from their own actions (language, WhatsApp vs email, usual lanes) | computed live from the customer's past RFQs and what they chose (language of drafts sent, channel used, top 3 lanes); no model | none (computed); counters appear only when WhatsApp exists (decision 27) | uses the customer's actions, not message content | S 2 d |
| 6 | Replies drafted from templates in the customer's language, greeting by name, no model-written prose | the existing email templates (`EmailTemplates.tsx`, Owner locks) filled with fields; language from customer record, else ask-once question 8; greeting from the contact's name; Arabic templates reviewed natively | none (our drafts are in `rfq_message`) | no model text is ever put in a customer mail | M 3 d |
| 7 | Quiet by default | alerts only when someone is waiting on this user: change `mail_on_rfq` (fires for every linked mail today, `inbound.ts` linked branch) to fire only for a customer mail or partner reply that nobody has answered, and never for Other, never for our own sent mail; no sound or badge for Other; all other news is a dot in the list | none | counts, no text | S 2 d |
| 8 | One obvious next step on every item | `nextStep()` (section 12) | none | deterministic, tested | S 2 d (inside the right pane) |

**Other small features I would add (each a proposal, none built until yes):**
- P1 Reply from the right mailbox automatically (personal vs common, with the Cc rule): S 1 d.
- P2 Undo Send for 10 seconds: the mail is held on our side for 10 s after the click and can be cancelled; still a person's click, still the same Send route and hash: S 1.5 d. (Risk: "nothing leaves by itself" holds; a hold is not auto-sending.)
- P3 "Remind me if nobody replies in N days" on a sent RFQ mail (a timer on the bunch; alert only to the user): S 2 d.
- P4 Search chips: waiting on me, has attachment, ref:, customer:: S 2 d.
- P5 Attachment shelf per RFQ (all files of the bunch in one list, "attach to reply"): S 2 d.
- P6 Partner auto-reply awareness ("away until 9 Dec" shown on the partner chip when an out-of-office reply is detected on an RFQ bunch): S 1.5 d.
- P7 Move to Trash (not permanent delete) on every provider: S 1 d.
- P8 A one-line "start of day" header: "3 waiting on you, 2 waiting on others" (counts only): S 1 d.

## 15. Responsive, Arabic RTL, accessibility, performance

- **Responsive.** Under about 1100 px the right pane becomes a sheet opened from a "What Aqeel found" chip in the conversation header; under about 760 px one pane at a time (list, then conversation with back arrow; review screens full screen). Touch targets use `--control: 44px`.
- **Arabic RTL.** `dir` already follows the language; pane order mirrors because the grid uses logical properties; each mail body gets `dir="auto"` per message (a customer writes Arabic to an English UI user and the reverse); email addresses, references and numbers are wrapped in the existing `Latin` component; list time and attachment mark mirror; keyboard arrows still mean "next/previous item" not "left/right". All new strings go through `T` with Arabic text; Arabic is built in and reviewed natively later (decisions 9, 10, `LATER-ARABIC.md`).
- **Accessibility.** The list is one `listbox` with roving focus, or a grid with row headings; the conversation is a landmark; the right pane is `complementary`. Single-key shortcuts (j and k next/previous, Enter open, e archive, r reply, a reply all, f forward, u mark unread, s flag, # trash if P7, / search, g then t To do, g then a All, c new, ? help) must be turned off or remapped in preferences (WCAG 2.1.4 Character Key Shortcuts [recalled, not fetched]) and are off while a field has focus. `e` is disabled in the common mailbox. Live updates are announced with `aria-live="polite"` once per batch, never per mail. Focus after archive moves to the next item. Contrast uses the existing tokens (already tested by the `design` page). Each shortcut is one small feature (S, about 0.5 to 1 d together with its test), sized in section 17.
- **Performance (large mailboxes).** Page size 25 with the provider's own cursor (`@odata.nextLink`, Gmail `pageToken`, IMAP `SORT` plus UID ranges); virtualised list; no totals except the provider's unread counters (Graph `mailFolder.unreadItemCount`, Gmail label `messagesUnread`, IMAP `STATUS UNSEEN`); previews from the provider (`bodyPreview`, `snippet`, a partial IMAP `BODY.PEEK[]<0.200>` [unverified host cost]); the chip lookup is one SQL on the hash of the page's ids; Graph requests are serialised per mailbox (limit four concurrent, shared with the intake poll); Gmail list pages use `format=metadata` or threads with snippets (`threads.list` returns snippets [unverified]) and exponential backoff on the 403 `User rate limit exceeded`; searches are provider-side and bounded (Graph 1,000 results). The interactive list outranks the intake poll when both compete (send `x-ms-throttle-priority: high` for requests a user waits on [verified, throttling page]).

## 16. Migration from today's pages

1. Ship the rules-first sign pass and Possible RFQs data (step 1 of section 17) behind a switch; old `/triage` keeps working until the Inbox list is live.
2. Pre-upgrade `noise` rows: hidden from every list (ROLES Q12), then purged of `from_addr` and `subject` after the owner's yes (Q4). Existing `triage_item` cards map to Possible RFQs by kind: `unreadable`, `inside_*`, `unverified_sender`, `ambiguous_link`, `processing_failed`, `other` all stay, each with its stored reason; a `probably_not_rfq` card without any sign is hidden (they have one by construction: known sender or common mailbox).
3. `/triage`, the ignored list and the "Mail that needs a person" banner on `/rfqs` redirect to `/inbox?group=possible`. The `TriageList` buttons ("Show mail", "Make an RFQ from it", "Not for us" with Undo) move unchanged into the Possible RFQs row.
4. Existing sessions: coordinators get `/inbox` at next login; the board stays one click away. Aqeel cards keep deep links to `/rfqs/[id]`.
5. Existing mailboxes keep their tier (today's "read, plus send if allowed"). No one is asked for new consent until the Admin raises the tier; users then see "Reconnect to allow changes" (the existing reconnect flow).

## 17. Sizes, build order, and how clicks are measured

> **SUPERSEDED (5 Dec 2026, third batch): the 88-day table and build order are replaced by the sizes in the revised scope at the top (62 days since the 3c re-size on 5 Dec 2026, was 56; steps 3a to 3d). The click-count method below still applies.**

One developer, days include tests. Provider verification and native Arabic review are outside these numbers.

| # | Work | Size | Days |
|---|---|---|---|
| 1 | Rules-first signs, Other stores nothing (no ledger row), Possible RFQs (shares ROLES item 5, extra only) | M | 3 |
| 2 | Live mail port, three providers: list, thread, search, folders, attachments, state (Graph 4, Gmail 4, IMAP 4) | L | 12 |
| 3 | Tier model, consent and reconnect UX, Admin "Mail tier", allow-list rewrite, tests | M | 3 |
| 4 | `rfq_mail_ref`, bunch API, To-do query, `bunch_seen`, access-walk cases | M | 4 |
| 5 | Three-pane shell, list pane (tabs, counts, groups, chips, search), conversation pane, redirects | L | 10 |
| 6 | New mail, reply, reply all, forward, attachments, drafts, signature, plain send door and its guard and tests | L | 8 |
| 7 | Right pane and `nextStep()` | M | 3 |
| 8 | The two merged review screens, ask-once framework with the 8 starting questions in English and Arabic | L | 10 |
| 9 | Sync: Graph delta and webhook, Gmail watch and Pub/Sub, IMAP IDLE, renewals, SSE to the page | L | 8 |
| 10 | Signals 1 to 8 (2 + 1.5 + 4 + 2 + 2 + 3 + 2 + 2 = 18.5; counted at 16 with signal 8 inside item 7 and the shared label component) | L | 16 |
| 11 | Keyboard shortcuts, RTL, responsive, accessibility pass | M | 5 |
| 12 | Migration, e2e rework, journey click measurement | M | 4 |
| 13 | Performance pass (virtualisation, quota guard, throttling priority) | S | 2 |
| | **Total** | | **88** |
| P1..P8 | proposals (section 14) | | 12 |

**Build order.** (0) Roles and signs from ROLES.md (items 1 to 5) first: the Admin tier setting, visibility, and `signs` are prerequisites. Start Google verification and the Entra consent plan now (weeks of waiting). (1) Rules-first and Other-stores-nothing: ships value alone (fixes the decision 13 conflict). (2) Live mail port, read-only first on today's scopes. (4) refs and bunches. (5) three-pane shell with chips: the Inbox is usable for reading and for opening RFQs. (7) right pane. (8) review screens (this is where the click target is met). (3) and (6) tier T3 and writing mail (needs Admin consent). (9) realtime. (10) signals in this order: 8, 7, 1, 2, 4, 6, 5, 3. (11), (12), (13) last. The Outlook plan (separate) reuses steps 1, 4, 7, 8 and none of 2, 3, 6, 9.

**Click-count target and measurement.** DRIFT-AUDIT part 2 counted 12/13/13 clicks today for journeys (a)/(b)/(c) and estimates about 7/8/8 after the merges, from claim to the sent quotation, assumptions listed there (typing not counted). Target: **7/8/8 or fewer, counted from the selected mail, plus one click to select the mail in the list** (report both). Measure by running the same three journeys as e2e specs (`e2e/specs/`), with a counter injected by `page.addInitScript` that increments on each trusted `click` and each shortcut keystroke on the app's controls (typing in fields excluded, as in the audit), written to the test output as a row per journey; the test fails when a journey exceeds its budget, so a later change cannot silently add a press. Run on the seed in `e2e/seed.ts` with fake providers (the same ones the browser-test stack uses). Also count: time to first useful pane (list shown, ms) on a 50,000-message fake mailbox, and provider calls per list page. The merged flow is a design estimate, not measured [DRIFT-AUDIT says so]; this plan's step 8 produces the first measured number.

## 18. Sources checked (5 Dec 2026)

- Microsoft Graph, message delta (permissions, filters, `@removed`): https://learn.microsoft.com/en-us/graph/api/message-delta
- Graph change notifications for Outlook (permissions, 1,000 subscriptions per mailbox, lifecycle): https://learn.microsoft.com/en-us/graph/outlook-change-notifications-overview
- Graph change notifications overview (subscription lifetime 10,080 minutes for messages, 1,440 with resource data; latency 1 to 3 minutes): https://learn.microsoft.com/en-us/graph/change-notifications-overview
- Graph throttling and Outlook limits (10,000 requests per 10 minutes, four concurrent, 150 MB per 5 minutes; priority header): https://learn.microsoft.com/en-us/graph/throttling-limits
- Graph `$search` on messages (KQL, 1,000 results): https://learn.microsoft.com/en-us/graph/search-query-parameter
- Graph message update (`Mail.ReadWrite`): https://learn.microsoft.com/en-us/graph/api/message-update
- Graph message reply (`Mail.Send` only; saved in Sent Items): https://learn.microsoft.com/en-us/graph/api/message-reply
- Graph permissions reference (admin-consent defaults not read, too long): https://learn.microsoft.com/en-us/graph/permissions-reference
- Exchange Online Basic authentication deprecation (IMAP basic disabled; SMTP AUTH retirement timeline): https://learn.microsoft.com/en-us/exchange/clients-and-mobile-in-exchange-online/deprecation-of-basic-authentication-exchange-online ; IMAP/SMTP OAuth how-to: https://learn.microsoft.com/en-us/exchange/client-developer/legacy-protocols/how-to-authenticate-an-imap-pop-smtp-application-by-using-oauth (linked from that page, not read)
- Gmail scopes (restricted vs sensitive): https://developers.google.com/workspace/gmail/api/auth/scopes
- Google restricted-scope verification (CASA, every 12 months, Internal exemption): https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification
- Gmail push notifications (watch, 7 days, one event per second): https://developers.google.com/workspace/gmail/api/guides/push
- Gmail usage limits (6,000 units per user per minute; unit costs): https://developers.google.com/workspace/gmail/api/reference/quota
- Gmail `messages.list` (`q`, scopes, not with `gmail.metadata`): https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/list
- Google API Services User Data Policy (Limited Use): https://developers.google.com/terms/api-services-user-data-policy
- IMAP IDLE (29 minutes): https://www.rfc-editor.org/rfc/rfc2177 ; related, not read: RFC 5256 SORT/THREAD, RFC 6851 MOVE, RFC 7162 CONDSTORE/QRESYNC, JMAP Mail RFC 8621 (rfc-editor.org).

## 19. Questions for the owner (each with my default)

> **SUPERSEDED (5 Dec 2026, third batch): Q1, Q3, Q4, Q10 and Q12 are answered or moot by decisions 13, 30 to 35; Q2 is plan A; Q7 now means "To do" holds only RFQ work waiting on this user; Q13 is answered (Gmail stays internal-only).**

- **Q1** Confirm the OUT list (calendar, mail rules, contact sync, offline, categories, shared calendars) and the extra exclusions in section 6. Default: all out.
- **Q2** Plan A (rules first) or plan B (model reads every mail)? Default: A.
- **Q3** For Other mail that is really an RFQ in odd words: accept the miss with a one-click "This is an RFQ"? Default: yes; measure the miss rate by count only.
- **Q4** Purge sender and subject from existing `noise` ledger rows older than 14 days, and stop writing them? Default: yes.
- **Q5** Allow a short-lived (5 minutes, memory only, encrypted) server cache of list metadata to protect the Gmail quota? Default: no cache.
- **Q6** Mail tier: which is the default for the Admin setting, and may a company stay on Read-and-send forever (no archive/flag/unread in the product)? Default: Read-and-send stays the default; Manage is opt-in per company.
- **Q7** Is every Possible RFQ in "To do", or only those with a strong sign (route and cargo, or a known customer asking for a price)? Default: only the strong ones; the group header shows the count of the rest.
- **Q8** May a coordinator write a free-form reply on an RFQ thread (still through the one Send route with all checks), or only edit the product's draft? Default: free-form allowed.
- **Q9** Sanctions screening for ordinary mail recipients? Default: no (decision 22 is for RFQ parties).
- **Q10** The common mailbox: per-user read state and "Done" in the product, no provider writes, replies from the user's own mailbox with the common mailbox in Cc. Default: yes.
- **Q11** Signal 3 (mood): rules only in v1, no model, user-only, deleted with the RFQ? Default: yes; model pass later only with the Admin's switch.
- **Q12** Single-key shortcuts on by default? Default: on, with a clear off switch in the account page and a `?` help sheet.
- **Q13** Who pays for and runs Google's yearly security assessment if anyone outside one Workspace connects? Default: the Owner decides before launch; stay Internal-only until then.
- **Q14** Proposals P1 to P8: which? Default: P1, P2, P4, P7 yes; P3, P5, P6, P8 later.
- **Q15** Do managers get an Inbox (approvals only), or stay on `/rfqs`? Default: the Inbox shows approvals and the read-only RFQ; `/rfqs` stays.

## 20. Risks

1. Google review of `gmail.modify` can take weeks and may need a paid assessment; until it passes, Gmail users outside one Workspace stay on read and send only.
2. Quota: Gmail's 6,000 units a minute per user and Graph's four concurrent requests per mailbox are real limits for a store-nothing list; the plan's cost is slower lists on a noisy mailbox and no server cache. Mitigated by small pages and priority headers.
3. The new write path is the first time the product can change a user's mail; a bug can archive or flag the wrong mail. Each state change is a single-id call, never batch, with a visible undo.
4. The webhook endpoint is a new public surface; it must verify tokens and carry no mail data.
5. Provider ids change on move for Graph (unless immutable ids work as expected) and for IMAP; a bunch can lose a message until a Message-ID search finds it [unverified].
6. Rules-first misses (Q3) and Gmail "Other" items that deserve a card; measured, not assumed.
7. RTL and Arabic strings for the review screens and 8 questions need native review (decision 9).
8. Overlap with ROLES.md (signs column, Admin, approvals): the order in section 17 depends on it being built first.


## Step 3c part 1 (5 Dec 2026): the consent flow and what the tenant admin must grant

Built as `docs/records/INBOX-3C.md` describes. In short: "Allow managing mail" is one per-mailbox action by that mailbox's own person (never the Admin, never for the common mailbox). Microsoft 365 asks for `Mail.ReadWrite` and `Mail.Send` on top of `Mail.Read`; Google asks for `gmail.modify` (which covers read state, labels, archive, drafts and sending, so `gmail.send` is not also asked for) and stays Internal-only; IMAP is an explicit confirm click. **What the Microsoft 365 tenant admin must grant** (docs/END-CHECKLIST.md 3.7): tenant-wide consent for the delegated permissions `Mail.ReadWrite` and `Mail.Send` (plus the existing `User.Read`, `Mail.Read`, `offline_access`) to the MARSA Spot registration, once; where the tenant blocks user consent, a person's "Allow managing mail" ends on Microsoft's "Need admin approval" page and the mailbox stays read-only until the admin has granted it (the screen keeps saying why).

## Added 6 Dec 2026 (G5 and G2 sizing)

| # | Work | Size | Days |
|---|---|---|---|
| G5 | IMAP intake reads every folder but Drafts, Trash and Junk (per-folder cursor, STATUS skip, Sent read to link only), folder list refreshed every third check | S | 1.5 |
| G4 | Sent mail only linked (reader marks for Gmail, Microsoft, IMAP; sorter rule; role "sent"; who-waits-on-whom) | S | 1 |
| G2 | Gmail pacing (3,000 units a minute), backoff, metadata-first skip | S | 1 |
| 3d (done) | The ask-once mechanism with its nine choices, inline question | M | 3 |
| 3d (open) | The two merged review screens and the click count | L | 8 |

