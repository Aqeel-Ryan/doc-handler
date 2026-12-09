# Round 5.1: local reading, a better reader, and text PDFs

9 Dec 2026, batch 5. Round 5.2 was committed ahead of this round (`33760e3`) because this round waits on an owner decision (the text-PDF hard stop below); the two were kept out of each other's commits.

## What was done
- **The reader comparison** (`docs/records/LOCAL-READER-COMPARE.md`, `LOCAL-READER-COMPARE.measured.md`) [verified: run on the 34 page images with every network call blocked, 0 attempts]. **There is no set of 42 images in the repository:** the measurement reads 22 cases (two of them two-page scanned PDFs) plus 10 planted pages = 34 page images. Candidates, all local: Tesseract 5 (tesseract.js, Apache-2.0, 58 MB), PaddleOCR PP-OCRv5 through `onnxruntime-node` (Apache-2.0 and MIT; models 20.6 MB, runtime 48 MB), RapidOCR, EasyOCR, docTR (Python and PyTorch, not run), Surya (code Apache-2.0, weights free only under USD 5M revenue and funding: not suitable). Licence links and install sizes are in the comparison. Of 91 planted names found: Tesseract alone 64, PP-OCRv5 alone 59 to 67, **both together 80**; misread figures 91 → 57, missed figures 113 → 89; about 7 s a page against 6 s.
- **Kept: Tesseract and PP-OCRv5 together** (`packages/vision/src/local-ocr-ppocr.ts`, `local-ocr-joined.ts`; models in `packages/vision/ppocr` with their sha256), selected in `local-step.ts`. Runs in our process; nothing is sent outside [verified: `packages/vision/test/local-ocr-joined.unit.test.ts`: network blocked in the main and worker threads, model hashes checked, all 34 fixture images through the product step, none refused, no protected pixel painted]. Either reader failing makes the gateway refuse the image. The protected-word, cut-around, placeholder and brand rules are unchanged.
- **Three defects found by the re-measure and fixed:** (1) a token followed by a digit ("CUSTOMER_1 2nd Industrial City") was not restored and the door voided the whole reading (pl09, 11 fields; the first run's 204): issued exact tokens are now restored first, whatever follows [verified: `packages/llm/test/restore-exact.unit.test.ts`]; (2) a token restored to a value of another kind (an email token to a name, a phone token to an email) through the box-merge alias: aliases are now within the same kind; (3) a row of table figures read as a phone ("00 4.45 3.95 3.65 3.30 3"): not a phone when it is a row of decimals (two or more d.dd groups), while mixed real numbers ("+1 212.555.0100", "+44 20 7946.0958", "Tel: 212 555.0100") stay hidden (the review caught a first version that let them through) [verified: `packages/llm/test/shield-phone-rows.unit.test.ts`; 0 of 343 corpus texts change].
- **The paid re-measure** (`RECORDING-RUN-5.1.md`): two runs, 47 calls, **USD 0.83**. **Fields right 216 → 223 (up 7); no money figure wrong; no name restored wrongly** (33 tokens copied by the model, all restored to the item they were issued for); only the pdf2-ningbo-dammam routing is lost (blank; listed). **Names, of 91 planted: 70 hidden, 10 partly visible, 11 still readable** (round 4.1 with Tesseract alone: 60 / 7 / 24); the model wrote none of them in its answers.

| kind | planted | hidden | partly visible | still readable |
|---|---|---|---|---|
| typed | 49 | 41 | 4 | 4 |
| letterhead | 18 | 12 | 4 | 2 |
| logo | 7 | 7 | 0 | 0 |
| stamp | 6 | 3 | 0 | 3 |
| handwriting | 11 | 7 | 2 | 2 |
| all | 91 | 70 | 10 | 11 |

The guides, END-CHECKLIST 5.1 and NAME-SHIELD.md section 20 carry the table with the wording "hidden where they can be read locally, not always".

## HARD STOP: text PDFs (the order: "A wrong money figure is a hard stop")
On 15 table-heavy rate sheets written by the permission-enforced blind-set writer (597 figures: merged cells, two-level and rotated headers, empty cells, two-page tables, several currencies, comma decimals; `docs/records/RATE-SHEETS-CHECK.md`), **in the text the product sends the model today, 237 of 444 money figures do not land in their own row and column** (right 310, wrong 280, blank 7 over all 597 figures): the text layer loses a figure's column whenever a cell is empty, a header has two levels or is rotated, or a name is merged across rows (worst: rs01, rs05, rs06, rs09, rs10, rs13, rs14; fine: rs03, rs04, rs08, rs11, rs12). A rebuilt table text (`packages/filetext/src/pdf-tables.ts`: each line carries its row names, a merged name given to every row it spans, each figure as "header / sub-header: value") lands **444 of 444 money figures with 0 wrong** (right 587, wrong 10 — day counts on rs05's rotated headers — blank 0 of 597). **It is NOT wired into the product:** it changes what the model reads for every text PDF, so it needs the owner's decision and a re-recording (the checker measures the text, not the model's reading of it). The tools (`tools/scripts/make-rate-sheets.ts`, `rate-sheet-check.ts`) and the fixtures are in this round; wiring is one call in `pdf.ts` / `pdf-pages.ts`.

## W3 review
Two passes. **First: BLOCKED** (one): the phone rule skipped any match holding a decimal and spaced digit groups, so real mixed numbers ("+1 212.555.0100", "+44 20 7946.0958", "Tel: 212 555.0100") would have reached the model: fixed (only a row of decimals is skipped; a tail trim keeps a short decimal figure after the number visible; tests for the real forms). Non-blocking fixed: wording, stale text, comments. **Second: PASS** (focused on the phone rule); its points: the tests pinning "+974 4412 3456 1.5", "+1 212 555 0100 5.00" and the Arabic-Indic forms added; a cued row of decimals followed by a real number ("Tel: 1.5 2.5 4412 3456") still leaves the number readable (unlikely; logged).

## For the owner
1. **Text PDFs: wire the rebuilt table text in?** (what the model reads for every text PDF; a re-recording of the PDF cases and a paid check on the rate sheets would follow; the hard stop stays open until you decide).
2. The tail trim of the phone rule (a short decimal figure after a number stays visible) is accepted by the session; undo in REVIEW-LATER.
3. No set of 42 images exists (34 page images measured); Python readers (EasyOCR, docTR, Surya) were not run (they need Python and PyTorch; Surya's licence limits commercial use).

## Defaults
REVIEW-LATER rows dated 2026-12-09 marked "5.1" and "5.1 W3". No migration. Manual: none new.

Checked against DECISIONS.md: touched 28, 70; conflicts none; no test: none (70's row names the new tests); not covered by a decision: the unwired table text (the owner's call).

Pipeline [verified, one run on this tree; earlier runs were stopped or failed: the start-up test still expected the old single reader (updated), and the vision eval read 141/167, one listed field, accepted with its reason]: lint, typecheck, unit 3418 tests, Arabic gate 8, evals OK, db 1633 tests, browser 424 passed 4 skipped (en full; ar short check); clicks 7, 8, 8, 6 and case (e) 6; screen changes 0. PIPELINE OK. After the owner's answer on the text-PDF hard stop ("Yes. Wire in the rebuilt table text ..."), the wiring is built, reviewed and committed as the next commit of this round (5.1, text PDFs).
