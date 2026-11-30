---
type: plan
status: current
summary: "Step 0 audit (no code changed): what MARSA does today when cargo is discharged at a port other than the planned one, or at a sea port followed by road delivery across GCC borders. Four scenarios, run against the current code, thirteen gaps, and the smallest change for each."
known-issues:
  - "Audit only, written 30 Nov 2026. Nothing was built or changed. Claims are tagged [run] (a scratch test called the real functions and routes on the test database; the scratch file was deleted and nothing is committed) or [read] (read in the code, not run)."
  - "Not run: reading real or recorded documents. The golden and OCR runs are not available on this machine, so everything about what a B/L, booking or arrival notice would produce is [read] from packages/module-consistency/src/extract/apply.ts and packages/module-workflow/src/file-match.ts."
  - "The test database's port table has Sohar, Doha, Hamad, Jebel Ali and Dammam but NOT Fujairah (AEFJR, AEKLF) or any land border post [run]. The deployed table is the full UN/LOCODE release after `pnpm unlocode:import` (END-CHECKLIST F10), which should contain Fujairah; that was not checked (it needs a download). Where the answer depends on it the note says what happens both ways."
  - "Four decisions are the owner's before anything is built: see 'Decisions for the owner' at the end."
aliases: ["Diversion and road", "Diversion road audit"]
tags: [marsa/tracking, marsa/customs, marsa/plan]
---
# Diversion and road on-carriage: Step 0 audit

Question: what does MARSA do when cargo is discharged at a port other than the planned one, followed by road delivery across GCC borders? Background: [[docs/plans/TRANSSHIPMENT]] (legs and hubs), [[docs/guides/customs-countries]] (clearance country, regimes, free time), [[docs/plans/CUSTOMS-GCC]] (the audit of Customs).

## The short answer

MARSA can store the right journey (a sea leg followed by a road on-carriage leg) but almost nothing downstream understands it. Four things break the scenarios, in this order:

1. **A sea discharge before a road leg is treated as a transshipment hub** (no arrival, no customer notice, no arrival alert, and a "long dwell at the hub" task about a truck). [run]
2. **One field, `job.destination_port`, decides three things that differ here**: the customs country, the haulier's pickup port and the route shown to the customer. Whatever it is set to, one of the three is wrong. [run]
3. **The customs timeline counts from the sea ETA**, not from the border. There is also **one declaration per job, one customs country per job, and no entry point** (border post or customs office) anywhere. [run, read]
4. **A diversion is not a concept.** The carrier's notice is read as a plain "discharged at Fujairah"; the result is an "unrecognised port" task that can never be resolved by the screens, because Fujairah is not a known port and a named leg still makes it a hub. [run]

Everything else (border crossings, wording, free time, costs, "customer's own truck") is smaller.

## What exists today (the facts the scenarios run on)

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

## How this was gathered

A scratch database test (deleted, not committed) created shipments, legs, jobs and haulier records with the real functions and signed in through the real routes as an Operations user and an Owner, on 30 Nov 2026. Scenario dates were shifted to sit before the test clock. The carrier notice in C was a made-up English text. The code read: `module-tracking/src/{transshipment,milestones,legs,port,estimates}.ts`, `module-workflow/src/{customs-country,declaration,free-time,transport,timeline,job-links,file-match,charges}.ts`, `module-consistency/src/extract/apply.ts`, `kernel/src/country-profile.ts`, `api/src/modules/tracking/port.controller.ts`.
