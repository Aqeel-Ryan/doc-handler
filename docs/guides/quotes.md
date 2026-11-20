---
type: guide
status: current
summary: "Phase 7: quotes built only from the company's own imported rate sheets (FCL/LCL, surcharges, Incoterm-aware), margin rules hidden without margin.view, a bilingual branded PDF, expiry alerts, won/lost/expired archive with win rate, and the booking made on acceptance. No live carrier rates."
known-issues:
  - "There are no live multi-carrier rates and none are claimed: a quote can only come from a sheet someone imported, or from a partner's emailed reply."
  - "Only the ports in the loaded UN/LOCODE reference table (packages/kernel/src/reference-data/unlocode.csv, 38 ports today) are known; any other port is a question for a person until the full table is loaded (END-CHECKLIST F10)."
  - "A rate sheet in one currency with freight surcharges in another needs an exchange rate between them (ref_fx_rate); without one that option is not built and says why."
  - "The PDF needs headless Chromium on the server (playwright-core; `pnpm exec playwright install chromium`, or PDF_CHROMIUM_PATH). Without it the PDF route answers 503 and says so."
  - "A PDF's text layer reads Arabic as shaped presentation forms; tests check the Latin tokens and that shaped Arabic is present, and the right-to-left order was checked by eye."
  - "Terms on the PDF are the company's own (Quotation branding); MARSA writes none."
tags: [marsa/quotes]
---
# Quotes (Phase 7)

## Where a rate comes from

Only from **your own rate sheets**: `/rates` imports an Excel workbook or CSV per freight partner. The wizard has three steps on the same file: read it (pick the sheet in a workbook, MARSA suggests which column is which), a **validation report for every row** before anything is saved (bad rows are named and skipped, expired rates are kept but not used, a rate with no end date says so), then import. A newer sheet from the same partner and name supersedes the older one (kept for history). Surcharges (a second sheet) attach to an imported sheet once. Synthetic samples: `fixtures/rates/`.

A quote built from sheets is a **partner quote** on the job (so comparison, choice, the customer quotation and Accounts work as for an emailed quote), carrying the sheet, version and line of every number. There is no live carrier feed and none is claimed.

## Ports (UN/LOCODE)

Every port in a rate sheet, a job and a margin rule is normalised to its **UN/LOCODE** (`ref_unlocode`). Order: the company's own **alias** (a person confirmed it earlier; e.g. "Doha port" -> QAHMD), a code written as such, then an exact reference name (case, punctuation, "port of" and a trailing country code are ignored). Anything else is **uncertain**: MARSA shows suggestions and a person picks one, in the import wizard (the import waits) or on the job (the quote waits); the choice is saved as an alias. Lanes match by code only. Never guessed. `packages/module-workflow/src/rates/ports.ts`.

## The cost build

- **FCL:** the rate for the job's container type (or an any-type rate) times the container count. **LCL:** per weight/measure (the greater of cbm and tonnes, at least 1), never below the sheet's minimum, and said when the minimum applies.
- **Surcharges:** per container, per cbm, per B/L, per shipment, flat, or a percentage of the freight, limited to the lane, mode and container type they name and to their dates. Freight-section surcharges join the all-in freight; origin and destination ones become charge lines.
- **Incoterm-aware:** what the Incoterm makes ours to pay (EXW: origin + freight + destination; FOB/FCA: freight + destination; CFR/CIF: destination) decides what the quote must carry. A needed part the sheet does not have makes the quote **incomplete, never cheaper**, and says so.
- A rate that is missing is reported ("No rate for Mumbai to Hamad Port (FCL)", "No 40GP rate on this lane", "every matching rate has expired", "the job has no container type"), never filled in. A missing exchange rate blocks that option.

## Margin

Rules by customer, lane (country or port), line (the partner) and mode: `/margin-rules`. The **most specific** matching rule is *suggested* on the quote ("Use 15%"); **Sales still confirms the margin** for the shipment, as before. Rules, suggestions, cost and margin are served only to people with `margin.view` (routes answer 404 to others; the quote view and the archive drop cost and margin for them); rules are set with `margin.manage`.

## The PDF

`GET /jobs/:id/quote.pdf`: rendered from HTML by headless Chromium, so Arabic and Latin mix correctly on one line ("حاوية 40HC إلى QAHMD", a reference or a Latin company name inside Arabic); English on the left, Arabic on the right, then an Arabic summary table that runs right to left; branded with the company's colour, Arabic name, contact line, logo and terms (`/settings/branding`). It shows the **sell price** split over what the Incoterm makes ours (the margin is spread in proportion, so lines add up to the total): never the cost, the margin, the partner or the sheet. Every PDF is audited.

## Follow-up, expiry, archive, booking

- **Follow-up drafts:** a sent quotation with no answer gets a reminder *draft* (existing chase); sending it is a person's click through the ApprovalGate.
- **Contract-rate expiry:** a sheet whose end date is within the company's window (14 days; a setting) alerts the sales people and the Owners and Managers, once when it is near and once when it has ended.
- **Expired:** a sent quotation past its validity becomes *expired*, with a note on the job.
- **Archive and win rate:** `/quotes/archive`: won, lost (with the reason Sales typed), expired; win rate = won ÷ (won + lost + expired); open ones are not counted.
- **Acceptance makes the booking:** when a customer accepts, a booking is made from the job and the quotation (once), as a draft for a person to review; nothing is pushed until a person approves the push.

Tests: `apps/api/test/rates.db.test.ts` (18, synthetic sheets), browser journeys in `e2e/specs/inbox.spec.ts` (English and Arabic).
