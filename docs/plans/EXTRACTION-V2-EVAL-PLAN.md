---
type: plan
status: current
summary: "How to compare extraction v1 and v2 on real documents under a spend cap, and when to switch v2 on. Not run yet."
known-issues:
  - "MARSA_RECORD, MARSA_PRICE_IN and MARSA_PRICE_OUT are not in .env.example"
aliases: ["Extraction v2 eval plan"]
tags: [marsa/extraction, marsa/eval]
---
# Extraction v2: how to evaluate it on real documents, and when to switch it on

Extraction v2 (document catalogue, line items, journey legs, containers with figures) ships **switched off**. This is how you decide whether to switch it on. Nothing here has been run: this build made no live calls. The script builds its own `ClaudeLlmProvider`, so it does not depend on the cassette wrapper that cannot run v2 ([[docs/reference/PRE-DEPLOY-CHECKLIST]] item 30).

## What you need

- A folder of documents you choose. Real documents are fine **only on a deployment where sending them to the model service is allowed** (docs/reference/DECISIONS.md D-08; until an in-region option is chosen, use test documents). Mix digital PDFs with **scans and phone photos**; the rule below is decided on those.
- Optionally a `truth.json` with what each document really says, so the report can say who is right:

  ```json
  { "INV-1.pdf": { "docType": "commercial_invoice", "fields": { "refs.invoice_no": "INV-1", "commercial.lines[0].hs_code": "8708.30" } } }
  ```

  Without it the report only lists where v1 and v2 differ, and gives no verdict.
- The model key and OCR service set up as for live use (`.env`; `OCR_MODE=live` for scans).

## Run it

```
MARSA_RECORD=1 pnpm eval:extraction --dir <folder> --truth <truth.json> --cap 10 --out report.md
```

- Without `MARSA_RECORD=1` it refuses and calls nothing.
- `--cap` is the spend cap in USD (default 10). It stops before the next document once the cap is reached and says so in the report. Cost is estimated from the tokens used and two prices per million tokens, `MARSA_PRICE_IN` (default 5) and `MARSA_PRICE_OUT` (default 25). **Those defaults are assumptions: set them from the current price list.**
- It runs the current extraction and v2 on each document, writes nothing to the database, and stores no answers (no cassettes).

## What the report shows

A table per document type and kind (digital, scan or photo): fields compared, how many each got right, **regressions** (v1 right, v2 wrong) and gains. Then **every regression**, one row each (file, field, truth, v1, v2).

## The rule for switching v2 on

**v2 must be no worse than the current extraction on scans and photos**: on those, the number of fields v2 gets right is at least the number v1 gets right. Then read every listed regression, even when the rule is met. If it is not met, leave v2 off.

## Switching it on, and back off

Settings (Owner): the extraction v2 switch, per company. It only changes how documents are read from now on. Documents already read stay as they are; to read a shipment's documents again with v2, an Owner presses **Read documents again** on that shipment, after a note saying how many model calls it makes. Values a person confirmed or corrected are kept. Switching v2 off returns to the current extraction for new documents; v2 results already stored stay, and the new checks stop running.
