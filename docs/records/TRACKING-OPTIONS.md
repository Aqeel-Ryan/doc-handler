---
type: record
status: current
summary: "29 Oct 2026 comparison of vessel-tracking sources (AIS, carriers, aggregators) with a recommendation; the owner still has to choose."
aliases: ["Tracking options"]
tags: [marsa/tracking]
---
# Vessel tracking: what to connect

MARSA's tracking module (`packages/module-tracking`) keeps legs, the history of every departure and arrival change, and arrival alerts. It ships with **Manual** (a person types the dates) and a **Fake** provider for tests. **No live provider is connected.** (Since 31 Oct the Tracking page can also watch vessels you name by MMSI through a free aisstream.io AIS feed when `AISSTREAM_API_KEY` is set, `packages/module-tracking/src/aisstream.ts`. That is a prototype, not a `TrackingProvider`: it gives positions, not arrival dates on a leg, and it is not one of the options compared below.) This note compares three kinds of real source. I searched the web on 29 Oct 2026; **prices are mostly not published**, so where a figure is missing it says so. Nothing here was bought or called.

**Hamad Port: I could not confirm coverage for any of them from public pages.** That is the first thing to test with every vendor (below).

| | What it gives | Covers Hamad Port? | Price (as found) | Fit |
|---|---|---|---|---|
| **1. Vessel position (AIS)**: MarineTraffic (Kpler), Spire Maritime, VesselFinder, Datalastic | Where a vessel is now, by IMO: position, speed, destination, ETA the crew entered | AIS is global, so a vessel calling at Hamad is seen. Port-call events (arrived, berthed) are derived, not guaranteed | MarineTraffic and Spire: credits or enterprise contract, **not published**, sales quote. VesselFinder: public credit table, 1 credit per terrestrial AIS position, 10 per satellite position (credit pack prices not seen). Datalastic: publishes a monthly credit plan | Good for "where is MSC AURORA", weak for "when will THIS container arrive": it knows the ship, not your box |
| **2. Carrier track-and-trace APIs**: Maersk, and other carriers' developer portals; DCSA Track & Trace standard | Container and booking events straight from the carrier, schedules | Depends on the carrier calling Hamad (the major lines do); each carrier is a separate integration | Maersk: self-service registration with a sandbox; **I found no statement of price**. DCSA publishes the standard, not a service | Most accurate per carrier, but one integration per carrier; you need an account with each |
| **3. Container-tracking aggregators**: Terminal49, Vizion, Searates, ShipsGo, project44, Portcast | One API over many carriers, by B/L, booking or container number; milestones and ETA | **Not confirmed.** Terminal49 is strongest on North American terminals by its own materials; Hamad must be tested | Terminal49 bills per container, one-time charge, rates **not public**, free key for a small trial. Vizion: quote-based. Searates: no price found. A comparison page lists $350 a month for one of these; I could not tell which | Closest to what a forwarder needs (track the shipment, not the ship), one integration |

## Recommendation

**Start with category 3, an aggregator, chosen by a Hamad test; add AIS (category 1) only if you want a live map.**

Why: your people think in B/L and container numbers across many carriers, and one API avoids an integration per line. The risk is Hamad coverage, so decide by trial, not brochure:

1. Take 10 recent real B/Ls into Hamad from at least 3 different carriers.
2. Ask two or three aggregators (Terminal49, Vizion, ShipsGo are the ones to start with) to track those 10 and show the arrival times they return against what actually happened.
3. Pick the one that gets Hamad arrivals right, has webhooks (so MARSA is told, not polling), and quotes per container at a price you accept.
4. If none covers Hamad well, wire the two carriers you use most through their own APIs (category 2).

How it plugs in: a provider implements `TrackingProvider.fetch(leg)` (`packages/module-tracking/src/provider.ts`) and returns the latest departure and arrival. Everything after that (history, the 12-hour alert, "Arrives in 3 days") already works. Estimate: a few days per provider including a recorded fixture test.

## What I need from you

- Which carriers and how many shipments a month (it decides per-container cost).
- Permission to open trial or sandbox accounts, and who holds the vendor account and API key.
- 10 real B/L numbers for the Hamad test (not shared outside the vendors you approve).
- Whether the key may sit in the deployed `.env` (same rules as the model key: rotate, spend limit).
- Per-container price you are willing to pay, so the choice is made against a number.
