---
screen: Rate sheets
path: /rate-sheets (and the "Use my rate sheets" button on the step Ask the partners of the RFQ pane in /inbox)
who: Coordinators (permission rates.manage) read, upload, activate and throw away drafts. Nobody else opens it.
updated: 2026-12-08
---

# Rate sheets

Verified against the code on 2026-12-08.

## What this screen is for

Your own price lists: FCL (by container size), LCL (per cbm), air freight with weight breaks, full truck loads (per truck), part loads (per kg, per pallet or per cbm), their surcharges and the GCC border-crossing charges. A sheet becomes a price on an RFQ for the lane it matches, when someone presses "Use my rate sheets". Every number in that price traces to a line of the sheet. Spot has no live carrier rates and claims none: the sheets are only what you uploaded.

## What you can do here

1. **Read the list.** Each sheet shows its name, mode, version, state (Draft, Active, or Replaced by a newer version), the dates it is valid, and how many lines and charges it holds. **View the lines** opens the lines with each place as Spot resolved it, name and code, the rate and its basis, the minimum, the weight break (air), the transit time, and the sheet's charges.
2. **Get the template.** Choose the mode, then **Download the template**: a CSV with the column names and a few example rows for that mode. The column names are forgiving (for example Origin, From or POL; Rate, Price or Amount) and the main ones can also be written in Arabic.
3. **Check a file.** Give the sheet a name, its mode and currency, the dates it is valid (the last day may stay empty), and choose the CSV or Excel (.xlsx) file, or paste CSV text. Press **Check the file**. Nothing is written. Spot says how many rows it read and how many rate lines and charges can be imported, and lists every line with a problem, with the line number of your file.
4. **Fix the problems, or leave the bad lines out.** Each problem says what to do. A place Spot cannot tell (unknown, or more than one place, or no airport on an air sheet) is a problem on its line with the places it might be: it is never guessed. Add your company's own name for the place in Settings (place names) and check again. When some lines are fine, **Import the N good lines and leave the others out** imports only those; the file's line numbers are kept so you can trace everything.
5. **Import as a draft.** Nothing is used until you activate the sheet. A new upload with the same name is the next version.
6. **Activate.** **Activate** makes the draft the active sheet of its name. The version that was active becomes "Replaced by a newer version" and is kept as history. An active sheet is never edited: to change a rate, upload the file again as a new version. **Throw away** deletes a draft that was never activated.

## The file

One row is one line. The column **type** says what the row is: `rate` (the default), `surcharge`, `border` (a GCC border-crossing charge) or `fee`.

- **FCL**: a size (20GP, 40GP, 40HC; empty = every size), rate per container.
- **LCL**: rate per cbm. The quantity is the greater of the cbm and the tonnes, never under 1 (it needs both the volume and the weight of the RFQ).
- **AIR**: one row per weight break: **break_from_kg** (empty = 0), optionally **break_to_kg**, the rate per kg and, on any row of the lane, a **minimum**. The chargeable weight is the greater of the actual weight and the volume divided by your volumetric divisor (6000 cm³ per kg unless you changed it in Settings, so 1 cbm counts as 166.667 kg); the break that applies is the highest one at or below it.
- **FTL**: rate per truck for a truck type (empty = any), times the number of trucks the RFQ states. When the RFQ has no truck count the line is NOT priced (Spot never assumes one truck): "Use my rate sheets" lists it as not priced with "the RFQ has no truck count: ask the customer or enter it". Enter the count on the RFQ and use the rate sheets again.
- **LTL**: rate per kg, per pallet or per cbm (the row must say which), with a **minimum**.
- **Charges** (surcharge, fee, border): a label, an amount, a basis (per container, cbm, kg, truck, pallet, shipment or a % of the freight), the **section** it belongs to (origin, freight or destination; freight by default) and **applies_to** (empty or "all", or the file line number of a rate line). A freight-section charge is added to the freight; an origin or destination charge is a charge of its own, so the comparison sees that part of the lane priced. A border row applies only to road sheets and only when the lane goes from one country to another; **from_country** and **to_country** (GCC states: SA, AE, QA, KW, BH, OM) limit it to that crossing.
- Optional on a rate row: **transit_days**, **carrier**, **routing** (direct, or via with **via**), **scope** (the sheet's own words, for example "port to port"), **label**, **note**, and **section** (a rate line may price the origin or destination part of the lane).

**Excel files.** An .xlsx workbook is read as well as a CSV (up to 10 MB, 20 sheets, 5,000 rows and 60 columns per sheet). If the workbook has more than one sheet with something in it, Spot asks which one to read; hidden sheets are not offered. Rows above the column names (a title, a date) are skipped: the column names are the first row, within the first 20, that has at least 3 names Spot knows (English or Arabic). A merged cell is filled into every cell it covers (Spot says so). Numbers are read as typed, dates as YYYY-MM-DD, and a formula is read as the value Excel last showed. A problem is reported on the row number you see in Excel. The old .xls format is not read: save it as .xlsx or CSV.

A sheet has one currency; put each currency in its own sheet.

## Use my rate sheets

In the Partner prices section of an RFQ, **Use my rate sheets** prices the RFQ's lane from your active sheets. A line matches when its origin and destination are the RFQ's confirmed places, the mode is the same, the container size or truck type is the RFQ's (a line that names one never matches an RFQ that names none), and the sheet is valid today and on the ready date. Each matching line becomes a price in the table, shown as **From your rate sheet** with the sheet's name, version and line number, never a partner's name. Under **How the price was worked out** each step names the line it came from (for example "Line 2: Ocean freight: 2 x USD 2,400.00 = USD 4,800.00"). The origin and destination charges of the sheet count in the comparison like a partner's. Pressing the button again changes nothing that is the same; a newer sheet version, or a different cargo, sets the older price aside. If a line cannot be priced (the RFQ does not say how many containers, or has no weight), it says which line and why, and no price is made for it.

## What Spot never does here

- It never uses a sheet by itself: a sheet becomes a price only when someone presses the button.
- It never guesses a place, a size, a quantity or a weight. What it cannot read or price is said, with the line.
- The quotation and its PDF say nothing about sheets: the customer never sees a sheet name.
- It sends nothing.
- It never changes an active sheet.

## Things people ask

**Why is my file not imported?** It has lines with a problem. Fix them, or import the good lines and leave the others out.

**Why did "Use my rate sheets" make nothing?** The message says why: no active sheet for this mode; no line for this lane, size or truck type; the sheet does not cover today or the ready date; a place of the RFQ is not confirmed; or a quantity is missing.

**I changed a rate. What do I do?** Upload the file again with the same name. It becomes the next version; activate it. Press the button again on the RFQs that should use it.

**Who can change sheets?** Coordinators.

## Related screens

Partner prices and Compare (in the RFQ pane), Settings (place names), Exchange rates.

<!-- verified against: packages/rates/src/*.ts, packages/rates/src/service/*.ts, packages/db/migrations/0016_rate_sheets.sql, apps/api/src/modules/rates/rates.controller.ts, apps/web/components/features/rates/*.tsx, apps/web/lib/rates.ts -->
