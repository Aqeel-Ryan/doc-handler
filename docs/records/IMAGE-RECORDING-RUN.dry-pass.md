# Image recording run (replay)

Synthetic images only (fixtures/image-cases), 22 cases, 22 files. Live calls: 0 answered, 0 refused/failed (cap 40, counting both); cost from the usage log USD 0.0000 (cap 0.5).


## Per field (all cases)

| field | right | wrong | blank |
|---|---|---|---|
| outcome | 0 | 0 | 16 |
| not_accepted | 2 | 0 | 0 |

### photo-rate-sheet

| field | right | wrong | blank |
|---|---|---|---|
| outcome | 0 | 0 | 3 |

### low-res-scan

| field | right | wrong | blank |
|---|---|---|---|
| outcome | 0 | 0 | 3 |

### arabic-rate-sheet

| field | right | wrong | blank |
|---|---|---|---|
| outcome | 0 | 0 | 2 |

### merged-cells

| field | right | wrong | blank |
|---|---|---|---|
| outcome | 0 | 0 | 3 |

### image-only-pdf

| field | right | wrong | blank |
|---|---|---|---|
| outcome | 0 | 0 | 2 |

### whatsapp

| field | right | wrong | blank |
|---|---|---|---|
| outcome | 0 | 0 | 3 |

### customer-rfq

| field | right | wrong | blank |
|---|---|---|---|

### negative

| field | right | wrong | blank |
|---|---|---|---|
| not_accepted | 2 | 0 | 0 |

## Per case

| case | group | read as | got | cost USD |
|---|---|---|---|---|
| photo-rates-good | photo-rate-sheet | unreadable | the reading service did not answer, so the image was not read | 0.0000 |
| photo-rates-dim | photo-rate-sheet | unreadable | the reading service did not answer, so the image was not read | 0.0000 |
| photo-rates-skew | photo-rate-sheet | unreadable | the reading service did not answer, so the image was not read | 0.0000 |
| scan-fax-quote | low-res-scan | unreadable | the reading service did not answer, so the image was not read | 0.0000 |
| scan-fax-table | low-res-scan | unreadable | the reading service did not answer, so the image was not read | 0.0000 |
| scan-fax-declined | low-res-scan | unreadable | the reading service did not answer, so the image was not read | 0.0000 |
| ar-sheet-western | arabic-rate-sheet | unreadable | the reading service did not answer, so the image was not read | 0.0000 |
| ar-sheet-indic | arabic-rate-sheet | unreadable | the reading service did not answer, so the image was not read | 0.0000 |
| merged-origin-span | merged-cells | unreadable | the reading service did not answer, so the image was not read | 0.0000 |
| merged-two-origins | merged-cells | unreadable | the reading service did not answer, so the image was not read | 0.0000 |
| merged-air-breaks | merged-cells | unreadable | the reading service did not answer, so the image was not read | 0.0000 |
| pdf2-qingdao-hamad | image-only-pdf | unreadable | the reading service did not answer, so the image was not read | 0.0000 |
| pdf2-ningbo-dammam | image-only-pdf | unreadable | the reading service did not answer, so the image was not read | 0.0000 |
| wa-english | whatsapp | unreadable | the reading service did not answer, so the image was not read | 0.0000 |
| wa-arabic | whatsapp | unreadable | the reading service did not answer, so the image was not read | 0.0000 |
| wa-mixed-voice | whatsapp | unreadable | the reading service did not answer, so the image was not read | 0.0000 |
| rfq-photo-note | customer-rfq | unreadable | the reading service did not answer, so the image was not read | 0.0000 |
| rfq-email-screenshot | customer-rfq | unreadable | the reading service did not answer, so the image was not read | 0.0000 |
| rfq-whatsapp-arabic | customer-rfq | unreadable | the reading service did not answer, so the image was not read | 0.0000 |
| rfq-po-scan | customer-rfq | unreadable | the reading service did not answer, so the image was not read | 0.0000 |
| neg-blurry | negative | unreadable |  | 0.0000 |
| neg-office-chairs | negative | unreadable |  | 0.0000 |

## How the enquiry places and goods were compared

Places by UN/LOCODE (the product's resolver over the dev database's ref_unlocode, read-only). Goods by the synonym table: بلاط = tiles, سيراميك = ceramic.


## Wrong values with nothing to flag them

none

Every image-read quote or RFQ is marked "Read from an image", is unsure, is never suggested, and cannot be chosen (or start partner requests) until a person confirms it: the confirmation panel is the safeguard for a wrong value.

## Live calls a recording run would make now (dry pass: counted, not made)
Requests whose cassette is missing for the current prompt and the SHIELDED text (one per cassette key): **22**, expected about **USD 0.4822** at the earlier runs' average cost per call.
This script's cap: 40 calls or USD 0.5 (MAX_CALLS / MAX_USD; the client stops at USD 0.46 spent; ONLY=multiline lets only the multi-line cases call). The cap covers the calls needed.

| task | model | live calls | cases | most calls in one case | USD per call (earlier runs) | expected USD | per-call figure from |
|---|---|---|---|---|---|---|---|
| vision-read | claude-sonnet-5-5 | 22 | 22 | 1 | 0.021917 | 0.4822 | 40 earlier calls (IMAGE-RECORDING-RUN.md, RUN2.md) |
