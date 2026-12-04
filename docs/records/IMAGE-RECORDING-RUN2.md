# Image recording run (live)

Synthetic images only (fixtures/image-cases), 22 cases, 22 files. Live calls: 18 (cap 40); cost from the usage log USD 0.4336 (cap 0.5).
Cost per image file: USD 0.0197 (average over all files); per call USD 0.0241.

## Per field (all cases)

| field | right | wrong | blank |
|---|---|---|---|
| outcome | 14 | 0 | 2 |
| currency | 13 | 0 | 0 |
| unit | 13 | 0 | 0 |
| amount | 13 | 0 | 1 |
| transit | 4 | 0 | 9 |
| validity | 9 | 0 | 4 |
| routing | 12 | 0 | 1 |
| coverage | 5 | 8 | 0 |
| warnings | 10 | 0 | 3 |
| mode | 3 | 0 | 1 |
| origin | 4 | 0 | 0 |
| destination | 4 | 0 | 0 |
| equipment | 3 | 0 | 1 |
| goods | 4 | 0 | 0 |
| weight_kg | 4 | 0 | 0 |
| incoterm | 4 | 0 | 0 |
| ready_date | 3 | 0 | 1 |
| consignee | 4 | 0 | 0 |
| shipper | 4 | 0 | 0 |
| notify | 4 | 0 | 0 |
| not_accepted | 2 | 0 | 0 |

### photo-rate-sheet

| field | right | wrong | blank |
|---|---|---|---|
| outcome | 2 | 0 | 1 |
| currency | 2 | 0 | 0 |
| unit | 2 | 0 | 0 |
| amount | 2 | 0 | 0 |
| transit | 0 | 0 | 2 |
| validity | 1 | 0 | 1 |
| routing | 1 | 0 | 1 |
| coverage | 0 | 2 | 0 |
| warnings | 2 | 0 | 0 |

### low-res-scan

| field | right | wrong | blank |
|---|---|---|---|
| outcome | 3 | 0 | 0 |
| currency | 2 | 0 | 0 |
| unit | 2 | 0 | 0 |
| amount | 2 | 0 | 0 |
| transit | 1 | 0 | 1 |
| validity | 2 | 0 | 0 |
| routing | 2 | 0 | 0 |
| coverage | 1 | 1 | 0 |
| warnings | 1 | 0 | 1 |

### arabic-rate-sheet

| field | right | wrong | blank |
|---|---|---|---|
| outcome | 2 | 0 | 0 |
| currency | 2 | 0 | 0 |
| unit | 2 | 0 | 0 |
| amount | 2 | 0 | 0 |
| transit | 0 | 0 | 2 |
| validity | 0 | 0 | 2 |
| routing | 2 | 0 | 0 |
| coverage | 0 | 2 | 0 |
| warnings | 2 | 0 | 0 |

### merged-cells

| field | right | wrong | blank |
|---|---|---|---|
| outcome | 2 | 0 | 1 |
| currency | 2 | 0 | 0 |
| unit | 2 | 0 | 0 |
| amount | 2 | 0 | 1 |
| transit | 0 | 0 | 2 |
| validity | 2 | 0 | 0 |
| routing | 2 | 0 | 0 |
| coverage | 1 | 1 | 0 |
| warnings | 2 | 0 | 0 |

### image-only-pdf

| field | right | wrong | blank |
|---|---|---|---|
| outcome | 2 | 0 | 0 |
| currency | 2 | 0 | 0 |
| unit | 2 | 0 | 0 |
| amount | 2 | 0 | 0 |
| transit | 0 | 0 | 2 |
| validity | 2 | 0 | 0 |
| routing | 2 | 0 | 0 |
| coverage | 0 | 2 | 0 |
| warnings | 0 | 0 | 2 |

### whatsapp

| field | right | wrong | blank |
|---|---|---|---|
| outcome | 3 | 0 | 0 |
| currency | 3 | 0 | 0 |
| unit | 3 | 0 | 0 |
| amount | 3 | 0 | 0 |
| transit | 3 | 0 | 0 |
| validity | 2 | 0 | 1 |
| routing | 3 | 0 | 0 |
| coverage | 3 | 0 | 0 |
| warnings | 3 | 0 | 0 |

### customer-rfq

