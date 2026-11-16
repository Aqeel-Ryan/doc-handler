---
type: reference
status: current
summary: "Argus 14-document LCL import corpus built around a real B/L, and its answer key (4 planted errors, 1 trap)."
aliases: ["Argus corpus"]
tags: [marsa/fixtures]
---
# Argus Middle East lifecycle — reconstructed from a real bill of lading

14 documents covering one complete LCL import, built outward from a genuine bill of lading you supplied.

## The anchor document

**Globelink Ocean Line B/L GPUSHMDA2600191** — KAPAS CO., LTD (Gimpo, Korea) to ARGUS MIDDLE EAST W.L.L (Doha, Qatar). Parts for motor vehicles, HS 8708.99, 1 pallet, 171.000 KGS, 2.141 CBM, CFS/CFS, freight collect, shipped on board 17/01/2026, original surrendered in Seoul.

Every field transcribed from that document is treated as ground truth. The other 13 documents were generated to agree with it — same vessel and voyage, same container and seal, same marks, same weights, same routing, same surrender arrangement.

## Why this shipment was a good anchor

It's an **LCL consolidation**, not FCL, and that changes the document set in ways worth having in a test corpus:

- The container (KOCU4905694, 40HC) is a **consol box holding other shippers' cargo too**, so it appears on the B/L as a reference rather than as a dedicated unit
- **The shipper doesn't declare VGM.** The consolidator declares it for the whole consol container. The booking confirmation reflects this — there's a CFS cargo receiving cut-off instead
- **Freight is charged on volume**, so the CBM figure is a billing field, not just a descriptive one. A wrong CBM costs money directly
- There's a **CFS cargo receipt** in the chain — a document that doesn't exist on an FCL file, and one that independently re-measures the cargo
- **Zero originals** with a telex release, so there's no original B/L courier leg and release turns on the surrender note

Qatar specifics carried through: Al Nadeeb single window, Hamad Port, QAR at 3.64, 5% customs duty on CIF, and **no VAT on the forwarder's invoice** — which differs from the UAE version and is a real reconciliation rule.

## The 14 documents

| # | Document | Issuer |
|---|---|---|
| 01 | Quotation, LCL import | Globelink West Star, Doha |
| 02 | LCL booking confirmation with cut-offs | Globelink Korea |
| 03 | Commercial invoice | KAPAS |
| 04 | Shipping instruction | KAPAS |
| 05 | Packing list | KAPAS |
| 06 | CFS cargo receipt | Busan Consolidation Terminal |
| 07 | Draft bill of lading | Globelink Ocean Line |
| 08 | **Final bill of lading — replica of the real one** | Globelink Ocean Line |
| 09 | Certificate of origin | Korea Chamber of Commerce |
| 10 | Cargo arrival notice | Globelink West Star, Doha |
| 11 | Qatar customs declaration data sheet | Al Nadeeb |
| 12 | Delivery order | Globelink West Star, Doha |
| 13 | Forwarder invoice | Globelink West Star, Doha |
| 14 | Proof of delivery | Al Rayyan Transport |

---

# ANSWER KEY — stop here if you're about to test

## Four planted discrepancies

**1 · Packing list gross weight — R6, blocking**
Packing list says 176.500 KGS. The B/L, CFS receipt, invoice and SI all say 171.000 KGS. That's 3.2%, well outside the 0.5% tolerance.

**2 · Packing list measurement — R8, blocking**
Packing list says 2.410 CBM against 2.141 CBM everywhere else. A digit transposition, and the nastiest error in the set: on LCL, freight is charged on volume, so this is a billing error as well as a declaration error. Catching it is worth real money.

**3 · Commercial invoice HS code — R4, blocking**
Invoice shows 8708.29 against 8708.99 on the B/L, SI and customs declaration. 8708.29 is body parts; 8708.99 is other parts. Wrong duty line, and a customs reclassification risk.

**4 · Arrival notice container number — R7, blocking**
Arrival notice shows KOCU4905697. The correct ISO 6346 check digit for KOCU490569 is **4**, as printed on the real B/L. A 7 is arithmetically invalid — catchable with no reference data at all, just the check-digit algorithm.

## One deliberate non-finding

**Certificate of origin consignee name.** The CoO reads `ARGUS MIDDLE EAST WLL`. The B/L reads `ARGUS MIDDLE EAST W.L.L`.

**This must NOT be raised as a finding.** It's a legal-form punctuation variant, and your name normalisation should collapse W.L.L, WLL and W L L to the same entity. If your system flags it, the normalisation is too strict and it will throw false positives on nearly every real file — because this variation appears constantly in Gulf trade documents.

That one line tests something the four planted errors can't: whether your system knows what *not* to say.

## Scoring

| Metric | Target |
|---|---|
| Planted findings detected, right field named | 4 / 4 |
| False positives raised | 0 |
| CoO name variant correctly suppressed | yes |
| Cut-offs extracted from the booking confirmation | 3 / 3 |
| B/L critical fields extracted correctly | 12 / 12 |

## Two observations from the real documents

**KOCU4905694 validates.** I ran the ISO 6346 check digit on the container from your real B/L and it's correct. Good sign for Globelink's data entry.

**The AOF document may not.** On IMG_9496, the container reads TEMU5140122. The correct check digit for TEMU514012 is **4**, not 2. That's either a scan-resolution misread on my side, or a genuine typo on a real issued bill of lading — which would be exactly the class of error this product exists to catch. Worth checking against the original if you still have it.

## What this corpus can and can't tell you

It tests whether your **rules, field mapping and normalisation** are right, anchored to real-world values and a real carrier's layout.

It can't tell you whether your OCR survives a phone photo at an angle with a stamp across the weight field. For that, run the same scoring over the actual documents from your own Doha shipments. The gap between the two scores is your real OCR problem.
