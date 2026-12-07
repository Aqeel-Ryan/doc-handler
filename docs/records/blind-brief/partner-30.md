# Brief: a blind set of 30 partner replies (round 3.4)

This is the ONLY file the blind-set writer reads besides `docs/DECISIONS.md`. It says WHAT to write, never how the product reads a reply.

## What a partner reply is
A freight forwarder (MARSA's customer company) asked a freight partner (a shipping line agent, an airline agent, a trucking company, a consolidator) for a price on one lane. The partner answers by email. You write 30 such answers, in English only (decision 52), as real partners write them: varied layouts and habits.

Mix (roughly): 8 sea FCL, 6 sea LCL, 6 air, 6 road (FTL or pallets), 4 that are not a usable single price (a refusal, "rates to follow", a reply with two or three priced options for a person to choose, a reply with no figure at all).
Layouts to vary across the set: a short one-line answer; a formal letter; a table pasted as text (pipes, tabs or aligned columns); a list of charges with a total; an all-in price; a price per unit with local charges listed separately; validity written in different ways (a date, "valid till end of month", "valid 14 days", "until further notice"); transit written in different ways; routing direct or via a hub port; coverage words (port to port, door to door, CY/CY, up to a named port only); surcharges written beside the rate; a thread where an older figure is quoted below the new answer; a signature with phone numbers and an address; figures with thousands separators, with and without a currency code, with a currency symbol or a currency word.

Every company, person, address, phone and figure is invented. Addresses use `.example` or `.test`. No real company names (no real carrier names either: invent them).

## The file
Output: `docs/records/blind-drafts/partner-30.json`, a JSON array of 30 objects, ids `pb01` to `pb30`. Each object has exactly these keys:

```
{
  "id": "pb01",
  "group": "en/FCL",                      // en/FCL, en/LCL, en/air, en/road, en/other
  "lane": { "mode": "FCL", "equipment": { "container_type": "40HC", "count": 2 } },
        // mode: FCL | LCL | air | road. equipment: FCL {container_type: "20GP"|"40GP"|"40HC", count}; LCL {cbm, kg}; air {kg, chargeable_kg}; road {trucks} or {pallets}
  "incoterm": "FOB",                      // or null
  "cargo": { "weightKg": 18000, "volumeCbm": null },   // what the forwarder told the partner
  "reply": { "subject": "RE: ...", "body": "...", "attachments": "optional text of an attachment, or omit" },
  "truth": { ... }                        // what a careful person reads in THIS reply for THIS lane (below)
}
```

`truth` (fix it BEFORE anything is run; write only the keys that apply):
- `outcome`: `"quote"` (one usable price for this lane), `"options"` (two or more priced choices and the reply does not say which one applies, or one figure that can be read two ways), `"declined"` (the partner refuses or cannot quote), `"nothing"` (no price yet).
- For a quote: `currency` (ISO code, e.g. "USD"; if the reply writes only a bare "$" use "USD"; if it writes only a word that names several currencies, e.g. a bare "dollars" or "riyals", the outcome is `"options"` with the currency left for a person), `unit` (`per_container`, `per_cbm`, `per_kg`, `per_truck`, `per_pallet` or `lump_sum`), `unit_amount` (the number, as a number), `total` (the unit amount times the lane's own count/volume/weight, or the lump sum; `null` when the lane does not give what the unit needs), `routing` (`"direct"`, `"via_hub"` or null when not said), `via_port` (the hub's name as written, or null), `coverage` (`{ "from": "port"|"airport"|"door"|null, "to": "port"|"airport"|"door"|null, "covers_to": "<place named as the limit, or null>" }` or null when not said), `transit_days` (a whole number, or null), `valid_until` (`"YYYY-MM-DD"`, or null when not given as a date that can be worked out; today is 2026-12-01), `warnings` (true when the partner warns about something: a surcharge that may change, space, an expired date), `stopShort` (true when the partner's own words say the price stops before the destination asked).
- For options: `options` (how many priced choices a person would see) and `note` (one sentence why).
- `why`: one sentence: what makes this reply easy or hard to read.

Fix every money figure carefully: a wrong number in `truth` makes the test unfair. Then list the file and the count per outcome and per mode.