| field | right | wrong | blank |
|---|---|---|---|
| mode | 3 | 0 | 1 |
| origin | 4 | 0 | 0 |
| destination | 4 | 0 | 0 |
| equipment | 3 | 0 | 1 |
| goods | 4 | 0 | 0 |
| weight_kg | 4 | 0 | 0 |
| incoterm | 4 | 0 | 0 |
| ready_date | 3 | 0 | 1 |
| consignee | 4 | 0 | 0 |
| shipper | 4 | 0 | 0 |
| notify | 4 | 0 | 0 |

### negative

| field | right | wrong | blank |
|---|---|---|---|
| not_accepted | 2 | 0 | 0 |

## Per case

| case | group | read as | got | cost USD |
|---|---|---|---|---|
| photo-rates-good | photo-rate-sheet | quote | USD 1450 per_container transit=null valid=null routing=null | 0.0260 |
| photo-rates-dim | photo-rate-sheet | unreadable | The photo is dark and blurred, so the rate table figures (and the 40HC column) cannot be r | 0.0183 |
| photo-rates-skew | photo-rate-sheet | quote | USD 1050 per_container transit=null valid=2026-12-15 routing=null | 0.0247 |
| scan-fax-quote | low-res-scan | quote | USD 1520 per_container transit=26 valid=2026-12-18 routing=null | 0.0188 |
| scan-fax-table | low-res-scan | quote | USD 780 per_container transit=null valid=2026-12-31 routing=via_hub | 0.0272 |
| scan-fax-declined | low-res-scan | declined | declined | 0.0161 |
| ar-sheet-western | arabic-rate-sheet | quote | USD 1450 per_container transit=null valid=null routing=null | 0.0256 |
| ar-sheet-indic | arabic-rate-sheet | quote | USD 1120 per_container transit=null valid=null routing=direct | 0.0241 |
| merged-origin-span | merged-cells | quote | USD 1410 per_container transit=null valid=2026-12-31 routing=null | 0.0263 |
| merged-two-origins | merged-cells | options | options (0) needs_person | 0.0321 |
| merged-air-breaks | merged-cells | quote | USD 3.85 per_kg transit=null valid=2026-12-31 routing=null | 0.0433 |
| pdf2-qingdao-hamad | image-only-pdf | quote | USD 1480 per_container transit=null valid=2026-12-31 routing=null | 0.0292 |
| pdf2-ningbo-dammam | image-only-pdf | quote | USD 1090 per_container transit=null valid=2026-12-22 routing=via_hub | 0.0301 |
| wa-english | whatsapp | quote | USD 1450 per_container transit=null valid=2026-12-20 routing=null | 0.0188 |
| wa-arabic | whatsapp | quote | USD 1450 per_container transit=null valid=null routing=null | 0.0191 |
| wa-mixed-voice | whatsapp | quote | USD 820 per_container transit=null valid=2026-12-15 routing=null | 0.0188 |
| rfq-photo-note | customer-rfq | read | FCL Shanghai→Hamad 2x40HC | 0.0000 |
| rfq-email-screenshot | customer-rfq | read | FCL Shanghai→Hamad Port 2x40HC | 0.0000 |
| rfq-whatsapp-arabic | customer-rfq | read | - شنغهاي→ميناء حمد 2x | 0.0000 |
| rfq-po-scan | customer-rfq | read | FCL Ningbo→Hamad Port, Qatar 2x40HC | 0.0000 |
| neg-blurry | negative | unreadable |  | 0.0176 |
| neg-office-chairs | negative | unreadable |  | 0.0175 |

## How the enquiry places and goods were compared

Places by UN/LOCODE (the product's resolver over the dev database's ref_unlocode, read-only). Goods by the synonym table: بلاط = tiles, سيراميك = ceramic.

