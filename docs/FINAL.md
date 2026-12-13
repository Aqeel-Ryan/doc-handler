# MARSA Spot: the final document (end of batch 5, 9 Dec 2026)

Written in round 5.5 from the files of the repository only. No code was run, no model was called, no pipeline was run for this round. Every number below is copied from a named file; where a number could not be sourced it says so. `[verified]` means a test or a run recorded in a round report; `[unverified]` means a reading or an estimate. The source of truth for what the product must do is `docs/DECISIONS.md` (decisions 1 to 70). What the owner does next is `docs/END-CHECKLIST.md`; the first day with a pilot company is `docs/FIRST-DAY.md`; the batch's report is `docs/records/rounds/BATCH-5.md`.

**In one paragraph.** Spot is built end to end for the process in decision 1: a customer's request arrives in the common mailbox, is sorted by rules, becomes an RFQ, partners are asked, replies are read and compared, a quotation is made and sent, the outcome is recorded and, after Won, a booking confirmation and two hand-over documents are prepared. A person presses every Send (decision 5). It has been tested against synthetic mail, recorded model answers, a fake mailbox and a local stand-in for Meta. **It has never run against a real mailbox, a real partner, real Meta/WhatsApp, a real screen reader or a real production host** (see "Never tested").

## 1. What is built, by area

Decision numbers in brackets.

