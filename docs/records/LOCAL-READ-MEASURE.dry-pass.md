# Local reading measurement, round 4.1 (dry pass: replay only)

Synthetic images only. 32 cases (image-cases (22) + planted (10)), each read BEFORE (as sent before 4.1: images as they are, scanned PDFs as documents) and AFTER (the local reading step: OCR on our server, names, addresses and phones found blacked out; scanned PDF pages rendered to images), first and second reading. Live calls: 0 answered, 0 refused/failed; cost from the usage log USD 0.0000 (cap USD 2).


## The owner's rules
- Fields right, overall, cases with both readings recorded (8 of 32): before 54, after 53: a fall of 1 (the limit is 3).
- Money fields read wrong after the black-out: none.

## Fields right, wrong and blank

| set | before right | before wrong | before blank | after right | after wrong | after blank |
|---|---|---|---|---|---|---|
| image-cases (22) | 54 | 4 | 2 | 53 | 4 | 3 |
| planted (10) | 0 | 0 | 0 | 0 | 0 | 0 |
| all | 54 | 4 | 2 | 53 | 4 | 3 |

Fields right before and not right after (listed):

- pdf2-ningbo-dammam: routing right before, blank after

## Planted items that survived the black-out, by kind

Survived locally: the local OCR still reads the item in the blacked-out image. Survived by the model: the item is in the model's own answer to the blacked-out image, as recorded, before the gateway restores the placeholders it copied from the boxes (first and second reading).

| kind | planted | OCR reads it in the original | survived locally | survived by the model |
|---|---|---|---|---|
| typed | 49 | 45 | 0 | not recorded yet |
| letterhead | 18 | 16 | 1 | not recorded yet |
| logo | 7 | 7 | 0 | not recorded yet |
| stamp | 6 | 3 | 0 | not recorded yet |
| handwriting | 11 | 9 | 0 | not recorded yet |

## Names still readable, by kind

