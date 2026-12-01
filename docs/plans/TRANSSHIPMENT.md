---
type: plan
status: current
summary: "Transshipment: a shipment is an ordered chain of legs, an event at a hub is not an arrival, rolled and long-dwell are tasks; what is built (migrations 0098-0100), what is not, and the ten scenario tests."
known-issues:
  - "Free-time clocks exist (docs/guides/customs-countries.md) but start by themselves at every sea arrival at the port of discharge, never at a hub (docs/plans/DIVERSION-ROAD.md); the last free day is only read from a document tied to the final port (a hub agent's is kept on its leg as information)."
  - "extraction v2 is still off by default: the new extraction fields (port of transshipment, pre-carriage, via) and the leg-aware vessel checks run only for companies that switched it on. Everything on the tracking side runs for every company."
  - "The Arabic status-mail rules know a handful of phrases (discharge at a hub for transshipment). A model reads the rest only with LLM_MODE live, which is for synthetic data until D-08."
  - "The dwell threshold (72 hours) and the pallet limits are defaults nobody has confirmed against real operations (END-CHECKLIST O)."
  - "Task titles raised by the tracking checks (possibly rolled, long dwell, hub changed, unrecognised port) are English on an Arabic screen: only the drafts and the timeline lines are translated."
  - "Findings from the consistency checks are English on an Arabic screen (only the pallets rule is translated, on the screen)."
  - "Hub-change and rollover drafts are written from the facts; the Arabic text is AI-written and unreviewed (END-CHECKLIST N)."
aliases: ["Transshipment plan"]
tags: [marsa/tracking, marsa/workflow]
---
# Transshipment

A transshipment shipment is a chain: pre-carriage (optional) → mother vessel → one or more hubs → feeder → final port → on-carriage (optional). Hamad can be a hub (Milaha feeders to Kuwait and Iraq), so the final port is not always in Qatar.

## The rules (all companies, whatever the extraction setting)

- **Legs.** `shipment_leg` has mode (sea, air, road, rail), kind (pre-carriage, main, feeder, on-carriage), carrier, the port as typed and resolved to a code (the same alias-aware resolver Quotes uses, `PortResolver` in the kernel), and **actual** departure and arrival beside the **latest estimate**: an actual never overwrites an estimate. One container that differs from the rest (rolled, or on its own connection) has its own row in `leg_container`.
- **Events carry a place and a leg.** `shipment_milestone` has `leg_id`, `location` (as typed) and `location_code`. One decision, `resolveEvent` in `module-tracking/src/transshipment.ts`, attaches an event to the leg whose port matches and says whether it is a hub or the final port. A discharge at a hub is stored as `transshipment_discharged`, a loading on the connecting vessel as `transshipment_loaded`, a departure from it as `hub_departed`. None of these marks the shipment arrived, starts free time, raises a pre-notification or makes the "arrived" customer draft. Only a final-port arrival or discharge is `notifiable`.
- **The unique key** of a milestone is (shipment, kind, container, leg), so the same fact can happen at two hubs on one shipment. An event with no known leg has no leg id and behaves as before.
- **A place that is named but is not the final port never counts as an arrival.** A discharge or arrival with a location that is not the final port (the last SEA or air leg's, else the job's destination) and matches no leg is stored as `unrecognised_discharge` with the place as written; MARSA raises the task "Unrecognised port – confirm whether hub or final" and sends no arrived alert, no Discharged/Arrived draft and changes no booking stage (it stays in transit). Only an event with no location at all keeps the behaviour from before legs existed.
- **On-carriage by road or rail (docs/plans/DIVERSION-ROAD.md).** The final port is the end of the LAST SEA OR AIR LEG. A discharge there is the arrival (customer notice, alert, free-time clocks; a hub starts no clocks) even when a road leg follows; a road or rail leg after it is the on-carriage, never a hub, so the rolled and long-dwell checker looks only at legs that end at a hub, and the truck leaving the port is a plain `departed` on the road leg. An arrival at the end of the road leg is worded as a place of delivery.
- **Current leg** is derived from the events (per container when containers split). **Final ETA** is the last leg's own ETA (each container's connecting vessel); until it is known it reads "pending connection", never the mother vessel's ETA.
- **AIS** watches the vessel of the current leg, and a container's own connecting vessel; it switches at the hub once a person confirms the hub discharge.
- **Rolled and dwell are tasks, never assumed.** Every 15 minutes (worker) a container discharged at a hub with no loading on a connecting vessel that has departed is "possibly rolled"; one that has sat longer than `company_setting.tracking_dwell_hours` (72) is "long dwell". One task per person on the shipment.
- **Drafts** (through the usual draft-and-send, never sent): a rolled or re-connected container, or a hub that is not the planned one, makes a delay draft for the customer. A hub discharge makes a draft only for a customer with `client.transshipment_updates` (default off).
- **Documents.** A leg-aware vessel check compares a document's vessel with the leg it describes (a mother vessel on the B/L and a feeder on the arrival notice are not a discrepancy); a vessel on no leg is still blocking; the same vessel with a new voyage number is a warning only; a port of transshipment equal to the port of discharge is raised. These are extraction v2. The destination check against the job passes when the port of discharge **or** the place of delivery matches. A last free day or final ETA is taken only from an arrival notice for the final port.
- **Air.** Legs have mode air; the flights on an air waybill become air legs; a hub airport works like a sea hub.
- **Quotes.** A rate sheet column "Via" (and a partner's own words "via Jebel Ali", "direct service") give a quote its routing; hub surcharges apply only via their hub. Nothing is invented: a blank says nothing and an unknown port is put to a person.
- **Customs.** `shipment.transit_through_country` marks cargo that only passes through the country. It is separate from the customs procedure (clearance, bonded, transit, re-export). MARSA applies no rule for it: rules come only from the company's upload ("No rule configured").

## The ten scenarios

Tests: `apps/api/test/transshipment.db.test.ts`, `packages/module-consistency/test/transshipment.unit.test.ts`, `packages/module-workflow/test/transshipment-docs.unit.test.ts`, `packages/module-consistency/test/transshipment-lfd.db.test.ts`. Scenarios 1 to 10: Shanghai-Jebel Ali-Hamad; a rolled container; split connections; Rotterdam-Algeciras-Jebel Ali-Hamad; a hub changed by a status mail; the same vessel with a new voyage number (not a transshipment); through Hamad to Kuwait; an Arabic status mail; Incheon-Dubai-Doha by air; long dwell.

## Not built

- Demurrage or detention: no engine; free time is not computed.
- A hub's own customs or port rules.
- Reading a real carrier's transshipment events from a port system (no port community system is connected).
