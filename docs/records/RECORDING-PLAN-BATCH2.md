# RECORDING PLAN, batch 2: what the round 2.4 recording must cover

Started in round 2.0 of batch 2 (7 Dec 2026). Round 2.0 changed NO model prompt text and NO schema sent to a model: the recordings stay valid and `pnpm evals` is unchanged. What it did change are the **screen guides** that Aqeel's answer prompt retrieves from (`docs/guides`, read by `packages/aqeel/src/guides.ts`), so any recorded `aqeel-answer` case that retrieves one of them has a different prompt text and must be recorded again.

## Guide changed (round 2.0)

| guide | what changed | cases that retrieve it and must be recorded again |
|---|---|---|
| `docs/guides/rate-sheets.md` | FTL: "no truck count: one truck, and the price says so" is now "the line is NOT priced; Use my rate sheets lists it as not priced with: the RFQ has no truck count: ask the customer or enter it" | every `aqeel-answer` case whose retrieval returns the rate-sheets FTL section (search the answer cases for "truck", "rate sheet", "FTL"); add a case: "why was my truck rate not priced?" |
| `docs/guides/partner-prices.md` | "Enter a quote by hand": the currency starts on the company's quotation currency (empty if none); "The price is" starts with nothing chosen; "The price covers" starts with nothing ticked and the form will not save until the unit is chosen and at least one box is ticked | every `aqeel-answer` case retrieving item 10 of this guide (search the answer cases for "by hand", "enter a quote", "price covers"); add a case: "I pressed Save the quote and it says to choose what the price is per" |

How to find the cases: run the retrieval for every fixture question against the new guide text (the dry pass of `tools/scripts/record-answer-cases.ts`), and record again every case whose retrieved sections differ from the recorded prompt.

## Guide changed (round 2.1)

Round 2.1 changed NO model prompt text and NO schema sent to a model: `pnpm evals` is unchanged (no baseline change). It changed these **screen guides** (retrieved by Aqeel's answer prompt) and the Aqeel ui-names table (`packages/aqeel/src/ui-names.ts`: removed `credit_cost_percent_per_30_days`, `default_for_a_new_customer`, `quotation_valid_for_days`; added `lowest_price`, `choose_payment_terms`, `country_code_two_letters`, `add_country`):

| guide | what changed | cases that retrieve it and must be recorded again |
|---|---|---|
| `docs/guides/payment-terms.md` | nothing is pre-selected (the coordinator picks, "No payment terms" is explicit; the customer's standing terms are shown as a fact); "Default for a new customer" and the credit cost are gone; "The markup does not move for credit" | `aqeel-answer` guide cases whose retrieval returns the payment-terms sections |
| `docs/guides/compare-and-quotation.md` | the tick is the mark "Lowest price"; payment terms start unchosen; no credit-cost sentence | guide case `g-en-2` and `g-en-3` retrieve this guide today (dry retrieval run over `GUIDE_CASES`); record again if their retrieved sections differ |
| `docs/guides/check-and-price.md` | "the Lowest price one is only marked"; the form now has "Valid until" (starts at the partner's validity, empty when none; later is a note; past is refused) and nothing is pre-selected for payment terms | every case that retrieves the Review the price section |
| `docs/guides/policy.md` | "Quotation valid for (days)", "Default for a new customer" and the credit-cost switch are gone; "Blocked countries" is now editable by the Owner (Country code (two letters), Add country, Remove) | `g-en-2` retrieves this guide today; record again if the retrieved section differs |
| `docs/guides/sign-in.md` | no account lock: only a place that guesses waits; the guarded state for new places; known browsers; the way back for an Admin or Owner | every case that retrieves the sign-in "I am locked out" section |

How to find the cases: run the retrieval for every fixture question against the new guide text (`GUIDE_CASES` of `fixtures/aqeel`, `searchGuides` of `packages/aqeel/src/guides.ts`), and record again every case whose retrieved sections differ from the recorded prompt. In round 2.1 only `g-en-2` and `g-en-3` retrieved a changed guide (the Arabic questions retrieve nothing: the search is by English words).

Also for round 2.4, optional: the Aqeel tool catalogue text of `explain_why` and the tool result keys `suggested` and `why_not_suggested` still use the old word (they are model-visible text, so changing them is a prompt version and a re-recording): see REVIEW-LATER, "LOWEST PRICE".
- The Arabic of the new web sentences (Lowest price, the validity notice, the blocked-country editor) is AI-written and joins the native-review list (`LATER-ARABIC.md`).

## Not a guide change, but state it so nobody looks for it

- Currency aliases (RMB, euro, ...), the truck count, the coverage carry and the volumetric divisor are code: they need no recording. The model's partner-quote prompt is untouched; a model that answers `RMB` is now read as CNY by `cleanQuote`, while a model that answers `CNY` is grounded against the mail through the same table (the mail text `RMB` is normalised to `CNY` before grounding).
- The Arabic of the new web sentences ("the RFQ has no truck count: ask the customer or enter it", "Choose what the price is per: ...") is AI-written and joins the native-review list (`LATER-ARABIC.md`).
