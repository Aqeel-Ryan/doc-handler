---
screen: Reports
path: /reports
who: Only the Owner.
updated: 2026-12-05
---

# Reports

Verified against the code on 2026-12-05.

## What this screen is for

How each person who works RFQs is doing, as numbers only, over a date range: RFQs handled, time to quote, win rate, lost reasons, markup, how freight partners answer, and the sanctions matches opened, cleared and confirmed. There is one row for each coordinator (and for an Owner marked as also a coordinator), a row for the whole company, a table by freight partner and a small box of sanctions counts.

## What you can do here

1. Choose the first and last day and press **Show**. The default is the last 30 days; at most a year.
2. Read the row of each person. Under the table each figure is explained in one line.

What each figure means:

- Every figure is about the RFQs **taken in** during the range. A day is the company's day, in its time zone.
- **Each act is credited to the person who did it.** Time to quote and markup go to whoever **sent** the quotation. Won, lost and expired go to whoever **held** the RFQ when it closed. A request to a partner goes to whoever sent it. An act nobody can be named for (for example an RFQ nobody held when it closed) is credited to nobody, and is not in the company row either.
- **RFQs handled** counts a person once for each RFQ they ever held, even if it was passed on later; the company row counts each RFQ once. Who held an RFQ, and when, is read from its timeline (assigned, claimed, passed on, given back). An RFQ with no such entry falls back to its current assignee.
- **Time to quote** is from the RFQ being taken in to the first quotation sent, as a median and how many RFQs it covers, shown twice in each cell: **Working** hours (the company's working days, hours and holidays) and **Calendar** hours (the clock, nights and weekends included).
- **Win rate** is won divided by won plus lost, over the RFQs decided so far. Expired and cancelled are not decisions.
- **Lost reasons** are how many lost RFQs gave each reason.
- **Markup** is the average markup on cost of the quotations that were sent (each sent version counts once), how many that is, and how many were below the company's minimum when made.
- **Partner response**: of the partners asked (the first request to a partner on an RFQ), how many answered at all, and the median hours to the first answer, in working hours and in calendar hours.
- **Sanctions matches**: how many were opened, cleared (not the same party) and confirmed in the range, by the day each happened, for the whole company; each person's cell shows the ones they cleared or confirmed. Counts only: no RFQ, party or list.

## What Spot never does here

- It never shows a customer, an RFQ reference, an RFQ, a price of any one RFQ or a link into an RFQ: counts, medians, averages and percentages only (the sanctions boxes are counts, with no RFQ link).
- It never advises on prices: it reports figures, nothing more.
- It never shows this page to anyone but the Owner. The Admin, managers and coordinators are refused.

## Things people ask

- **Why does an RFQ count for two people?** The figure RFQs handled counts every person who held it; the quotation counts for whoever sent it and the outcome for whoever held the RFQ at the end.
- **Why are recent RFQs not in the win rate?** Only decided RFQs count.

## Related screens

Policy, Audit log.

<!-- verified against: apps/web/app/(app)/reports/page.tsx, packages/outcome/src/service/reports.ts -->
