---
type: record
status: current
summary: "SYNTHETIC ONLY. Extraction accuracy on made-up documents: what the golden gate measured when the baseline was last refreshed. Says nothing about real scans."
tags: [marsa/extraction, marsa/eval]
---
# Extraction accuracy (synthetic corpus)

> [!warning] SYNTHETIC ONLY: made-up documents. This says nothing yet about real scans or phone photos. No real scans have been measured yet (docs/END-CHECKLIST.md, section F).

Written by `UPDATE_GOLDEN_BASELINE=1 pnpm test:golden`; do not edit by hand. The gate is [[packages/module-consistency/test/synthetic.golden.test.ts]]; the decision is D-50 in [[docs/reference/DECISIONS]].

Measured: is the correct value among the values read from any document of the shipment (recall), for 12 fields on 9 made-up shipments, replaying recorded model output. These documents are clean PDFs with a text layer except the one scanned shipment, so this is a floor for regression, **not** a promise about real phone photos. Real scans are measured with `pnpm eval:extraction` on documents you choose.

| | Found | Rate |
|---|---|---|
| All documents | 120/120 | 100.0% |
| Scanned documents | 12/12 | 100.0% |

| Field | Found | Rate |
|---|---|---|
| consignee_name | 10/10 | 100.0% |
| container_numbers | 10/10 | 100.0% |
| country_of_origin | 10/10 | 100.0% |
| currency | 10/10 | 100.0% |
| goods_description | 10/10 | 100.0% |
| gross_weight_kg | 10/10 | 100.0% |
| hs_code | 10/10 | 100.0% |
| incoterm | 10/10 | 100.0% |
| net_weight_kg | 10/10 | 100.0% |
| package_count | 10/10 | 100.0% |
| shipper_name | 10/10 | 100.0% |
| volume_cbm | 10/10 | 100.0% |

Open blocking problems on the clean control shipment: 0.

**Not measured, no recorded model output:** none. These read nothing when replayed, so they are excluded from the numbers above. Record them with synthetic data only (D-33): `LLM_MODE=record pnpm llm:record`.

<!-- routing-eval:start -->
## Model routing: Haiku only, Sonnet only, routed (SYNTHETIC ONLY, uncalibrated)

> [!warning] SYNTHETIC ONLY: made-up documents. This says nothing yet about real scans or phone photos. Every trigger rule and threshold here is **uncalibrated: synthetic**. Calibrate on real scans (docs/END-CHECKLIST.md F14).

Written by `UPDATE_GOLDEN_BASELINE=1 pnpm test:golden routing` from [[packages/module-consistency/test/routing.golden.test.ts]]; do not edit by hand. 50 made-up documents (a PDF and four degraded scans of each type), the same OCR for all modes. Accuracy: is each value the ground truth names among the values read. Cost: tokens x the built-in prices ([[docs/guides/model-routing]]); **cost per shipment is ESTIMATED** as 5 documents per shipment. Latency is the recorded live latency of each call, summed per document; a call recorded before latency was kept shows "not recorded".

| Task | Mode | Accuracy | Calls | Tokens in/out | Cost per document | Cost per shipment (estimated) | Latency |
|---|---|---|---|---|---|---|---|
| classify | haiku-only | 50/50 (100%) | 3 | 5204/414 | $0.0000 | $0.0001 | 120 ms/doc |
| classify | sonnet-only | 50/50 (100%) | 3 | 5204/434 | $0.0003 | $0.0015 | 143 ms/doc |
| classify | routed | 50/50 (100%) | 3 | 5204/414 | $0.0000 | $0.0001 | 120 ms/doc |
| structure-digital | haiku-only | 96/96 (100%) | 10 | 58224/13079 | $0.0012 | $0.0062 | 4943 ms/doc |
| structure-digital | sonnet-only | 96/96 (100%) | 10 | 58224/10624 | $0.0223 | $0.1113 | 5638 ms/doc |
| structure-digital | routed | 96/96 (100%) | 10 | 58224/13079 | $0.0012 | $0.0062 | 4943 ms/doc |
| structure-scan | haiku-only | 218/232 (94%) | 28 | 162767/46114 | $0.0014 | $0.0070 | 6147 ms/doc |
| structure-scan | sonnet-only | 219/232 (94.4%) | 28 | 173376/29187 | $0.0228 | $0.1140 | 5843 ms/doc |
| structure-scan | routed | 218/232 (94%) | 50 | 186857/50193 | $0.0046 | $0.0229 | 8507 ms/doc |
| supplier-invoice-scan | haiku-only | 133/152 (87.5%) | 12 | 76659/28795 | $0.0018 | $0.0092 | 9052 ms/doc |
| supplier-invoice-scan | sonnet-only | 138/152 (90.8%) | 12 | 93185/19459 | $0.0317 | $0.1587 | 8744 ms/doc |
| supplier-invoice-scan | routed | 134/152 (88.2%) | 24 | 90988/32714 | $0.0075 | $0.0375 | 12653 ms/doc |
| vision-read | haiku-only | n/a | 40 | 99694/3093 | $0.0003 | $0.0014 | 1946 ms/doc |
| vision-read | sonnet-only | n/a | 40 | 99694/2812 | $0.0057 | $0.0284 | 2340 ms/doc |
| vision-read | routed | n/a | 40 | 99694/3093 | $0.0003 | $0.0014 | 1946 ms/doc |

