# Changes of 15 December 2026 (branch `batch-5-final`)

Owner's order, in one line: when the customer's mail states the journey plainly, Spot builds it itself and asks nothing; it asks only when it is truly not sure; and what partners charge where two lanes meet is in the price.

Checked against DECISIONS.md: decision 7 was **changed** by the owner's order (below), decision 84 was **added** by it. No other decision is touched. Nothing here sends mail by itself and no check before Send was weakened.

Screens: `screens/` next to this file (English and Arabic). The partner request text as generated is in `screens/02-partner-request-text-en.txt`.

---

## 1. What a person sees now

| Situation | Before | Now |
|---|---|---|
| Mail: "go by sea to Jebel Ali and then truck it to our yard in Doha" | One sea lane to the wrong place (the subject's Doha), a question "does this need a second lane?", and the second-lane form starting from Doha | Lane 1 sea full container Hamburg to Jebel Ali, lane 2 truck full load Jebel Ali to Doha (1 truck for a 40' box). No question. The header still reads Hamburg to Doha |
| Mail says "by air to Doha then truck to Riyadh" | One air lane and a question | Both lanes. The road leg is a full or a part load by the cargo (see section 3), with a line on the RFQ saying why |
| Wording is hedged or unclear ("or", "maybe", "alternatively", a third leg, an unknown road end) | Question (or sometimes silence) | Still one lane and the second-lane question, and the question is always asked when a road leg was seen |
| "Trucking from our factory to the port", "truck loading must be side-loading" | Could read as a second leg | Not a second leg, no question (collection and truck notes are not an onward leg) |
| Remove a second lane Spot made | Lane 1 stayed at the port | Lane 1 goes back to where the journey ends |
| Paste a request that states both legs | Lane 1 only, a review raised on create | The form shows "The second lane: Truck, full load · Jebel Ali → Doha" with **Remove the second lane**; creating makes both lanes, no review |
| Two-lane price | Charges listed at the transfer point were dropped | They are added to the freight and shown: "Includes USD 135 charged at the transfer point" |
| A partner says the transfer-point charges are not included and nobody priced them | Silently missing | The option is incomplete, the quotation states it, the usual acknowledgement applies |
| Both partners list the same kind of fee at the transfer point | Not seen | Both counted, and a warning says to check it is not billed twice |
| Partner request drafts on a two-lane RFQ | No mention of the transfer point | They ask for the charges at the join, as separate items |
| Mail moved to the Inbox by "Trust this sender", Archive, or moved in Outlook | The RFQ showed "This mail is no longer in the mailbox" | The mail opens. Attachments, Aqeel and the work list use the same saved id, which now follows the move |

## 2. Decisions

- **7 (changed, owner 15 Dec 2026):** when the customer's words state both legs plainly (by sea or air to a port or airport, then by road to a place), Spot makes both lanes itself with their modes and asks no second-lane review. When it is not sure, and when a partner's price stops short, a person adds the lane after a review, as before.
- **84 (new, owner 15 Dec 2026):** what partners charge where two lanes join is part of the price (added to the freight whenever the freight is ours). Partners are asked to list it. If a partner says it is not included and no quote prices it, the option is incomplete and the quotation says so.
- Every judgement call is in `docs/records/REVIEW-LATER.md`, "DECIDED WITHOUT THE OWNER", 15 Dec rows, each with how to undo it.

## 3. How the road leg is decided (air or part container, then road)

1. A container: a full truck load, one truck for each 40' or 45' box. 20' boxes share a truck (two to a truck) only when the weight is known and two fit in 22 t; otherwise one each.
2. The customer's words: "full truck" / "part load". A negation counts ("we do not need a full truck").
3. The nature of the cargo: a temperature mention gives a full truck of reefer type; out of gauge gives a full truck.
4. The size: from 10,000 kg, 40 cbm or 15 pallets it is a full truck (trucks = the most of kg/22,000, cbm/80, pallets/33, at least 1); below that a part load.
5. No weight, volume or pallets and nothing above: Spot asks (the only case where it cannot reason).

The thresholds are in `packages/intake/src/read/two-legs.ts` (`FULL_FROM`, `TRUCK`).

## 4. Edge cases tested (rules only, no model, no cost)

`packages/intake/test/two-legs.unit.test.ts` and 54 further phrasings run against the real place table. The harness found real bugs, all fixed:

- A container plus the word "truck" made the whole mail read as a road job: the containers were never read and the mode was "unclear". Now the first leg is decided first.
- "Trucking from our factory in Ningbo to the port" produced a truck lane from Qatar back to Ningbo. Collection, pre-carriage and truck notes are now not an onward leg.
- "Then truck to Riyadh then truck to Dammam" (three legs) made two lanes. Now a person is asked.
- "Alternatively sea direct to Dammam" in a later sentence did not stop the auto lane. It does now.
- "+", "followed by road transport", "overland", "where it will be trucked", "From there, truck it...", wrapped lines, capitals, Arabic, "fly", "ship to X and truck from there" were missed. They are read now.
- "As there is no direct vessel, ..." (a reason) wrongly counted as a hedge.
- "Shanghai (PVG)" on an air request resolved to the city's sea row. This unit test had been failing since 14 Dec; now fixed.
- A road leg that was seen but not certain was sometimes silent. Now the question is always asked.
- Moved mail: the same saved id feeds attachments, Aqeel and the work list; they now follow the move.
- Pasted requests silently lost the second lane.
- Removing Spot's second lane left lane 1 short.

