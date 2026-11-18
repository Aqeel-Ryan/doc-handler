---
type: record
status: stale
summary: "Last run of the documents, review job, checklist and tracking browser checks (tools/dev/v2-check.ts), 29 Oct 2026."
known-issues:
  - "Old run; re-run the script for a current result"
tags: [marsa/ui, marsa/extraction, marsa/eval]
---
# Browser checks: documents, review job, checklist, tracking

Run 2026-10-29T14:16:25.600Z against the dev app in Chrome (headless), Owner and Sales A, 1360 and 390 px, extraction v2 off and on (stubbed results; no model or OCR call, nothing sent).

108 of 108 passed.

| Check | Result | Detail |
|---|---|---|
| v2off: Owner sets the v2 switch | pass |  |
| v2off: switch reads back off | pass |  |
| v2off owner@1360: Documents panel says "N of M received" with a bar | pass | Documents / 2 of 4 received |
| v2off owner@1360: rows have an icon word (never colour alone) | pass |  |
| v2off owner@1360: panel folds complete rows (Show all / Add expected document offered) | pass |  |
| v2off owner@1360: no sideways scroll on the shipment page | pass |  |
| v2off owner@1360: review header has the four steps | pass |  |
| v2off owner@1360: v1 document: nothing is called "Not on document" that the extraction never asked for | pass |  |
| v2off owner@1360: no value is shown as a bare dash | pass |  |
| v2off owner@1360: no sideways scroll on the review page | pass |  |
| v2off sales.a@1360: Documents panel says "N of M received" with a bar | pass | Documents / 2 of 4 received |
| v2off sales.a@1360: rows have an icon word (never colour alone) | pass |  |
| v2off sales.a@1360: panel folds complete rows (Show all / Add expected document offered) | pass |  |
| v2off sales.a@1360: no sideways scroll on the shipment page | pass |  |
| v2off sales.a@1360: review header has the four steps | pass |  |
| v2off sales.a@1360: v1 document: nothing is called "Not on document" that the extraction never asked for | pass |  |
| v2off sales.a@1360: no value is shown as a bare dash | pass |  |
| v2off sales.a@1360: no sideways scroll on the review page | pass |  |
| v2off owner@390: Documents panel says "N of M received" with a bar | pass | Documents / 2 of 4 received |
| v2off owner@390: rows have an icon word (never colour alone) | pass |  |
| v2off owner@390: panel folds complete rows (Show all / Add expected document offered) | pass |  |
| v2off owner@390: no sideways scroll on the shipment page | pass |  |
| v2off owner@390: review header has the four steps | pass |  |
| v2off owner@390: v1 document: nothing is called "Not on document" that the extraction never asked for | pass |  |
| v2off owner@390: no value is shown as a bare dash | pass |  |
| v2off owner@390: no sideways scroll on the review page | pass |  |
| v2off sales.a@390: Documents panel says "N of M received" with a bar | pass | Documents / 2 of 4 received |
| v2off sales.a@390: rows have an icon word (never colour alone) | pass |  |
| v2off sales.a@390: panel folds complete rows (Show all / Add expected document offered) | pass |  |
| v2off sales.a@390: no sideways scroll on the shipment page | pass |  |
| v2off sales.a@390: review header has the four steps | pass |  |
| v2off sales.a@390: v1 document: nothing is called "Not on document" that the extraction never asked for | pass |  |
| v2off sales.a@390: no value is shown as a bare dash | pass |  |
| v2off sales.a@390: no sideways scroll on the review page | pass |  |
| v2off: a value that is not on an invoice (SI cut-off) never reaches Review | pass |  |
| v2off: "Wrong on document" marks the value | pass |  |
| v2off: step 2 lists the problem with three answers | pass |  |
| v2off: step 3 is ONE request to the responsible party naming the problem | pass |  |
| v2off: no contact known: asks who, and says it will be saved to the shipment | pass |  |
| v2off: after saving the contact, the message opens with Send / Save / Copy | pass |  |
| v2off: To is pre-filled from the shipment contact | pass |  |
| v2off: summary says the request is not sent yet | pass |  |
| v2off: MARSA sent nothing by itself | pass |  |
| v2on: Owner sets the v2 switch | pass |  |
| v2on: switch reads back on | pass |  |
| v2on owner@1360: Documents panel says "N of M received" with a bar | pass | Documents / 2 of 4 received |
| v2on owner@1360: rows have an icon word (never colour alone) | pass |  |
| v2on owner@1360: panel folds complete rows (Show all / Add expected document offered) | pass |  |
| v2on owner@1360: no sideways scroll on the shipment page | pass |  |
| v2on owner@1360: review header has the four steps | pass |  |
| v2on owner@1360: v2 document shows lines and containers as tables | pass | 2 tables |
| v2on owner@1360: an expected value that was asked for and not found reads "Not on document" | pass |  |
| v2on owner@1360: no value is shown as a bare dash | pass |  |
| v2on owner@1360: no sideways scroll on the review page | pass |  |
| v2on sales.a@1360: Documents panel says "N of M received" with a bar | pass | Documents / 2 of 4 received |
| v2on sales.a@1360: rows have an icon word (never colour alone) | pass |  |
| v2on sales.a@1360: panel folds complete rows (Show all / Add expected document offered) | pass |  |
| v2on sales.a@1360: no sideways scroll on the shipment page | pass |  |
| v2on sales.a@1360: review header has the four steps | pass |  |
| v2on sales.a@1360: v2 document shows lines and containers as tables | pass | 2 tables |
| v2on sales.a@1360: an expected value that was asked for and not found reads "Not on document" | pass |  |
| v2on sales.a@1360: no value is shown as a bare dash | pass |  |
| v2on sales.a@1360: no sideways scroll on the review page | pass |  |
| v2on owner@390: Documents panel says "N of M received" with a bar | pass | Documents / 2 of 4 received |
| v2on owner@390: rows have an icon word (never colour alone) | pass |  |
| v2on owner@390: panel folds complete rows (Show all / Add expected document offered) | pass |  |
| v2on owner@390: no sideways scroll on the shipment page | pass |  |
| v2on owner@390: review header has the four steps | pass |  |
| v2on owner@390: v2 document shows lines and containers as tables | pass | 2 tables |
| v2on owner@390: an expected value that was asked for and not found reads "Not on document" | pass |  |
| v2on owner@390: no value is shown as a bare dash | pass |  |
| v2on owner@390: no sideways scroll on the review page | pass |  |
| v2on sales.a@390: Documents panel says "N of M received" with a bar | pass | Documents / 2 of 4 received |
| v2on sales.a@390: rows have an icon word (never colour alone) | pass |  |
| v2on sales.a@390: panel folds complete rows (Show all / Add expected document offered) | pass |  |
| v2on sales.a@390: no sideways scroll on the shipment page | pass |  |
| v2on sales.a@390: review header has the four steps | pass |  |
| v2on sales.a@390: v2 document shows lines and containers as tables | pass | 2 tables |
| v2on sales.a@390: an expected value that was asked for and not found reads "Not on document" | pass |  |
| v2on sales.a@390: no value is shown as a bare dash | pass |  |
| v2on sales.a@390: no sideways scroll on the review page | pass |  |
| v2on: a value that is not on an invoice (SI cut-off) never reaches Review | pass |  |
| v2on: "Wrong on document" marks the value | pass |  |
| v2on: step 2 lists the problem with three answers | pass |  |
| v2on: step 3 is ONE request to the responsible party naming the problem | pass |  |
| v2on: no contact known: asks who, and says it will be saved to the shipment | pass |  |
| v2on: after saving the contact, the message opens with Send / Save / Copy | pass |  |
| v2on: To is pre-filled from the shipment contact | pass |  |
| v2on: summary says the request is not sent yet | pass |  |
| v2on: MARSA sent nothing by itself | pass |  |
| replacement: Sales A is not shown the question (cannot answer it) | pass |  |
| replacement@1360: a card asks once, with Replace / Keep both / Not related | pass |  |
| replacement@1360: no sideways scroll | pass |  |
| replacement: nothing was replaced before the click | pass |  |
| replacement: one click made v2; the old version is kept and read-only | pass |  |
| replacement: history reads "Replaced by v2 on <date> · upload" | pass |  |
| replacement@390: no sideways scroll; the history is there | pass |  |
| tracking: off by default for the checks (switch it on as Owner) | pass |  |
| tracking@1360: Voyage panel shows both legs as a timeline | pass |  |
| tracking@1360: no sideways scroll | pass |  |
| tracking: the arrival moved 20 hours: history kept | pass |  |
| tracking: history names the change and who made it | pass | Leg 2 arrival: 31 Oct 2026 → 1 Nov 2026 (+20 h) / Leg 2 arrival: not set → 31 Oct 2026 |
| tracking@390: Voyage panel shows both legs as a timeline | pass |  |
| tracking@390: no sideways scroll | pass |  |
| tracking: the moved arrival is in the Alerts tab | pass |  |
| tracking: Today says "Arrives in N days · M documents missing" | pass | Arrives in 3 days · 4 documents missing |
| cleanup: tracking and v2 switched back off | pass |  |
| no console errors or page errors | pass |  |
