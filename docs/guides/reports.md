---
screen: Reports
path: /reports
who: Only the Owner.
updated: 2026-12-05
---

# Reports

Verified against the code on 2026-12-05.

## What this screen is for

How each person who works RFQs is doing, as numbers only, over a date range: RFQs handled, time to quote, win rate, lost reasons, markup and how freight partners answer. There is one row for each coordinator (and for an Owner marked as also a coordinator), a row for the whole company, and a table by freight partner.

## What you can do here

1. Choose the first and last day and press **Show**. The default is the last 30 days; at most a year.
2. Read the row of each person. Under the table each figure is explained in one line.

What each figure means:

- Every figure is about the RFQs **taken in** during the range and assigned to the person today. A day is the company's day, in its time zone.
- **Taken in** is those RFQs. **Handled** is those that have had a quotation sent or have been closed (won, lost, expired or cancelled).
- **Time to quote** is from the RFQ being taken in to the first quotation sent, in **working hours** (the company's working days, hours and holidays), as the median and how many RFQs it covers.
- **Win rate** is won divided by won plus lost, over the RFQs decided so far. Expired and cancelled are not decisions.
- **Lost reasons** are how many lost RFQs gave each reason.
- **Markup** is the average markup on cost of the quotations that were sent (each sent version counts once), how many that is, and how many were below the company's minimum when made.
- **Partner response**: of the partners asked (the first request to a partner on an RFQ), how many answered at all, and the median working hours to the first answer.

## What Spot never does here

- It never shows a customer, an RFQ reference, an RFQ, a price of any one RFQ or a link into an RFQ: counts, medians, averages and percentages only.
- It never advises on prices: it reports figures, nothing more.
- It never shows this page to anyone but the Owner. The Admin, managers and coordinators are refused.

## Things people ask

- **Why is a person's RFQ missing after it was passed on?** Figures follow the person who has the RFQ today.
- **Why are recent RFQs not in the win rate?** Only decided RFQs count.

## Related screens

Policy, Audit log.

<!-- verified against: apps/web/app/(app)/reports/page.tsx, packages/outcome/src/service/reports.ts -->
