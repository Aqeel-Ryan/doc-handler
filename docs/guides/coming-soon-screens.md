---
screen: Rate sheets, Destination tariff, Margin rules, Archive
path: /rate-sheets, /destination-tariff, /margin-rules, /archive
who: Everyone signed in can open them. They are placeholder pages: there is nothing to do on them yet.
updated: 2026-12-03
---

# Coming screens: Rate sheets, Destination tariff, Margin rules, Archive

Verified against the code on 2026-12-03.

## What this screen is for

These four entries sit under "Records" in the left menu (with Customers and Partners). Each opens a page with one sentence saying what it will hold. They hold no data and have no buttons today.

## What you can do here

1. **Read what each one will be.**
   - **Rate sheets**: "Rate sheets will hold your own price lists, so a quotation can use them without waiting for a partner's reply."
   - **Destination tariff**: "The destination tariff will hold the duties and local charges at the destination, to add to a quotation."
   - **Margin rules**: "Margin rules will hold how much you add to a partner's price, by customer, lane or mode."
   - **Archive**: "The archive will hold RFQs that are won, lost, expired or cancelled, so you can find them later."
2. **Nothing else.** There is nothing to type, save or import.

## What Spot never does here

- It does not store or apply margins, tariffs or own rates yet.
- It does not archive RFQs yet; won, lost, expired and cancelled RFQs are simply not on the RFQs board.
- It does not send anything.

## Things people ask

**Where do I set my margin?** Not yet. A "Default margin (%)" field exists in Settings (Owner only), but nothing uses it until quotations are built.

**Where do I enter our own rates?** Not yet. For now, prices come from partners ("Partner prices") and are entered or corrected by hand there.

**Where do I find a lost RFQ?** The Archive is not built yet.

**When will they come?** In later build rounds; the pages themselves do not give dates.

**Who will manage them later?** Not decided in the app. The plan says coordinators manage rate sheets, and the Owner manages the destination tariff and margin rules, but that is not yet enforced on screen.

**Is "Design system" in the menu?** No. There is a page at /design that shows the app's colours and parts; it is not linked from the menu and is not for daily work.

## Related screens

RFQs, Partners, Customers, Settings, Partner prices.

<!-- verified against: apps/web/app/(app)/rate-sheets/page.tsx, destination-tariff/page.tsx, margin-rules/page.tsx, archive/page.tsx, design/page.tsx, components/ui/index.tsx (ComingPage), components/layout/Sidebar.tsx; packages/access/src/permissions.ts (rates.manage, tariff.manage, margin.manage); docs/plans/SPOT-PLAN.md (decisions, second batch) -->
