---
type: reference
status: current
summary: "The planted discrepancies in the synthetic corpus, shipment by shipment."
aliases: ["Synthetic corpus answer key"]
tags: [marsa/fixtures]
---
# Answer Key — planted discrepancies

Do not show this to anyone testing the system. Score against it afterwards.

9 shipments · 127 documents · 12 planted discrepancies · 1 clean control shipments

## Summary

| Job | Customer | Route | Scenario | Planted |
|---|---|---|---|---|
| MRS-4471 | ABC Trading LLC | AEJEA→INNSA | Export FCL, aluminium. Straightforward file with one quantity error. | 1 |
| MRS-4468 | Gulf Metals FZE | AEJEA→DEHAM | Export FCL, steel to Hamburg. CONTROL — nothing wrong. | 0 |
| MRS-4465 | Emirates Foods Trading LLC | AEJEA→QAHMD | Export reefer FCL, frozen beef to Qatar. Two errors on the same document. | 2 |
| MRS-4462 | Delta Polymers FZC | AEJEA→PKKHI | Export FCL, polymers to Karachi. Customs-side HS error. | 1 |
| MRS-4459 | Hassan Brothers Trading | AEJEA→KEMBA | Export FCL, single container to Mombasa. Check-digit error only. | 1 |
| MRS-4457 | Arabian Chemical Supplies LLC | AEJEA→SAJED | Export FCL, dangerous goods class 8 to Jeddah. Description paraphrased. | 1 |
| MRS-4453 | Sharjah Textile Mills LLC | AEJEA→LKCMB | Export FCL under letter of credit, textiles to Colombo. LC discrepancies. | 2 |
| MRS-4448 | Al Futtaim Building Materials LLC | CNNGB→AEJEA | IMPORT FCL from Ningbo. Errors on arrival notice and packing list. | 2 |
| MRS-4476 | Hajar Ceramics Trading LLC | AEJEA→SADMM | Export FCL, porcelain tiles to Dammam. Neighbouring HS subheading on the CoO; VGM weight drift. | 2 |

## Detail

### MRS-4471 — ABC Trading LLC
- **R5 package_count** — flagged on `packing_list`  
  Packing list total says 480 cartons; invoice, booking and SI all say 460.

Reference values: 460 Cartons · 18,240.0 kg · HS 7604.21.00.00.00 · containers MSKU4471880, TGHU6204415

### MRS-4468 — Gulf Metals FZE
**CONTROL SHIPMENT — every document is internally consistent.** Any finding raised here is a false positive. This is the most important shipment in the set: a system that flags nothing real but flags this one is worse than useless.

Reference values: 84 Coils · 24,680.0 kg · HS 7219.34.00.00.00 · containers HLXU2804416, HLBU3910272

### MRS-4465 — Emirates Foods Trading LLC
- **R1 consignee_name** — flagged on `draft_bl`  
  Draft B/L shows 'Al Noor Foodstuffs Co. WLL' — consignee legal name differs from invoice and SI.
- **R6 gross_weight** — flagged on `draft_bl`  
  Draft B/L gross weight 26,910 kg vs 26,100 kg everywhere else — 3.1%, outside the 0.5% tolerance.

Reference values: 1240 Cartons · 26,100.0 kg · HS 0202.30.00.00.00 · containers MNBU0446510, CGMU7712041

### MRS-4462 — Delta Polymers FZC
- **R4 hs_code** — flagged on `customs_declaration`  
  Customs declaration carries HS 3902.30.00.00.00 (copolymers) against 3902.10.00.00.00 on the invoice.

Reference values: 1000 Bags · 25,400.0 kg · HS 3902.10.00.00.00 · containers MSCU4462019, MEDU8812045

### MRS-4459 — Hassan Brothers Trading
- **R7 container_check_digit** — flagged on `draft_bl`  
  Container ONEU4459013 fails the ISO 6346 check digit. The correct check digit is 5, not 3. A forwarder will not catch this by eye.

Reference values: 720 Cartons · 12,800.0 kg · HS 3924.90.00.00.00 · containers ONEU4459013

### MRS-4457 — Arabian Chemical Supplies LLC
- **R3 goods_description** — flagged on `draft_bl`  
  Draft B/L description reads 'Caustic soda liquid' — a paraphrase, not the invoice wording. Under a letter of credit this alone is a discrepancy.

Reference values: 80 IBC Totes · 21,600.0 kg · HS 2815.12.00.00.00 · containers MSKU4457011, MRKU6044571

### MRS-4453 — Sharjah Textile Mills LLC
- **R-LC latest_shipment_date** — flagged on `draft_bl`  
  Shipped-on-board date is after the letter of credit's latest shipment date. This is the single most common LC discrepancy.
- **R2 shipper_name** — flagged on `certificate_of_origin`  
  Certificate of origin names 'Sharjah Textile Mill LLC' (singular Mill).

Reference values: 310 Rolls · 15,500.0 kg · HS 5208.11.00.00.00 · containers CMAU4453015

### MRS-4448 — Al Futtaim Building Materials LLC
- **R5 package_count** — flagged on `arrival_notice`  
  Arrival notice states 604 pallets against 640 on the B/L — a transposition.
- **R6 gross_weight** — flagged on `packing_list`  
  Packing list gross 27,240 kg vs 27,800 kg on invoice and B/L — 2.0%, outside tolerance.

Reference values: 640 Pallets · 27,800.0 kg · HS 7308.40.00.00.00 · containers CSNU4448014, COSU7120441

### MRS-4476 — Hajar Ceramics Trading LLC
- **R4 hs_code** — flagged on `certificate_of_origin`  
  Certificate of origin carries HS 6907.22.00.00.00 against 6907.21.00.00.00 on the invoice, SI, B/L and customs sheet. One digit, neighbouring subheading.
- **R6 gross_weight** — flagged on `vgm_declaration`  
  VGM declaration cargo weight for TCLU8029478 is 22,880 kg vs 22,100 kg on the packing list and SI — 3.5%, outside the 0.5% tolerance. Container 1 is correct, so a totals-only check misses it.

Reference values: 40 Pallets · 44,200.0 kg · HS 6907.21.00.00.00 · containers CMAU4476010, TCLU8029478
