# Recording run, round 4.1 (8 Dec 2026)

Money cap: **USD 2.00** (owner). Stated before any call (free dry pass of `tools/scripts/local-read-measure.ts`): 39 calls now (32 `vision-read`: the 12 image cases whose image changes after the black-out, the 10 planted images before and after; 7 `vision-read-second`), and up to 10 more second readings that depend on first readings not recorded yet: **at most 49 calls, about USD 1.07** (priced at the vision-read average of earlier image runs). Pre-flight first; stop if refused.

## The run, and the stop (W4: the order's limit)
Pre-flight OK. `local-read-measure.ts` with `MAX_USD=1.90`: **57 calls answered, 0 refused, USD 0.898** (with the pre-flight: USD 0.898). Batch 4 spent so far: USD 0.63 (round 4.0) + USD 0.90 = **about USD 1.53**.

**Fields right before and after the black-out, 32 cases: 216 → 206 (−10). The order's limit is 3: STOPPED, reported to the owner. No further call, no baseline accepted, nothing committed.** Money fields read wrong after the black-out: none.

Fields lost (12; two others gained): consignee, shipper or notify party blank after the black-out on rfq-po-scan (3), pl06 (2), pl07 (2), pl08, pl09, pl10 (2): the black-out hides a party's company name, and the reader then has nothing to read for that field; pl07 ready_date right before, wrong after.

Planted names (91), by kind: planted / OCR reads it in the original image / still read by OCR after the black-out / in the model's answer after the black-out: typed 49 / 37 / 2 / 1; letterhead 18 / 10 / 0 / 1; logo 7 / 7 / 0 / 0; stamp 6 / 3 / 0 / 1; handwriting 11 / 3 / 1 / 0. Items the OCR cannot read are not blacked out and stay in the pixels sent to the model (about 34 of 91: typed 14, letterhead 8, stamp 3, handwriting 9). The model's answer is a set of fields, so "in the model's answer" undercounts what it saw.

## Second run, after the owner's option 1 (placeholder in each box) and the better local finding
Stated before any call (dry pass): 24 first readings (the AFTER side: 14 of the 22 cases and the 10 planted pages; every BEFORE recording exists), USD 0.53, and up to 20 second readings that depend on them: **at most 44 calls, about USD 0.96**. Already spent in round 4.1: USD 0.90; run with `MAX_USD=1.08` so the round cannot pass USD 2.00. Pre-flight first.

**Outcome:** pre-flight OK; **44 answered, 0 refused, USD 0.741**. Fields right 216 → 213 (within 3), no money field wrong; but two names restored wrongly (rfq-po-scan consignee, pl08 consignee): a W10 stop, reported to the owner. Round 4.1 spent: about USD 1.64.

## Third run, verifying fixes A and B (owner: yes; round 4.1 cap now USD 3.00 in total)
The second run found two names restored wrongly (W10 stop): rfq-po-scan consignee ("Ltd Al Fanax Trading WLL": a noisy OCR pass joined two columns and its box took over) and pl08 consignee (restored in the OCR's spelling, hamza lost). Fix A (a record's name first seen in an image is restored in the record's own spelling) and Fix B (overlapping readings share one box and one token from the most reliable reading). Stated before any call: 11 images change (11 first readings) and up to 9 second readings: **at most 20 calls, about USD 0.34** (the second run's real cost per call). Spent in round 4.1 before this run: about USD 1.64; run with `MAX_USD=1.30`. Owner's accept rule: no name restored wrongly, no money figure wrong, fields right within 3 of 216; rfq-po-scan shipper (the address written after the token) listed.

**Outcome:** pre-flight OK; **20 answered, 0 refused, USD 0.333**. Fields right 216 → 215, no money field wrong; lost: pdf2-ningbo-dammam routing (blank, listed under W10), rfq-po-scan shipper (owner-listed), pl07 ready_date (owner-listed); gained ar-sheet-indic routing, merged-air-breaks transit. All 68 tokens the model copied were restored to the item they were issued for. **Round 4.1 spent: about USD 1.97 of USD 3.00** (three runs: 0.898 + 0.741 + 0.333, and three pre-flights). Batch 4 so far: about USD 2.60.

## Fourth run, after the W3 review's two blocking fixes (boxes of different items never merge by their margins, a losing token is aliased only when it appears nowhere else; a label never widens over a word with a digit)
Stated before any call (dry pass): 6 images change (6 first readings) and up to 4 second readings: **at most 10 calls, about USD 0.17**. Round 4.1 before this run: about USD 1.97 of USD 3.00; `MAX_USD=0.40`. Same accept rule.

**Outcome:** pre-flight OK; **10 answered, 0 refused, USD 0.164**. Fields right 216 → 215, no money field wrong; the same three listed fields. All 70 copied tokens restored as issued. **Round 4.1 total: about USD 2.14 of USD 3.00** (four runs: 0.898 + 0.741 + 0.333 + 0.164, and four pre-flights). Batch 4 so far: about USD 2.77.

## Fifth run, after the second W3 review's blocking fix (no box ever crosses an amount, id or date)
Stated before any call (dry pass): 3 images change: **at most 6 calls, about USD 0.10**. Round 4.1 before this run: about USD 2.14 of USD 3.00; `MAX_USD=0.25`. Same accept rule.

**Outcome:** pre-flight OK; **6 answered, 0 refused, USD 0.150**. Fields right 216 → 215, no money field wrong; the same three listed fields. **Round 4.1 total: about USD 2.29 of USD 3.00** (five runs, 137 calls, and five pre-flights). Batch 4 so far: about USD 2.92.

## Sixth run, after the owner's option 1 (never cover a figure, never refuse: the box is cut around a protected word)
The third W3 review blocked the re-reading exception; the rule narrowed as the reviewer gave brought 13, then 9, refusals (fields right 208 → 148 on replay): W4 stop, reported; the owner chose option 1. Stated before any call (dry pass): 10 images change and up to 8 second readings: **at most 18 calls, about USD 0.30**. Round 4.1 before this run: about USD 2.29 of USD 3.00; `MAX_USD=0.70`. Accept rule (owner): no money figure wrong, no name restored wrongly, fields right within 3 of 216.

**Outcome:** pre-flight OK; **18 answered, 0 refused, USD 0.298**. Fields right 216 → 215, no money field wrong, no image refused; the same three listed fields. **Round 4.1 total: about USD 2.59 of USD 3.00** (six runs, 155 calls, and six pre-flights). Batch 4 so far: about USD 3.22 (round 4.0 USD 0.63, counted against the grouped cap of round 4.5; round 4.1 USD 2.59 against its own cap).
