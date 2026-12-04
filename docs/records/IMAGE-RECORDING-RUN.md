# Image recording run (live)

Synthetic images only (fixtures/image-cases), 22 cases, 22 files. Live calls: 22 (cap 80); cost from the usage log USD 0.4431 (cap 1.5).
Cost per image file: USD 0.0201 (average over all files); per call USD 0.0201.

## Per field (all cases)

| field | right | wrong | blank |
|---|---|---|---|
| outcome | 4 | 0 | 12 |
| currency | 3 | 0 | 0 |
| unit | 3 | 0 | 0 |
| amount | 8 | 0 | 1 |
| transit | 3 | 0 | 0 |
| validity | 2 | 0 | 1 |
| routing | 3 | 0 | 0 |
| coverage | 3 | 0 | 0 |
| warnings | 3 | 0 | 0 |
| mode | 3 | 0 | 1 |
| origin | 3 | 1 | 0 |
| destination | 3 | 1 | 0 |
| equipment | 3 | 0 | 1 |
| goods | 3 | 1 | 0 |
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
| outcome | 0 | 0 | 3 |
| amount | 1 | 0 | 1 |

### low-res-scan

| field | right | wrong | blank |
|---|---|---|---|
| outcome | 1 | 0 | 2 |
| amount | 1 | 0 | 0 |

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

### arabic-rate-sheet

| field | right | wrong | blank |
|---|---|---|---|
| outcome | 0 | 0 | 2 |

### merged-cells

| field | right | wrong | blank |
|---|---|---|---|
| outcome | 0 | 0 | 3 |
| amount | 2 | 0 | 0 |

### image-only-pdf

| field | right | wrong | blank |
|---|---|---|---|
| outcome | 0 | 0 | 2 |
| amount | 1 | 0 | 0 |

### customer-rfq

| field | right | wrong | blank |
|---|---|---|---|
| mode | 3 | 0 | 1 |
| origin | 3 | 1 | 0 |
| destination | 3 | 1 | 0 |
| equipment | 3 | 0 | 1 |
| goods | 3 | 1 | 0 |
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
| photo-rates-good | photo-rate-sheet | options | options (4)  | 0.0216 |
| photo-rates-dim | photo-rate-sheet | unreadable | The photo is dark and blurred, so the rate table figures (container sizes, rates, origins) | 0.0167 |
| photo-rates-skew | photo-rate-sheet | options | options (3)  | 0.0211 |
| scan-fax-quote | low-res-scan | unreadable | An option (USD 1,190) names no currency in the mail: it was dropped. An option (USD 1,520) | 0.0178 |
| scan-fax-table | low-res-scan | options | options (6)  | 0.0204 |
| scan-fax-declined | low-res-scan | declined | declined | 0.0144 |
| wa-english | whatsapp | quote | USD 1450 per_container transit=null valid=2026-12-20 routing=null | 0.0169 |
| wa-arabic | whatsapp | quote | USD 1450 per_container transit=null valid=null routing=null | 0.0176 |
| wa-mixed-voice | whatsapp | quote | USD 820 per_container transit=null valid=2026-12-15 routing=null | 0.0171 |
| ar-sheet-western | arabic-rate-sheet | unreadable | no price could be found in the image | 0.0167 |
| ar-sheet-indic | arabic-rate-sheet | unreadable | The sheet lists several origins and container sizes, and the Arabic-Indic figures are smal | 0.0174 |
| merged-origin-span | merged-cells | options | options (6)  | 0.0291 |
| merged-two-origins | merged-cells | options | options (10)  | 0.0263 |
| merged-air-breaks | merged-cells | unreadable | The model calls it a quote but gave no rate: nothing was taken. | 0.0199 |
| pdf2-qingdao-hamad | image-only-pdf | options | options (6)  | 0.0243 |
| pdf2-ningbo-dammam | image-only-pdf | unreadable | An option (USD 1,090) names no currency in the mail: it was dropped. An option (USD 1,260) | 0.0253 |
| rfq-photo-note | customer-rfq | read | FCL Shanghai→Hamad 2x40HC | 0.0212 |
| rfq-email-screenshot | customer-rfq | read | FCL Shanghai→Hamad Port 2x40HC | 0.0205 |
| rfq-whatsapp-arabic | customer-rfq | read | - شنغهاي→ميناء حمد 2x | 0.0239 |
| rfq-po-scan | customer-rfq | read | FCL Ningbo→Hamad Port, Qatar 2x40HC | 0.0226 |
| neg-blurry | negative | unreadable |  | 0.0159 |
| neg-office-chairs | negative | unreadable |  | 0.0163 |

## Wrong values with nothing to flag them

none

Every image-read quote or RFQ is marked "Read from an image", is unsure, is never suggested, and cannot be chosen (or start partner requests) until a person confirms it: the confirmation panel is the safeguard for a wrong value.
