---
type: record
status: current
summary: "Extraction accuracy on the synthetic corpus: what the golden gate measured when the baseline was last refreshed."
tags: [marsa/extraction, marsa/eval]
---
# Extraction accuracy (synthetic corpus)

Written by `UPDATE_GOLDEN_BASELINE=1 pnpm test:golden`; do not edit by hand. The gate is [[packages/module-consistency/test/synthetic.golden.test.ts]]; the decision is D-50 in [[docs/reference/DECISIONS]].

Measured: is the correct value among the values read from any document of the shipment (recall), for 12 fields on 9 made-up shipments, replaying recorded model output. These documents are clean PDFs with a text layer except the one scanned shipment, so this is a floor for regression, **not** a promise about real phone photos. Real scans are measured with `pnpm eval:extraction` on documents you choose.

| | Found | Rate |
|---|---|---|
| All documents | 24/24 | 100.0% |
| Scanned documents | 0/0 | n/a |

| Field | Found | Rate |
|---|---|---|
| consignee_name | 2/2 | 100.0% |
| container_numbers | 2/2 | 100.0% |
| country_of_origin | 2/2 | 100.0% |
| currency | 2/2 | 100.0% |
| goods_description | 2/2 | 100.0% |
| gross_weight_kg | 2/2 | 100.0% |
| hs_code | 2/2 | 100.0% |
| incoterm | 2/2 | 100.0% |
| net_weight_kg | 2/2 | 100.0% |
| package_count | 2/2 | 100.0% |
| shipper_name | 2/2 | 100.0% |
| volume_cbm | 2/2 | 100.0% |

Open blocking problems on the clean control shipment: 0.

**Not measured, no recorded model output:** MRS-4453_Sharjah, MRS-4457_Arabian, MRS-4459_Hassan, MRS-4462_Delta, MRS-4465_Emirates, MRS-4471_ABC, MRS-4476_Hajar, MRS-4476_Hajar_scanned. These read nothing when replayed, so they are excluded from the numbers above. Record them with synthetic data only (D-33): `LLM_MODE=record pnpm llm:record`.