Other tests added: transfer fee under "other", same fee on both sides, partner says not included, moved mail from the app and moved in Outlook, lane removal, reason sample and Arabic wording for the new warning.

## 5. Checks run (and what they say)

See the results block at the end of this file.

## 6. Try it by hand (W14)

1. Send yourself the Hamburg/Jebel Ali/Doha mail from a customer address (or paste it on New RFQ). Open the RFQ: two lanes, no second-lane question.
2. Send "by sea to Jebel Ali or truck to Doha": one lane and the question.
3. Send an air mail ("by air from Frankfurt to Doha then truck to Riyadh, 450 kg") and then the same with 14,000 kg and with "pharma 2-8 C": part load, full truck, full reefer truck.
4. On a two-lane RFQ press **Draft the requests** and read the line about the charges at the join.
5. Enter a quote per lane by hand with a charge at the join, press **Compare**: the freight shows "Includes ... charged at the transfer point". Comparisons made before today must be run again.
6. In Outlook press **Trust this sender** on a Junk mail and open its RFQ: the mail shows.
7. Remove a second lane Spot made: lane 1 ends at the final destination again.

## 7. Known limits (listed, not fixed)

- IMAP: a mail moved to a folder other than the Inbox or Sent by another program is found by the header only in those two folders.
- A fee a partner files under "freight" or "other" without naming it a transfer, border or transit fee is still shown but not added (as for every single-lane quote).
- Two partners billing the same real fee are both counted (it is warned about, not removed).
- Air then road without a weight, volume, pallets or a temperature or out-of-gauge mention: Spot asks.
- Road then sea, sea then air, and more than two legs are laid out by a person.
- WhatsApp and pasted requests use the same reading; the paste form shows the lane, a WhatsApp chat makes both lanes directly.
- Margin memory is keyed to the first lane (as for any two-lane RFQ), which is now the sea leg.

---

## 8. Results block (what was run, what it said)

**Passing, in the parts this change touches**
- Unit and database tests for intake, quoting, sourcing, kernel, the intake and inbox API tests and the Arabic parity test: 152 files, 2,252 tests passed.
- Reading probes (rules only, no model, real place table): 54 of 54 phrasings behave as expected (35 that must make or read lanes correctly, 19 that must not make a lane or must ask).
- Browser (isolated test stack, own database and ports, fake mail; English and Arabic): the new spec `e2e/specs/two-lane-auto.spec.ts` passed all 18 runs (the mail makes both lanes with no question; the partner request carries the transfer-point line; a partner price with a transfer charge raises the freight by 135; removing the second lane restores lane 1; the pasted form shows the lane and removes it).
- Screens looked at by eye in `screens/`, English and Arabic, including the right-to-left layout.
- Evals (`pnpm evals`, replay, no live call): identical to the baseline taken before the change. No score fell because of it. No live model call was made at any point in this work.

**Failing, and NOT caused by this change** (each is in a file or area this change does not touch; the browser ones were re-run on the untouched last commit and fail the same way)
- Browser, 14 of 83 related runs, identical on the untouched commit: the pane's step rail and "Needs me" checks (`inbox-rfq.spec.ts` x4, `rfq-pane.spec.ts` x2, `second-lane.spec.ts` x1 and `compare-lanes.spec.ts` x1, each in English and Arabic where it ran).
- Unit and database, outside the touched areas: draft-footer, no-auto-send and partner-text-writer registries flag `e2e/seed.ts` and the sample seed; Arabic count scan flags `packages/kernel/src/system-mail.ts`; page-gate for `(app)/alerts/page.tsx`; `router.push` in `CheckRequest.tsx` (pane rule); sealed-column registry for `operator_mfa`; the access route walk for the password-reset routes; the guide-name check for "Not an RFQ" in `check-and-price.md`; Aqeel recorded cases with no cassette; the eval gate and the final blind sets (the baseline evals already say "could not run" and "pending re-record").
- Typecheck: one error in `packages/intake/test/enquiry.unit.test.ts` (a test file this change does not touch).
- Lint: the same files as before the change.
- One unit test that failed since 14 Dec (`air-iata`, "Shanghai (PVG)") was fixed by this work.

**Review (W3)**: a fresh reviewer read the source (it could not read files outside the repository, so it judged the code directly, not the saved diff). Two blocking findings were fixed before the commit, each with a test:
1. A road leg the customer arranges themselves ("our own trucks will take it", "we will arrange trucking ourselves", "the consignee will arrange the truck") made a second lane. It is now neither a lane nor a question.
2. The API accepted a second lane that did not start where lane 1 ends. A second lane now always starts where lane 1 ends.

Non-blocking findings taken: other ways offered in another sentence ("instead", "may look at air", "also quote direct by truck") stop the automatic lane; air then road with a known road end but no usable load keeps lane 1 as the mail read it and asks; removing a Spot-made lane restores lane 1 only when the removed lane had a destination; transfer-point amounts are added only when the freight is priced, all or nothing; a partner who says its own transfer-point charges are not included and prices none now raises the incomplete reason per side. Not taken, listed above under known limits: IMAP moved to other folders; a heal write on a read (it runs only when the stored id is already gone).

Not done, on purpose: no model prompt was changed, so no recording and no new baseline were needed; the owner's rule for live recordings (W6) was not triggered.
