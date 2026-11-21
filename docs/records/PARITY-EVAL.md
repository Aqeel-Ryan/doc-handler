---
type: record
status: current
summary: "SYNTHETIC ONLY. How the Phase 3 document types and supplier invoices read on made-up PDFs and degraded scans, replaying recorded model output and recorded OCR."
tags: [marsa/extraction, marsa/eval]
---
# Phase 3 document types: accuracy on synthetic documents

> [!warning] SYNTHETIC ONLY: made-up documents. This says nothing yet about real scans or phone photos.

Written by `UPDATE_GOLDEN_BASELINE=1 pnpm test:golden`; do not edit by hand. Gate: [[packages/module-consistency/test/parity.golden.test.ts]]. Documents: [[test-corpus-parity/README]]. Measured: is each value the ground truth names among the values read from that document (7 types, 35 files: a PDF and four scans each).

| | Found | Rate |
|---|---|---|
| All | 466/480 | 97% (466/480) |

## By kind of file

| Kind | Found | Rate |
|---|---|---|
| pdf | 96/96 | 100% (96/96) |
| scan-lowdpi | 89/96 | 93% (89/96) |
| scan-photo | 92/96 | 96% (92/96) |
| scan-skew | 93/96 | 97% (93/96) |
| scan-speckle | 96/96 | 100% (96/96) |

## By document type

| Type | Found | Rate |
|---|---|---|
| air_waybill | 45/45 | 100% (45/45) |
| cmr | 35/35 | 100% (35/35) |
| dg_declaration | 48/50 | 96% (48/50) |
| health_certificate | 25/25 | 100% (25/25) |
| phytosanitary_certificate | 30/30 | 100% (30/30) |
| sea_waybill | 63/65 | 97% (63/65) |
| supplier_invoice | 180/190 | 95% (180/190) |
| vgm_declaration | 40/40 | 100% (40/40) |

## What was missed

- SWB-103_sea_waybill.scan-lowdpi.png: cargo.containers.seal=SL1001, cargo.containers.seal=SL1002
- DGD-104_dg_declaration.scan-skew.png: dg.items.packing_group=III
- DGD-104_dg_declaration.scan-photo.png: dg.items.packing_group=III
- SIN-108_supplier_invoice.scan-skew.png: invoice.lines.description=Ocean freight 40HC
- SIN-108_supplier_invoice.scan-lowdpi.png: refs.document_no=GSL-INV-26-0412, refs.job_reference=J-26-00777, invoice.lines.description=Documentation fee
- SIN-108_supplier_invoice.scan-photo.png: invoice.lines.description=Ocean freight 40HC
- SIN-109_supplier_invoice.scan-skew.png: invoice.lines.amount=1250.00
- SIN-109_supplier_invoice.scan-lowdpi.png: invoice.lines.description=Terminal handling charge 40HC, invoice.lines.description=Customs duty paid on behalf of consignee
- SIN-109_supplier_invoice.scan-photo.png: refs.job_reference=J-26-00777, cargo.containers.number=MSKU1234565
