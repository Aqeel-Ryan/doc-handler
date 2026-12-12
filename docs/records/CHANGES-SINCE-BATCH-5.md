# Changes since batch 5 (report only; nothing built, nothing run)

Written 12 Dec 2026 from `git log`, `git diff 979826a..HEAD`, `docs/DECISIONS.md` and the code. Tests, pipeline and model were not run. Tags: [verified from code] = read in the diff or the file named; [unverified] = inferred, or not checkable from the repo.

Range: batch 5 accepted at dc7471f / 979826a. In scope: c9d244a (batch 6), aa0f07c, ead6edd, dc76317, 41e58ad, c80679d, ed0d56f (HEAD).

Working tree is NOT clean at the time of writing [verified: `git status`]: `CLAUDE.md` (adds W13 "check only what you built" and W14 "live testing comes first"; both override earlier rules), `apps/web/app/(app)/layout.tsx` and `apps/web/app/globals.css` (a `main[data-design="staff"]` presentation pass for Admin, Manager and Owner screens), and untracked `docs/records/DESIGN-ROLES.md`, `docs/records/blind-brief/cost-a.md`, `cost-b.md`. These are not in any commit and are not counted below, except where marked "uncommitted".

What each commit is [verified: `git show --stat`]:

| Commit | Date | What it holds |
|---|---|---|
| c9d244a | 9 Dec | Batch 6: W12, decisions 70 reworded and 71 to 75 added, round 6.0 rulings, onboarding interview (6.3), reefers and partner capability (6.4). Message says: not run, full pipeline, review agent (W3), backup; "6.0 close-out items and the 6.4 blind check are open" |
| aa0f07c "misc changes" | 9 Dec | No product code. Adds `.claude/hooks/graphify-first.sh`, `.opencode/*`, `.obsidian/workspace.json`, `graphify-out/*` (a code-graph cache and `GRAPH_REPORT.md`), `fixtures/booking_confirmations/*`, `fixtures/corpora/*` (BoL bench, OCR ground truth, QA and synthetic answer keys), two customs-tariff PDFs in `tools/customs-lookup/source/`, `docs/records/rounds/.review-diff.patch` (the saved diff of c9d244a for the review agent) |
| ead6edd | 10 Dec | Web proxy relays the `Location` of an API redirect (`apps/web/app/api/proxy/[...path]/route.ts`, test in `proxy.unit.test.ts`) so the mail provider's sign-in returns to Mailboxes |
| dc76317 | 10 Dec | Graph reads select `contentId` through `microsoft.graph.fileAttachment/` (`packages/mail/src/inbox/graph.ts`); the compose path drops `contentId`. Commit message: UNVERIFIED against the live mailbox |
| 41e58ad | 12 Dec | "Refine inbox, RFQ workflows, and Aqeel assistant": 71 files (web, API, intake, kernel, mail, e2e). The owner's direct work |
| c80679d | 12 Dec | Focus view opens only for mail with an action pane |
| ed0d56f | 12 Dec | Pictures load on open (owner ruling) |

---

## 1. The UI design language as it is now

Defined in `apps/web/app/globals.css` (about 1,240 lines at HEAD plus the uncommitted 21), `apps/web/components/features/inbox/pane/pane.css`, `apps/web/components/ui/` (`index.tsx`, `Icon.tsx`, `Dialog.tsx`, `Segmented.tsx`), `apps/web/components/layout/` (`Sidebar.tsx`, `BrandMark.tsx`, `AlertBell.tsx`), `apps/web/components/assistant/`, `apps/web/app/layout.tsx` (font imports).

