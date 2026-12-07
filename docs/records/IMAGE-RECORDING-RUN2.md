# Image recording run (live)

Synthetic images only (fixtures/image-cases), 22 cases, 22 files. Live calls: 22 answered, 0 refused/failed (cap 60, counting both); cost from the usage log USD 0.3267 (cap 0.8).
Cost per image file: USD 0.0148 (average over all files); per call USD 0.0148.

## Per field (all cases)

| field | right | wrong | blank |
|---|---|---|---|
| outcome | 14 | 0 | 2 |
| currency | 13 | 0 | 0 |
| unit | 13 | 0 | 0 |
| amount | 14 | 0 | 0 |
| transit | 3 | 0 | 10 |
| validity | 12 | 0 | 1 |
| routing | 11 | 0 | 2 |
| coverage | 5 | 8 | 0 |
| warnings | 11 | 0 | 2 |
| mode | 4 | 0 | 0 |
| origin | 4 | 0 | 0 |
| destination | 4 | 0 | 0 |
| equipment | 4 | 0 | 0 |
| goods | 4 | 0 | 0 |
| weight_kg | 4 | 0 | 0 |
| incoterm | 4 | 0 | 0 |
| ready_date | 4 | 0 | 0 |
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
| transit | 0 | 0 | 2 |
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
| validity | 2 | 0 | 0 |
| routing | 1 | 0 | 1 |
| coverage | 0 | 2 | 0 |
| warnings | 2 | 0 | 0 |

### merged-cells

| field | right | wrong | blank |
|---|---|---|---|
| outcome | 2 | 0 | 1 |
| currency | 2 | 0 | 0 |
| unit | 2 | 0 | 0 |
| amount | 3 | 0 | 0 |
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
| warnings | 1 | 0 | 1 |

### whatsapp

| field | right | wrong | blank |
|---|---|---|---|
| outcome | 3 | 0 | 0 |
| currency | 3 | 0 | 0 |
| unit | 3 | 0 | 0 |
| amount | 3 | 0 | 0 |
| transit | 3 | 0 | 0 |
| validity | 3 | 0 | 0 |
| routing | 3 | 0 | 0 |
| coverage | 3 | 0 | 0 |
| warnings | 3 | 0 | 0 |

### customer-rfq

| field | right | wrong | blank |
|---|---|---|---|
| mode | 4 | 0 | 0 |
| origin | 4 | 0 | 0 |
| destination | 4 | 0 | 0 |
| equipment | 4 | 0 | 0 |
| goods | 4 | 0 | 0 |
| weight_kg | 4 | 0 | 0 |
| incoterm | 4 | 0 | 0 |
| ready_date | 4 | 0 | 0 |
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
| photo-rates-good | photo-rate-sheet | quote | USD 1450 per_container transit=null valid=null routing=null | 0.0284 |
| photo-rates-dim | photo-rate-sheet | unreadable | The photo is too dark and blurred to read the table figures reliably, so the rates cannot  | 0.0087 |
| photo-rates-skew | photo-rate-sheet | quote | USD 1050 per_container transit=null valid=2026-12-15 routing=null | 0.0153 |
| scan-fax-quote | low-res-scan | quote | USD 1520 per_container transit=null valid=2026-12-18 routing=null | 0.0091 |
| scan-fax-table | low-res-scan | quote | USD 780 per_container transit=null valid=2026-12-31 routing=via_hub | 0.0175 |
| scan-fax-declined | low-res-scan | declined | declined | 0.0065 |
| ar-sheet-western | arabic-rate-sheet | quote | USD 1450 per_container transit=null valid=2026-12-31 routing=null | 0.0165 |
| ar-sheet-indic | arabic-rate-sheet | quote | USD 1120 per_container transit=null valid=2026-12-20 routing=null | 0.0142 |
| merged-origin-span | merged-cells | quote | USD 1410 per_container transit=null valid=2026-12-31 routing=null | 0.0166 |
| merged-two-origins | merged-cells | options | options (5) needs_currency | 0.0173 |
| merged-air-breaks | merged-cells | quote | USD 3.85 per_kg transit=null valid=2026-12-31 routing=null | 0.0338 |
| pdf2-qingdao-hamad | image-only-pdf | quote | USD 1480 per_container transit=null valid=2026-12-31 routing=null | 0.0197 |
| pdf2-ningbo-dammam | image-only-pdf | quote | USD 1090 per_container transit=null valid=2026-12-22 routing=via_hub | 0.0219 |
| wa-english | whatsapp | quote | USD 1450 per_container transit=null valid=2026-12-20 routing=null | 0.0096 |
| wa-arabic | whatsapp | quote | USD 1450 per_container transit=null valid=2026-12-20 routing=null | 0.0094 |
| wa-mixed-voice | whatsapp | quote | USD 820 per_container transit=null valid=2026-12-15 routing=null | 0.0091 |
| rfq-photo-note | customer-rfq | read | FCL Shanghai→Hamad 2x40HC | 0.0206 |
| rfq-email-screenshot | customer-rfq | read | FCL Shanghai→Hamad Port 2x40HC | 0.0104 |
| rfq-whatsapp-arabic | customer-rfq | read | FCL شنغهاي→ميناء حمد 2x40HC | 0.0123 |
| rfq-po-scan | customer-rfq | read | FCL Ningbo→Hamad Port, Qatar 2x40HC | 0.0135 |
| neg-blurry | negative | unreadable |  | 0.0080 |
| neg-office-chairs | negative | unreadable |  | 0.0082 |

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
