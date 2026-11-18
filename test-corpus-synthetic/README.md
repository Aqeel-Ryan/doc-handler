---
type: reference
status: current
summary: "Synthetic 9-shipment corpus (127 PDFs, 12 planted errors, 1 control shipment) and how to score a run."
aliases: ["Synthetic test corpus"]
tags: [marsa/fixtures]
---
# MARSA test corpus

127 PDFs across 9 complete shipment lifecycles, with 12 deliberately planted discrepancies and 1 clean control shipment. Built for measuring extraction accuracy and reconciliation precision, not for demos.

## What's here

```
shipments/
  MRS-4471_ABC/          Export FCL · aluminium · Jebel Ali → Nhava Sheva
  MRS-4468_Gulf/         Export FCL · steel coils · Jebel Ali → Hamburg      ← CONTROL, clean
  MRS-4465_Emirates/     Export reefer · frozen beef · Jebel Ali → Hamad
  MRS-4462_Delta/        Export FCL · polymers · Jebel Ali → Karachi
  MRS-4459_Hassan/       Export FCL · plastics · Jebel Ali → Mombasa
  MRS-4457_Arabian/      Export FCL · DANGEROUS GOODS class 8 → Jeddah
  MRS-4453_Sharjah/      Export FCL · textiles under LETTER OF CREDIT → Colombo
  MRS-4448_Al/           IMPORT FCL · scaffolding · Ningbo → Jebel Ali
  MRS-4476_Hajar/        Export FCL · ceramic tiles · Jebel Ali → Dammam

ground-truth.json            correct value of every field, per shipment
ANSWER-KEY.md                what is planted where — do not read before testing
extraction-scoring-sheet.csv 207 rows, one per field per shipment
findings-scoring-sheet.csv   one row per expected finding
```

## Documents per shipment

The full sales-to-delivery cycle, in the order a forwarder actually receives them:

| # | Document | Issued by |
|---|---|---|
| 01 | Quotation | Forwarder |
| 02 | Booking confirmation | Carrier — **carries the entire cut-off set** |
| 03 | Shipper's letter of instruction | Shipper |
| 04 | Commercial invoice | Shipper |
| 05 | Packing list | Shipper |
| 06 | Dangerous goods declaration | Shipper — MRS-4457 only |
| 07 | VGM declaration | Shipper |
| 08 | Shipping instruction | Forwarder → carrier |
| 09 | Draft bill of lading | Forwarder as NVOCC |
| 10 | Certificate of origin | Dubai Chamber |
| 11 | Customs declaration data sheet | Broker |
| 12 | Arrival notice | Forwarder / destination agent |
| 13 | Delivery order | Forwarder |
| 14 | Tax invoice | Forwarder |
| 15 | Proof of delivery | Trucker |

## What makes this a test and not a demo

**Three layout families.** Style A is a carrier-style boxed form with a dark header, B is a clean corporate letterhead, C is an older monospaced system printout. Extraction that only works on one layout will score visibly worse on the others.

**Three date formats.** `11/10/2026`, `11-Oct-2026`, `2026-10-11` — assigned per shipment. Date parsing is where extraction quietly fails.

**Real container numbers.** Every container number is generated with a correct ISO 6346 check digit, except one that is deliberately wrong. If your validator can't tell them apart, it isn't validating.

**Numbers formatted as a human would write them.** `18,240.00` with thousands separators, `52.400` CBM to three decimals, HS codes with dots.

**A clean control shipment.** MRS-4468 has nothing wrong with it. Every finding your system raises on that shipment is a false positive, and false positives are the thing that kills this product.

## How to run the test

**1. Extraction accuracy.** Upload all 15 documents for one shipment. For each field in `extraction-scoring-sheet.csv`, record what your system extracted and whether it matches. Score per field and per document type.

Target to be useful: **≥ 97% on the critical fields** — consignee name, package count, gross weight, HS code, container numbers, and the three cut-offs. Below that, a human has to check everything and the product has no value.

**2. Reconciliation precision.** With all documents loaded, record every finding your system raises. Score against `findings-scoring-sheet.csv`:

- **True positive** — it found a planted discrepancy and named the right field
- **False negative** — it missed one (12 planted in total)
- **False positive** — it raised anything on MRS-4468, or anything not in the answer key

**Precision matters more than recall here.** Missing one of ten is recoverable. Raising three false alarms on a clean file means a coordinator stops reading the feed within a week, and then catching the tenth one is worth nothing.

**3. Deadline extraction.** Separately check that the SI, VGM and CY cut-offs were read correctly from each booking confirmation. This is the single highest-value extraction in the product — every follow-up schedule hangs off it, and no tracking API provides it.

## Suggested scoring

| Metric | Formula | Pass |
|---|---|---|
| Field accuracy | correct fields / 207 | ≥ 95% |
| Critical field accuracy | correct / 72 critical fields | ≥ 97% |
| Cut-off accuracy | correct cut-offs / 27 | 100% |
| Finding recall | found / 12 | ≥ 80% |
| Finding precision | true positives / all findings raised | ≥ 90% |
| Control false positives | findings raised on MRS-4468 | 0 |

## Note on realism

These are synthetic documents: clean digital PDFs with selectable text. Real booking confirmations arrive as scans, phone photos, forwarded email bodies and faxes with skew, noise and stamps over the fields you need.

**Expect your real-world accuracy to be materially below what you score here.** This corpus measures whether your extraction logic and rules are correct. It does not measure whether your OCR can cope with a crooked scan. When you have a design partner, get twenty of their actual documents and re-run the same scoring — the gap between the two numbers is your OCR problem, and it is the gap that decides whether you need a layout-aware OCR layer.
