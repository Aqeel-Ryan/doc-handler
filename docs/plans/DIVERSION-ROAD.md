---
type: plan
status: current
summary: "Diversion and road delivery: the Step 0 audit (30 Nov 2026) of what MARSA did when cargo is discharged at a port other than the planned one, or at a sea port followed by road delivery across GCC borders, the decisions taken, what round 1 built, and what is open for round 2."
known-issues:
  - "ROUND 2A IS BUILT (1 Dec 2026; migration 0139): job.destination_port is now three fields, see 'Round 2a: three ports'. ROUND 2B IS ON HOLD until we have REAL diversion notices (and the pilot shows diverted cargo): reading a carrier's notice for 'terminated', 'liberty clause', 'diverted to' and a surcharge (a notice is still read as a plain discharge at the new port and becomes an unrecognised discharge with a task), and the proposal that changes the legs after a diversion. Also not built: a declaration per country, haulier matching by country and transit lines on a truck request. A person who accepts a diversion edits the job's sea discharge port by hand."
  - "The audit tables below describe MARSA BEFORE round 1 (30 Nov 2026). What round 1 changed is in 'Round 1: what was built'; the gap table marks each gap built, partly built or open."
  - "The border posts are NOT a confirmed list: UN/LOCODE release 2025-1 has no entry with the border-crossing function (B) for Qatar, Saudi Arabia, the UAE or Oman, and does not hold Ghuwaifat or Batha at all. The road terminals it does hold (function 3) are loaded, and the whole list is marked 'pending declarant confirmation' in END-CHECKLIST. Nothing was invented."
  - "Claims in the audit are tagged [run] (a scratch test called the real functions and routes on the test database) or [read] (read in the code). Reading real or recorded documents was not part of it, so what a B/L, booking or arrival notice would produce is [read]."
aliases: ["Diversion and road", "Diversion road audit"]
tags: [marsa/tracking, marsa/customs, marsa/plan]
---
# Diversion and road on-carriage: Step 0 audit

Question: what does MARSA do when cargo is discharged at a port other than the planned one, followed by road delivery across GCC borders? Background: [[docs/plans/TRANSSHIPMENT]] (legs and hubs), [[docs/guides/customs-countries]] (clearance country, regimes, free time), [[docs/plans/CUSTOMS-GCC]] (the audit of Customs).

## Decisions (30 Nov 2026) and round 1

Round 1 is the six small fixes, the clocks at the sea arrival, the border posts from the data, and three decisions. Only what is listed was built.