- **Intake and sorter** (13, 30, 32, 40). Mail is sorted by rules from the subject, the sender and the conversation; the body is opened only when those do not settle it; only RFQ mail is read by a model; ordinary mail is shown as it is and nothing about it is stored. A mail that may be an RFQ stays in the list with a small "Possible RFQ" mark (**Make an RFQ from it** / **Not for us**). The model reads the enquiry (prompt `enquiry` v5), cargo facts (shown only where the model and the rules agree, and checked), and the customer's answers. English and Arabic word lists; the Arabic lists are AI-written (END-CHECKLIST 7.8).
- **Shield and local reading** (28, 70). Names, addresses and phone numbers are replaced by typed placeholders before any text goes to a model and put back on return; one gateway for every model call; it fails closed. Since round 5.0 a name after a sign-off ("Regards, ...") and the signature block below it are hidden too. Every image is read locally first (Tesseract and PP-OCRv5 together, on our server, nothing sent outside; tested with the network blocked) and names, emails and phones found are blacked out with their placeholder; figures, ids and dates are never covered. A text PDF goes as text; a page whose table cannot be rebuilt with confidence goes as an image through the black-out (the owner's ruling of 9 Dec; see decision 70's wording, section 5).
- **Aqeel** (11, 24). The in-app assistant: answers from the guides only, drafts, and prepares actions as a confirm card; its planner chooses only from a frozen list of tools (`packages/aqeel/src/catalogue.ts`; a test fails on any change); no SQL, web or free-form tool. On by default, the Admin can switch it off; a "polish" feature (the model rewriting a user's note) stays off.
- **Partners and sourcing** (7, 45). Partners with routes, rate sheets (CSV or Excel, draft then activate), one request draft per ticked partner, **Send all** through each Send, replies read from mail (text, tables, scanned images), pasted replies and hand-entered quotes. Partners are screened at import. Every read value shows the partner's sentence it came from.
- **Compare and quotation** (19, 53 to 57, 64). Options side by side; the cheapest complete one is marked **Lowest price**; coverage (does the price reach the destination?) is always confirmed by a person; one table decides destination charges from the Incoterm and the partner's words (`docs/records/DESTINATION-CHARGES.md`), asking by name when it cannot tell; markup on cost, no built-in markup (19), no credit uplift (54), payment terms picked by the coordinator (55), validity from the partner (56); a bare "$" or "dirham" is read as USD or AED and shown as assumed (64); revised quotations as new versions on the same RFQ (53); a PDF in English, Arabic or both.
- **Send and sanctions** (5, 20 to 22, 42, 45). Nothing leaves by itself; one Send route with every check (sanctions, addresses, the hourly limit, the no-customer-to-partner rule); sanctions screening on partners and customers against the lists the company loads (Spot ships no list), the company's own blocked countries, named reviewers, credit-limit warning that never blocks; a sanctions alert goes to reviewers only. Mail a user writes himself is his own (42) and is audited.
- **After Won: booking and hand-over** (16, 38, 65, 66). The optional partner protection document step; the booking confirmation draft; two hand-over documents (operations, accounts: the selling price and partner amounts, no markup percentage), sendable and downloadable as a prepared mail the coordinator sends; "Passed on by me".
- **Learning** (15, 46, 51). Suggested stage after 3 agreeing reviews from 2 RFQs, shown filled in with an Edit button; revoke, pause, stop recommending; never price, coverage, sanctions, approval or image numbers; learned entries never go into a prompt. Ask-once choices per user (51), changed through Aqeel or the My choices page when Aqeel is off (39).
- **WhatsApp customer line and staff line** (11, 27, 33, 67 to 69). Built in batch 4, hardened in batch 5, tested against a local stand-in for Meta only. Customer line: chats in the one inbox, text and files sealed and kept 30 days (7 to 90), the 24-hour window, templates only to a number with a recorded opt-in and never after STOP, the quotation as a PDF with Accept and Ask a question. Staff line: link by code, Aqeel through the person's own scope, every task by a confirm button, alerts per the quiet rules. Both lines ship OFF; a line is switched on only by the Admin after a sync with Meta. The code gate that waited for the sign-off shield fix is open (round 5.3); the lawyer's answer on Meta's terms (END-CHECKLIST 5.5) still gates real customer text.
- **Mail providers.** Google, Microsoft 365 and IMAP: read, reply, forward, flag, archive, folders, signatures, drafts; Gmail pacing; the Outlook look and keyboard set (59); the add-in is parked (58). Spot's own inbox is the product.
- **Security, sealing and keys** (13, 33, 47). Row-level security in Postgres (FORCE RLS), two-step sign-in optional for everyone and off by default (owner ruling 13 Dec 2026, decision 76; the operator's own account always requires it), lockout design, the access walk, security headers. Round 5.2: one sealing (`FILE` key ring) for every stored file, key rotation for every sealed store (`pnpm keys:rotate`), `pnpm files:seal` for files stored earlier. Round 5.4: a security pass, one HIGH found and fixed (the production session cookie name was not accepted by the web gate).
- **Backup and restore.** Scripts in `tools/ops/` (dump, restore, verify), a bundle of the code after every round, a bucket mirror procedure; restore drill done locally on 9 Dec (below). No job takes database dumps by itself: the daily dump is a manual step until the host exists (END-CHECKLIST 2.6).
- **Arabic** (9, 52). The screen option exists and is tested (an `ar` project runs the main-screen specs; a gate test fails on any missing string); Arabic is read from images; quotation PDFs in Arabic. Everything Arabic is AI-written and **not reviewed by a native speaker** (END-CHECKLIST stage 8).
- **Guides.** About 40 guides in `docs/guides/`, each checked against the code; they are what Aqeel answers "how do I" from and what the blind tester used. Round 5.4 rewrote the ones the blind run found wrong and added the WhatsApp guide.

## 2. The final scoreboard

Source: `evals/SCOREBOARD.json` (first and last entries) and `evals/BASELINE.json` (accepted in round 5.4; the file records its base as `7eac2a3`, dirty). The scoreboard file starts at round 3.0 (`ea0dd98`, 7 Dec 2026), so "first" means the first score recorded there; earlier numbers are in the batch reports. Evals replay recorded answers at no live cost. A score below 100% is not by itself a defect: it says how many of a set's cases the product got fully right.

| eval | first recorded | last (baseline) | what the number means |
|---|---|---|---|
| sorter A (blind) | 40/40 | 40/40, pinned 40/40 | rules sorter on a set it was not built on; no loss |
| sorter B (blind) | 40/40 | 40/40, pinned 40/40 | the same |
| sorter C (blind) | 39/40 | 39/40, pinned 39/40 | one RFQ lost; the RFQs lost in C and D were Arabic and lost for want of a word (END-CHECKLIST 7.8) |
| sorter D (blind) | 38/40 | 38/40, pinned 38/40 | two lost; D13 is one of the Arabic ones |
| **sorter-final** (blind, round 5.4) | 32/40 (new) | 32/40, floor 32 | RFQ 15/15, partner reply 6/6, ordinary 9/14, possible RFQ 2/5. Of the 14 ordinary mails four were filed as RFQ (a "where is my shipment", an internal mail, an automatic mail, a declined quote; a person sees them as RFQ cards) and one as a partner reply; of the 5 possible RFQs one went to RFQ and two to ordinary. Nothing tuned |
| **sorter-final-cargo** | 29/36 (new) | 29/36 | cargo facts through the product: 36 stated, 29 right, 21 shown, **0 shown wrong** (a hard check); three RFQ mails were not read as enquiries (two thread replies, one with the facts only in an attachment) |
| enquiry | 82/82 | 82/82 | whether a mail is a request to move cargo; prompt v5 |
| mail-classify | 7/7 | 7/7 | |
| plain-request | 1/1 | 1/1 | |
| customer-answer | 40/40 | 40/40 | |
| mood-read | 29/29 | 28/29 | one case lost since round 3.3 (a reminder, "We are still waiting", labelled unhappy); listed by the owner |
| partner-quote (vs recorded) | 57/57 | 57/57 | the cases the reader was built on: not a fair test |
| partner-quote-fresh | 9/29 | 11/30 | 37%; a working set, not blind |
| partner-quote-heldout | no score | 5/25 | 20%; the held-out set after changes |
| partner-quote-blind | 16/30 (3dcf17e) | 16/30 | 53%; **no wrong money figure, no stop-short reply read as reaching** |
| **partner-quote-final** (blind, round 5.4) | 15/30 (new) | 15/30, floor 15 | 50% of whole replies right (every field); **both hard rules held: 0 wrong money, 0 stop-short read as reaching**; 3 stop-short replies read as "not stated" (the safe direction); outcome 28 right, 2 wrong |
| vision-read (fields) | 134/160 | 141/167 | 84% of fields read from 22 images, English and Arabic, now on blacked-out images; the denominators differ because cases were added; one field listed in round 5.1 |
| vision-second-read | 37/48 (new in batch 4) | 37/48 | 77%; the second reading of an image |
| aqeel-plan | 132/133 | 132/133 | the planner's tool choice; best was 133/133; pe31 (a read-only screen the case did not expect) is listed since round 5.0 |
| aqeel-answer | 120/122 | 120/122 | |
| aqeel-guide-real-wording | 0/5 | 3/5 | real people's wording of a question; 2 of 5 still miss |
| aqeel-polish | 20/20 | 19/20 | pxa1 (the rewrite dropped "2 x", the code check refused it); the feature stays off |
| plain-request-aqeel | 10/10 | 10/10 | |
| cargo-facts-blind (rules only) | 57/81 | 57/81 | 70%: what rules alone read of the cargo |
| cargo-facts-merged | 77/81 | 77/81 | model and rules together, 0 shown wrong |
| **cargo-facts-product** | 50/81 | **73/81** | 90%: what the product actually shows, **0 shown wrong**; 51 shown; cb21 stays unread (listed) |
| whatsapp-chat-read | 104/119 | 106/119 | 89% (new in batch 4) |
| local reading of 91 planted names (`LOCAL-READ-MEASURE.md`, round 5.1) | 60 hidden, 7 partly, 24 readable (round 4.1) | 70 hidden, 10 partly visible, 11 still readable | 77% fully hidden; fields right 216 → 223; no money figure wrong; no name restored wrongly |

Honest reading. (1) The sorter is strong on requests (RFQ 15/15 on the last blind set) and weaker on telling "ordinary" from "possible RFQ": over-calling an RFQ costs a person a look, under-calling would cost a missed request, and the last set showed the first kind. (2) Reading partner replies whole is right about half the time on blind sets (15/30 and 16/30); the two rules that matter for money held on both: no wrong money figure and no stop-short reply read as reaching the destination. The rest are blanks or "not stated", which a person fills; coverage is always confirmed by a person. (3) The 15 rate sheets of round 5.1b are no longer blind (they were tuned on); the two final blind sets of round 5.4 are the fair figures (REVIEW-LATER item 19). (4) The sorter's pinned limits (A 40, B 40, C 39, D 38 of 40) are enforced by `pnpm evals`; the baseline changes only by an explicit `--accept` with a reason.

## 3. The proof of batch 5

| Proof | Result | File |
|---|---|---|
| Last blind sets | sorter 32/40 (RFQ 15/15), partner replies 15/30 whole with both hard rules held; cargo facts 29 of 36 right, 0 shown wrong; 45 calls, USD 0.18 | `RECORDING-RUN-5.4.md`, `blind-runs-final.json` |
| Blind end-to-end run | 10 of 10 jobs reached their end state and the world check passed on all ten, by a fresh agent with only the guides and the screen tool | `GUIDE-TEST-RESULTS.md` |
| Access walk | 304 API routes (7 public), 36 web pages, every role, a second company, a deactivated person, a person without two-step sign-in (now everyone by default), both WhatsApp lines, about 3,300 calls: no hole found by the walk (tests, not a review by a person) | `ACCESS-WALK-5.4.md` |
| Restore drill | passed on this Mac: bundle verified, a 3-day-old dump restored into an empty database, migrations 0035 to 0074 applied forward, `db-verify` all checks passed (105 tables, 136,542 rows, tenant isolation), 1,633 database tests passed; about 5 minutes. Not covered: the object store, the keys, a managed host, a real-size database | `RESTORE-DRILL.md` |
| Speed | 5,000 mails and 500 open RFQs (575 RFQs): first paint 0.41 s, a smart folder about 0.8 s, opening a mail 60 ms, the RFQ pane 0.12 s; nothing over 2 s. `/inbox/rfqs` grows by about 0.5 ms per visible RFQ (about 2.5 s at 5,000 RFQs, extrapolated). Fake mailbox in memory | `SPEED-5.4.md` |
| Keyboard and accessibility | job one done with the keyboard only in both languages (124 Tab presses; focus lost 4 times before, 0 after); 17 unnamed tables named; text-field borders raised to 3 : 1 (a visible design change); every text pair 4.5 : 1 or better. No screen reader used | `ACCESSIBILITY-5.4.md` |
| Security pass | no secret in the tree or in 185 revisions; one HIGH (the production cookie name) fixed; headers added; nodemailer 10.1.4 and `qs` 6.16.2; production advisories 15 to 8, the rest judged not reachable; S3 and S8 open | `SECURITY-PASS.md` |
| Pipeline at the last round commit | db 1,649 tests, browser 429 passed (English full, Arabic short check), evals OK. The unit-test count is not stated in the 5.4 report (3,432 at round 5.3) | `rounds/ROUND-5.4.md` |

**The ten blind jobs, clicks by the tester's own count (W8 basis, from its reset; some were presses of Refresh forced by the screen tool's old view, later fixed):** plain 8; new customer 9; scanned reply 12; revision 14 then 10; won, booking, hand-over 11 then 13; LCL 11; air 8; ask a colleague 14; WhatsApp customer chat 28 (it first reported "stuck", then finished after a note); possible RFQ 6. **The five counted click cases** (`click-count.spec.ts`, the product's best path): (a) plain 7, (b) new customer 8, (c) scanned reply 8, (d) revision 6, (e) a door rate with the destination-charges question 6; screen changes 0; unchanged through the whole batch.

What the blind run found and fixed: guides that said there was no Send button, never said customer mail lands in the common mailbox, or named a "Confirm these figures" button that did not exist; one real bug (the WhatsApp chat's **Confirm** and **Record** answered "That could not be found." for an RFQ-only chat); an air lane resolved to sea codes; a gazetteer label ("BGN/PCGN1956 - HAMAD") and a "(26685 days)" leaking into the screen and the quotation; an empty "Transshipment:" paragraph; a stale Possible RFQ mark. Left by design: the Possible RFQ count and the filter are two numbers (decision 13 forbids storing ordinary mail to make them one).

## 4. Known limits (plain)

- **Reading partner replies.** Whole-reply accuracy on blind sets is about half (15/30, 16/30). Reader limits found by the paid check and not fixed: equipment written as `20'` / `40'` is not matched (rs03), a sheet with only "Total all-in" rows and the unit above the table is dropped (rs06), "Flat rack" is read as a lump sum. A merged figure cell (a "Valid to" date merged over a lane's rows) is not carried to its rows; the table addendum is cut at 20,000 characters on a very long sheet. Coverage is always confirmed by a person. (REVIEW-LATER 10, 11.)
- **Names in images.** Of 91 planted names, 70 were hidden, 10 partly visible and 11 still readable; names in stamps, handwriting and letterheads are the weak spot. The privacy text must say "hidden where they can be read locally, not always" (END-CHECKLIST 5.1). A text page sent as an image is shielded less exactly than text.
- **Cargo.** Mail not read as an enquiry (thread replies, facts only in an attachment, cb21's "UN1993") shows no cargo facts. Dangerous goods and temperature marks hold partner requests until a person answers when the rules or the model found one (owner question).
- **Sorting.** Ordinary versus possible-RFQ is the soft spot; the Arabic word lists are AI-written.
- **The pane and the keyboard.** The keyboard-only job still takes 124 Tab presses (33 to the row, 30 inside the pane, 16 for each Send); skip-to-list and skip-to-pane shortcuts are not built (decision 59).
- **Scale.** Tested at 5,000 mails and 500 open RFQs; the 5,000-RFQ figure is an extrapolation.
- **Arabic.** Every Arabic string, PDF and sorter word is AI-written and unreviewed by a native speaker; UN/LOCODE has no Arabic names; only Outlook's Arabic forward header is tested; WhatsApp templates are English only (decision 52).
- **Money inputs.** Exchange rates are typed by hand (no feed); sanctions lists are imported by hand (no list ships; a weekly re-import is a person's job); no scheduled database dump exists yet.
- **Gmail** stays internal-only (no Google review) until the Owner decides (END-CHECKLIST 3.6). The Outlook add-in is parked (58). WhatsApp coexistence and the Tech Provider route are parked (67).
- **Keys.** `WA_PHONE_KEY` is not rotated by `keys:rotate`; `MAIL_TOKEN_KEY` stays set after a rotation and a rotation makes dismissed Possible RFQs show again. `files:seal` and a FILE rotation permanently delete older bucket versions after a verified read-back: a mirror first.
- **Security.** The strict nonce script policy is enforced on every page since batch 6 (S3; `CSP_SCRIPT_ENFORCE=0` is the rollback; signed-in screens still to be looked at on the real host); 8 production advisories are left, judged not reachable as built, and development-only advisories exist (S8); the API port 4110 must never be public (S5).
- **The PDF "View"** is checked in Chromium only; Safari and Firefox are untested (END-CHECKLIST 9.6).

## 5. NEVER TESTED against the real thing

Everything in this product that touches the outside world was tested against something we made. Do not read a green pipeline as proof of any line below.

- **A real mailbox.** IMAP, Outlook (Microsoft 365 through Graph) and Gmail were tested only against local fake servers and the in-memory fake mailbox. Real OAuth consent, token refresh, real header samples for the "inside and verified" rule (3.5), real rate limits and quotas, mail that arrives late or twice, and a real send from each provider have never run (9.1).
- **Real partner replies.** Every partner reply in the evals is synthetic, recorded, or written by the blind-set writer. No real forwarder's mail, rate sheet, scan or spelling has gone through the readers. The first weeks of the pilot are the first real test (9.4).
- **Real Meta / WhatsApp.** Only the local stand-in (`tools/dev/meta-standin`) has been used. Template approval and categories, delivery statuses and error codes, the 24-hour window edge, quality ratings, the media download host, real webhook payloads, the handshake, tokens, prices and rate tiers are all unproven (END-CHECKLIST 10.13 lists eleven). Nothing has been submitted to Meta.
- **A real screen reader.** Names, roles and contrast were scanned in a browser and the keyboard job was run; nobody has used NVDA, JAWS or VoiceOver on it (9.9).
- **A real production host.** No managed Postgres, no point-in-time recovery, no BYPASSRLS backup role, no off-site copy, no TLS, no clamd scanner, no real bucket. `pnpm files:seal` and `pnpm keys:rotate` were tested on a seeded database and store, never on a real bucket. The restore drill used development data on one Mac.
- **Real load.** Only the 5,000 mails / 500 open RFQs run on a laptop with a fake mailbox; no concurrent users, no real provider latency, no database that has grown for months.
- **The production keys.** No production `MFA_KEY`, `MAIL_TOKEN_KEY`, `LEARNING_KEY`, `WA_TOKEN_KEY`, `WA_PHONE_KEY`, `FILE_KEY`, `INTERNAL_PROXY_SECRET` or Anthropic production key exists; the session never read `.env`. No live model call has been made for real customer mail; every recording was synthetic.
- Also not run: the PDF in Safari and Firefox; a native Arabic read of anything; the real sanctions lists; a lawyer's reading of anything.

## 6. Open owner questions

All sit in `docs/records/REVIEW-LATER.md` "The 20 to look at first"; END-CHECKLIST 0.5 to 0.7 and 2.11 to 2.12 carry them. The ones the owner named for this document:

1. **W12's text.** Described, never given; two choices were taken under it (one form per PDF, the dependency patches).
2. **Decision 70's wording.** "Text PDFs are never sent as images" against the code that sends a text page as an image when its table cannot be rebuilt (reword, or never send).
3. **pe31.** A planner case that opens the Possible RFQs filter for "the mail that needs a person"; accept triage, or add a `needs_me` screen value (a catalogue change and a re-recording).
4. **Cargo-check scope.** The check also holds partner requests when only one reading found dangerous goods or a temperature.
5. **cb21.** A follow-up with "UN1993" is not read as an enquiry, so its facts are never shown; say where such facts go.
6. **A Manager's `rfq_status` on WhatsApp** returns counts only (label, deadline, counts); accept or refuse the tool to a Manager.
7. **Reader limits** (rs03, rs06, "Flat rack", merged cells): fix with a re-recording or leave listed.
8. **Security S8** (development-only advisories).
9. **The field-border colour** (#C9D0CE to #7F8C89; 30 screens failed WCAG 1.4.11 before, 0 now).
10. **Skip-to-list and skip-to-pane shortcuts** (decision 59).
11. Also open: the 5,000-RFQ counts design; a forwarded message under a partner's words reaching the model; the dependency patches; the lawyer's answers (5.5, 5.6); whether a fresh partner blind set is wanted before go-live.

## Accepted limits (owner, 9 Dec 2026)

Rulings of round 6.0 (batch 6). Each stays listed; none is fixed. Rows are closed in `docs/records/REVIEW-LATER.md` (nothing deleted).

1. **cb21 stays unread.** A follow-up about pallets ("UN1993") is not read as an enquiry (`readEnquiry` drops a "not an enquiry" answer), so its 4 facts stay 0 of 4 on the product path and are never shown. Nothing is built to say where they go.
2. **A Manager's `rfq_status` on WhatsApp returns counts only:** the status label, the deadline and counts; no names, texts or figures.
3. **Reader limits** (hold for images and plain text too): rs03, a sheet that labels its equipment `20'` and `40'` never matches (`containerKind()` needs a type suffix), so a person gets the options; rs06, a sheet with only "Total all-in" rows and the unit stated in a sentence above the table has its rows dropped (`states no unit`); "Flat rack" is read as a lump sum (`LUMP_STRICT` reads "flat"). No fix, no re-recording.
4. **Merged figure cells:** a merged figure cell, such as a "Valid to" date merged over the rows of a lane, is not carried to its rows (2 dates on the unseen set, rs-b13, never money; the plain text still holds it).
5. **The table-text cap:** the attachment text is cut at 20,000 characters after the table addendum is added, so the addendum of a very long sheet can be cut off; `ExtractResult.truncated` is set only for the 200,000 cap. None of the 30 test sheets nears a cap.
6. **The darker field border:** `--border-input` is #7F8C89 (was #C9D0CE) for WCAG 1.4.11: 3.5 : 1 on white, 3.2 on the ground; 30 screens failed before, 0 now.
7. **Skip-to-list and skip-to-pane shortcuts** (decision 59) are accepted; they cut a keyboard-only job that takes 124 Tab presses. A real screen-reader pass and a native-speaker review of the Arabic labels are still to do.
8. **Security S8:** the development-only advisories (vitest, vite, esbuild) are listed, not fixed. The dependency patches (`nodemailer` 10.1.4, a `qs` override) are accepted; 8 production advisories remain, judged not reachable (`docs/records/SECURITY-PASS.md`).
9. **The cargo check holding partner requests:** it holds them when either reading finds dangerous goods or a temperature, not only when the two readings disagree (the safe direction).

Checked against DECISIONS.md: this document changes no decision and builds nothing. It states where the code and decision 70's wording differ (open question 2), and where decisions 12, 13, 28, 32, 33, 52, 58, 67 and 70 stop short of proof (sections 4 and 5).


## Batch 7 additions (13 Dec 2026)
- **Operator console and access period** (73, 74): MARSA's owner adds, extends, suspends and ends companies and sees counts only, through a separate database role; reminders at 14, 7 and 1 days; 30 days read-only, then closed. END-CHECKLIST 8.0.
- **System email, sign-up links and forgot password** (75): one plain sentence plus a link, from a sender configured in `.env`; links work once and register exactly the invited address; "Forgot password" for everyone. END-CHECKLIST 1.4f. Nothing is really emailed until the owner sets up a sending account and domain.
- **Two-step sign-in** (76, owner ruling 13 Dec): each person's own choice, off by default; the operator's account always requires it.
- **Margin** (77, owner ruling 13 Dec): "markup" is now "margin"; each coordinator has their own default margin and Spot remembers the margin sent per customer and lane (suggested after the partners reply, edited in the customer's Margins card); with a manager, the manager approves the margin of every quotation; the Markup rules page, the Owner's default and minimum margin and the Owner's choice of when approval is needed are gone.
- **Sample mode**: a sample company made by the operator for a prospect, with made-up RFQs and mail; nothing leaves it.
- **Security sheet** (`docs/SECURITY-SHEET.md`) and the guides brought up to the 12 Dec build.
- **Owner-built on 12 Dec** (unchanged): decisions 23, 30, 40 and 63 reworded to match; the RFQs page; Confirm request details; no mailbox drop-down; pictures in a mail load when it is opened.
- **Open items from batch 7**: see `docs/records/rounds/BATCH-7.md`, "What you need to do".
