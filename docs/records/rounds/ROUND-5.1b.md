# Round 5.1b: the rebuilt table text for text PDFs, wired in (the owner's ruling on the round 5.1 hard stop)

9 Dec 2026, batch 5. Round 5.1 closed at `d27a952` with the hard stop open: in the text the product sent, 237 of 444 money figures on 15 table-heavy rate sheets did not land in their row and column. The owner ruled: "Yes. Wire in the rebuilt table text for text PDFs, re-record what it re-keys, and run the paid check inside the batch cap. Accept when no money figure is wrong on the 15 table-heavy sheets and no existing partner-quote eval loses a money field. Where a page's table cannot be rebuilt with confidence (merged cells, rotated text, a table split across pages), send that page as an image through the black-out path. A text PDF must never read worse than it did as an image. Record in the unit-economics notes how the rebuilt text changes the token count per PDF page. Under W12 this kind of choice is yours to make ... Log it and go on."

## What was done
- **A per-page confidence rule** (`packages/filetext/src/pdf-plan.ts`) [verified: `packages/filetext/test/pdf-plan.unit.test.ts`, `packages/vision/test/pdf-plan-prepare.unit.test.ts`]: a page whose table is rebuilt with confidence goes as today's plain text with the rebuilt table added below it ("The same table, each figure with its column:"); a page with no table stays plain text, byte for byte; a page that fails a check (rotated text; a figure without its header on its page; a merged name that cannot be tied to its rows; two figures of a line under one header) or has no text layer goes as an **image through the black-out path**. **One form per PDF:** if any page needs an image, every page of the PDF is an image. Each figure carries only its leaf header ("40FR: 3,400"); group headers are written once in a legend line. No PDF is ever sent as a document.
- **A gap closed:** a text PDF in a partner's reply was read by no reader before; the partner-quote reader now reads its pages (`prepareImages(..., { textPdfs: 'send' })`); a customer's text PDF with a table reaches the model as plain text plus the addendum.
- **The first form was rejected by the first paid check** (replacing the plain text with the rebuilt text: 30 right, 0 wrong, 12 blank, against images 33: it read worse on rs04 (a mixed PDF), rs13 (a group header copied into the evidence read as "lump sum") and rs02). The second form (above) reads as well as today's text.

## Results (`docs/records/RATE-SHEETS-CHECK.md`, `RATE-SHEET-READ-CHECK.md`, `RECORDING-RUN-5.1b.md`)
- **Free check, no model, the first set:** 17 pages: 12 plain text plus addendum, 5 images; in the text the model receives 407 figures right, **0 wrong**, 0 blank; 190 figures on image pages. (Before: 237 of 444 money figures did not land.)
- **Paid check, the first set, 42 lanes read three ways:** (a) today's text 36 right / 0 wrong / 6 blank; **(b) the wired path 36 / 0 / 6**; (c) images 33 / 0 / 9. **No wrong money figure; (b) is at least as good as (c).** rs03 and rs06 are blank in every way (reader limits: "20'" and "40'" equipment labels are not matched; "Total all-in" rows are dropped for lacking a unit): listed, not fixed here.
- **The unseen set** (15 new sheets, 487 figures, written by the permission-enforced writer after the fix, not tuned on): free check 363 right, 2 wrong (not money: a merged "Valid to" date not carried to its row on rs-b13), 117 on image pages; paid: **8 of 8 lanes right** (one lane on each of 8 sheets) on both ways. The guard is thinner than the headline: 8 live lanes plus the free check on all 15 sheets; logged.
- **No existing partner-quote eval loses a money field:** no recorded request holds a table PDF's text; the dry passes of every recording script show 0 re-keys.
- **Spend: USD 2.80** (three runs, 120 calls: 1.944 + 0.549 + 0.304). Batch 5: about USD 3.97 of USD 10.00.
- **Tokens per rate-table page** (estimates; `docs/records/MODEL-RECORDING-COST.md`): plain text about 259, plain text plus addendum about 469 (1.8 times, about USD 0.0009), an image about 2,300; the usage log keeps costs only, so the token figures stay estimates.

## W3 review
One pass: **PASS**, no blocking finding. Its points fixed: stale figures and labels in NAME-SHIELD s21, REVIEW-LATER, MODEL-RECORDING-COST and RATE-SHEETS-CHECK (the first form is labelled replaced); decision 70's wording named for the owner; the unseen-set guard stated plainly; the merged-date gap and the page-text cap logged.

## For the owner
1. **Decision 70 reads "Text PDFs are never sent as images".** The code now sends a text page as an image (a) where its table cannot be rebuilt with confidence (your ruling) and (b) for every page of a PDF when any page needs an image (one form per PDF: my choice under W12, because mixing forms made the model read only the image page). Text pages sent as images are shielded by local OCR (a stated limit), where text is shielded exactly. Amend the decision's wording?
2. The reader limits rs03 and rs06; a merged figure cell (a date merged over a lane's rows) is not carried to its row (a rule to add: such a page goes as an image).

## Defaults
REVIEW-LATER rows dated 2026-12-09 marked "5.1b". No migration; no prompt change; no manual step.

Checked against DECISIONS.md: touched 13, 28, 32, 70; conflicts: decision 70's wording (listed for the owner); no test: none; not covered by a decision: the one-form-per-PDF rule (W12, logged).

Pipeline [verified, one run on this tree]: lint, typecheck, unit 3432 tests, Arabic gate 8, evals OK, db 1633 tests, browser 424 passed 4 skipped (en full; ar short check); clicks 7, 8, 8, 6 and case (e) 6; screen changes 0. PIPELINE OK.
