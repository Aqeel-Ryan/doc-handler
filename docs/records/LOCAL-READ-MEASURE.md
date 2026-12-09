# Local reading measurement, round 5.1 (the verifying run, replayed: 0 calls)

Reader: Tesseract and PP-OCRv5 together (docs/records/LOCAL-READER-COMPARE.md). Recordings of round 5.1: the re-measure (42 calls, USD 0.6894) and the verifying run (5 calls, USD 0.1402): USD 0.8296 in all. Fields right 216 before, 223 after: **up 7**. The first run read 204: eleven of the twelve fields lost were pl09, voided because the restore did not turn "CUSTOMER_1 2nd Industrial City" back (a token followed by a figure); fixed (an issued exact token is restored whatever follows it), together with aliases that crossed kinds (an email token restored as a name) and a row of table figures taken for a phone (merged-air-breaks, pl03: their images re-recorded in the verifying run). The round 4.1 report of this file is in `docs/records/rounds/ROUND-4.1.md`.

Synthetic images only. 32 cases (image-cases (22) + planted (10)), each read BEFORE (as sent before 4.1: images as they are, scanned PDFs as documents) and AFTER (the local reading step: OCR on our server, names, addresses and phones found blacked out; scanned PDF pages rendered to images), first and second reading. Live calls: 0 answered, 0 refused/failed; cost from the usage log USD 0.0000 (cap USD 2).


## The owner's rules
- Fields right, overall, cases with both readings recorded (32 of 32): before 216, after 223: up 7.
- Money fields read wrong after the black-out: none.

## Fields right, wrong and blank

| set | before right | before wrong | before blank | after right | after wrong | after blank |
|---|---|---|---|---|---|---|
| image-cases (22) | 142 | 10 | 15 | 141 | 8 | 18 |
| planted (10) | 74 | 6 | 3 | 82 | 7 | 2 |
| all | 216 | 16 | 18 | 223 | 15 | 20 |

Fields right before and not right after (listed):

- pdf2-ningbo-dammam: routing right before, blank after

## Planted items that survived the black-out, by kind

Survived locally: the local OCR still reads the item in the blacked-out image. Survived by the model: the item is in the model's own answer to the blacked-out image, as recorded, before the gateway restores the placeholders it copied from the boxes (first and second reading).

| kind | planted | OCR reads it in the original | survived locally | survived by the model |
|---|---|---|---|---|
| typed | 49 | 45 | 0 | 0 of 49 |
| letterhead | 18 | 16 | 1 | 0 of 18 |
| logo | 7 | 7 | 0 | 0 of 7 |
| stamp | 6 | 3 | 0 | 0 of 6 |
| handwriting | 11 | 9 | 0 | 0 of 11 |

## Names still readable, by kind

