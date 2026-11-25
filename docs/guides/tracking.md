---
type: guide
status: current
summary: "Phase 5: milestones on a shipment, the queue of port events (status mail, CSV, sandbox, a person), customer drafts, ETA deviation, customs hold alerts and port pre-notifications, with no port-system vendor."
known-issues:
  - "Transshipment (legs per container, hub events, rolled and dwell tasks) is described in docs/plans/TRANSSHIPMENT.md; the bullet below about a removed milestone no longer holds: actuals are kept beside the estimate and are cleared when the milestone is removed."
  - "No port community system is connected (docs/EXTERNAL_DEPENDENCIES.md): the 'pcs' adapter refuses with a plain message and a pre-notification is exported as a pack for a person to enter."
  - "Status mails are read by rules in English and a few Arabic phrases; a mail with no container, B/L or booking number gives nothing."
tags: [marsa/tracking]
---
# Tracking and the port side

## What is kept

- **Milestones** (`shipment_milestone`): booking confirmed, gate-in, departed, transshipment, arrived, discharged, customs held, customs inspection, customs released, gate-out, delivered, border crossed. One row per fact (per container where it has one). The same fact reported twice, by mail and by the port, is kept once. A second report that disagrees by more than 12 hours is a **conflict**: it is not written over the first, and a person decides. A fact that comes out of order is kept with a warning.
- **A departure or an arrival moves the leg's times** through the same history and the same ETA-deviation alert as a person's edit (default threshold 12 hours, a company setting).
- **Alerts:** a customs hold or inspection alerts the people on the shipment at once; a release, an arrival, a discharge and a delivery tell them too. Nobody on the shipment: the Owners and Managers.
- **Customer:** an arrival, discharge, release or delivery makes ONE draft status update for the customer (with what we hold about the journey), for a person to review and send. A second milestone while a draft waits adds nothing.

## Where facts come from (no vendor, nothing scraped)

| Source | What happens |
|---|---|
| A carrier's or terminal's **status mail** | The worker reads it by rules (kind, container, B/L or booking number, date, reason) and queues the facts as **proposed**. Only facts are stored, never the mail's text |
| A **CSV** (Event, Date, Container or B/L or Booking, Vessel, Voyage, Reason) | `/tracking/events`: every row is checked, bad rows are explained, good ones queue |
| A **person** | On the shipment's tracking page: applied at once |
| The **sandbox** | Plays a scripted discharge, hold, release, gate-out into the same queue; only when the company's adapter is `sandbox` |
| The real **port community system** | Not connected: needs the company's access (docs/EXTERNAL_DEPENDENCIES.md). The adapter interface, the settings screen and the queue are ready for it |

A proposed event waits for a person to **confirm** (it becomes a milestone), **dismiss**, or, when it matched no shipment, **tie to a shipment**. A shipment is matched only when exactly one holds the number: its booking or B/L number, or a container read from one of its documents.

## Pre-notifications

For a container pickup or delivery: container, PIN, truck plate, slot, terminal. Versioned; every change is kept. MARSA prepares it and **exports a pack** (printable text and CSV) through the company's port adapter; Owner, Manager and Operations export, and that press is the ApprovalGate approval of exactly that version. A change after export makes a new version that must be exported again. Credentials for a future system are never stored: settings name an environment variable.

## Who sees what

Milestones, pre-notifications and matched events follow the shipment's scope. Unmatched events are for Owner, Manager and Operations. Tests: `apps/api/test/tracking-port.db.test.ts`, `packages/module-tracking/test/port.unit.test.ts`, browser journeys in `e2e/specs/inbox.spec.ts` (English and Arabic).

## Sanity checks before a fact is offered

A port event or status-mail fact is not offered for confirmation (and a manual milestone is refused) if: the container number fails the **ISO 6346 check digit**; an **actual** event is dated in the future (a day of slack for time zones); the date is **more than a year** from today. An **ETA** before the ETD of the same leg is refused too. A status mail whose facts all fail goes to the Inbox for a person, with the reason. `packages/module-tracking/src/sanity.ts`.

## AIS watching (automatic)

The worker watches the vessel of every active shipment leg, with nobody starting it (`ais-watch.ts`; off with `AIS_WATCH=off`, needs `AISSTREAM_API_KEY`).

- **Starts** when a leg with a vessel exists on a live shipment and its MMSI is known; **stops** at an actual arrival, discharge or delivery, or when the shipment is archived or deleted (the sync every minute drops it).
- **MMSI** is typed on the leg (confirmed), or **suggested** by a bounded discovery window (10 minutes, at most every 6 hours, vessels' static data worldwide, for IMO numbers with no MMSI). A suggestion is shown on the Voyage panel and is **neither watched nor cross-checked** until a person confirms it. An **IMO read from the documents** (`routing.imo`) is preferred and kept on a leg that has none. Verified in tests against a fake socket only.
- **Provider limits** (aisstream.io; from its public documentation read 20 Nov 2026, which itself says the API is beta and not stable): one websocket connection; one subscription message at connect; a new subscription on the same connection **replaces** the old; the MMSI filter has **no documented maximum**; a consumer that falls behind may be disconnected; the key must stay on the server. **Unverified:** the MMSI cap (we use `AIS_MAX_MMSI`, default 50, from the earlier prototype), any rate limit, the connection count. MARSA respects them by: one connection for all companies, message types filtered at the provider, almost no work per message, positions stored at most once a minute per vessel, ETA comparison at most every 5 minutes per vessel, reconnect backoff 1 s to 5 min, a cap with the soonest arrivals first (the rest are logged, not dropped silently).
- **Never overwrites**, and only for a **confirmed** vessel (MMSI typed or confirmed, AIS speaking for that MMSI): AIS opens a problem when its declared ETA disagrees. Tests: `apps/api/test/ais-watch.db.test.ts`.
