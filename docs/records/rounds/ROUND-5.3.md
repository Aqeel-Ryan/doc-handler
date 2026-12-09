# Round 5.3: the final re-recording

9 Dec 2026, batch 5. Everything else this batch re-keyed was recorded in its own round (the sign-off shield, the planner v8 and the first round 5.0 images in 5.0; the two-reader OCR in 5.1; the text-PDF wiring re-keyed nothing). What remained: the enquiry prompt change for cb18 and cb21 (the owner's order: "Prompt changes for cb18 and cb21 go into round 5.3").

## What was done
- **Enquiry prompt v4 (rejected):** "Fill the cargo facts whatever you decide for is_enquiry" plus a clause that a mail which only adds details to a shipment already under discussion is not an enquiry. Recorded (110 calls, USD 0.028): cb18 and cb25 became enquiries as designed, but the second clause (cues such as "the shipment", "our order") also made the model call cb22, cb24, cb26 and cb28 "not an enquiry": **cargo-facts-product fell 68 → 57 of 81** (the model's cargo readings were identical; the loss was four mails no longer read; 0 shown wrong): a W4 stop; diagnosed from the recordings, no new call.
- **Enquiry prompt v5 (kept)** [`prompts/enquiry/v5.md`; v1 to v4 stay as history; `ENQUIRY_INSTRUCTIONS` in `packages/intake/src/read/enquiry.ts`]: v4's first line stays; the true-clause stays (a mail that describes cargo it wants shipped and asks nothing else is a request to move cargo, also with no destination or mode); explicit cues are added (a route, or "please advise", "can you handle this", "transport ... please" is a request whatever else it says); the false-clause is narrowed to an explicit back-reference in the mail's own words ("as discussed", "following our call", "the quote you sent", "our booking"). The owner's standing allowance (one verifying re-recording after a fix) was used once.
- **Results of v5** (`RECORDING-RUN-5.3.md`): enquiry 82/82; **cargo-facts-product 73 of 81 (was 68), 51 shown, 0 wrong**; cargo-facts-merged 77/81; whatsapp-chat-read 106/119 (was 104); **W10 per case: no case lost**; gained cb18 (size, stackable) and cb25 (weight, dangerous goods, temperature). **cb21 stays unread** ("the pallets are Class A quality ... UN1993": its facts are not used on the product path; using them on the linked RFQ would change how the model's answer is used: listed for the owner since round 4.0). The sorter's pinned sets are untouched (rules only): 40/40/39/38.
- **The WhatsApp switch-on gate marker:** the sign-off fix has passed its tests (`shield.unit.test.ts` round 5.0, `shield-fixtures.unit.test.ts` incl. the WhatsApp chats), the shielded-versus-unshielded comparison (no money field changed) and the final grouped run, so `SIGNOFF_PASSED` is set in `apps/api/src/modules/whatsapp/signoff-gate.ts` (round 5.3). **The lines stay off** until the Admin connects and syncs them; END-CHECKLIST 5.5 (the lawyer) still gates real customer text.
- **Spend: USD 0.056** (two runs of 110 calls). Batch 5: about USD 4.03 of USD 10.00.

## For the owner
1. cb21 remains unread on the product path (listed since round 4.0).
2. The WhatsApp switch-on gate is open in code; the lines are off and need the Meta account (END-CHECKLIST 10.x) and the lawyer's answer (5.5).

## Defaults
REVIEW-LATER rows dated 2026-12-09 marked "5.0 cargo" and "5.3". No migration; no manual step.

Checked against DECISIONS.md: touched 28, 32, 49, 67; conflicts none; no test: none; not covered by a decision: none built.

## W3 review
One pass: **PASS**, no blocking finding. Its points fixed or logged: the gate marker's wording narrowed to what is true ("the sign-off rule changes no money field; the one money difference in the comparison, held-out ho-air-03, is unchanged since round 3.4"); the marker committed only with a green pipeline; the gate test no longer exercises the route's 409 (the refusal is covered with every combination in `signoff-gate.unit.test.ts`; a route test with a closed gate is proposed); facts may now be filled on mail judged not an enquiry (the product path does not use them for non-RFQ mail: re-check if the linked-RFQ path ever reads them).

Pipeline [verified, one run on this tree; after it only the marker's wording (a string) changed, its test run]: lint, typecheck, unit 3432 tests, Arabic gate 8, evals OK, db 1633 tests, browser 424 passed 4 skipped (en full; ar short check); clicks 7, 8, 8, 6 and case (e) 6; screen changes 0. PIPELINE OK.
