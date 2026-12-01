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


## Baseline changes (written by hand)

A golden baseline may only move down with an entry here that says why; `node tools/dev/baseline-guard.mjs` (CI) compares every `fixtures/**/*baseline*.json` with the base commit and fails on a drop that has no entry added since. One line per change, in this form: `- Baseline change <date> \`<file>\` <each dropped score path> <from> -> <to>. Why: <reason>`.

- Baseline change 2026-11-21 `fixtures/golden/routing.baseline.json` hits.routed.supplier-invoice-scan 146 -> 145. Why: sharp 0.35 changed the PNG bytes of every scan, so the OCR and model cassettes were re-recorded (commit 78d77dd); one routed supplier-invoice field read differently on the new recording (model noise, not a code change; the parity gate did not move). Recorded in RECORDING-USAGE.

<!-- routing-eval:start -->
## Model routing: Haiku only, Sonnet only, routed (SYNTHETIC ONLY, uncalibrated)

> [!warning] SYNTHETIC ONLY: made-up documents. This says nothing yet about real scans or phone photos. Every trigger rule and threshold here is **uncalibrated: synthetic**. Calibrate on real scans (docs/END-CHECKLIST.md F14).

Written by `UPDATE_GOLDEN_BASELINE=1 pnpm test:golden routing` from [[packages/module-consistency/test/routing.golden.test.ts]]; do not edit by hand. 50 made-up documents (a PDF and four degraded scans of each type), the same OCR for all modes. Accuracy: is each value the ground truth names among the values read. Cost: tokens x the built-in prices ([[docs/guides/model-routing]]); **cost per shipment is ESTIMATED** as 5 documents per shipment. Latency is the recorded live latency of each call, summed per document; a call recorded before latency was kept shows "not recorded".

| Task | Mode | Accuracy | Calls | Tokens in/out | Cost per document | Cost per shipment (estimated) | Latency |
|---|---|---|---|---|---|---|---|
| classify | haiku-only | 50/50 (100%) | 1 | 1848/131 | $0.0000 | $0.0000 | 50 ms/doc |
| classify | sonnet-only | 50/50 (100%) | 1 | 1848/153 | $0.0001 | $0.0005 | 37 ms/doc |
| classify | routed | 50/50 (100%) | 1 | 1848/131 | $0.0000 | $0.0000 | 50 ms/doc |
| structure-digital | haiku-only | 96/96 (100%) | 10 | 62664/14053 | $0.0013 | $0.0066 | 5158 ms/doc |
| structure-digital | sonnet-only | 96/96 (100%) | 10 | 62664/11560 | $0.0241 | $0.1205 | 6015 ms/doc |
| structure-digital | routed | 96/96 (100%) | 10 | 62664/14053 | $0.0013 | $0.0066 | 5158 ms/doc |
| structure-scan | haiku-only | 218/232 (94%) | 28 | 162761/46383 | $0.0014 | $0.0070 | 6234 ms/doc |
| structure-scan | sonnet-only | 219/232 (94.4%) | 28 | 173370/29194 | $0.0228 | $0.1141 | 5802 ms/doc |
| structure-scan | routed | 227/232 (97.8%) | 54 | 277961/49934 | $0.0109 | $0.0545 | 9451 ms/doc |
| supplier-invoice-scan | haiku-only | 137/152 (90.1%) | 12 | 94419/34900 | $0.0022 | $0.0112 | 10945 ms/doc |
| supplier-invoice-scan | sonnet-only | 139/152 (91.4%) | 12 | 104592/21848 | $0.0356 | $0.1782 | 9258 ms/doc |
| supplier-invoice-scan | routed | 147/152 (96.7%) | 24 | 171481/38341 | $0.0180 | $0.0898 | 14275 ms/doc |
| vision-read | haiku-only | n/a | 40 | 99694/3093 | $0.0003 | $0.0014 | 1946 ms/doc |
| vision-read | sonnet-only | n/a | 40 | 99694/2812 | $0.0057 | $0.0284 | 2340 ms/doc |
| vision-read | routed | n/a | 40 | 99694/3093 | $0.0003 | $0.0014 | 1946 ms/doc |

| Mode | Cost, whole corpus | Calls | Tokens in / out | Fields sent to the stronger model |
|---|---|---|---|---|
| haiku-only | $0.0914 | 91 | 421386 / 98560 | 0/813 |
| sonnet-only | $1.5400 | 91 | 442168 / 65567 | 0/797 |
| routed | $0.5459 | 129 | 613648 / 105552 | 193/817 |

**Supplier-invoice scans** (the 18/190 misses of [[docs/records/PARITY-EVAL]] were all-document totals under Haiku): Haiku only 137/152, Sonnet only 139/152, routed 147/152. Missed when routed:
  - SIN-108_supplier_invoice.scan-skew.png: invoice.lines.description=Ocean freight 40HC
  - SIN-108_supplier_invoice.scan-lowdpi.png: invoice.lines.description=Documentation fee
  - SIN-108_supplier_invoice.scan-photo.png: invoice.lines.description=Ocean freight 40HC
  - SIN-109_supplier_invoice.scan-skew.png: invoice.lines.amount=1250.00
  - SIN-109_supplier_invoice.scan-photo.png: cargo.containers.number=MSKU1234565

Missed by Haiku alone and found by Sonnet alone (what a trigger would have to reach):
  - SIN-108_supplier_invoice.scan-skew.png: invoice.lines.description=Ocean freight 40HC
  - SIN-109_supplier_invoice.scan-photo.png: refs.job_reference=J-26-00777
  - SIN-109_supplier_invoice.scan-photo.png: refs.bl_no=SWB-SYN-3001
  - SIN-109_supplier_invoice.scan-photo.png: cargo.containers.number=MSKU1234565

Missed by Haiku alone and found when routed:
  - SIN-108_supplier_invoice.scan-lowdpi.png: refs.document_no=GSL-INV-26-0412
  - SIN-108_supplier_invoice.scan-lowdpi.png: dates.issue_date=14-Sep-2026
  - SIN-108_supplier_invoice.scan-lowdpi.png: refs.job_reference=J-26-00777
  - SIN-108_supplier_invoice.scan-lowdpi.png: invoice.lines.description=Ocean freight 40HC
  - SIN-109_supplier_invoice.scan-skew.png: invoice.lines.description=Terminal handling charge 40HC
  - SIN-109_supplier_invoice.scan-lowdpi.png: dates.issue_date=16-Sep-2026
  - SIN-109_supplier_invoice.scan-lowdpi.png: refs.job_reference=J-26-00777
  - SIN-109_supplier_invoice.scan-lowdpi.png: refs.bl_no=SWB-SYN-3001
  - SIN-109_supplier_invoice.scan-photo.png: refs.job_reference=J-26-00777
  - SIN-109_supplier_invoice.scan-photo.png: refs.bl_no=SWB-SYN-3001
  - SIN-109_supplier_invoice.scan-photo.png: invoice.lines.description=Terminal handling charge 40HC

Models that answered: haiku-only: claude-haiku-5-5; sonnet-only: claude-sonnet-5-5; routed: claude-haiku-5-5, claude-sonnet-5-5.
<!-- routing-eval:end -->