| Decision | What it is | Where |
|---|---|---|
| Transit declarations | **Record only.** A transit is a record on a border crossing (milestone `border_crossed`): number, office, guarantee (reference, amount and currency, valid until), the dates the transit was issued and is valid until, and the document (one of the shipment's own documents and/or its reference). A container may cross several borders, each its own record. MARSA files nothing and builds no transit filing pack; a record with a field it does not hold (`filing_pack`...) is refused. | `module-tracking/src/milestones.ts` (`normaliseTransit`), migration 0138, Tracking screen |
| Duty | A per-job field **"duty paid at": first GCC entry or destination**, no default, set by Customs, Manager or Owner. An import declaration (and a release taxed as an import) is not "ready" until it is set; transit, export, free-zone entry and temporary admission do not ask. It is on the worksheet. | `job.duty_paid_at`, `setDutyPaidAt`, `PUT /jobs/:id/duty-paid-at`, Customs step |
| Diversion surcharge | A **charge line on the job, "to recharge to the customer, needs approval"** (kind `diversion`, receivable, status needs_approval). It is never put on an invoice by itself and never dropped: the invoice is not drafted and not sent while it waits (and it cannot reach the "invoiced" stage); Accounts, a Manager or an Owner approves it (it then goes on the invoice) or declines it with a reason (it stays on the job as declined, with who and why). Recording the same carrier invoice twice adds one line. | `charges.ts` (`addDiversionSurcharge`, `decideRecharge`), migration 0138, Accounts screen |

### Round 1: what was built

| Gap | Built |
|---|---|
| G1 final port is the last sea (or air) leg | `finalPortLeg` in `module-tracking/src/transshipment.ts`: a discharge on the last sea leg is the arrival (notice, alert, stage); a discharge on an earlier leg is still a hub; a road leg after the sea leg is on-carriage and is never a hub, so the rolled and long-dwell checker looks only at legs that end at a hub. The same rule in the arrival-notice reader (`apply.ts`) and in the journey-level actuals (`estimates.ts`: the sea arrival no longer sets the truck's arrival). Truck departure from the port is a plain `departed` on the road leg. |
| G2 port data | Fujairah (AEFJR) and the road terminals the data holds (QAABS Abu Samra, SASAL Salwa, AESIL Sila, AEHAT Hatta) are in the seed and in the test fixtures, with their function code kept; a road terminal is not mistaken for a sea port. Naming a leg by hand still follows the leg. The full import (`pnpm unlocode:import`) loads every place the release holds, road terminals included. |
| G3 truck pickup | `ensureOrder` takes the pickup port from the last sea or air leg's discharge port when legs exist; `destination_port` stays the delivery place. |
| G5 ETA | `etaOf` returns the road leg's own ETA when a road or rail leg follows the sea journey, so the clearance timeline, the manifest step and document chasing count from the road. With none, the documents' ETAs as before. |
| G6 border crossings | Several crossings of one container (the place is part of the key for `border_crossed`), each with its optional transit record. |
| G7 wording by leg mode | A road arrival reads "arrived at its place of delivery", a truck's departure "left the port by road"; no "connecting vessel" text for a truck leg. |
| G9 clocks | At **every sea arrival at the port of discharge** (the end of the last sea leg; with or without a road or rail leg after it; first built for the road case, widened on 1 Dec 2026 so a plain arrival at Hamad behaves the same way) the three free-time clocks start at that port on the day of the arrival. Port storage gets its days from a last free day read from the arrival notice when there is one; every other clock waits with its days empty ("days needed") and a task asks for them once. MARSA assumes no number of days; a clock a person set is never replaced; manual clocks still work. **Never** at a transshipment hub, at an air, road or rail arrival, or where the port is not known; a job that is not by sea starts none. **LCL jobs start only the warehouse storage clock** (the `port_storage` clock; days from the notice's last free day or entered, "days needed" when unknown), not container demurrage or detention; FCL and a job with no mode start all three; a person can still set any clock by hand. Before this change a plain sea arrival started nothing (only a person ever set a clock). **Not back-filled**: jobs that had already arrived are listed by `pnpm report:arrived-without-clocks` for staff to add the days by hand. |
| G10 (part) | Charge kind `diversion` and the approval above. |
| G11 release notices | "Released by UAE customs at Fujairah for transit": the place and the country of that place, "for transit" when it is not the job's customs country; a held cargo is worded the same way. The plain "Customs has released your cargo" is said only when the release is in the job's own customs country, or when no place was recorded (nothing is claimed then). A place named whose country is not known is named without a country. English and Arabic. |
| Merge fields (item 6) | `partner_name` on the partner-, haulier- and supplier-facing types and on the chaser; none of those three types has `customer_name`, and on a reminder to a partner `customer_name` is empty (it used to hold the partner's name). A saved template that still uses it is warned about, naming `partner_name`. See [[docs/guides/email-templates]]. |

### Round 2a: three ports (built, 1 Dec 2026, migration 0139)

`job.destination_port` did three jobs. It is now three fields on the job:

| Field | Means | Read by |
|---|---|---|
| `destination_port` | The **final destination**: what the customer sees (the route, the quotation, the enquiry). Unchanged. | customer wording, the route lines, the booking, rates |
| `discharge_port` | The **sea discharge port**: the end of the last sea leg. Set from the legs when they are saved (a person can also edit it); empty means the destination. | the arrival notice ("arrive at X, and goes on from there to Y"), the truck order's pickup, the final-port test for a discharge, the document check (POD), the email merge field {port} |
| `customs_entry_point` | Where customs is cleared: a **port or a border post**. Follows the destination (the discharge port when the journey ends by sea) until a person types one; a typed border post is never moved. Empty means the destination. | the clearance country, the broker authorisation, the timeline's Arrival note |

The migration filled all three from the current value for jobs that had one; its rollback refuses while any job's sea port or customs entry point differs from its destination. A job made by an older path with the two empty reads the destination (every reader falls back), so a plain Hamad import is unchanged. Free-time clocks and arrival keep reading the legs (the last sea leg), as in round 1. Found on the way: a destination typed as a five-letter word such as "Hamad" or "Hatta" was read as a UN/LOCODE and gave the country "HA"; the port table is now asked first.

**The destination tariff (answered and then changed, 1 Dec 2026: it now reads the sea discharge port).** `destination_tariff` (migration 0046) is the company's own list of what it costs to receive cargo at a port: one line per port, optional mode (FCL or LCL) and container size, a free-text label (the migration names THC, delivery order and handling; port dues are whatever the company types), a basis (per container, per cbm, per B/L, per shipment), a currency and an amount. It has no seed: staff enter it on the Tariff page or import a CSV (`tariff.controller.ts`, `TariffEditor.tsx`). It is read in one place: `destinationTariffFor` (`sales/tariff.ts`) matches the lines whose port equals the job's `destination_port` (by name, not by LOCODE; "Hamad Port" and "Hamad" match), and its only caller is `rankFor` (`sales/sourcing.ts`), which passes it as `ours` to `comparedPrice` (`sales/quote-charges.ts`). There, when a partner's freight quote prices no destination charges and the Incoterm makes them ours to pay (EXW, FOB, FCA), the company's lines are added to the compared price; if the port has no lines the quote is marked "Incomplete: no destination charges quoted". Per the migration's own comment the customer quotation's cost follows that compared price (I did not re-check that path).

What reading `discharge_port` instead would change: these are charges where the cargo is discharged, so they belong to the sea port, not to the final destination. For a plain import (discharge = destination) nothing changes. For A (discharge Fujairah, delivery Doha) and B (Sohar, Doha) the tariff today prices Doha's lines for a ship that unloads at Fujairah or Sohar, which is wrong; reading the discharge port would use Fujairah's or Sohar's lines, or say "Incomplete" when the company has none there, which is the honest answer. Two limits: the road leg from the port to Doha is not in this tariff at all (haulage is a separate quote), and `rankFor` normally runs in Sales before legs exist, when the discharge port still equals the destination, so the change would show only when a quote is ranked again after the legs or a person set a different sea port. **Made:** `destinationTariffFor` now reads `dischargePortOf(job)` (the discharge port, else the destination) and returns the port it looked for, which `rankFor` passes on so the "Incomplete" note names it. Tests: Fujairah discharge with a Doha destination prices Fujairah's lines, plain Hamad is unchanged, a job with no sea port of its own reads its destination, and a discharge port with no lines is unknown (never priced from the destination).

Not done here (still reading `destination_port`, the final destination, on purpose): rates and margin (priced to the destination), the partner lanes, and the tracking page. The entry point on the declaration header (G4 step 1) is not built.

### Round 2b: on hold until we have real diversion notices

- **Reading the carrier's notice**: "terminated at", "liberty clause", "diverted to", "port omission", "discharged at X instead of Y", the surcharge amount in the text (G8 step 1), and what a confirmed diversion does (G8 step 2: end leg 1 at the new place, add the road leg to the old destination, draft the customer notice, ask for the carrier's invoice). Until then a notice is an unrecognised discharge with a task, and the diversion surcharge is added by a person.
- **The customs entry point on the declaration header** (the three job fields are built, round 2a; G4 step 1) and the transit countries on the shipment (G4 step 2).
- **A declaration per country** (G4 step 3): not decided; transit stays a record.
- A default start for the empty's return place (the clocks themselves now start at every sea arrival).
- **Haulier matching by country** and transit lines on the truck request (G13); **"customer's own truck"** (G12); a bill-to marker on a charge (G10).
- **The border-post list** is the declarant's (END-CHECKLIST), as is the full list of customs offices.
- Messages raised by the transit validation and the template warnings are English on an Arabic screen.

## The short answer

(Before round 1.) MARSA can store the right journey (a sea leg followed by a road on-carriage leg) but almost nothing downstream understands it. Four things break the scenarios, in this order:

1. **A sea discharge before a road leg is treated as a transshipment hub** (no arrival, no customer notice, no arrival alert, and a "long dwell at the hub" task about a truck). [run]
2. **One field, `job.destination_port`, decides three things that differ here**: the customs country, the haulier's pickup port and the route shown to the customer. Whatever it is set to, one of the three is wrong. [run]
3. **The customs timeline counts from the sea ETA**, not from the border. There is also **one declaration per job, one customs country per job, and no entry point** (border post or customs office) anywhere. [run, read]
4. **A diversion is not a concept.** The carrier's notice is read as a plain "discharged at Fujairah"; the result is an "unrecognised port" task that can never be resolved by the screens, because Fujairah is not a known port and a named leg still makes it a hub. [run]

Everything else (border crossings, wording, free time, costs, "customer's own truck") is smaller.

## What existed on 30 Nov 2026 (the facts the scenarios ran on)

| Area | What the code does | Tag |
|---|---|---|
| Legs | `shipment_leg` has mode (sea, air, road, rail) and kind (pre_carriage, main, feeder, on_carriage). Legs are saved only by a person (voyage screen, `saveLeg`). Legs read from documents are a display for the checks and are not saved. A road leg is never read from a B/L. | [read] |
| Ports | A leg's port text is resolved with the Quotes resolver to a UN/LOCODE. A road leg's "port" is resolved the same way, so a city that is a UN/LOCODE (Doha, Sohar) resolves and a border post does not. | [run] |
| Milestones | `border_crossed` exists as a kind; a person can record it. No mail rule reads it. It is not in the usual order, never moves an ETA or a stage (job stage: "in transit"). | [read] |
| Final port | `resolveEvent` decides a discharge is an arrival only if it is on the LAST leg. A discharge on any earlier leg is a hub discharge. | [read, run] |
| Customs country | `clearanceCountry`: the country of `job.destination_port` (import) or `origin_port` (export), or a manual override with a reason (the only land-border tool). A job created from a shipment file gets origin and destination COUNTRY only, not the port. | [run, read] |
| Declarations | One `customs_declaration` per job (unique on tenant and job), one country, one regime. Columns that name a place: `region`, `lane`, `inspection_location`. No entry point. `declaration_header` has manifest number, rotation number and arrival date (sea concepts). | [run] |
| Transit regime | `shipment.transit_through_country` (set by a person on the Customs step) turns the declaration kind into "transit": no duty estimate, guarantee required. It does not say through which countries. | [read] |
| Free time | Three clocks (port storage, demurrage, detention), started only by a person or a document, days always entered (never a default). Nothing starts a clock from a milestone. | [run, read] |
| Transport | Starts after Customs. `transport_order.pickup_port` is copied from `job.destination_port`. Hauliers are matched on the port text (equal) and the delivery area (substring); the haulier's country is ignored. | [run] |
| Charges | Kinds: freight, duty, transport, handling, other. | [read] |

## Scenario A: planned, discharge Fujairah (AEFJR), delivery Doha, truck via Ghuwaifat and Batha to Abu Samra

Run as: shipment import into QA; leg 1 sea Shanghai to Fujairah; leg 2 road on-carriage Fujairah to Doha; the job keyed two ways (destination Doha, or destination Fujairah).

| Step | What happens | Tag |
|---|---|---|
| B/L and booking read | The shipment's destination country comes from the place of delivery first (Doha, so QA) and it is an import for a Qatar company. The job's destination PORT is not set from documents. The destination check passes when the port of discharge OR the place of delivery matches the job, so Fujairah plus Doha is not raised. | [read] |
| Legs created | None automatically. A person saves two legs. Leg 1 ends at "Fujairah" with no code (not in the port table here). Leg 2 is road, Fujairah to Doha (QADOH). | [run A1] |
| Customs country | Job destination Doha: QA, rules found. Job destination Fujairah: no country, "No rules configured". Entry point: none recorded anywhere. The UAE side (transit through Fujairah) has no declaration. The customs profile already maps AEFJR to the Fujairah region, but only if the clearance country is AE. | [run A2, A2b, D2] |
| ETA | The voyage state's final ETA is right: the road leg's (Doha, 28 Nov). But `etaOf`, which feeds the Qatar clearance timeline, the manifest step and the document chasing, is the earliest booking or arrival-notice ETA: the Fujairah sea arrival (25 Nov). The Qatar timeline shows "manifest" and "arrival" on 25 Nov. | [run A3, A4, A5] |
| Milestone: discharged at Fujairah | Recorded as `unrecognised_discharge`, no arrival, no draft, task "Unrecognised port: confirm whether hub or final". If the port were known it would be a hub discharge (see scenario B). Naming leg 1 by hand also gives a hub discharge. Leg 1 never gets an actual arrival that means "arrival". | [run A6, A15] |
| Milestone: truck leaves Fujairah | Recorded as plain `departed`, attached to no leg (no code for Fujairah). With a known port it becomes `hub_departed` on leg 2. | [run A7, B7] |
| Milestone: border crossings | Ghuwaifat recorded. A second crossing for the same container (Abu Samra) is refused as a conflict: the key is shipment, kind, container, leg. No country, no leg. | [run A8, A9] |
| Milestone: released at Abu Samra, arrived at Doha | `customs_released` makes a customer draft "Released by customs". `arrived` at Doha is attached to leg 2, sets its actual arrival and makes a draft that says "Your cargo has arrived at the port of discharge". `delivered` is recorded; its draft is not made while another status draft is open (one open draft per job). | [run A10, A11, A14] |
| Free time | No clock is created at any point (0 clocks). A last free day on the Fujairah arrival notice is accepted as the shipment's last free day if Fujairah is unknown; if it resolves and there are two legs, it is treated as a hub notice and dropped (kept on the leg as information). | [run A11b, read apply.ts] |
| Costs | Haulage goes through Transport: pickup port is the job's destination port. Job destination Doha: pickup "Doha", no haulier collects from Doha, nothing is drafted ("No haulier on file..."). Job destination Fujairah: pickup Fujairah, the UAE haulier with area Doha matches and a truck request "Fujairah to Doha" is drafted. A haulier's price becomes a transport charge plus the customer re-bill. No border, transit or guarantee cost kind exists. | [run A12, read] |
| Problems raised | The unrecognised-port task. For a destination of Fujairah, the customer draft reads "China to Fujairah, Qatar". Nothing is raised for the missing UAE transit or the missing entry point. | [run A14] |

## Scenario B: planned, discharge Sohar (OMSOH), truck through the UAE and Saudi Arabia to Doha

Run as: leg 1 sea Shanghai to Sohar, leg 2 road Sohar to Doha, job destination Doha.

| Step | What happens | Tag |
|---|---|---|
| Legs | Both resolve (OMSOH, QADOH). Oman, the UAE and Saudi Arabia are not on the journey anywhere: a leg has two ends and no "via". | [run B1] |
| Customs country | QA from Doha. The profile templates cover QA, AE and SA; Oman has no template (it only appears in the bloc list). No declaration for any transit country; one declaration per job. | [run B2, read] |
| Discharged at Sohar | `transshipment_discharged` on leg 1: a hub. No arrival, no customer draft, no alert, job stays "in transit". | [run B3] |
| Four days later | The rolled and dwell checker raises "MSKU1234565 has been at Sohar for over 72 hours", written for a connecting vessel but raised for a truck leg. | [run B6] |
| Truck leaves Sohar, arrives Doha | `hub_departed` on leg 2; `arrived` on leg 2 at Doha is the final arrival and makes a draft saying "arrived at the port of discharge". | [run B7] |
| Three border crossings | The first is recorded (and carries only its typed text, "Wajajah (OM/AE)"). The second and third are conflicts and are not recorded. | [run B4] |
| ETA, free time, costs | As scenario A: the sea arrival at Sohar drives the Qatar timeline; free time is manual; no transit fees, guarantee or per-country costs. | [read] |

## Scenario C: unplanned, B/L to Hamad (QAHMD); the carrier's email ends the voyage at Fujairah (liberty clause); cargo released there; diversion surcharge

Run as: one sea leg Shanghai to Hamad; the notice below read by the status-mail rules, confirmed by a person.

| Step | What happens | Tag |
|---|---|---|
| The notice is read | The rules find exactly one fact: `discharged`, container, B/L, location Fujairah. "Terminated", "liberty clause", "released to the consignee" and the surcharge (USD 450 per container) are not read. It is queued as a proposed port event for a person. | [run C1, C2] |
| A person confirms it | Recorded as `unrecognised_discharge` (not the final port, matches no leg). Task "Unrecognised port: confirm whether hub or final". No customer notice, no arrival, no stage change. The plan is untouched: leg 1 still ends at Hamad with the Hamad ETA. | [run C3, C3b] |
| What the task lets a person do | The task says to confirm with the carrier, record the right event and correct the legs, but it has no action of its own and the screens cannot finish the job. By hand a person can edit leg 1 to end at Fujairah and add a road leg to Hamad; the final ETA then reads "pending connection". Recording the discharge at Fujairah again is STILL `unrecognised_discharge` here, because Fujairah has no code in this table. (With a code it would be a hub discharge, because leg 1 is no longer the last leg.) The old unrecognised milestone stays. | [run C5, C6] |
| Released at Fujairah | A person records `customs_released`: a customer draft "Customs has released your cargo" is made and an alert sent, although the job's customs country is Qatar and no UAE declaration exists. | [run C4, C4b] |
| Customs country, entry | Still QA from Hamad; no entry point; nothing says the cargo was released in the UAE. | [run C5] |
| Free time | No clock. A port storage and demurrage clock would be entered by hand against the Fujairah terminal's terms. | [read] |
| Costs | No charge. There is no diversion category (charge kinds above). A carrier's invoice for the surcharge would arrive as a supplier invoice, be matched by B/L and checked like any other, and if it comes after the customer was invoiced it can be re-billed as a supplementary invoice of kind "handling". Whether a consignee-paid surcharge reaches MARSA at all is not known. | [run C7, read] |
| Problems raised | The unrecognised-port task only. The file check that compares the documents' destination with the job is silent about a port the table does not know. For a port it does know, a document naming Fujairah against a Hamad job raises "Destination: the documents say Fujairah, the job says Hamad Port, Qatar". Nothing says "diverted" or "extra cost expected". | [run C3b, read file-match.ts] |

## Scenario D: as C, but the customer arranges their own truck; we only clear at Abu Samra

| Step | What happens | Tag |
|---|---|---|
| Customs country | QA from the Hamad destination; a manual override with a reason exists and works. No field for "cleared at Abu Samra border post". | [run D1, D2, D4] |
| Customs timeline | Counts from the sea ETA (Hamad), or from nothing when none is known. The manifest, document pack and declaration target are computed from it, so they point at a date unrelated to when the truck reaches Abu Samra. The release chain (delivery order, port invoices, gate-out) assumes a port. | [run D3, read] |
| Transport | No marker for "customer's own truck". The Transport step would ask the customer for a delivery address and ask hauliers for prices unless the job is handed past it. | [read: nothing found searching the code for own-truck or collect wording] |
| Border arrival | Only a person can record `border_crossed`; no mail reads it, and the clearance starts from a hold or release the person types. | [read] |
| Free time | A clock can be set by hand starting at "discharge at Fujairah": it computes and alerts correctly. Nothing links it to the diversion. | [run D5] |
| Costs and problems | Our charges are clearance only. The diversion surcharge and the onward carriage are for the consignee's account; MARSA has no way to mark that they are not ours to bill. Problems: as C. | [read] |

## Gaps and the smallest change for each

Sizes: S is a few lines and a test; M is a migration or a new screen field; L is a new flow. Each fix is a proposal for a person to confirm, in line with how MARSA already handles hub changes: nothing is rewritten silently.

| # | Gap | Smallest change | Size |
|---|---|---|---|
| G1 | A sea discharge before a road on-carriage leg is a hub; the rolled and dwell checker then talks about a connecting vessel for a truck. Affects A, B and every sea-plus-road job. | In `resolveEvent`, `checkTransshipments`, `hubNotice` (apply.ts) and `finalCode`, take the "final port" as the end of the last sea (or air) leg, not the last leg. A discharge there is the arrival. The road leg after it is on-carriage, never a hub; the rolled and dwell checker looks only at a next leg that is sea or air. | S to M |
| G2 | A port or place the table does not know can never be an arrival, even after a person corrects the plan; a named leg on an earlier leg still means "hub". There are no border posts. Fujairah is missing from the test table. | (a) Data: add the Gulf ports the pilot uses (AEFJR, AEKLF, the Omani ports) to the seed and a short list of land border posts as places of function "road". (b) Code: when a person names the leg and the place does not resolve, trust the leg (and the G1 rule decides hub or final). | S (a), S (b) |
| G3 | `destination_port` serves as customs country, truck pickup and route label. | Take the truck's pickup port from the last sea leg's discharge port when legs exist (one line in `ensureOrder`); keep `destination_port` as the delivery place; build the customer's route label from the legs. | S |
| G4 | One customs country, one declaration and no entry point per job. In A and B the UAE (and Oman, Saudi Arabia) side is a transit with its own paperwork and guarantee, in Qatar an import at a border. | Step 1 (S): an "entry point" text and country on the declaration header, shown on the filing pack and used as the clearance country when set. Step 2 (M): `transit_countries` on the shipment, shown on the job and used only to remind that a transit guarantee is needed. Step 3 (L, only after the owner decides): a declaration per country. | S, M, L |
| G5 | The clearance timeline, manifest step and document chasing count from the sea ETA. | `etaOf` returns the voyage's final ETA (already right) when the last leg is road and the clearance country is not the sea port's country. | S |
| G6 | Only one `border_crossed` per container; no place, country or leg; not read from mail. | Add the place to the milestone's uniqueness key for `border_crossed` only (migration), attach it to the road leg when the place is on it, and add two mail rules ("crossed the border at", Arabic equivalent). | M |
| G7 | Customer wording: "arrived at the port of discharge" for a truck at Doha; "China to Fujairah, Qatar" route label. | Choose the milestone sentence by the leg's mode ("Your cargo has arrived at its place of delivery"); build the label from G3's route. | S |
| G8 | A diversion is not recognised: not read, no proposal, no customer notice, no cost warning. | Step 1 (S): a mail rule for "terminated at", "liberty clause", "diverted to", "port omission", "discharged at X instead of Y" that produces a `diverted_discharge` proposal in the port-event queue with the place, the cause and any amount in the text. Step 2 (M): confirming it (a) ends leg 1 at the new place, (b) adds a road on-carriage leg to the old destination, (c) drafts the customer notice (delay, and who pays onward carriage), (d) raises a task "Diversion surcharge expected: ask the carrier for the invoice". Same pattern as the existing hub-change task and draft. | S then M |
| G9 | Free time: nothing proposes a clock; an arrival notice for the first port is dropped as "hub information" or taken as final, depending on the port table. | G1 fixes the notice. Then, on an arrival at the final sea port, create a task "set the free time: port storage" with the start date prefilled from the milestone; the days stay entered by a person (the rule that MARSA assumes none stays). Record the empty's return place on `container_return`. | S, S |
| G10 | No cost kinds for diversion, border fees, transit guarantee, waiting; a consignee-paid surcharge cannot be marked "not ours". | Add `diversion` and `border` to the charge kinds (migration widening one check); a `bill_to` marker (ours or consignee) on the charge. | M |
| G11 | `customs_released` at a place that is not in the clearance country makes the customer notice "Customs has released your cargo". | Put the place in the sentence ("... at Fujairah") and say which customs when the place's country is not the clearance country. | S |
| G12 | No "customer's own truck": the Transport step drafts address requests and hauliers' price requests. | A flag on the job ("delivery arranged by the customer"); when set, Transport drafts nothing, closes with a note, and nothing is charged. | M |
| G13 | Haulier matching ignores the country and says nothing about crossing borders; the truck request has no transit documents, guarantee or border. | Match on the haulier's country to the pickup port's country, and add "crossing: UAE, Saudi Arabia, Qatar" and "transit documents needed" lines to the truck request, taken from G4's transit countries. | S after G4 |

### Suggested order

G1, G2, G3, G5, G7 and G11 are all small, independent of any decision, and remove most of what is wrong in A and B. G8 step 1 plus G2 make C usable. G6, G9 and G12 are next. G4 steps 2 and 3, G10 and G13 wait for the decisions below.

## Decisions for the owner

1. **Customs in the transit countries.** In A and B, does MARSA prepare or record a transit declaration in the UAE (or Oman and Saudi Arabia), or only the Qatar import? Today: one declaration per job. The answer decides whether G4 stops at step 1 or goes to step 3.
2. **Where duty is collected.** In the GCC, whether duty is taken at the first entry or at the destination changes which country's profile applies to the goods. The line field "duty paid in another GCC state" exists and needs a rule entered by the Owner. Which applies for the pilot?
3. **Who pays a diversion.** By default is the surcharge (and the onward carriage) the consignee's, ours to re-bill, or decided case by case? G8 and G10 depend on it.
4. **Reference data.** Which list of border posts and customs offices is authoritative (UN/LOCODE has few road posts)? Nothing may be invented: the owner or the customs agent supplies it.

## The border-crossing function in UN/LOCODE (checked in the data, 30 Nov 2026)

UNECE release 2025-1 (116,533 lines, three CSV parts; fetched into a fresh directory and read, not kept). The function column is eight characters; position 8 is the border-crossing function **B** (for example `ADPAS Pas de la Casa --3----B`, `BEBSR Baasrode 123----B`): 489 places carry it, in 40-odd countries (India 73, the United States 65, the Czech Republic 56...). **None of them is in Qatar, Saudi Arabia, the UAE or Oman.** What those four countries do have is function 3 (road terminal): Qatar 18, Saudi Arabia 40, the UAE 31, Oman 19 places, among them QAABS Abu Samra, SASAL Salwá, AESIL Sila and AEHAT Hatta. Not in the release at all: Al Ghuwaifat, Batha, Khor Fakkan. Fujairah is there as AEFJR "Al Fujayrah" (port and airport, `1--4----`). So "load the entries with the border-crossing function for these four countries" has nothing to load; the function-3 places the data holds were added instead, flagged as road terminals, and the list is the declarant's to confirm (END-CHECKLIST F10).

## How this was gathered

A scratch database test (deleted, not committed) created shipments, legs, jobs and haulier records with the real functions and signed in through the real routes as an Operations user and an Owner, on 30 Nov 2026. Scenario dates were shifted to sit before the test clock. The carrier notice in C was a made-up English text. The code read: `module-tracking/src/{transshipment,milestones,legs,port,estimates}.ts`, `module-workflow/src/{customs-country,declaration,free-time,transport,timeline,job-links,file-match,charges}.ts`, `module-consistency/src/extract/apply.ts`, `kernel/src/country-profile.ts`, `api/src/modules/tracking/port.controller.ts`.
