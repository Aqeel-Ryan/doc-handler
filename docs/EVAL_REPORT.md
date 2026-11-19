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