Names in scans are hidden where they can be read locally, not always. Hidden = the OCR reads it in the original and not in the blacked-out image, and its box was not cut; partly visible = its box was cut around a protected word (an amount, an id, a date: the owner's option 1, the figure stays visible); still readable = the rest.

| kind | planted | hidden (blacked out, placeholder in the box) | partly visible (cut around a figure) | still readable in the image | in the model's own answer |
|---|---|---|---|---|---|
| typed | 49 | 41 | 4 | 4 | 0 |
| letterhead | 18 | 12 | 4 | 2 | 0 |
| logo | 7 | 7 | 0 | 0 | 0 |
| stamp | 6 | 3 | 0 | 3 | 0 |
| handwriting | 11 | 7 | 2 | 2 | 0 |
| all | 91 | 70 | 10 | 11 | 0 |
All: 91 planted; 70 hidden; 10 partly visible (the box cut around an amount, an id or a date); 11 still readable in the image; the model wrote none of them in its own answers (round 5.1, two local readers; round 4.1 with Tesseract alone: 60, 7, 24 and one, pl05's stamp). Names in scans are hidden where they can be read locally, not always: what the local reading cannot see (for example a name in a logo, a stamp or handwriting) may still reach the model.

## Every restored token checked (final run)

Round 5.1, the verifying run: on all 32 cases, every recorded reading (58: first and second), every token the model copied into any field or evidence string (33) was issued by that call, restored to the party it stands for (the planted role and kind agree), and no token restores to a value of another kind (an email token to an address, a phone token to digits, a name token never to an address): problems 0; the mapping of every call was also scanned for cross-kind values (none; pl10's phone token with a stray Arabic-Indic zero is the same number twice). Round 4.1 (Tesseract alone): on all 32 cases, both readings, every token the model copied into any field or evidence string (70) was restored to the item it was issued for (the record's own spelling for a record's name first read in an image, the OCR's reading otherwise; recomputed independently from one shield run over the call's text and the OCR text); no party was restored as a different party of the truth. Problems: 0. A name restored from the local reader's own spelling (not in the records) is marked `spelling: 'image_ocr'` and, like every image reading, waits for the person's confirmation (the owner's ruling).

## Why pl07's ready date changed (round 4.1; not lost in round 5.1: the field is right again)

The blacked-out pl07 image has no box or placeholder on or next to the "Cargo ready date | 10/12/2026" row: the nearest boxes are CUSTOMER_2 (consignee, four rows above) and PARTNER_1 (the row below). The model read the same printed "10/12/2026" as 2026-12-10 before (the truth) and as 2026-10-12 after: a day/month order ambiguity in the model's reading, not something the local step covered. The field is read from an image and waits for the person's confirmation like every image field.

## Still imperfect: listed, not a stop (the owner)

- Names still readable in the image: 11 of 91 planted items (typed 4, letterhead 2, stamp 3, handwriting 2; logos 0), none in the model's own answers (round 5.1; 4.1: 24 of 91 and pl05's stamp).
- Names partly visible: 10 (typed 4, letterhead 4, handwriting 2): the box was cut around an amount, an id or a date (the owner's option 1), so the figure stays visible and the image is sent; a letter or two of the name may stay visible next to the figure.
- pl04: a real date ("ديسمبر") touches the name "لينا" on the next line; the date stays visible and the name's box is cut around it (partly visible).
- Round 5.1: one field right before and not right after: pdf2-ningbo-dammam routing (blank after). No money field wrong; fields right 216 before, 223 after. (Round 4.1 had three: that routing, rfq-po-scan's shipper and pl07's ready date, and 215 after.)

## The placeholders written in the boxes

How each placeholder was fitted (MIN 11 px, never abbreviated): inside 104, small 4, over_neighbour 9, no_label 2, widened 5, two_lines 3. inside = within the box; widened = the box widened over blank paper; two_lines = split at an underscore, the box grown over blank paper; over_neighbour = widened over a word that is not an amount, id or date; small = no room without crossing a word with a digit or another box, so the token is written smaller than 11 px (6 px at least); no_label = too small to label even at 6 px: blacked out with no token (the model cannot name it).

## Per case

| case | set | before | after | blacked out (kinds, counts) | second reading after | recorded |
|---|---|---|---|---|---|---|
| photo-rates-good | image-cases (22) | quote | quote | {"OUTSIDE":1,"OUTSIDE_PHONE":1,"OUTSIDE_EMAIL":1} | made | before ok, after ok |
| photo-rates-dim | image-cases (22) | unreadable | unreadable | {"OUTSIDE":1} | not made | before ok, after ok |
| photo-rates-skew | image-cases (22) | quote | quote | {"OUTSIDE":2,"CUSTOMER":1} | made | before ok, after ok |
| scan-fax-quote | image-cases (22) | quote | quote | {"OUTSIDE":1,"OUTSIDE_PERSON":1} | made | before ok, after ok |
| scan-fax-table | image-cases (22) | quote | quote | {"OUTSIDE":1} | made | before ok, after ok |
| scan-fax-declined | image-cases (22) | declined | declined | {"OUTSIDE":1,"OUTSIDE_PERSON":2} | not made | before ok, after ok |
| wa-english | image-cases (22) | quote | quote | {} | made | before ok, after ok |
| wa-arabic | image-cases (22) | quote | quote | {} | made | before ok, after ok |
| wa-mixed-voice | image-cases (22) | quote | quote | {"OUTSIDE_PHONE":1} | made | before ok, after ok |
| ar-sheet-western | image-cases (22) | quote | quote | {"OUTSIDE":2,"OUTSIDE_EMAIL":1,"OUTSIDE_PHONE":1} | made | before ok, after ok |
| ar-sheet-indic | image-cases (22) | quote | quote | {"OUTSIDE":2,"OUTSIDE_EMAIL":1} | made | before ok, after ok |
| merged-origin-span | image-cases (22) | quote | quote | {"OUTSIDE_EMAIL":1} | made | before ok, after ok |
| merged-two-origins | image-cases (22) | options | options | {"OUTSIDE_DOMAIN":1} | not made | before ok, after ok |
| merged-air-breaks | image-cases (22) | quote | quote | {"OUTSIDE_EMAIL":1} | made | before ok, after ok |
| pdf2-qingdao-hamad | image-cases (22) | quote | quote | {"OUTSIDE":2,"OUTSIDE_PHONE":1,"OUTSIDE_EMAIL":1} | made | before ok, after ok |
| pdf2-ningbo-dammam | image-cases (22) | quote | quote | {"OUTSIDE_EMAIL":1} | made | before ok, after ok |
| rfq-photo-note | image-cases (22) | read | read | {} | made | before ok, after ok |
| rfq-email-screenshot | image-cases (22) | read | read | {"OUTSIDE_PERSON":2,"OUTSIDE_EMAIL":1,"OUTSIDE":1} | made | before ok, after ok |
| rfq-whatsapp-arabic | image-cases (22) | read | read | {} | made | before ok, after ok |
| rfq-po-scan | image-cases (22) | read | read | {"OUTSIDE":3} | made | before ok, after ok |
| neg-blurry | image-cases (22) | unreadable | unreadable | {} | not made | before ok, after ok |
| neg-office-chairs | image-cases (22) | unreadable | unreadable | {} | not made | before ok, after ok |
| pl01 | planted (10) | quote | quote | {"PARTNER":2,"PARTNER_PHONE":1,"PARTNER_EMAIL":1,"COLLEAGUE":1,"COLLEAGUE_EMAIL":1,"CUSTOMER":1,"CUSTOMER_PERSON":1,"PARTNER_PERSON":1} | made | before ok, after ok |
| pl02 | planted (10) | options | options | {"PARTNER":2,"CUSTOMER_PERSON":1,"PARTNER_PHONE":1,"OUTSIDE_DOMAIN":1,"CUSTOMER":1} | not made | before ok, after ok |
| pl03 | planted (10) | unreadable | quote | {"PARTNER":1,"CUSTOMER":1,"OUTSIDE_PERSON":2,"OUTSIDE_PHONE":1,"PARTNER_PERSON":1,"CUSTOMER_PERSON":1,"COLLEAGUE":1,"COLLEAGUE_PHONE":1} | not made (proved by arithmetic, or no answer) | before ok, after ok |
| pl04 | planted (10) | quote | quote | {"PARTNER_EMAIL":1,"COLLEAGUE":1,"COLLEAGUE_EMAIL":1,"CUSTOMER":1,"CUSTOMER_PERSON":1,"PARTNER_PERSON":1,"PARTNER":1} | made | before ok, after ok |
| pl05 | planted (10) | quote | quote | {"PARTNER_PERSON":1,"CUSTOMER":1,"PARTNER":1,"COLLEAGUE":1,"CUSTOMER_PERSON":1,"PARTNER_PHONE":1,"COLLEAGUE_EMAIL":1} | made | before ok, after ok |
| pl06 | planted (10) | read | read | {"CUSTOMER_PERSON":1,"CUSTOMER_EMAIL":1,"COLLEAGUE":1,"COLLEAGUE_EMAIL":1,"OUTSIDE":1,"CUSTOMER":2,"PARTNER":1,"PARTNER_PERSON":1,"CUSTOMER_PHONE":1} | made | before ok, after ok |
| pl07 | planted (10) | read | read | {"CUSTOMER":2,"OUTSIDE":1,"PARTNER":1,"PARTNER_PERSON":1,"CUSTOMER_PERSON":1,"CUSTOMER_PHONE":1,"OWN_COMPANY":1,"COLLEAGUE":1,"CUSTOMER_EMAIL":1} | differ: ready_date | before ok, after ok |
| pl08 | planted (10) | read | read | {"CUSTOMER":1,"COLLEAGUE":1,"OWN_COMPANY":1,"PARTNER":1,"CUSTOMER_PHONE":1,"CUSTOMER_EMAIL":1,"CUSTOMER_PERSON":1} | made | before ok, after ok |
| pl09 | planted (10) | read | read | {"CUSTOMER":1,"COLLEAGUE":1,"COLLEAGUE_PHONE":1,"OUTSIDE":1,"PARTNER":1,"CUSTOMER_PERSON":1,"OUTSIDE_PHONE":1} | made | before ok, after ok |
| pl10 | planted (10) | read | read | {"CUSTOMER":2,"COLLEAGUE":1,"COLLEAGUE_EMAIL":1,"OUTSIDE":1,"PARTNER":1,"PARTNER_PERSON":1,"CUSTOMER_PERSON":1,"OUTSIDE_PHONE":1,"OUTSIDE_EMAIL":1} | made | before ok, after ok |

The limit, stated: what the local reading cannot see (for example a name in a logo, a stamp or handwriting) may still reach the model.

## Live calls a recording run would make now (dry pass: counted, not made)
Requests whose cassette is missing for the current prompt and the SHIELDED text (one per cassette key): **0**, expected about **USD 0.0000** at the earlier runs' average cost per call.
This script's cap: 200 calls or USD 2 (MAX_CALLS / MAX_USD; the client stops at USD 1.96 spent). The cap covers the calls needed.

| task | model | live calls | cases | most calls in one case | USD per call (earlier runs) | expected USD | per-call figure from |
|---|---|---|---|---|---|---|---|
| (none) | | 0 | 0 | 0 | | 0 | |

**Second readings that depend on first readings not recorded yet:** up to 0 more vision-read-second calls (none): each case whose blacked-out first reading is not recorded yet and whose first reading before 4.1 led to a second reading. A dry pass cannot see them (a second reading is made only on a recorded first reading); at the vision-read average they add up to about USD 0.0000.
**Expected total for one full run:** at most 0 calls, about USD 0.0000 (every call priced at the vision-read average of the earlier image runs, since vision-read-second has no earlier call), under the cap of USD 2.
