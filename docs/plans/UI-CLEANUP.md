---
type: plan
status: current
summary: "Inventory of every sidebar entry and screen panel before the UI clean-up round: one plain sentence each, who uses it, how often, and the decision (keep, move to Records, merge, remove)."
known-issues:
  - "Written before any change in the round (25 Nov 2026); the 'after' state is in the report at the end of the round and in docs/plans/ui-cleanup/COMPARE.md."
  - "Items marked FLAG could not be described in one plain sentence a forwarder would understand; each says what was done with it."
aliases: ["UI cleanup"]
tags: [marsa/ui]
---
# UI clean-up: inventory (Step 0)

Rule used: if one plain sentence a forwarder would understand cannot describe it, it is merged, hidden in a secondary place, or removed. Frequency: **daily**, **occasional**, **admin**. Before screenshots: `docs/plans/ui-cleanup/before/` (desktop, EN, Owner and an Operations user).

## A. Sidebar, as it was

Everyone sees one block of daily links, then one collapsed group per department they cover (an Owner or Manager sees all four groups), then "Setup", Help, the tour box and the user menu.

| Entry | One plain sentence | Who | How often | Decision |
|---|---|---|---|---|
| Inbox | Mail that arrived and what to do with it. | Sales, Documentation, Operations | daily | **Keep** (Main). Booking-request mails become their own item type here. |
| Tasks | Everything waiting for me to act on (badge = needs action). | everyone | daily | **Keep** (Main). |
| My jobs / All jobs | The jobs in my department now. | everyone | daily | **Keep** as "Jobs" (Main). The plain-count badge goes. |
| Today | A morning list of shipments needing action. | Documentation, Operations, Customs | daily | **Merge** into Home (the logo) and Tasks; no sidebar entry. Its badge was a plain count. |
| Insights | Reports on volumes, delays and money. | Owner, Manager, Sales manager | occasional | **Move to Records** as "Reports". |
| Sales > Quotes | Customer enquiries and their quotes. | Sales | daily | **Keep** (Main, Sales roles only). |
| Operations > Bookings | Client requests to book, and pushing them to the carrier system. | Operations, Transport | occasional | **Move to Records**, renamed "Booking requests", shown only when a carrier-system adapter other than the built-in one is on, or a request is open. |
| Operations > Shipment files | The documents of a shipment. | Documentation, Operations, Customs | daily | **Move to Records**. Inside a job they are the Documents step. |
| Operations > Tracking | Where shipments that are moving are. | Operations, Transport | daily | **Keep** (Main). |
| Customs > Customs / Sanctions | The declarations I prepare / the sanctions check. | Customs | daily / occasional | Customs list stays in Main for the Customs department; Sanctions **Records**. |
| Accounts > Invoices / Receivables / Supplier invoices | What to invoice, what is owed to us, what we owe. | Accounts | daily | Invoices stays in Main for Accounts; Receivables and Supplier invoices **Records**. |
| Setup (13 entries: Freight partners, Destination tariff, Rate sheets, Margin rules, Quote archive, Air freight settings, Quotation branding, Customs rules, Hauliers, Expected documents, Get started, Demo scenarios, Plan and usage) | Lists and rules set up once. | Owner, Manager, some department leads | admin | Lists people look things up in (partners, tariff, rates, quote archive, hauliers, customs rules) go to **Records**; settings and rules (margin rules, air settings, branding, expected documents, plan, get started, demo) go to a **Settings** group at the bottom, Owner and Manager only. |
| Help | How to use MARSA. | everyone | occasional | **Keep** at the bottom. |
| "New here?" tour box | A two-minute tour for a new user. | new users | once | **Keep** (can be closed). |
| User menu: Account, Settings, Team and roles, Audit log, language, Sign out | My details, company settings, who can do what, what was changed. | everyone / Owner | occasional / admin | **Keep.** |
| Alerts, Review | (removed last round; reached from Tasks.) | | | done |

## B. Screens

