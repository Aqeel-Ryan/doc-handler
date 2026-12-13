---
screen: Destination tariff
path: /destination-tariff
who: Everyone signed in can open them. They are placeholder pages: there is nothing to do on them yet.
updated: 2026-12-08
---

# Coming screens: Destination tariff

Verified against the code on 2026-12-08.

## What this screen is for

These entries sit under "Records" in the left menu (with Customers and Partners). Each opens a page with one sentence saying what it will hold. They hold no data and have no buttons today.

## What you can do here

1. **Read what it will be.**
   - **Destination tariff**: "The destination tariff will hold the duties and local charges at the destination, to add to a quotation."
2. **Nothing else.** There is nothing to type, save or import.

## What Spot never does here

- It does not store or apply tariffs or own rates yet. (Margins are set per coordinator now: see [margins.md](margins.md).)
- The Archive is no longer a coming page: see archive.md.
- It does not send anything.

## Things people ask

**Where do I set my margin on cost?** You confirm it on each quotation, on the step Set the price. Your default is **My default margin (%)** on Account, and the margins Spot remembers per customer are on the customer's page. See [margins.md](margins.md).

**Where do I enter our own rates?** In Rate sheets (see [rate-sheets.md](rate-sheets.md)); prices from partners come in under "Partner prices" and are entered or corrected by hand there.

**Where do I find a lost RFQ?** In the Archive (see archive.md).

**When will they come?** In later build rounds; the pages themselves do not give dates.

**Who will manage them later?** The plan says the Owner manages the destination tariff. (Rate sheets are a real screen now: the Owner and coordinators manage them.)

**Is "Design system" in the menu?** No. There is a page at /design that shows the app's colours and parts; it is not linked from the menu and is not for daily work.

## Related screens

Inbox, Partners, Customers, Settings, Partner prices, Rate sheets.

<!-- verified against: apps/web/app/(app)/destination-tariff/page.tsx, archive/page.tsx, design/page.tsx, components/ui/index.tsx (ComingPage), components/layout/Sidebar.tsx; packages/access/src/permissions.ts (rates.manage, tariff.manage, margin.manage); docs/plans/SPOT-PLAN.md (decisions, second batch) -->
