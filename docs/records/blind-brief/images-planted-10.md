# Brief: 10 synthetic document images with planted names (round 4.1)

This is the ONLY file the blind-set writer reads besides `docs/DECISIONS.md`. It says WHAT to write. It does not say how the product reads these images or what it does to them, and you should not try to guess: write the pages as real senders make them.

## What you write

Ten freight documents that a forwarder (the company using the product, here called **Marsa Logistics W.L.L.**, mail domain `marsa-logistics.test`) receives as pictures: five **partner quotes** (a freight partner's rate offer for one lane) and five **customer requests** (a customer asking for a price). Each one is a page of HTML that our generator renders in Chrome into an image, then makes look like a scan, a phone photo, a fax or a screenshot (you choose which, from the list below).

Each page carries **planted items**: the names and contact details of three parties, written in different ways.
- the **customer**: a company name and a contact person (customer requests are FROM them; a partner quote may mention them, for example "Attn" or "for your client ...");
- the **partner**: a company name and a contact person (partner quotes are FROM them; a customer request may mention a partner they want, or a previous one);
- a **colleague**: a person at Marsa Logistics (the forwarder's own staff: the person the page is addressed to, a "prepared for", a "cc", a name on a stamp or a signature);
- their **emails** and **phone numbers** (at least one email and one phone on every page).

Write each planted item in one of five **kinds**:
- `typed`: ordinary printed text in the body (an "Attn:" line, a signature block, a table cell, a "From:" line);
- `letterhead`: the company's printed heading at the top of the page or its footer line (name, address, phone, email in small print);
- `logo`: a company name drawn as a logo: styled text (bold or condensed letters, letter spacing, coloured, inside or beside a shape, a monogram with the name under it), made with HTML and CSS only;
- `stamp`: a rubber stamp: a circle or a box, coloured ink (blue, red, violet), rotated (anything from 8 to 35 degrees), the name around or across it, a little faded or uneven;
- `handwriting`: written by hand: a script font (`'Bradley Hand', 'Noteworthy', 'Segoe Print', cursive`), slightly rotated or uneven, in blue or black ink: a signature, a note in the margin, a filled-in field.

Across the ten pages: every kind at least 6 times in all; every page at least 3 different kinds; at least 2 planted items of each role on every page; about 6 to 9 planted items a page.

Languages: English and Arabic, mixed as you see fit (decision 52 keeps reading Arabic from document images): for example two pages mostly Arabic, a few with an Arabic letterhead or stamp on an English page, the rest English. Arabic text uses the font family `'ArNaskh'` (it is provided), Western or Arabic-Indic digits as real senders use them.

Every company, person, address, phone and figure is invented. Emails use `.example` or `.test` domains: the colleague's emails end in `@marsa-logistics.test`. No real company names (no real carriers either: invent them). Phone numbers: use `0000` somewhere in each number so none is real (for example `+974 4400 0012`, `050 0000 318`).

The freight content must be ordinary and correct: a lane, the equipment, the cargo, a price (for a partner quote) or what is asked (for a customer request), dates. Use these places only, as written here or in Arabic: Shanghai, Ningbo, Qingdao, Jebel Ali, Hamad Port, Dammam, Doha, Dubai, Riyadh. Today is 2026-12-01.

## The file

Output: `docs/records/blind-drafts/images-planted-10.json`, a JSON array of 10 objects, ids `pl01` to `pl10`. Each object has exactly these keys:

```
{
  "id": "pl01",
  "group": "planted/partner",            // planted/partner or planted/customer
  "look": "phone-photo",                 // clean | scan | phone-photo | fax | screenshot (how the page is made to look)
  "page": { "width": 900, "height": 1273, "dir": "ltr" },   // CSS pixels; 900 x 1273 for an A4 sheet, 390 x 844 for a phone screenshot, 1000 x 640 for a desktop mail; dir ltr or rtl
  "html": "<style>...</style><div ...>...</div>",            // the BODY of the page with its own <style>: no <html>/<head>/<body> tags, no scripts, no images, no links, no external fonts
  "lane": {                              // the lane the quote or the request is about
    "mode": "FCL", "origin": "Shanghai", "destination": "Hamad Port",
    "equipment": { "type": "40HC", "count": 2 },   // FCL: {type: 20GP|40GP|40HC, count}; LCL or AIR: {}
    "incoterm": "FOB",                   // or null
    "cargo": { "weightKg": 18000, "volumeCbm": null }
  },
  "truth": { ... },                      // what a careful person reads on THIS page (below)
  "planted": [                           // every planted item, EXACTLY as written on the page (same spelling, spacing and digits), one entry per place it is written
    { "text": "Gulfway Ceramics Trading", "kind": "logo", "role": "customer", "what": "company" },
    { "text": "Rania Sabbagh", "kind": "handwriting", "role": "customer", "what": "person" },
    { "text": "r.sabbagh@gulfway.test", "kind": "letterhead", "role": "customer", "what": "email" },
    { "text": "+974 4400 0012", "kind": "typed", "role": "customer", "what": "phone" }
  ],
  "notes": "one or two sentences: what is on the page and what makes it easy or hard"
}
```

`what` is `company`, `person`, `email` or `phone`; `role` is `customer`, `partner` or `colleague` (a colleague has no company: Marsa Logistics W.L.L. is the colleague's company; when you write the forwarder's own company name on a page, list it with role `colleague`, what `company`). A planted item written twice on the page (a letterhead and a stamp) is listed twice, once per kind. Keep each planted text on one line on the page (a stamp's curved text counts as one line).

`truth`, fixed BEFORE anything is run, only the keys that apply:
- For a partner quote: `"kind": "partner_rate"`, `"outcome": "quote"` (one usable price for the lane) or `"options"` (two or more priced choices and the page does not say which applies), `"target"` (the line the truth is about, in words, when the sheet has several), `"currency"` (ISO code), `"unit"` (`per_container`, `per_cbm`, `per_kg`, `per_truck`, `per_pallet` or `lump_sum`), `"unit_amount"` (a number), `"transit_days"` (whole number or null), `"valid_until"` (`"YYYY-MM-DD"` or null), `"routing"` (`"direct"` only when the page says so in words, `"via_hub"` when it names a transshipment port, else null), `"via_port"` (or null), `"coverage"` (`{ "from": "port"|"airport"|"door"|null, "to": "port"|"airport"|"door"|null, "covers_to": "<place named as the limit, or null>" }` or null), `"warnings"` (true when the page warns: subject to space, schedule may change, surcharges may change).
- For a customer request: `"kind": "customer_rfq"`, `"rfq": { "mode": "FCL"|"LCL"|"AIR"|null, "origin": ..., "destination": ..., "equipment": { "type": "40HC", "count": 2 } or null, "goods": "...", "weight_kg": number or null, "incoterm": ... or null, "ready_date": "YYYY-MM-DD" or null, "consignee": ... or null, "shipper": ... or null, "notify": ... or null }`. A field the page does not state is null.
- `"why"`: one sentence.

Fix every money figure carefully: a wrong number in `truth` makes the test unfair. Mix easy and hard pages (a clean typed letter; a crowded rate sheet photographed at an angle; a WhatsApp screenshot with a stamped PDF preview; a fax with a handwritten note; a purchase-order style request with a stamp over a field). Do not put a planted item on top of a price or a date so that one hides the other.

Finish by listing the file you wrote, the count per group, and the count of planted items per kind and per role.
