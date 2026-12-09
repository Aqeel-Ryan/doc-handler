# SPEED-5.4: the inbox with 5,000 mails and 500 open RFQs (round 5.4, 9 Dec 2026)

Checked against DECISIONS.md: decisions 13 (nothing about ordinary mail is stored), 31 (reading marks nothing), 59 to 63 (the list, the pane, the tags, the smart folders). Nothing here changes what is stored, sent, shown or read; no decision is touched.

**Result: nothing is over 2 seconds, so no query, index, migration or limit was changed.** The slowest wait a person has is about 0.8 s (a smart folder).

## What was measured

- **Seed** `tools/scripts/test/seed-speed.ts` (test only; refuses any database whose name does not start with `spot_e2e` or `spot_speed`, and production): one company with the coordinator Sara (the e2e seed's, or made by the tool when the database has none), **500 open RFQs** spread over eight steps (check the request, drafts to send, waiting for partners, compare, set the price, send the quotation, waiting for the customer, the customer answered), **plus 50 won and 25 passed on** (575 RFQs), 60 customers, 8 partners, about a tenth unassigned and a tenth held by a colleague; each RFQ has 1 to 3 mail refs; some have attachments. The **5,000 mails** (5,055 with the e2e ones) are in the fake mailbox of the e2e API (decision 13: the database holds ids only), posted through a new test-only route `POST /__e2e/inbox/bulk` in `apps/api/src/modules/inbox/fake-inbox.ts` (404 outside the e2e stack). About 1,400 of them are the RFQs' mails; the rest are spread over Inbox, Archive, Sent, Junk and Deleted Items; a ninth carry a PDF.
- **Tool** `tools/scripts/measure-speed.ts`: Chrome (Playwright), signs in as Sara through the form, one warm-up, then 5 runs; the table gives the median (max in the JSON `e2e/.results/speed-final.json`). Browser times run from the action to the thing being on screen; API times are the same routes called from the page with its session (they include the web proxy).
- **Machine**: Apple M5 Pro, 18 cores, 48 GB, macOS, load average about 3 (other jobs running). Stack: the built web app (`next start`), the API, Postgres 5442 (Docker), `LLM_MODE=replay`, no model call. Ports 4330/3330, database `spot_e2e_p54` (dropped afterwards).
- **What this does NOT measure**: the real providers. The fake mailbox is in the API's memory, so "the mail list" costs what MARSA adds (marks, work), not Microsoft's, Gmail's or an IMAP server's own time.

## The table

"Before" is the first run on the freshly loaded database (no planner statistics yet, as right after a bulk load). "After" is the same stack after `ANALYZE` (what autovacuum does by itself within a minute on a live database) and the final build of this round. No product code on these paths changed.

| Page / action | Before | After | How measured |
|---|---|---|---|
| Inbox first paint (folder pane and 25 rows) | 495 ms | 409 ms | browser: navigation to rows shown |
| "Needs me" count on the folder pane shown | 782 ms | 278 ms | browser |
| Open a mail (click to the body shown) | 64 ms | 59 ms | browser |
| Open an RFQ mail (conversation and right pane) | 107 ms | 117 ms | browser: until the pane has its step |
| Smart folder Needs me (100 rows shown) | 808 ms | 818 ms | browser |
| Smart folder Waiting for partners | 818 ms | 817 ms | browser |
| Smart folder Waiting for the customer | 812 ms | 812 ms | browser |
| Smart folder Won | 816 ms | 818 ms | browser |
| Smart folder Passed on | 818 ms | 813 ms | browser |
| Open the pane of a smart-folder RFQ row | 102 ms | 110 ms | browser |
| Switch folder to Archive | 48 ms | 49 ms | browser: response and first row |
| Search "speed 2" in the list | 21 ms | 24 ms | browser |
| Deep link `/inbox?rfq=<id>` (pane shown) | 573 ms | 495 ms | browser: page load to the pane |
| API `GET /inbox/mailboxes` | 6 ms | 6 ms | page fetch |
| API folder counts `GET /inbox/:box/folders` | 5 ms | 6 ms | page fetch |
| API list `GET messages` (25) | 16 ms | 17 ms | page fetch |
| API list with search / unread filter and sort | 24 / 15 ms | 24 / 15 ms | page fetch |
| API one message / one thread | 5 / 5 ms | 5 / 5 ms | page fetch |
| API work `rfqWork` (24 ids on the page) | 16 ms | 16 ms | page fetch |
| API panel, bunch | 14, 5 ms | 14, 5 ms | page fetch |
| API smart folder `GET /inbox/rfqs` (100 rows and all five counts) | 360 ms | 285 ms | page fetch |

The 0.8 s of a smart folder is the 0.29 s of the API plus drawing 100 rows; both are the whole price of that click. The folder counts (`counts`) need the work of every RFQ the person may see, so every smart-folder page and the 60-second "Needs me" check pay for all 575 (about 0.5 ms each).

## Query timing (EXPLAIN ANALYZE of the work query)

`FACTS_SQL` in `packages/intake/src/inbox/work.ts` for all 689 RFQ rows of the database (superuser, so no row-level security): 172 ms before statistics; after `ANALYZE` the plan is the same shape (nested sub-selects per RFQ, small sequential scans because the tables are small). Per RFQ the loop in `rfqWork` then asks `rfqReadiness` for each open RFQ, which is what makes `/inbox/rfqs` cost about 0.5 ms per RFQ.

## Not changed, and why (so the next person can decide)

- **Scaling:** the smart-folder routes cost about 0.5 ms per RFQ the person can see, so 5,000 RFQs would be about 2.5 s (an extrapolation, NOT measured). If a company ever holds that many, the fix is to compute the folder counts once per minute, or to write the work state in a column when an act changes it; that is a design change (the work is read from facts on purpose: decision 61) and is **not** done here.
- No new index: the existing ones (`rfq_message_rfq_idx`, `partner_quote_rfq_idx`, `customer_quote_*`, `rfq_mail_ref_*`) are what the plan would use once the tables are big enough; at this size the planner correctly prefers a scan. No migration from 0075 was needed.
- The first request after an API restart is not in the table (one warm-up run is thrown away).

## Batch 6 change (round 6.0, 9 Dec 2026): the counts are set-based

*Round 6.0 close: the 1,000 and 5,000 timing guard is opt-in (`SCALE_TEST=1 pnpm exec vitest run --project db packages/intake/test/inbox-counts-scale.db.test.ts`), because its backdated rows in the shared test database slowed other database tests into timeouts. The 240-RFQ equality test stays in the pipeline.*

Checked against DECISIONS.md: decision 12 (a coordinator sees own and unassigned; no "all RFQs"; nothing outside a person's scope), decision 61 (the work is read from facts). Nothing stored, sent, shown or read changed; no migration.

**What changed.** `GET /inbox/rfqs` (`loadWorkList`, `rfqWork` in `packages/intake/src/inbox/work.ts`) used to ask the readiness check (`rfqReadiness`, 2 queries) and each booking leg (4 queries) once per RFQ, and counted mails and chats per RFQ for every RFQ. Now: readiness for all RFQs in 2 queries (`rfqReadinessMany`, same rules), the booking legs of all won RFQs in 4 queries (`legStatesMany`, `legFactsMany` in `packages/kernel/src/booking-state.ts`), the hand-over count as one grouped join inside the facts query (the per-RFQ sub-select let the planner pick a whole-index scan, 9 to 18 s at 5,000 in some runs), and the mail and chat counts for the one page only. The visibility filter and `workOf` are untouched. The Aqeel "needs me" tool and the panel use the same functions.

**Measured** [verified: run here, test DB on 5442, `packages/intake/test/inbox-counts-scale.db.test.ts`, one coordinator, the mix of the speed seed made by `tools/dev/bulk-rfqs.ts`, statistics gathered after the load, shared laptop under normal load; the browser was not used]:

| Count | 1,000 RFQs | 5,000 RFQs | Old logic, same data |
|---|---|---|---|
| `/inbox/rfqs`, each of the 5 folders (all five counts in each) | 0.08 to 0.27 s | 0.4 to 1.8 s (usually under 1 s) | whole call 0.7 to 2.5 s (1,000); 3.4 to 35 s (5,000) |
| `rfqWork` of 100 ids (`/inbox/work`) | 18 to 42 ms | 28 to 108 ms | not measured |
| another coordinator (about 190 / 960 RFQs in scope) | 32 to 82 ms | 100 to 380 ms | not measured |

Nothing is over 2 s. The 5,000 figure varies between runs (the planner's estimates for a table holding several companies are weak, about 9 rows estimated for 5,000); the worst single call seen was 1.8 s, so the margin at 5,000 is thin on a loaded machine. The test guard is 3 s. Right after a bulk load with NO statistics the old and the new code both stall (the new one 9 to 12 s at 5,000 before the hand-over change); autovacuum analyzes within about a minute on a live database. The only counts that exist are these folder counts and the "Possible" counts (a plain query, not per RFQ).

**Pinned by test** (same file): on a 240-RFQ seed the new work equals the old per-RFQ logic (kept in the test as the reference) for every RFQ and every viewer (coordinator, colleague, manager, owner, owner also coordinator), and the five counts equal; the hand-over count, the batch readiness and the batch leg states equal the single ones.