Colour tokens, `:root` in `globals.css` [verified]. Unchanged since batch 5 (the only change in that block in the range is none; `--border-input` #7F8C89 came in round 5.4).
- Ground `#F5F6F4`, surface `#FFFFFF`, ink `#16242C`, secondary ink `#46555E`, hairline `#DDE2E0`, strong border `#AEB8B5`, field border `--border-input` `#7F8C89`.
- Accent teal `#0B6B73` (`--accent-12` = 12% on white, hover = 88% mixed with black). Focus `#1F5FA8`. Danger `#A3322A` on `#FBECEB`.
- Status pairs: need `#7A3600` on `#FFF1E3`; wait `#1A4579` on `#E8F0FB`; ok `#0B5C45` on `#E2F3EC`; chip `#EEF1F0`.
- Rail (sidebar) `#17303B` / `#1F3C49`, rail ink `#E8EEEF`, muted `#9DB1B8`.
- A sand tone `rgb(200 147 90)` appears only inside the new background glows (41e58ad).

Type [verified]: Figtree, self-hosted from `@fontsource/figtree` weights 400, 500, 600, 700 and now 800 (800 added in 41e58ad for the wordmark). Body 16px/1.45; h1 34px/700; h2 22px/700; small 14px; mono = system monospace 14px. Sidebar wordmark: lower-case "marsa", 29px, weight 800, letter-spacing -.065em (`.marsa-wordmark`), with "SPOT" small beside it (was "MARSA" + "SPOT").

Spacing, size and shape [verified]: logical properties only (right-to-left needs no overrides); control height `--control: 44px`; radii card 16px, button 12px, chip 8px, search 12px. 41e58ad raises cards, panels, tables, mail panel, conversation and right pane to 18px, buttons to 13px, messages and the "About" box to 14px (inside the glass block below).

Layout [verified]: `.shell` = 248px sidebar column plus content on a rounded surface, dark rail behind. Inbox = folders | list | conversation | right pane, as grid areas; at 1101px and wider the folder and list widths are capped at 17% and 25% of the width (`--inbox-fold`, `--inbox-list`), pane `clamp(255px, 27%, 345px)`. From 901px up the inbox page fills the viewport and each pane scrolls by itself (`html` overflow hidden, `.folder-scroll`, `overscroll-behavior: contain`); below that the document scrolls. Focus view (`.inbox[data-focus]`): hides the sidebar column, the page title, the list controls, the folder pane and the splitters; shows a "Back to the list" button; the grid becomes list | mail | pane. The Aqeel launcher is hidden in focus view.

New in 41e58ad, the "glass" surface language [verified, `@media screen and (forced-colors: none)` block at the end of `globals.css`]: `.shell` variables `--glass-fill` (white 91% to 68% gradient), `--glass-edge` (1px white inner highlight plus two soft shadows), `--glass-selection`, `--glass-control`. Applied to `.card, .panel, .data-table, .mail-panel, .inbox-convo, .inbox-panel`; sidebar gets a teal radial glow; `main` gets a teal glow top-left and a sand glow bottom-right over the ground; inbox and RFQ pages a stronger version; table heads tinted `rgb(11 107 115 / .045)`; buttons get an inner top highlight; text fields a soft inset shadow; menus get `backdrop-filter: blur(12px)` where supported. Forced-colours users get none of it. Uncommitted: the same page ground, tinted heads and glass edges are being extended to Admin, Manager and Owner screens (`data-design="staff"`; reading width up to 1480px).

Components [verified]:
- `components/ui/index.tsx`: `Button`, `ButtonLink`, `Card`, `StatusPill` (tones need / wait / ok / neutral), `Chip`, `IconDisc`, `PageHead`, `SectionHeader`, `Banner`, `StepCard`, `EmptyState`, `ComingPage`, `Latin`; `Icon` set; `Dialog`; `Segmented`.
- Inbox: `InboxView`, `FolderPane`, `Conversation`, `MailFrame`, and the RFQ pane `pane/StepPane`, `StepContent`, `About`, `pane.css`.
- RFQ list page: `RfqBoard` (existing) used again by `/rfqs`.
- Aqeel dock (41e58ad): dark navy panel, always dark: its own token set on `.assist-dock` (`--ground #0c1220`, `--surface #151d30`, ink `#f3f6ff`, accent `#365ac9`, focus `#97b5ff`, a radial blue glow), 24px radius, 420px by 640px (full screen under 600px). Top: a round "orb" (100 to 148px) with a glowing ring turning (7s), inside it a ship, a truck and a plane taking turns (15s cycle, staggered -5s and -10s, `Transport.tsx` new). When a chat is running the orb shrinks to a 42px badge at the top. Starter questions are a two-column grid of cards with an arrow (first and an odd last one span both columns). The input is a rounded box (18px) with a round send button holding an icon (was a text "Ask" button); two text lines high, placeholder "Your question". New "Close and clear chat" button in the dock head. Reduced motion: ship visible and still. The launcher button is unchanged (round, ship, bobs on hover).

---

## 2. Every screen that changed (before, after)

All [verified from the diffs] unless marked.

| Screen | Before | After |
|---|---|---|
| Inbox, folder pane (`FolderPane.tsx`, `InboxView.tsx`) | A mailbox drop-down (own or common) above an always-open folder list; five smart folders (Needs me, Waiting on partners, Waiting on customer, Won, Passed on by me) | The drop-down is gone: the registered e-mail address is shown as text. Folder list sits inside a collapsed "Folders" disclosure (folders start collapsed too, the user expands them). Smart folders: three only. `?folder=won` and `?folder=passed_on` redirect to `/rfqs?category=success` / `passed` |
| Inbox, list head | One row of buttons, then search, then a "Possible RFQs (n)" chip and a Refresh in a "mail-tabs" row | Everything above the list sits in one `inbox-list-controls` block: consent and read-only notes, new/View/folders buttons, search, then a "list-refine" row (Needs me chip, "RFQ mail" chip, Refresh). The chip "Possible RFQs (n)" is now "RFQ mail" with no count |
| Inbox, list | Only a page at a time, "Show older mail" | Loads the next page by itself when scrolled to within 160px of the end (duplicate cursor requests are skipped); chats with an RFQ are listed under the RFQ-mail filter too |
| Inbox, reading | The conversation opens only when a row is selected | On a wide screen with the Inbox folder open and nothing selected, the newest mail opens as a preview (not marked read, no per-mail "opened" call; Reply, Reply all and Forward act on it). Reply from a bunch uses the newest mail's own mailbox |
| Inbox, focus view | Opened when a row was selected | c80679d: opens only for mail that has the right-hand action pane (an RFQ mail); other mail opens in the normal three-column layout. Esc and Ctrl+F go back to the list first |
| Inbox, mail frame | Height measured from the document root (could not shrink) | Measured from the body so it shrinks when a new mail opens or the pane widens; tables and cells wrap long text |
| Inbox, pictures | Blocked until "Show images" | Load when the mail opens (ed0d56f); see section 3 |
| RFQ pane, header and steps (`StepPane.tsx`) | Header, a row of numbered step buttons for all steps, then an "About" box | The header is above; only the CURRENT step button is shown, finished steps are inside a "Previous steps" disclosure; "About" is hidden on the Check step (its details live inside the step); the pane's header is sticky when wide |
| RFQ pane, Check the request | Customer name, cargo, edit form, Lanes, "Who to ask" partner choice and the button "Looks right, ask the partners" | Name confirm acts at once (radio "This name is right" saves; "Correct it" has a Save button). Lanes and Edit details sit together under a collapsible "About" block; "Fix details" opens the edit form. Partner choice is gone from this step. The button is "Confirm request details" |
| RFQ pane, Ask the partners | Partner choice was on the Check step; note "The partners were asked. Read each request below, then send it." | The partner list ("Draft the requests") is this step's own content; the status tag "Needs you: choose the partners" (new) shows before drafts exist; note now "Review the partner requests and send the drafts." |
| RFQ pane, Compare | Sourcing card with requests | Same card, comparison only (the no-send note, deadline, partner list and requests are hidden when `comparison` is set) |
| RFQ pane, Review price / Send quotation / After send | Outcome and mail cards appeared on several steps | Outcome buttons removed from steps before the booking; `checkOwed` and approvals moved earlier on Send; after sending, if the customer has not replied, a "Manage RFQ" disclosure holds the Outcome buttons ("Customer accepted" is hidden there; the other buttons stay) |
| RFQ pane, Won steps | One booking card with all legs plus parties | Split by phase: protection, booking, hand-over, each shows only its legs; hand-over mail only on hand-over; "Passed on by me" link goes to `/rfqs?category=passed` |
| RFQs list (`/rfqs`) | A redirect to the person's home (decision 63: the board was gone) | A real page again: tabs Ongoing, Won, Lost, Passed on by me; 50 per page with Previous / Next; table full width. The API list takes `category` (`ongoing` = open and paused; `success` = won; `rejected` = lost, cancelled, expired) and `page` and returns `hasMore`. Sidebar gets an "RFQs" link under "Inbox" for people who read mail. An RFQ's page has an "RFQs" breadcrumb back to its tab |
| Sidebar | "MARSA" and "SPOT" | lower-case "marsa" wordmark (800 weight); the group menus and user chip sit in a `side-footer` pinned to the bottom |
| Aqeel dock | A light card, a small sea strip with the ship sailing while busy | The dark dock with the orb and three vehicles (section 1); chat closes and clears with one button; input two lines high; send is an icon |
| Place field (`PlaceField.tsx`) | Picking a suggestion also saved the typed phrase as an alias | The shown place name is plain (no "BGN/PCGN1956 - " label, title-cased); typing a bare country or two-letter code is never remembered; the note appears only if the server says it remembered |
| Setup (`/setup`, new, c9d244a) | none | Onboarding interview page, see section 10 |
| Onboarding notice (new, c9d244a) | none | A banner for Admin and Owner "Set up your company with a few short questions" with a "Start the questions" button, until answered or skipped |
| Sourcing (partner list, c9d244a) | Everyone who fits is ticked | When the request needs reefer, dangerous goods or oversized handling nobody is ticked; the list is ordered yes, unknown, no; each partner row shows a Yes / No / Not known selector per needed capability; a note explains it. Section 11 |
| Check the request, cargo (c9d244a) | Temperature question only when the two readings disagreed | A reefer container with no set temperature raises the same temperature question (derived); missing set temperature or commodity is listed in "missing" |
| Mailboxes (provider sign-in) | The browser showed "Found. Redirecting to ..." after sign-in | It follows the redirect (ead6edd) |

Not changed in the product despite the large aa0f07c: it holds tooling and fixtures only [verified].

---

## 3. Every change in how something works

Format: what it did, what it does now, why.

1. **Pictures in a mail.** Did: blocked in the frame until the person pressed "Show images"; the API read `?images=1` to allow them. Does now: `GET /inbox/:mailbox/messages/:id` and `/threads/:id` default to `showImages` unless `?images=0` (`inbox.controller.ts`); no button; reads for the model still pass `false`. Frame rules unchanged (https only, no scripts, no referrer). Why: owner ruling, 12 Dec 2026, "as in Outlook"; the cost is that a sender can see the mail was opened (the guide says so). Also, the CSP `img-src https:` on /inbox was already allowed (`SECURITY-PASS.md` line 78 still says "after Show images": stale).
2. **Focus view.** Did: any selected mail went to the big-screen view. Does now: only mail with the action pane (c80679d). Why: owner, so ordinary mail keeps the normal layout.
3. **Preview of the newest mail.** New. A wide-screen Inbox opens its first mail without a click; it is not marked read (decision 31 kept). Why: [unverified] fewer clicks.
4. **RFQ check flow.** Did: one button "Looks right, ask the partners" posted every answer and made the partner drafts in one press (decision 23 merge 1). Does now: "Confirm request details" posts the answers and records the timeline event `rfq.request_confirmed`; it makes NO drafts. The next step picks partners and drafts ("Needs you: choose the partners", new work tag `needs_choose_partners`, `packages/intake/src/inbox/work.ts`). The old combined action still works through the API (`start`, "legacy") [verified]. The readiness check still gates partner requests (409 `not_ready`). Why: not written in any commit message [unverified]; the effect is one more click and a separate partner choice; "fewer clicks" (W12 priority 6) is the cost.
5. **Customer name.** Did: a radio set the answer; it was saved with the one big button. Does now: "This name is right" saves at once (`POST /rfqs/:id/customer-name`); correction has Save.
6. **RFQ lists.** Did: no list page (board replaced by smart folders). Does now: `/rfqs` with four tabs, paged (section 2). Smart folders are Needs me, Waiting on partners, Waiting on customer only.
7. **Mailbox choice.** Did: a drop-down of own mailbox and the common mailbox. Does now: the inbox opens the person's own (personal) mailbox with no switch; the common mailbox cannot be chosen in the inbox UI [verified: `setMailboxId` is called only on load and for drafts; `mailbox-switch` is gone from the components]. Why: not stated [unverified]. Effect: mail that arrives only in the common mailbox is reachable only as part of an RFQ bunch ("n more in other mailboxes") [unverified how a person reads a non-RFQ common-mailbox mail now].
8. **Outcome.** Did: Outcome card on several steps. Does now: only after sending the quotation, and only while the customer has not answered, under "Manage RFQ".
9. **Place reading.** Rules reader (`route.ts`, `enquiry.ts`, `enquiry-rules.ts`): a labelled "Route: A -> B" line is read on its own line; "Country, Place" order handled; a bare two-letter country code is no longer a place; a "reply by DATE" / "quote by DATE" is not taken as the ready or needed-by date; the model's schema text for `ready_date` and `needed_by` was reworded [verified]. `PortResolver`: a confirmed alias of a bare country code never resolves as a port; an alias must match the country hint. Why: bug fixes from live mail [unverified, no message]. Note for section 9: the schema wording is part of what a recording is keyed on (CLAUDE.md "Evals and prompts"); `prompts/` and the cassettes were not touched in the range [verified: `git diff --stat` shows no `prompts/` or `fixtures/llm-cassettes` change], so either the key excludes the field descriptions or replay no longer matches [unverified].
10. **Inbox list.** Mail row hover shows a checkbox and actions instead of the time; infinite scroll (above); the "RFQ mail" filter shows every RFQ row, not only marked ones.
11. **Inbox text from HTML** (`packages/mail/src/html.ts`): table cells and block tags become spaces and new lines when the plain text is made (so tables are not glued together) [verified]. This text goes to the rules reader and the model path.
12. **Mail redirect URIs.** Google and Microsoft redirect URI default is now `http://127.0.0.1:3110/api/proxy/mailboxes/<provider>/callback` (was `localhost:3000/mail/...`) [verified].
13. **Graph.** Next-page links are checked as to origin and path (Graph may change a folder segment into key syntax); attachment `contentId` is read through `fileAttachment` (dc76317, unverified live).
14. **Aqeel chat.** "New chat" can close the dock; a late answer of an old conversation is dropped (`conversationVersion`); focus goes to the dock on a phone.
15. **Round 6.0 behaviour (c9d244a)** [verified from the commit, `SPEED-5.4.md`, `SECURITY-PASS.md`]: inbox folder counts are set-based (readiness for all RFQs in two queries; at 5,000 RFQs 0.4 to 1.8 s instead of 3.4 to 35 s); the strict script CSP is enforced when `CSP_SCRIPT_ENFORCE` is unset (only `=0` turns it off); the eval baseline moved aqeel-plan 132 to 133 of 133 (pe31 may be answered by `what_needs_me` or `open_screen`).
16. **Process rules.** CLAUDE.md W2 now says focused checks, no complete pipeline run (41e58ad, with `.claude/skills/close-round/SKILL.md`); W12 added (c9d244a); committed CLAUDE.md names decisions "1 to 75". Uncommitted: W13, W14.
17. **Reefer and partner capability, onboarding interview**: sections 10 and 11.

---

## 4. Decisions added or reworded, and earlier decisions touched

Added or reworded in the range [verified from `git diff 979826a HEAD -- docs/DECISIONS.md`]:
- **70 reworded** (9 Dec): from "Text PDFs are never sent as images" to: a text PDF is sent as text when its tables can be rebuilt reliably, otherwise as images with names blacked out like a scan; a figure is never covered and an image never refused; names in scans are hidden where they can be read locally, not always.
- **71 added**: companies are set up by questions, not by workflows; an onboarding interview sets the switches and policy that exist; no workflow builder.
- **72 added**: reefer as its own equipment; partner capability marks (reefer, dangerous goods, oversized); a request goes first to partners who can; capability decided from user history if not given beforehand: users are asked per lane the first time and it is learned, or, if they do not know, updated from partner replies.
- **73 added**: an operator account, for MARSA's owner only, to add companies and manage their access; the operator never sees a company's content.
- **74 added**: each company has an access period with a start and an end date, set by the operator.
- **75 added**: a company's people register through a one-time link sent to their e-mail; the sign-in page has "Forgot password" for everyone.
- **Fourth-batch rulings on step 3a (a paragraph after decision 38)** reworded (12 Dec): images blocked until "Show images" is marked CHANGED: pictures load when a mail is opened. NOTE: `REVIEW-LATER.md` and the commit message call this "decision 66"; decision 66 is "Hand-over documents can be sent and downloaded" and its text was NOT changed. The edit is in the paragraph, not in a numbered decision [verified].

Earlier decisions touched or contradicted by code or by the 12 Dec changes. "Text unchanged" means DECISIONS.md was not edited to match.

| Decision | How it is touched | Text updated? |
|---|---|---|
| 63 "The RFQ board becomes smart folders" | `/rfqs` is a board/list page again (Ongoing, Won, Lost, Passed on by me); Won and Passed on by me left the smart folders; the sidebar has an "RFQs" link. Contradicted in part | No |
| 38 "Passed on by me" | The list moved from an inbox smart folder to `/rfqs?category=passed` (meaning unchanged) | No |
| 23 "checks merged into two review screens" | The first screen's one button no longer drafts; a separate partner-choice step follows. The decision's text names screens, not that button; code comments and guides cite "decision 23, merge 1". Touched | No |
| 60 "All RFQ work happens in the right pane, step by step" | Still true (pane); a separate full RFQs list page exists besides, and `/rfqs/[id]` remains | No |
| 59 "Inbox looks and behaves like Outlook" | Focus view, "Folders" disclosure, no mailbox switch, auto-preview: all changes in layout and behaviour; whether each matches Outlook is the owner's call. Touched | No |
| 30 / 40 "Only RFQ mail is grouped"; "Possible RFQ is only for mail the sorter is unsure about" | The filter "Possible RFQs (n)" became "RFQ mail" and now lists confirmed RFQ rows too. The mark itself is unchanged. Touched | No |
| 31 "Reading never changes the read state" | Preview opens a mail without marking it read (`openedByPerson` false) [unverified in browser]. Consistent | n/a |
| 12 "Visibility" | Common mailbox no longer switchable in the inbox (section 3, item 7): scope narrowed, not widened. Round 6.0 counts keep the visibility filter (tests compare against the old logic for 5 roles) | n/a |
| 28 "Name shielding" | Pictures from the internet loading means the sender can see the opening; the model never sees them. No shield change. Also `html.ts` now makes text differently (what the model reads for mail text changes in spacing only) [unverified] | n/a |
| 42 "The mailbox in MARSA is the user's own mailbox" | Consistent with item 7 | n/a |
| 45 "One press of Send may send all the partner requests" | Unchanged; drafting is now a separate step | n/a |
| 49 "Cargo-fit flags ... temperature" and 72 | Reefer container with no set temperature is a flag-like question and a readiness check (6.4) | Decision 72 added |
| 51 "Per-user switches asked the first time" | The interview does NOT ask coordinators' own switches (stated in `ONBOARDING-SETTINGS.md`) | n/a |
| 18 "Process choices ... asked the first time" | 6.4's per-partner capability "ask" is a selector in the partner list, not an ask-once choice; it is a deviation in form (section 11) | n/a |
| 8-10 batch-5 open items | Items 1,2,3,4,5,7,9,10,11,16,17 closed by owner rulings on 9 Dec; item 15 built | Rows marked CLOSED |

CLAUDE.md "decisions 1 to 75" matches `DECISIONS.md` (last number 75) [verified]. `docs/records/DECISIONS-TESTS.md` maps 1 to 72 and says "73 to 75 are not mapped yet (6.1, 6.2 and 6.5 are not built)" [verified]. No decision text was edited for 12 Dec items except the step-3a paragraph.

---

## 5. Proposals waiting for the owner (unbuilt)

I could not find "P1, P2, P3" as owner proposals in the repo. `REVIEW-LATER.md` rows of 9 Dec labelled "P1" to "P5" (lines 752 to 762) are round-5.4 tester findings, all handled in that round. If P1 to P3 were given in conversation they are not written down [unverified]. Proposals written down and not built [verified, grep "PROPOSAL"]:
- WhatsApp orphan sweep (an object under `whatsapp/<company>/` that no `wa_media` row names): REVIEW-LATER row 5.2 W3, and "20 to look at first" item 20.
- A re-hash job for `WA_PHONE_KEY` from the sealed numbers (row 5.2; item 14).
- Index for foreign keys `*_via_locode_fkey` (found in round 6.0; "a new migration is outside this order").
- Scheduled download of sanctions lists (`END-CHECKLIST.md` 6.2: "ask the developer to build the scheduled fetch").
- Owner questions still open from "The 20 to look at first": 6 (forwarded message under a partner's words reaches the model), 8 (W12 text: since given, CLAUDE.md now has it; the row is not marked closed), 12 (S3 now built, S8 left), 13, 14, 18 (cargo mail never read as an enquiry), 19 (fresh partner blind set), 20.
- Partners-page editor for the capability marks (REVIEW-LATER 6.4 row: "Add a column on the Partners page").
- Decisions 73, 74, 75 are decided but have no plan file, no row in `END-CHECKLIST.md`, and no code (section 9).

---

## 6. Decided without the owner

`docs/records/REVIEW-LATER.md`, section "DECIDED WITHOUT THE OWNER (W12)" [verified, 15 rows]:
1. 12 Dec, inbox fixes: the pictures ruling and the focus view change. This row says "Owner said so in session"; it is an owner ruling written in the W12 table, not a session choice. Undo given: set `images !== '0'` back to `images === '1'`, restore two e2e specs and the guide line.
2. 9 Dec, 6.0: `pnpm install --frozen-lockfile` run in the main session (workspace links missing).
3. 6.0: seven stray `packages/*` directories moved to `../logistics-stray-packages/` (nothing deleted).
4. 6.0: `whatsapp-staff` money check made exact (`/7,?777\.77/`).
5. 6.0: root cause of random db-suite failures found (the counts equality test left thousands of rows; the unindexed FK check on `ref_unlocode` delete); the test now runs in one rolled-back transaction.
6. 6.0: baseline accept for pe31 (132 to 133) at round close.
7. 6.3: fixed script in Aqeel's voice on a page, no model call, no new Aqeel tool (the catalogue is frozen).
8. 6.3: "interview done" read from the audit log, no column.
9. 6.3: eight questions asked (Admin 3, Owner 5), the rest listed in `ONBOARDING-SETTINGS.md`.
10. 6.4: `freight_partner.capabilities` jsonb column (migration 0075), not a table.
11. 6.4: reefer temperature question derived on every read, not stored.
12. 6.4: a person's mark is never overwritten by a reply.
13. 6.4: a "no" is learned only when the refusal sentence names a needed capability.
14. 6.4: the reefer-fields check holds the partner gate and the quotation gate.
15. 6.4: the per-lane first-time "ask" is the partner list of the request itself; no Partners-page editor.

Also under W12 elsewhere in REVIEW-LATER: the last row of the main table (line 763, S3: CSP enforced when unset; undo `CSP_SCRIPT_ENFORCE=0`), and the 5.4 dependency rows (before the range). The header line "One row per choice... (No rows yet.)" under the table is stale: the table has 15 rows [verified].

---

## 7. Guides and other documents now out of date

[verified by grep on the old wording, unless marked]

| File | What is stale |
|---|---|
| `docs/guides/inbox.md` | Step 1 "Choose a mailbox ... pick your own mailbox or the common mailbox" (no switch now); step 3e lists smart folders "Won" and "Passed on by me" (now three); "Possible RFQs" chip wording (now "RFQ mail"); no mention of the Folders disclosure, the preview, focus view, infinite scroll. Only line 6 (pictures) was updated on 12 Dec |
| `docs/guides/board.md` ("Where the RFQ board went", path `/rfqs`, "The old address opens your own home") | Whole premise: `/rfqs` is now the list page with four tabs; says Won and Passed on by me are smart folders (lines 18, 21, 38) |
| `docs/guides/check-and-price.md` | Lines 56 to 57, 121: "Press **Looks right, ask the partners**" posts answers and writes one draft per partner. Now "Confirm request details", no drafts; partner choice is on the next step |
| `docs/guides/partner-prices.md` | Lines 14, 20, 57: "The requests are written when you press Looks right"; "tick the partners on Check the request" (now on Ask the partners; nobody ticked when special handling is needed; capability selectors) |
| `docs/FIRST-DAY.md` | Line 23: Check the request "tick the partners under Who to ask" and the Looks right button |
| `docs/guides/booking.md`, `choices.md`, `README.md` | Name "Passed on by me" as an inbox smart folder; the link target is now `/rfqs?category=passed`; `README.md` says "Last full check 2026-12-03 ... round 3.2" |
| `docs/guides/possible-rfq.md`, `alerts.md` | Name the "Possible RFQs" button (now "RFQ mail", no count) |
| `docs/guides/aqeel.md` | Describes the round button, the ship and a light card; the dock, orb, vehicles, "Close and clear chat", icon send button are new; "Ask" button name [unverified: text beyond line 18 not read] |
| `docs/guides/inbox-read-state.md`, `mailboxes.md`, `system.md`, `choices.md` | Each mentions switching to the common mailbox (grep "switch ... mailbox") [unverified which sentences] |
| `docs/guides/` has no guide for `/setup` (onboarding) or `/rfqs` as a list, nor reefer fields or capability marks | missing, not stale |
| `docs/FINAL.md` | Counts and tables are of batch 5 (the "Rulings of round 6.0" block was added); says in the pane/keyboard line that skip shortcuts "are not built" (line 86) while the owner accepted them; `Possible RFQs` (2), `Passed on by me` (1) names; no mention of decisions 71 to 75 beyond the rulings block [unverified: not read in full] |
| `docs/END-CHECKLIST.md` | No item for decisions 73 to 75 (operator account, access periods, one-time registration link, Forgot password: the Owner's accounts and mail sending steps they will need); item 0.7 still lists open owner questions some of which were closed on 9 Dec; mentions the mailbox switch and Possible RFQs once each |
| `docs/records/SECURITY-PASS.md` | Line 78 (the CSP table) says `img-src https:` on `/inbox` "after Show images" |
| `docs/records/DECISIONS-TESTS.md` | Maps 1 to 72 only; two stale lines for 63 and 38 (inbox smart folders and "Passed on by me") if those rows name the folder tests [unverified] |
| `docs/plans/INBOX.md`, `docs/plans/ROADMAP.md` | ROADMAP's batch table stops at batch 5 and says "No build batch is planned" (line "After batch 5"); no batch 6 row, no round list for 6.0 to 6.6 (section 9). INBOX plan describes the smart folders and "Show images" [unverified] |
| `CLAUDE.md` (committed) | Fine for 1 to 75; the uncommitted W13/W14 are not yet in the commit |
| e2e specs (not docs, but stale) | `e2e/specs/inbox.spec.ts` (lines 46, 143, 390, 443) and `e2e/specs/compose-support.ts` (line 81) still use `mailbox-switch`, which no component renders; `inbox-rfq.spec.ts` line 331 expects it absent. Those inbox and compose specs cannot pass as written [verified by grep; not run] |

---

## 8. Who changed what, in one line each (so the owner can see the line between direct work and rounds)

- Rounds with a report: none in the range. `docs/records/rounds/` has no ROUND-6.x file [verified]; the only evidence of batch 6 is the c9d244a commit message, `REVIEW-LATER.md` rows, `CHECKS-INVENTORY.md`, `SPEED-5.4.md`, `SECURITY-PASS.md`, `ONBOARDING-SETTINGS.md`, `DECISIONS-TESTS.md`, `FINAL.md` "Rulings of round 6.0", `END-CHECKLIST.md` items 0.5 and 2.11. No review-agent result, no backup record, no scoreboard commit for HEAD.
- 41e58ad and later: direct owner/main-session work; no review agent, no round report, no new REVIEW-LATER rows except the 12 Dec row.

---

# JOB 2. Batch 6, rounds 6.0 to 6.6

## 9. The table

Where the batch 6 prompt is: the literal prompt/order is NOT in the repo [verified: searched `docs/`, `docs/plans/ROADMAP.md`, `docs/records/rounds/`, `.claude/`, the c9d244a message and diff, `.review-diff.patch`]. `ROADMAP.md` has no batch 6 row. What exists instead: the decisions 71 to 75 text (`DECISIONS.md`), quoted fragments of "the order" in `REVIEW-LATER.md`, `CHECKS-INVENTORY.md`, `ONBOARDING-SETTINGS.md` and the c9d244a message, and one statement in `DECISIONS-TESTS.md` that "6.1, 6.2 and 6.5 are not built". The round titles for 6.1, 6.2, 6.5 and 6.6 are therefore NOT given anywhere. Mapping decisions 73, 74, 75 to 6.1, 6.2, 6.5 is my inference from that sentence and the decision order [unverified]. For 6.3 and 6.4 below, "the batch 6 prompt" means: the decision text plus the quoted fragments; each line says which.

| Round | Status | What exists | What is missing |
|---|---|---|---|
| 6.0 rulings, W12, decisions 70 to 75 | Built; close-out open | CLAUDE.md W12; decisions 70 (reworded) and 71 to 75 in `DECISIONS.md`; CSP enforced by default (`apps/web/middleware.ts`, `lib/csp.ts`, `next.config.mjs`, `csp.unit.test.ts`); set-based inbox counts (`packages/intake/src/inbox/work.ts`, `readiness.ts` `rfqReadinessMany`, `kernel/src/booking-state.ts` `legStatesMany`/`legFactsMany`, test `inbox-counts-scale.db.test.ts` with `SCALE_TEST=1` for the big sizes); baseline accept 132 to 133; `docs/records/SPEED-5.4.md` "Batch 6 change"; `tools/dev/bulk-rfqs.ts`; REVIEW-LATER items 1,2,3,4,5,7,9,10,11,16,17 closed | No `ROUND-6.0.md`; commit message: full pipeline, W3 review and backup not run, "6.0 close-out items open" (the items are not listed). Item 12 (S3/S8): S3 built, S8 left. Item 6, 8, 13, 14, 18, 19, 20 still open. `SECURITY-PASS.md` CSP table (line 78) stale. Browser confirmation of screens under the strict CSP not done (END-CHECKLIST 2.11) |
| 6.1 | Not started [inferred] | Nothing found. `DECISIONS-TESTS.md`: "6.1, 6.2 and 6.5 are not built". Probable content: decision 73, operator account [unverified] | Everything. No `operator` role in `packages/access` (grep "operator" finds only unrelated words), no migration after 0075, no route |
| 6.2 | Not started [inferred] | Nothing. Probable content: decision 74, access period per company with start and end date [unverified] | Everything. No `access_start`/`access_end` column or check at sign-in (grep) |
| 6.3 onboarding interview | Built (decision 71); no browser test | See section 10 | See section 10 |
| 6.4 reefers and partner capability | Built in part (decision 72); blind check open | See section 11 | See section 11 |
| 6.5 | Not started [inferred] | Nothing. Probable content: decision 75, one-time registration link by e-mail and "Forgot password" [unverified]. Today invites are made and copied by the Owner, never e-mailed (`packages/access/src/auth.ts` line 245 comment "copied by the Owner; never emailed"); sign-in page has no "Forgot password" (grep of the sign-in page and auth components: none) | Everything |
| 6.6 | Unknown / not started | No trace of a 6.6 anywhere in the repo [verified: grep "6.6" with round/batch in docs, code] | The round's content is not recorded anywhere I could read |

The 12 Dec direct work (41e58ad, c80679d, ed0d56f, ead6edd, dc76317) is not part of any numbered round.

---

## 10. Round 6.3, the onboarding interview, line by line (decision 71)

Source of "the order" lines: decision 71 text; the c9d244a message ("Admin and Owner onboarding interview and plain set-up page over existing settings only; no new setting, Send/sanctions/coverage untouched"); `ONBOARDING-SETTINGS.md` ("the order says the interview changes nothing about Send, sanctions, coverage or the order of the checks"; "adds none and removes none"); REVIEW-LATER 6.3 rows ("the order: it adds no setting"). These are labelled as quoted by the session, not the literal prompt.

| # | Requirement (source) | Status | Evidence |
|---|---|---|---|
| 1 | Companies are set up by questions, not by building workflows; the flow is fixed (decision 71) | [verified from code] Done | `packages/kernel/src/onboarding.ts`: a fixed table `ONBOARDING` of 3 Admin and 5 Owner questions |
| 2 | An interview sets the switches and policy that already exist (decision 71) | [verified from code] Done | Each answer is a `patch` onto fields of `PATCH /settings/system` (Admin) or `/settings/policy` (Owner); the server calls the same `patchFields` with `SYSTEM_FIELDS`/`POLICY_FIELDS`, `settings.system_changed` / `settings.policy_changed` audit, same permission and limits (`settings.controller.ts`) |
| 3 | No workflow builder (decision 71) | [verified from code] Done | No builder route or screen exists; `ONBOARDING_FIELDS` is a closed list |
| 4 | Admin and Owner only (c9d244a message) | [verified from code] Done | `onboardingRole`: `settings.system` gives admin, `policy.company` gives owner, else 403; `page-gates.unit.test.ts` expects the redirect; `onboarding.db.test.ts` "only the Admin and the Owner: a coordinator is refused on both routes" |
| 5 | Adds no new setting, table, column or migration (order, as quoted) | [verified from code] Done | No migration in c9d244a for it (0075 is reefers); done/skipped read from `audit_entry` actions `settings.onboarding_<role>_done` / `_skipped` |
| 6 | Changes nothing about Send, sanctions, coverage or the order of the checks (order, as quoted) | [verified from code] Done | `ONBOARDING_NEVER` lists 20 settings (send cap, sanctions age, blocked countries, two-step, gateway, image reads, Aqeel caps, approval policy, min margin, WhatsApp prices, alert hours, FX age, volumetric divisor, time zone, working hours); unit test asserts none is reachable and the module imports nothing; db test "every answer set at once: only the five policy settings change" |
| 7 | "Plain set-up page" when Aqeel is off; voiced by Aqeel when on (c9d244a message) | [verified from code] Done | `Onboarding.tsx`: `aqeel` flag from `GET /settings/onboarding`; Aqeel dress shows one question at a time ("Aqeel asks"), plain page shows all |
| 8 | Aqeel's voice is no model call and no new Aqeel tool | [verified from code] Done | Fixed script; `packages/aqeel/test/frozen-tools.unit.test.ts` untouched; `fixtures/aqeel/plan.json` changed 7 lines only for the pe31 ruling (a different matter) |
| 9 | Confirm card before anything is saved | [verified from code] Done | First POST without `confirmed` returns `state: 'preview'` and the card (answer, field, value, `from`= old value); second POST with `confirmed: true` saves; db test "without confirmation nothing is saved" |
| 10 | "Not sure, leave it off" on every question; saves nothing | [verified from code] Done | `ONBOARDING_UNSURE`; "not sure" for everything saves nothing and still marks done (db test) |
| 11 | Skip | [verified from code] Done | `skip: true` writes `_skipped`, saves nothing; "Skip for now" button |
| 12 | Banner until done or skipped | [verified from code] Done | `OnboardingNotice` in `(app)/layout.tsx`, button to `/setup` |
| 13 | Unknown question ids, answers or unreadable values refused, never ignored | [verified from code] Done | `onboardingPatch` `problems` become 400; db tests "refused values and stray keys are 400" |
| 14 | Questions asked: Admin: common mailbox address, managers on or off, partner protection; Owner: working days, quotation currency, default markup, payment terms on or off, wait for partners | [verified from code] Done as a default (REVIEW-LATER 6.3 row 3: 8 asked of 40). Whether the owner's order named these eight is [unverified] (literal order not in repo) | `onboarding.ts`, `apps/web/lib/onboarding.ts` |
| 15 | Words in English and Arabic, one list in code and one in words, kept equal | [verified from code] Done | `apps/web/lib/onboarding.ts` words via `uiText`; `ar-strings.ts` gained 66 lines in c9d244a; `onboarding.unit.test.ts` (web) compares ids, kinds and answers; the Arabic wording itself is untested by a native reader [unverified] |
| 16 | Each setting in the interview documented | [verified from code] Done | `docs/records/ONBOARDING-SETTINGS.md` (40 company settings, who owns, default, asked or never asked) |
| 17 | Every answer can be changed later on the existing page | [verified from code] Done | The same two routes; db test "every answer can be changed later on the existing page" |
| 18 | Tests | [verified from code] Present: `packages/kernel/test/onboarding.unit.test.ts` (9 tests), `apps/api/test/onboarding.db.test.ts` (8), `apps/web/test/onboarding.unit.test.ts` (2), `page-gates`, `access-walk` classification. Not run here | No e2e spec for `/setup` [verified: no file under `e2e/` mentions it]; no browser check of either dress; no `e2e/arabic-check.json` entry [unverified] |
| 19 | Guide for the screen | Not done | No `docs/guides/` file for it; Aqeel answers only from guides |
| 20 | Review agent (W3), report `ROUND-6.3.md`, backup | Not done | c9d244a message says W3 and backup not run; no round report exists |
| 21 | Aqeel says anything about setting up other than the fixed script | n/a | none |
| 22 | The Owner's page for question 3 says "default markup" while decision 19 says MARSA supplies no markup | [verified from code] Consistent: the question is optional; "Leave it empty to set no default markup" | `apps/web/lib/onboarding.ts` hint |
| 23 | An Admin who is also the first Owner: both interviews | [unverified] Admin gets admin only (the role check tests `settings.system` first), so a person holding both permissions gets only the technical interview | `onboardingRole` order |

What is missing for 6.3: browser check, e2e, guide, round report and review, native-speaker Arabic.

---

## 11. Round 6.4, reefers and partner capability marks, line by line (decision 72)

Source of "the order": decision 72 text; the c9d244a message; `CHECKS-INVENTORY.md` line 304 quoting the owner's order "When the equipment is a reefer, the set temperature and the commodity must be filled before partners are asked"; `0075` migration header ("the owner's order of 9 Dec 2026"); REVIEW-LATER 6.4 rows. Literal order not in repo.

| # | Requirement | Status | Evidence |
|---|---|---|---|
| 1 | Reefer is its own equipment | [verified from code] Done | Migration 0075 sets `ref_equipment.in_use = true` for 20RF, 40RF, 20OT, 40OT, 20FR, 40FR; `code-lists.ts` mirrors it, `CODE_LIST_VERSION` 2026-12-09; `isReeferBox`, `containerTypeOf`, `hasSetTemperature` in `packages/kernel/src/cargo.ts` |
| 2 | Open top and flat rack as container types | [verified from code] Done | same; `neededCapabilities` treats OT/FR as "oversized" |
| 3 | Reefer set temperature and commodity filled before partners are asked (the owner's order) | [verified from code] Done | `readiness.ts` `readinessOf`: missing `reefer_set_temperature` ("Reefer: the set temperature is missing. Give it before the partners are asked.") and `reefer_commodity`, per lane when two lanes; check id `reefer_fields_set`; test `packages/intake/test/reefer-fields.db.test.ts` |
| 4 | The same two fields hold the quotation gate | [verified from code] Done (session choice, REVIEW-LATER 6.4 row 5); not in the quoted order [unverified] | `readiness.ts` pushes into both lists |
| 5 | Where the person enters the temperature | [verified from code] Done | The temperature question reuses the cargo-check card (`cargo-check.ts` `REEFER_BOX_ASK`, web `lib/check.ts`, `CargoQuestions.tsx`); derived each read (`withReeferBoxFlag`), nothing stored; answering "yes, with temperature" sets the cargo fact; there is no "not a reefer" answer (change the container type instead). The commodity is the RFQ's `goods` field, edited under Edit details |
| 6 | Ventilation, humidity, "power needed on the road leg" optional | Partly | [verified from code] `request-text.ts` `reeferLines` prints them in the partner request when the lane's equipment holds `ventilation_cbm_h`, `humidity_pct`, `power_on_road`. No screen or reader writes those keys (grep: only `request-text.ts`); the lane `equipment` API accepts any key but no UI form has fields for them. So they can appear only if set by hand through the API [unverified whether the API does so] |
| 7 | Reefer words read from mail by the rules reader | [verified from code] Done | `enquiry-rules.ts`: "reefer", "refrigerated", "chilled", "frozen", or a degree figure make GP/HC or no type into RF; open top / flat rack kept; 45 foot with RF/OT/FR left without a type; test `read-reefer-containers.unit.test.ts`. The model reading is untouched: `prompts/` unchanged, no re-recording, no blind check [verified: no change under `prompts/` or cassettes] |
| 8 | Rate-sheet and tariff equipment accepts the new types | [verified from code] Done | `packages/rates/src/parse.ts` ("40RF", "40' reefer", "20 reefer", OT, FR); `TARIFF_EQUIPMENT` list and the DB check dropped (0075); error texts updated |
| 9 | Reefer charge types | [verified from code] Done | 0075 inserts `reefer_genset`, `reefer_plug_in`, `reefer_monitoring` (freight section, sort 22 to 24, `other` moved to 25); `code-lists.ts` patterns; `packages/db/test/code-lists.db.test.ts` |
| 10 | Partner request text for a reefer | [verified from code] Done | "1 x 40RF (reefer)" word after the code; the ask line adds "each reefer charge (generator set, plug-in power, monitoring) as a line of its own"; Arabic strings given; test `service-request-text-reefer.unit.test.ts`. The request never names the customer (unchanged) |
| 11 | LCL temperature note | [unverified] Claimed in the commit message ("LCL temperature note"); I did not find a separate code path in the diff for it. The temperature fact line already appears in LCL requests through the existing cargo facts | commit message only |
| 12 | Partner capability marks: reefer, dangerous goods, oversized | [verified from code] Done | `freight_partner.capabilities` jsonb (0075, 4,000-byte check), `packages/sourcing/src/service/capability.ts`: `CAPABILITIES`, marks `yes`/`no`/`unknown`, entry `{mark, source: person|reply, at, by, sentence}` |
| 13 | Set by a person | [verified from code] Done | `POST /partners/:id/capability` (`partners.controller.ts`), audit `partner.capability_set`; the selector in the partner list of a request (`Sourcing.tsx` `CapabilityMarks`) shown only for capabilities this request needs |
| 14 | "so a request goes first to partners who can handle it": ordering | [verified from code] Done | `suggestPartners` orders matches and near misses yes, unknown, no; nobody hidden; nobody pre-ticked when a capability is needed (`Sourcing.tsx` `isOn`); test `partner-capability.db.test.ts` "the order yes-unknown-no with nobody hidden" |
| 15 | Learned from replies: a quote means yes | [verified from code] Done | `learnFromReply` in `replies.ts` after both reply paths (`applied`) |
| 16 | A clear refusal means no, with the partner's words kept | [verified from code] Done | `refusedCapabilities` (refusal word plus capability word, among the needed ones); sentence clipped to 300 characters; shown beside the selector as "Their words: ..." |
| 17 | A person's mark is never overwritten by a reply | [verified from code] Done (session choice, row 3) | `source === 'person'` skip |
| 18 | "Whether a partner is capable of cold reefer is decided from user history as well if not given beforehand" | Partly | [verified from code] The mark is kept on the PARTNER, not per lane or per route. "From user history" = the person's own earlier answer and earlier replies, both stored on the partner row |
| 19 | "users are asked per lane the first time and it is learned" | Partly / differs | [verified from code] Not a first-time prompt and not per lane. The person sees a Yes / No / Not known selector on every request that needs the capability, for every partner, every time, until a mark exists; one mark covers all lanes. REVIEW-LATER 6.4 last row calls this the "per-lane first-time ask". No ask-once record (decision 18) is made. Whether the owner accepts this is open |
| 20 | "or, if they do not know, updated from partner replies" | [verified from code] Done | "Not known" stays unknown until a reply sets it |
| 21 | Partners page shows or edits the marks | Not done | grep: `capabilit` appears only in `Sourcing.tsx` and `partners.controller.ts` in the web/API; the Partners page and the CSV import/export carry none |
| 22 | Data dictionary, export class | [verified from code] Done | `packages/db/dictionary/descriptions.json` (+6), `export-classes.json` (+1) |
| 23 | Audit area | [verified from code] Done | `packages/kernel/src/audit-area.ts` +3 |
| 24 | Reefer lines never name the customer; no Send change | [verified from code] Consistent | no change in `send` module; the checks gate drafts only |
| 25 | Tests | Present, not run here: `reefer-fields.db.test.ts`, `partner-capability.db.test.ts`, `read-reefer-containers.unit.test.ts`, `service-request-text-reefer.unit.test.ts`, `code-lists.db.test.ts`, `access-walk.db.test.ts` (route classified), `checks-inventory.unit.test.ts` | No e2e spec (no `e2e/specs/*reef*`); no screen test for the selector or the note; no Arabic string test for the new capability words beyond `i18n-parity` [unverified] |
| 26 | The 6.4 "blind check" | Not done | c9d244a message: "the 6.4 blind check are open" (no blind set for reefer mail; the rules reader and the 20 sheets were not measured on reefer mail) |
| 27 | Pricing of reefer quotes (tariff, margin) | [unverified] The equipment types are accepted by the destination tariff and rate sheets; no test of a reefer price end to end was found; no reefer-specific quotation line | none |
| 28 | Review agent, `ROUND-6.4.md`, backup | Not done | no file |

What is missing for 6.4: Partners-page editor and CSV, entry fields for ventilation, humidity and power, a real first-time per-lane ask (or the owner's acceptance of the selector), an e2e or screen test, the blind check, a reefer pricing walk-through, the round report and review.

---

## 12. Not found, and cautions

- The literal batch 6 prompt: not in the repo (section 9).
- Titles and content of rounds 6.1, 6.2, 6.5, 6.6: not recorded.
- Owner proposals P1, P2, P3: not found as proposals (section 5).
- The reason the owner asked for the RFQ check flow split (section 3, item 4), the mailbox switch removal (item 7), the glass design and the Aqeel dock redesign: no commit message or doc says. I give effects only.
- The e2e suite was edited in 41e58ad (18 spec files) but at least `inbox.spec.ts` and `compose-support.ts` still reference a removed control [verified by grep].
- The 41e58ad commit has no report, review-agent result, round tag, or backup record [verified: none in `docs/records/rounds/`].
- Working-tree changes (W13, W14, staff design pass, `DESIGN-ROLES.md`, `blind-brief/cost-*.md`) are present and uncommitted while the brief said none; they were read, not committed.

Checked against DECISIONS.md: this document changes no decision and builds nothing. It lists where the code and the 12 Dec changes touch decisions 12, 18, 23, 28, 30, 31, 38, 40, 42, 45, 49, 51, 59, 60, 63 and the step-3a paragraph, and that decisions 73 to 75 have no code.
