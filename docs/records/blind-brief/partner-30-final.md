# Brief: the final blind set of 30 partner replies, with the product's own mode names (round 5.4)

This is the ONLY file you read besides `docs/DECISIONS.md`. It says WHAT to write, never how the product reads a reply. Do not try to guess it.

Where you write: ONLY into `docs/records/blind-drafts/`. That folder holds no earlier set (it is empty before you start); do not look for one. Output file: **`docs/records/blind-drafts/partner-30-final.json`**. When you finish, say the draft file name you wrote.

## What a partner reply is
A freight forwarder (Fastlane Freight, invented) asked a freight partner (a shipping line agent, an airline agent, a trucking company, a consolidator) for a price on one lane. The partner answers by email. You write 30 such answers, English only (decision 52), as real partners write them. Every company, person, address, phone and figure is invented; addresses use `.example` or `.test`; no real company or carrier names.

## The product's own mode names and equipment (use them exactly)
Modes: `AIR`, `FCL`, `LCL`, `FTL`, `LTL` (capitals; not "air", "road", "sea"). At least 4 replies for each mode (so at least 20), the rest spread as you like.
The lane's equipment keys, by mode:
- FCL: `container_type` one of `20GP`, `40GP`, `40HC`, `40RF` (also `20RF`, `20OT`, `40OT`, `20FR`, `40FR` may appear), and `count`.
- LCL: `cbm` and `kg`.
- AIR: `kg` and `chargeable_kg`.
- FTL: `trucks` (a number of trucks).
- LTL: `pallets`, or `kg`, or `cbm` (whichever the forwarder gave).

The request line the product sends the partner names the ask in this wording (your lane fields must be consistent with it, and your replies may refer to it as a partner would): the mode name, then the container type, then "x" and the count, then "N cbm", "N kg", "N kg chargeable", "N truck(s)", "N pallet(s)", for what applies. Examples of the wording: `FCL 40HC x2`; `LCL 12 cbm 3000 kg`; `AIR 450 kg 520 kg chargeable`; `FTL 1 truck(s)`; `LTL 6 pallet(s)`. In the file, the lane is a structured object (below), not this text.

## Layouts and habits to vary
A plain one-line answer; a formal letter; a table pasted as text (pipes, tabs or aligned columns); a list of charges with a total; an all-in price; a base rate with surcharge lines beside it; a quote with two or three options; a forwarded offer; a decline; "will revert" or "rates to follow"; a price that stops short of the destination; door delivery; validity written as a date, "valid 14 days", "end of month", "until further notice"; transit in days or a range; direct or via a hub; several currencies and ways to write them (code, symbol, currency word, none); thousands separators; a signature with phones and an address; an older figure quoted below the new answer.

Required mix (counts are at least):
- at least 6 replies whose price **stops short of the destination** (the partner's own words say the price ends before the place the lane asks for: "up to Port X only", "to the border", "airport to airport only, collection extra", "excluding delivery to ...");
- at least 4 replies that **do not state coverage at all** (no word on where the price begins or ends);
- at least 3 replies that reach the destination in the partner's own words (port to port, door to door, delivered);
- at least 3 declines or "no price yet" replies, and at least 3 replies with two or more priced options.
Choose the lane's destination in the case so that each stop-short reply is clearly short of it (give the lane an `origin` and a `destination`).

## The file
A JSON array of 30 objects, ids `pb-b01` to `pb-b30`, each with exactly these keys:
```
{
  "id": "pb-b01",
  "group": "en/FCL",                     // en/<MODE>: en/AIR, en/FCL, en/LCL, en/FTL, en/LTL, or en/other for a decline, nothing or options not tied to one mode
  "lane": {
    "mode": "FCL",                       // AIR | FCL | LCL | FTL | LTL
    "equipment": { "container_type": "40HC", "count": 2 },
    "origin": "Shanghai", "destination": "Jebel Ali"
  },
  "incoterm": "FOB",                     // or null
  "cargo": { "weightKg": 22000, "volumeCbm": null },     // what the forwarder told the partner
  "reply": { "subject": "RE: ...", "body": "...", "attachments": "optional text of an attachment, or omit" },
  "truth": { ... }                       // what a careful person reads in THIS reply for THIS lane
}
```
`truth` (fix it BEFORE anything runs; today is 2026-12-09):
- `outcome`: `"quote"` (one usable price for this lane), `"options"` (two or more priced choices and the reply does not say which applies, or one figure readable two ways), `"declined"`, or `"nothing"` (no price yet).
- For a quote: `currency` (ISO code; a bare "$" is "USD"; a word that names several currencies, such as a bare "dollars" or "riyals", makes the outcome `"options"` with the currency left for a person), `unit` (`per_container`, `per_cbm`, `per_kg`, `per_truck`, `per_pallet` or `lump_sum`), `unit_amount` (a number), `total` (the unit amount times the lane's own count, volume, weight, trucks or pallets, or the lump sum; `null` when the lane does not give what the unit needs), `routing` (`"direct"`, `"via_hub"`, or null when not said), `via_port` (the hub as written, or null), `transit_days` (a whole number, or null), `valid_until` (`"YYYY-MM-DD"`, or null when no date can be worked out), `warnings` (true when the partner warns of something: a surcharge that may change, limited space, an expiring date).
- `coverage`: exactly one of `"reaches the destination"`, `"stops short at <place>"` (the place the partner names as the limit), or `"not stated"`.
- For options: `options` (how many priced choices) and `note` (one sentence why).
- `why`: one sentence: what makes this reply easy or hard.
Write only the keys that apply to the outcome; `coverage` and `warnings` are written for every reply that has a price or an option.

Be exact with every money figure and every total: a wrong number in `truth` makes the test unfair. Do not hide a figure the truth needs; do not write a truth the mail does not support.

Finish by listing the file you wrote and the count per outcome, per mode, and per coverage value.
