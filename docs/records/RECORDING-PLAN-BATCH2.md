# RECORDING PLAN, batch 2: what the round 2.4 recording must cover

Started in round 2.0 of batch 2 (7 Dec 2026). Round 2.0 changed NO model prompt text and NO schema sent to a model: the recordings stay valid and `pnpm evals` is unchanged. What it did change are the **screen guides** that Aqeel's answer prompt retrieves from (`docs/guides`, read by `packages/aqeel/src/guides.ts`), so any recorded `aqeel-answer` case that retrieves one of them has a different prompt text and must be recorded again.

## Guide changed (round 2.0)

| guide | what changed | cases that retrieve it and must be recorded again |
|---|---|---|
| `docs/guides/rate-sheets.md` | FTL: "no truck count: one truck, and the price says so" is now "the line is NOT priced; Use my rate sheets lists it as not priced with: the RFQ has no truck count: ask the customer or enter it" | every `aqeel-answer` case whose retrieval returns the rate-sheets FTL section (search the answer cases for "truck", "rate sheet", "FTL"); add a case: "why was my truck rate not priced?" |
| `docs/guides/partner-prices.md` | "Enter a quote by hand": the currency starts on the company's quotation currency (empty if none); "The price is" starts with nothing chosen; "The price covers" starts with nothing ticked and the form will not save until the unit is chosen and at least one box is ticked | every `aqeel-answer` case retrieving item 10 of this guide (search the answer cases for "by hand", "enter a quote", "price covers"); add a case: "I pressed Save the quote and it says to choose what the price is per" |

How to find the cases: run the retrieval for every fixture question against the new guide text (the dry pass of `tools/scripts/record-answer-cases.ts`), and record again every case whose retrieved sections differ from the recorded prompt.

## Not a guide change, but state it so nobody looks for it

- Currency aliases (RMB, euro, ...), the truck count, the coverage carry and the volumetric divisor are code: they need no recording. The model's partner-quote prompt is untouched; a model that answers `RMB` is now read as CNY by `cleanQuote`, while a model that answers `CNY` is grounded against the mail through the same table (the mail text `RMB` is normalised to `CNY` before grounding).
- The Arabic of the new web sentences ("the RFQ has no truck count: ask the customer or enter it", "Choose what the price is per: ...") is AI-written and joins the native-review list (`LATER-ARABIC.md`).