| Screen | Panel / card / badge | One plain sentence | Who, how often | Action |
|---|---|---|---|---|
| **Home (Today)** | Greeting and subtitle | Says who I am and the date. | all, daily | keep (shorter) |
| | Three count chips (action / pending / completed) | How many things are in each list below. | daily | **remove** (the badge in Tasks says it) |
| | "Action required" list with Review/Open | Jobs that need me, with the next thing to do. | daily | **keep** as "What needs me now" (top tasks) |
| | "Pending" list | Things I sent and am waiting for. | daily | **merge** into Tasks |
| | "Completed" list | What I finished today. | occasional | **move to Reports** |
| | Search box | Find a shipment or customer. | daily | **merge** into the one search box on Jobs |
| | (missing) | Jobs at risk: delays, holds, deadlines in 48 hours. | daily | **add** |
| **Jobs list** | Four number tiles (To check / In progress / Paused / Closed) | Counts of the list below by state. | daily | **remove** (the list has the same filters) |
| | Tabs "In departments now / Handed on" | Jobs I hold, jobs I passed on. | daily | keep |
| | "To do / All" switch, filter, sort | Narrow the list. | daily | keep; filter and sort go under "More" |
| | Activity feed | Latest things that happened on these jobs. | occasional | **move** under "More details" |
| | Search | Find by job number or customer. | daily | **keep, one box, finds a job by any reference** |
| **Job page** | Reference + status pill | The job and where it is. | daily | keep |
| | Customer, route, cargo, containers, weight, incoterm, dates, email (9 fields) | What the customer asked for. | daily | keep the first four; the rest **move to "More details"**; empty ones hidden |
| | Documents card, Open the shipment file | Which documents arrived and whether they match. | daily | **becomes the Documents step**; the shipment file opens inside the job |
| | "What happened" timeline | History of the job. | occasional | **move to "More details"** |
| | Department stepper (right) | Where the job is in this department. | daily | **replace** by one step bar across the top |
| | Hand to / Hand to a specific person / Note | Pass the job to the next department. | daily | keep as the step's one primary action area |
| | Allocation card | Who in Sales owns the enquiry. | Sales managers | keep, in the Enquiry step |
| | Follow-up messages, late requests, paused banner | Messages to send, changes asked late, "customer asked to stop". | daily | keep inside the step they belong to |
| **Shipment file page** | Header with 3 references, cut-off strip, risk line | What it is and the next deadline. | daily | the job's reference only; file/booking/B-L refs go under "References" |
| | Tabs Documents / People / Timeline / Tariff lookup | Parts of the file. | daily / occasional | Documents and Timeline stay; **People, Tariff lookup go under "More"** |
| | Sanctions screening card | Check the parties against sanctions lists. | occasional | **move under "More"** (a hit still raises a task) |
| | Documents received + Add document + problems list | The documents and what disagrees. | daily | keep (Documents step) |
| | "Shipment reference" box | Internal reference and edit. | admin | **move to "More details"** |
| **Review** | Progress bar, four-step bar, values list, problems | Confirm what MARSA read, then settle problems. | daily | keep; wording made plain (Section D) |
| **Tracking** | "Track any shipment" box | Look up any container or B/L on a public site. | occasional | keep, under "More" |
| | Port events button | Events imported from the port. | occasional | **move to Records > Reports** |
| | Vessel position (live) + MMSI + map | Where a ship is, by its identification number. | occasional | **FLAG**: "MMSI" is jargon. Keep as "Find a vessel on the map", the number field labelled "Vessel number (9 digits)", under "More" |
| | (missing) | The shipments that are moving now. | daily | **add** as the main list |
| **Tasks** | Four segments, rows, recent activity panel | Things to act on, by kind. | daily | keep; the activity panel **moves under "More"** |
| **Inbox** | Mail list, job pane, allocate control | Read the mail, link it to a job. | daily | keep |
| **Quotes** | Four number tiles, Mine/Unallocated, activity | Enquiries and their quotes. | daily | tiles **removed**, activity under "More" |

## C. Flagged: could not be described in one plain sentence
- **Port events** (Tracking). Needs to know what a "port event" is. Moved to Reports; label kept as "Port updates imported from the port".
- **MMSI / vessel position (live)**. See above.
- **Pre-notification** (Tracking step). Labelled "Tell the port before the container arrives" with the technical name in small text.
- **"Detect the carrier"** in Track any shipment. Becomes "Shipping line (we find it for you)".
- **Expected documents** (Setup). Becomes "Documents we expect per job type", in Settings.
- **"Check now / Read again / Re-read"** on documents. Becomes one "Check again".
