# Brief: 15 partner rate sheets as PDF pages with tables (round 5.1)

This is the ONLY file the blind-set writer reads besides `docs/DECISIONS.md`. It says WHAT to write. It does not say how the product reads these sheets, and you should not try to guess: write the sheets as real freight partners make them.

## What you write

Fifteen **rate sheets** that freight partners (shipping lines, NVOCCs, consolidators, air agents, trucking companies) send to a forwarder as PDF files. The forwarder is called **Marsa Logistics W.L.L.** (mail domain `marsa-logistics.test`). Each sheet is one or two pages of HTML that our generator prints to PDF in Chrome, on A4 paper, portrait or landscape, as an ordinary office would "Save as PDF" from a spreadsheet or a word processor.

The sheets are **table-heavy**: the prices are in tables, and most of the sheet is tables. Make them varied, as fifteen different senders would. Across the fifteen, cover every one of these at least twice (one sheet may cover several):

1. **Multi-lane tables**: one row per lane (origin, destination, sometimes via), ten to thirty rows on some sheets.
2. **Merged cells**: an origin or a region written once in a cell that spans several rows (`rowspan`); a header that spans several columns (`colspan`), for example "Ocean freight" over 20' / 40' / 40'HC.
3. **Per-container columns by equipment**: 20GP, 40GP, 40HC, and on some sheets 40RF, 45HC, 20OT, 40FR.
4. **Surcharge rows**: BAF, CAF, THC (origin or destination), PSS, EBS, ISPS, LSS, documentation fee, seal fee: as rows under each lane, as a separate surcharge table, or as a "total all-in" column next to the base rate.
5. **Validity columns**: "Valid from" / "Valid to" per row, or an "Effective" column, with dates written in different ways (31/12/2026, 31-Dec-26, 2026-12-31, Dec 31, 2026).
6. **Multi-currency**: at least four sheets mix currencies (USD with EUR, AED, QAR, SAR or CNY), either a currency column per row, or the currency in the column header, or a local-charges table in another currency than the freight.
7. **A table that runs over two pages**: at least two sheets; one repeats the header row on page 2, one does not.
8. **A rotated header**: column headers written vertically or at an angle (CSS `transform: rotate(-90deg)` or `writing-mode: vertical-rl`), as narrow-column spreadsheets print.
9. **Footnotes**: markers next to figures (`1,250*`, `980¹`, `(a)`) explained under the table ("* subject to peak season surcharge", "¹ via Jebel Ali").

Also mix in, as real sheets have them: an LCL table (per cbm, W/M, minimum charge); an air table with weight breaks (Min, -45 kg, +45, +100, +300, +500, +1000 kg); a trucking table (per truck, by city and truck type); empty cells, "N/A", "on request" and "incl." in some cells; a free-time row (days); transit time and frequency columns; one sheet whose numbers use a comma as the decimal sign and a dot for thousands (1.250,00 EUR), as some European offices print; one sheet with a small font and many columns, landscape; one plain and clean sheet.

Every sheet has a header block (the partner's name, an invented address, phone and email in small print, the sheet's title, a reference and a date) and may have a short paragraph of terms. Write in **English only**.

Every company, person, address, phone, email and figure is invented. Emails use `.example` or `.test` domains. No real company names (no real carriers either: invent them). Phone numbers contain `0000` somewhere. Ports and cities may be real (Shanghai, Ningbo, Qingdao, Shenzhen, Busan, Singapore, Nhava Sheva, Mundra, Jebel Ali, Hamad Port, Dammam, Jeddah, Sohar, Rotterdam, Hamburg, Antwerp, Genoa, Doha, Dubai, Riyadh, and so on). Today is 2026-12-01; validity dates fall between 2026-12-01 and 2027-03-31.

Keep the figures ordinary and believable (ocean 20' between 300 and 4,000 USD; surcharges 10 to 400; air rates 1.50 to 9.00 per kg; trucking 200 to 2,500 per truck).

## The file

Output: `docs/records/blind-drafts/rate-sheets-15.json`, a JSON array of 15 objects, ids `rs01` to `rs15`. Each object has exactly these keys:

```
{
  "id": "rs01",
  "title": "Gulfmarine Lines - FCL rates ex Far East, December 2026",
  "orientation": "portrait",              // portrait (794 x 1123 CSS px a page) or landscape (1123 x 794)
  "pages": [                               // one entry per printed page, in order; each the BODY of that page with its own <style>
    "<style>...</style><div ...>...</div>",
    "<style>...</style><div ...>...</div>"
  ],
  "covers": ["multi-lane", "merged-cells", "equipment-columns", "surcharge-rows", "validity-columns", "multi-currency", "two-page-table", "rotated-header", "footnotes"],   // which of the nine above this sheet has
  "figures": [ ... ],                      // EVERY figure in the sheet's tables and notes (below)
  "notes": "one or two sentences: what the sheet is and what makes it easy or hard"
}
```

Each page's HTML: no `<html>`, `<head>` or `<body>` tags, no scripts, no images, no links, no external fonts (use Arial, Helvetica, 'Times New Roman', 'Courier New', Georgia or sans-serif). Real `<table>` elements, as a spreadsheet would print. The content of a page must fit on that page (A4 at the orientation given, with your own margins inside); a table that continues on the next page is split by you into two tables, one on each page.

### `figures`: the truth, fixed BEFORE anything is run

One entry per figure **as printed**, every time it is printed. A figure is a number in a table cell, or a number in a note or footnote under a table: a rate, a surcharge, a minimum, a total, transit days, free days, a frequency, a weight break, a validity date. NOT a figure here: phone numbers, addresses, postcodes, the sheet's reference number, page numbers, and the date the sheet was written.

```
{
  "value": "1,250",                        // exactly as printed in that place (same digits, separators, signs; without a footnote marker or a currency sign printed in the same cell)
  "page": 1,                               // the page it is printed on
  "table": "Ocean freight",                // the table's caption or heading as printed; "" for a figure outside any table
  "row": ["Shanghai", "Jebel Ali"],        // the cells that name the row, left to right, as printed (a value written once in a merged cell above counts for every row it spans); [] outside a table
  "column": ["Ocean freight", "40HC"],     // the header cells over the figure, top to bottom, as printed (a spanning group header first); [] outside a table
  "kind": "money",                         // money | days | date | weight | count | other
  "currency": "USD",                       // money: the currency that applies to this figure (from the cell, the row, the column or the sheet); otherwise null
  "marker": "*",                           // a footnote marker printed next to it, or null
  "where": "cell"                          // cell | note (a figure written in a sentence under or beside a table)
}
```

For a figure in a note, `row` and `column` are `[]` and `table` is the heading of the table the note belongs to (or ""); add `"context"`: the few words printed right before it in the same sentence (for example `"Free time at destination:"`).

Rules for the truth:
- Every cell holding a number is listed: base rates, surcharges, totals, minimums, days, dates. A cell with "N/A", "on request", "incl." or nothing is NOT listed.
- A cell holding two numbers ("165 / 245", "12-14") is listed once per number, with the same row and column.
- Row labels: the cells a person would read to name the row (origin, destination, via, a charge name, a city and a truck type), not the figures in it.
- Column labels: the header text over the figure exactly as printed, including a rotated header's text.
- On page 2 of a two-page table that does not repeat the header, `column` is the header printed on page 1.
- Fix every money figure carefully: a wrong value in the truth makes the test unfair.

Mix easy and hard sheets: some short and clean, some long and crowded. Do not write two sheets with the same layout.

Finish by listing the file you wrote, the number of figures per sheet, the total, and which of the nine features each sheet covers.