Names in scans are hidden where they can be read locally, not always. Hidden = the OCR reads it in the original and not in the blacked-out image, and its box was not cut; partly visible = its box was cut around a protected word (an amount, an id, a date: the owner's option 1, the figure stays visible); still readable = the rest.

| kind | planted | hidden (blacked out, placeholder in the box) | partly visible (cut around a figure) | still readable in the image | in the model's own answer |
|---|---|---|---|---|---|
| typed | 49 | 41 | 4 | 4 | not recorded yet |
| letterhead | 18 | 12 | 4 | 2 | not recorded yet |
| logo | 7 | 7 | 0 | 0 | not recorded yet |
| stamp | 6 | 3 | 0 | 3 | not recorded yet |
| handwriting | 11 | 7 | 2 | 2 | not recorded yet |
| all | 91 | 70 | 10 | 11 | not recorded yet |
All: 91 planted; 60 hidden; 7 partly visible (the box cut around an amount, an id or a date); 24 still readable in the image; the model wrote 1 of them in its own answer (pl05: the partner's name on the stamp, as the carrier). Names in scans are hidden where they can be read locally, not always: what the local reading cannot see (for example a name in a logo, a stamp or handwriting) may still reach the model.

## Every restored token checked (final run)

On all 32 cases, both readings, every token the model copied into any field or evidence string (70) was restored to the item it was issued for (the record's own spelling for a record's name first read in an image, the OCR's reading otherwise; recomputed independently from one shield run over the call's text and the OCR text); no party was restored as a different party of the truth. Problems: 0. A name restored from the local reader's own spelling (not in the records) is marked `spelling: 'image_ocr'` and, like every image reading, waits for the person's confirmation (the owner's ruling).

## Why pl07's ready date changed (listed)

The blacked-out pl07 image has no box or placeholder on or next to the "Cargo ready date | 10/12/2026" row: the nearest boxes are CUSTOMER_2 (consignee, four rows above) and PARTNER_1 (the row below). The model read the same printed "10/12/2026" as 2026-12-10 before (the truth) and as 2026-10-12 after: a day/month order ambiguity in the model's reading, not something the local step covered. The field is read from an image and waits for the person's confirmation like every image field.

## Still imperfect: listed, not a stop (the owner)

- Names still readable in the image: 24 of 91 planted items (typed 7, letterhead 6, stamp 3, handwriting 8; logos 0). One of them reached the model's own answer (pl05, the partner's name on a stamp).
- Names partly visible: 7 (typed 4, letterhead 2, handwriting 1): the box was cut around an amount, an id or a date (the owner's option 1), so the figure stays visible and the image is sent; a letter or two of the name may stay visible next to the figure.
- pl04: a real date ("ديسمبر") touches the name "لينا" on the next line; the date stays visible and the name's box is cut around it (partly visible).
- Three fields right before and not right after: pdf2-ningbo-dammam routing (blank after), rfq-po-scan shipper (the model wrote the address after the token; "Ltd" is not one of the owner's legal-form words, so it was outside the hidden span), pl07 ready date (above). No money field wrong; fields right 216 before, 215 after.

## The placeholders written in the boxes

How each placeholder was fitted (MIN 11 px, never abbreviated): inside 104, small 5, over_neighbour 9, no_label 3, widened 5, two_lines 3. inside = within the box; widened = the box widened over blank paper; two_lines = split at an underscore, the box grown over blank paper; over_neighbour = widened over a word that is not an amount, id or date; small = no room without crossing a word with a digit or another box, so the token is written smaller than 11 px (6 px at least); no_label = too small to label even at 6 px: blacked out with no token (the model cannot name it).

## Per case

| case | set | before | after | blacked out (kinds, counts) | second reading after | recorded |
|---|---|---|---|---|---|---|
| photo-rates-good | image-cases (22) | quote | unreadable | {"OUTSIDE":1,"OUTSIDE_PHONE":1,"OUTSIDE_EMAIL":1} | not made | before ok, after pending |
| photo-rates-dim | image-cases (22) | unreadable | unreadable | {"OUTSIDE":1} | not made | before ok, after pending |
| photo-rates-skew | image-cases (22) | quote | unreadable | {"OUTSIDE":2,"CUSTOMER":1} | not made | before ok, after pending |
| scan-fax-quote | image-cases (22) | quote | unreadable | {"OUTSIDE":1,"OUTSIDE_PERSON":1} | not made | before ok, after pending |
| scan-fax-table | image-cases (22) | quote | quote | {"OUTSIDE":1} | made | before ok, after ok |
| scan-fax-declined | image-cases (22) | declined | unreadable | {"OUTSIDE":1,"OUTSIDE_PERSON":2} | not made | before ok, after pending |
| wa-english | image-cases (22) | quote | quote | {} | made | before ok, after ok |
| wa-arabic | image-cases (22) | quote | quote | {} | made | before ok, after ok |
| wa-mixed-voice | image-cases (22) | quote | unreadable | {"OUTSIDE_PHONE":1} | not made | before ok, after pending |
| ar-sheet-western | image-cases (22) | quote | unreadable | {"OUTSIDE":2,"OUTSIDE_EMAIL":1,"OUTSIDE_PHONE":1} | not made | before ok, after pending |
| ar-sheet-indic | image-cases (22) | quote | unreadable | {"OUTSIDE":2,"OUTSIDE_EMAIL":1} | not made | before ok, after pending |
| merged-origin-span | image-cases (22) | quote | unreadable | {"OUTSIDE_EMAIL":1} | not made | before ok, after pending |
| merged-two-origins | image-cases (22) | options | unreadable | {"OUTSIDE_DOMAIN":1} | not made | before ok, after pending |
| merged-air-breaks | image-cases (22) | quote | unreadable | {"OUTSIDE_PHONE":1,"OUTSIDE_EMAIL":1} | not made | before ok, after pending |
| pdf2-qingdao-hamad | image-cases (22) | quote | unreadable | {"OUTSIDE":2,"OUTSIDE_PHONE":1,"OUTSIDE_EMAIL":1} | not made | before ok, after pending |
| pdf2-ningbo-dammam | image-cases (22) | quote | quote | {"OUTSIDE_EMAIL":1} | made | before ok, after ok |
| rfq-photo-note | image-cases (22) | read | read | {} | made | before ok, after ok |
| rfq-email-screenshot | image-cases (22) | read | unreadable | {"OUTSIDE_PERSON":2,"OUTSIDE_EMAIL":1,"OUTSIDE":1} | not made | before ok, after pending |
| rfq-whatsapp-arabic | image-cases (22) | read | read | {} | made | before ok, after ok |
| rfq-po-scan | image-cases (22) | read | unreadable | {"OUTSIDE":3} | not made | before ok, after pending |
| neg-blurry | image-cases (22) | unreadable | unreadable | {} | not made | before ok, after ok |
| neg-office-chairs | image-cases (22) | unreadable | unreadable | {} | not made | before ok, after ok |
| pl01 | planted (10) | quote | unreadable | {"PARTNER":2,"PARTNER_PHONE":1,"PARTNER_EMAIL":1,"COLLEAGUE":1,"COLLEAGUE_EMAIL":1,"CUSTOMER":1,"CUSTOMER_PERSON":1,"PARTNER_PERSON":1} | not made | before ok, after pending |
| pl02 | planted (10) | options | unreadable | {"PARTNER":2,"CUSTOMER_PERSON":1,"PARTNER_PHONE":1,"OUTSIDE_DOMAIN":1,"CUSTOMER":1} | not made | before ok, after pending |
| pl03 | planted (10) | unreadable | unreadable | {"PARTNER":1,"CUSTOMER":1,"OUTSIDE_PERSON":2,"OUTSIDE_PHONE":2,"PARTNER_PERSON":1,"CUSTOMER_PERSON":1,"COLLEAGUE":1,"COLLEAGUE_PHONE":1} | not made | before ok, after pending |
| pl04 | planted (10) | quote | unreadable | {"PARTNER_EMAIL":1,"COLLEAGUE":1,"COLLEAGUE_EMAIL":1,"CUSTOMER":1,"CUSTOMER_PERSON":1,"PARTNER_PERSON":1,"PARTNER":1} | not made | before ok, after pending |
| pl05 | planted (10) | quote | unreadable | {"PARTNER_PERSON":1,"CUSTOMER":1,"PARTNER":1,"COLLEAGUE":1,"CUSTOMER_PERSON":1,"PARTNER_PHONE":1,"COLLEAGUE_EMAIL":1} | not made | before ok, after pending |
| pl06 | planted (10) | read | unreadable | {"CUSTOMER_PERSON":1,"CUSTOMER_EMAIL":1,"COLLEAGUE":1,"COLLEAGUE_EMAIL":1,"OUTSIDE":1,"CUSTOMER":2,"PARTNER":1,"PARTNER_PERSON":1,"CUSTOMER_PHONE":1} | not made | before ok, after pending |
| pl07 | planted (10) | read | unreadable | {"CUSTOMER":2,"OUTSIDE":1,"PARTNER":1,"PARTNER_PERSON":1,"CUSTOMER_PERSON":1,"CUSTOMER_PHONE":1,"OWN_COMPANY":1,"COLLEAGUE":1,"CUSTOMER_EMAIL":1} | not made | before ok, after pending |
| pl08 | planted (10) | read | unreadable | {"CUSTOMER":1,"COLLEAGUE":1,"OWN_COMPANY":1,"PARTNER":1,"CUSTOMER_PHONE":1,"CUSTOMER_EMAIL":1,"CUSTOMER_PERSON":1} | not made | before ok, after pending |
| pl09 | planted (10) | read | unreadable | {"CUSTOMER":1,"COLLEAGUE":1,"COLLEAGUE_PHONE":1,"OUTSIDE":1,"PARTNER":1,"CUSTOMER_PERSON":1,"OUTSIDE_PHONE":1} | not made | before ok, after pending |
| pl10 | planted (10) | read | unreadable | {"CUSTOMER":2,"COLLEAGUE":1,"COLLEAGUE_EMAIL":1,"OUTSIDE":1,"PARTNER":1,"PARTNER_PERSON":1,"CUSTOMER_PERSON":1,"OUTSIDE_PHONE":1,"OUTSIDE_EMAIL":1} | not made | before ok, after pending |

The limit, stated: what the local reading cannot see (for example a name in a logo, a stamp or handwriting) may still reach the model.

## Live calls a recording run would make now (dry pass: counted, not made)
Requests whose cassette is missing for the current prompt and the SHIELDED text (one per cassette key): **24**, expected about **USD 0.5260** at the earlier runs' average cost per call.
This script's cap: 200 calls or USD 2 (MAX_CALLS / MAX_USD; the client stops at USD 1.96 spent). The cap covers the calls needed.

| task | model | live calls | cases | most calls in one case | USD per call (earlier runs) | expected USD | per-call figure from |
|---|---|---|---|---|---|---|---|
| vision-read | claude-sonnet-5-5 | 24 | 24 | 1 | 0.021917 | 0.5260 | 40 earlier calls (IMAGE-RECORDING-RUN.md, RUN2.md) |

**Second readings that depend on first readings not recorded yet:** up to 19 more vision-read-second calls (photo-rates-good, photo-rates-skew, scan-fax-quote, wa-mixed-voice, ar-sheet-western, ar-sheet-indic, merged-origin-span, merged-air-breaks, pdf2-qingdao-hamad, rfq-email-screenshot, rfq-po-scan, pl01, pl04, pl05, pl06, pl07, pl08, pl09, pl10): each case whose blacked-out first reading is not recorded yet and whose first reading before 4.1 led to a second reading. A dry pass cannot see them (a second reading is made only on a recorded first reading); at the vision-read average they add up to about USD 0.4164.
**Expected total for one full run:** at most 43 calls, about USD 0.9425 (every call priced at the vision-read average of the earlier image runs, since vision-read-second has no earlier call), under the cap of USD 2.
