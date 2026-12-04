# Image cases (test images for the image reader)

These are SYNTHETIC imitations of real photos, scans and screenshots. Every company, person, number, address and phone number is invented (`.example` addresses, no real marks). They were made by rendering HTML in Chrome and degrading the pixels with a small seeded JavaScript canvas pipeline, so the same run gives the same files. No real photo was taken: a real phone photo has lens distortion, paper curl, glare, JPEG chains and clutter that this does not reproduce. A reader that passes these has passed a necessary, not a sufficient, test.

Regenerate: `pnpm exec tsx tools/scripts/make-image-cases.ts` (needs Chrome; writes `fixtures/image-cases/files/` and `fixtures/image-cases/index.ts`). Types are in `fixtures/image-cases/types.ts`. Each case carries a truth (what a careful person reads), a `lane` (mode, equipment, incoterm, cargo, today = 2026-12-01) and notes. All files are under 600 KB (22 files, about 3.9 MB).

Degrade steps: perspective = homography warp onto a desk colour; light = linear brightness gradient; blob = soft elliptical finger shadow; vignette; blur; noise = seeded gaussian grain; speckle = dust dots; jitter = row shifts (fax); quant = grey-level reduction; lowres = down then up scale.

| File | Group | Tests | Degraded how |
|---|---|---|---|
| photo-rates-good.jpg | photo-rate-sheet | 4-lane letterhead sheet, target Shanghai-Hamad 40HC 1,450, valid 31 Dec | mild perspective, light gradient, 1 px blur, finger shadow, warm tint, grain; JPEG |
| photo-rates-dim.jpg | photo-rate-sheet | Ningbo-Jebel Ali 40HC 1,120, "direct" only in the notes | dim, warm, vignette, 1.5 px blur, heavy grain |
| photo-rates-skew.jpg | photo-rate-sheet | Nhava Sheva-Dammam 40GP 1,050, via Jebel Ali in the remarks column, port-only coverage | strong keystone skew, uneven light, finger shadow top left |
| scan-fax-quote.png | low-res-scan | faxed letter, Shenzhen-Hamad 40HC 1,520, "subject to space" warning | 100 dpi grey, contrast, speckle, row jitter, banding, dark left edge, 0.7 deg rotation; PNG |
| scan-fax-table.png | low-res-scan | fax with 3 lanes ex Qingdao via Singapore, target 20GP Jebel Ali 780 | same, rotated the other way |
| scan-fax-declined.png | low-res-scan | letter that declines the lane (outcome declined) | same, lighter noise, no dark edge |
| wa-english.png | whatsapp | the typed line "Shanghai - Hamad 40HC USD 1,450 all in, valid till 20 Dec, ETD Wed" | none (clean phone screenshot: bubbles, ticks, status bar) |
| wa-arabic.png | whatsapp | same offer in Arabic, RTL text | none |
| wa-mixed-voice.png | whatsapp | voice-note bubble (unreadable) then a typed line with emoji; Ningbo-Jebel Ali 20GP 820 | none |
| ar-sheet-western.jpg | arabic-rate-sheet | RTL table, Western digits, Shanghai-Hamad 40HC 1,450 | soft flatbed scan: slight blur, grain |
| ar-sheet-indic.jpg | arabic-rate-sheet | Arabic-Indic digits, "خدمة مباشرة" (direct), Ningbo-Jebel Ali 40HC 1,120, valid 20 Dec | photographed on a desk, perspective, light, blur, grain |
| merged-origin-span.jpg | merged-cells | origin merged over 3 destination rows, merged "Ocean freight" header, table-wide PSS row | flatbed scan, rotation 0.5 deg |
| merged-two-origins.jpg | merged-cells | two merged origin groups; the answer is Ningbo (second group) to Jebel Ali; EBS row | desk photo, perspective, grain |
| merged-air-breaks.jpg | merged-cells | air table, merged header over 5 weight breaks, FSC row; 380 kg uses the +300 break at 3.85 | flatbed scan, rotation -0.6 deg |
| pdf2-qingdao-hamad.pdf | image-only-pdf | page 1 rates, page 2 validity and "subject to space"; no text layer | each page: grey, grain, speckle, JPEG, embedded as an image in an A4 PDF |
| pdf2-ningbo-dammam.pdf | image-only-pdf | page 1 via Jebel Ali, page 2 validity, port-only coverage, schedule warning | same |
| rfq-photo-note.jpg | customer-rfq | handwritten-looking note (script font), 2 x 40HC Shanghai-Hamad, tiles, 24 t, FOB, ready 20 Dec | desk photo, perspective, finger shadow, grain |
| rfq-email-screenshot.png | customer-rfq | Gmail-like screenshot, same request | none |
| rfq-whatsapp-arabic.png | customer-rfq | Arabic customer message, same request | none |
| rfq-po-scan.jpg | customer-rfq | purchase-order form: shipper, consignee, notify (different from consignee), Ningbo-Hamad, 26,400 kg, FOB, ready 22 Dec | grey scan, 1.25x down-up, rotation, dark right edge, grain, speckle |
| neg-blurry.jpg | negative | unreadable: no figure can be read | 22 px blur, dim, grain |
| neg-office-chairs.jpg | negative | not a quote: legible price list for office chairs (has prices and a currency) | desk photo, mild perspective, grain |

Counts: photographed rate sheets 3, low-res scans 3, WhatsApp 3, Arabic sheets 2, merged-cell tables 3, image-only PDFs 2, customer enquiries 4, negatives 2 (22 files).

Notes on truths
- `unit_amount` is for ONE target line described in `target`; `total` is set only for the air case (380 kg x 3.85 = 1,463).
- `routing: 'direct'` only where the image says so in words; `via_hub` where a transshipment port is named.
- "ETD Wed" in the WhatsApp offers is not a transit time, so `transit_days` is null there.
- "24 tons" in the customer enquiries is written as a total ("24 tons total"/"in total") so the weight is 24,000 kg without ambiguity.
- The no-text-layer PDFs were checked with `extractText`: pages 2, `scanned: true`, `textLayer: false`.