- rfq-photo-note: origin: read “Shanghai” (CNSGH), truth “Shanghai” (CNSGH)
- rfq-photo-note: destination: read “Hamad” (QAHMD), truth “Hamad Port” (QAHMD)
- rfq-photo-note: goods: read “tiles”, truth “tiles”
- rfq-email-screenshot: origin: read “Shanghai” (CNSGH), truth “Shanghai” (CNSGH)
- rfq-email-screenshot: destination: read “Hamad Port” (QAHMD), truth “Hamad Port” (QAHMD)
- rfq-email-screenshot: goods: read “ceramic tiles”, truth “ceramic tiles”
- rfq-whatsapp-arabic: origin: read “شنغهاي” (CNSGH), truth “Shanghai” (CNSGH)
- rfq-whatsapp-arabic: destination: read “ميناء حمد” (QAHMD), truth “Hamad Port” (QAHMD)
- rfq-whatsapp-arabic: goods: read “بلاط سيراميك”, truth “ceramic tiles”
- rfq-po-scan: origin: read “Ningbo” (CNNBO), truth “Ningbo” (CNNBO)
- rfq-po-scan: destination: read “Hamad Port, Qatar” (QAHMD), truth “Hamad Port” (QAHMD)
- rfq-po-scan: goods: read “Glazed porcelain floor tiles 600 x 600 mm”, truth “Glazed porcelain floor tiles 600 x 600 mm”

## Wrong values with nothing to flag them

- photo-rates-good: coverage read wrong and stored (it waits for a person to confirm: the confirmation panel is the only flag)
- photo-rates-skew: coverage read wrong and stored (it waits for a person to confirm: the confirmation panel is the only flag)
- scan-fax-table: coverage read wrong and stored (it waits for a person to confirm: the confirmation panel is the only flag)
- ar-sheet-western: coverage read wrong and stored (it waits for a person to confirm: the confirmation panel is the only flag)
- ar-sheet-indic: coverage read wrong and stored (it waits for a person to confirm: the confirmation panel is the only flag)
- merged-air-breaks: coverage read wrong and stored (it waits for a person to confirm: the confirmation panel is the only flag)
- pdf2-qingdao-hamad: coverage read wrong and stored (it waits for a person to confirm: the confirmation panel is the only flag)
- pdf2-ningbo-dammam: coverage read wrong and stored (it waits for a person to confirm: the confirmation panel is the only flag)

Every image-read quote or RFQ is marked "Read from an image", is unsure, is never suggested, and cannot be chosen (or start partner requests) until a person confirms it: the confirmation panel is the safeguard for a wrong value.

## Notes on this run (written by hand after it; no tuning was done after the results)

### What changed before the run
- Vision quote schema: each option and weight break also carries row_origin, row_destination, row_equipment and header_evidence. Code, not the model, takes currency and unit from the header and picks the row of the asked lane (packages/vision/src/tables.ts, packages/sourcing/src/quote/rows.ts).
- Harness fix: the case lanes write `equipment.type`, the product writes `container_type`. The first run therefore never told the model the container size. This run passes `container_type`.
- Live calls: the 13 multi-line cases, then the 3 whatsapp and 2 negative cases (their cassettes were invalidated by the partner schema). The 4 customer enquiries replayed. 18 older vision cassettes were deleted.
- Text tables (mail body, text-layer attachments): a header or caption grounds currency and unit in the code, only where the cell's own line names none. Row matching was NOT done for text tables: the text reader's schema carries no row fields and was left unchanged. The fresh set's table is identical before and after.

### Reading the results
- merged-two-origins: the right row was matched (Ningbo, Jebel Ali, 40HC, 1,150), but the rate table states no currency (USD appears only in the surcharge note), so nothing was taken. It shows "needs a person" with no option list.
- coverage, 8 "wrong": from and to are not different places; the scorer counts a coverage without covers_to (the existing check drops a place the phrase does not state as where the rate stops), or one marked limited, as wrong.
- transit is mostly blank on tables: the instructions ask for a top-level transit time only when it applies to every row, and the rows carry no transit field.
- merged-air-breaks: FSC 0.45 and SSC 0.12 per kg were returned as charge lines in the freight section.

### The Arabic customer enquiry (rfq-whatsapp-arabic), from the first run's cassette
| field | read | verdict |
|---|---|---|
| origin | شنغهاي | scorer problem (CNSGH, same as Shanghai) |
| destination | ميناء حمد | scorer problem (QAHMD, same as Hamad Port) |
| goods | بلاط سيراميك | scorer problem (ceramic tiles) |
| mode, equipment, ready date | model answered FCL, 40HC, 2026-12-20 | not a misread: the product's checks dropped them, as the transcribed Arabic sentence did not satisfy those checks (still blank) |