| Mode | Cost, whole corpus | Calls | Tokens in / out | Fields sent to the stronger model |
|---|---|---|---|---|
| haiku-only | $0.0860 | 93 | 402548 / 91495 | 0/815 |
| sonnet-only | $1.4845 | 93 | 429683 / 62516 | 0/797 |
| routed | $0.2428 | 127 | 440967 / 99493 | 164/819 |

**Supplier-invoice scans** (the 18/190 misses of [[docs/records/PARITY-EVAL]] were all-document totals under Haiku): Haiku only 133/152, Sonnet only 138/152, routed 134/152. Missed when routed:
  - SIN-108_supplier_invoice.scan-skew.png: invoice.lines.description=Ocean freight 40HC
  - SIN-108_supplier_invoice.scan-lowdpi.png: refs.document_no=GSL-INV-26-0412
  - SIN-108_supplier_invoice.scan-lowdpi.png: dates.issue_date=14-Sep-2026
  - SIN-108_supplier_invoice.scan-lowdpi.png: refs.job_reference=J-26-00777
  - SIN-108_supplier_invoice.scan-lowdpi.png: invoice.lines.description=Ocean freight 40HC
  - SIN-108_supplier_invoice.scan-lowdpi.png: invoice.lines.description=Documentation fee
  - SIN-108_supplier_invoice.scan-photo.png: invoice.lines.description=Ocean freight 40HC
  - SIN-109_supplier_invoice.scan-skew.png: invoice.lines.description=Terminal handling charge 40HC
  - SIN-109_supplier_invoice.scan-lowdpi.png: dates.issue_date=16-Sep-2026
  - SIN-109_supplier_invoice.scan-lowdpi.png: refs.job_reference=J-26-00777
  - SIN-109_supplier_invoice.scan-lowdpi.png: refs.bl_no=SWB-SYN-3001
  - SIN-109_supplier_invoice.scan-lowdpi.png: invoice.lines.description=Terminal handling charge 40HC
  - SIN-109_supplier_invoice.scan-lowdpi.png: invoice.lines.description=Customs duty paid on behalf of consignee
  - SIN-109_supplier_invoice.scan-photo.png: refs.bl_no=SWB-SYN-3001
  - SIN-109_supplier_invoice.scan-photo.png: cargo.containers.number=MSKU1234565
  - SIN-109_supplier_invoice.scan-photo.png: invoice.lines.description=Terminal handling charge 40HC
  - SIN-110_supplier_invoice.scan-skew.png: invoice.lines.amount=300.00
  - SIN-110_supplier_invoice.scan-lowdpi.png: refs.job_reference=J-26-00777

Missed by Haiku alone and found by Sonnet alone (what a trigger would have to reach):
  - SIN-108_supplier_invoice.scan-skew.png: invoice.lines.description=Ocean freight 40HC
  - SIN-109_supplier_invoice.scan-photo.png: refs.job_reference=J-26-00777
  - SIN-109_supplier_invoice.scan-photo.png: refs.bl_no=SWB-SYN-3001
  - SIN-109_supplier_invoice.scan-photo.png: cargo.containers.number=MSKU1234565
  - SIN-110_supplier_invoice.scan-skew.png: parties.supplier_name=SAMPLE ROAD HAULAGE LLC

Missed by Haiku alone and found when routed:
  - SIN-109_supplier_invoice.scan-photo.png: refs.job_reference=J-26-00777
  - SIN-110_supplier_invoice.scan-skew.png: parties.supplier_name=SAMPLE ROAD HAULAGE LLC

Models that answered: haiku-only: claude-haiku-5-5; sonnet-only: claude-sonnet-5-5; routed: claude-haiku-5-5, claude-sonnet-5-5.
<!-- routing-eval:end -->
