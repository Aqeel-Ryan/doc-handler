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

## Your company's data, to keep (the dataset export)

At the bottom of this page the Owner can download **the company's own data as one ZIP file** (decision 47: each company's data is kept clean and structured so the company can use its own dataset for AI later; nothing is pooled across companies).

- The file holds one CSV sheet per table (RFQs, lanes, outcomes with their reasons, quotations, partner quotes, customers, partners, rates, reviews, the timeline and more), a `dictionary.csv` that says what every column is (unit or currency, code list, UTC instant or company day, whether it is personal data), a `manifest.json` (schema version, row counts, a sha256 for each file, the export time in UTC, the company's time zone, the code-list versions) and a short README.
- **This is the one place the Owner holds RFQ-level data.** The screens and reports stay aggregate, and the Owner still sees no RFQ in the app (role definitions); decision 47 gives the Owner this export of the company's own dataset, and nothing else changes.
- **Never in the file:** the text of any mail (partner replies, drafts, sent mail, Aqeel messages), anything the model wrote, passwords, keys and sign-in data, sanctions lists, attachments and mail identifiers. What goes in is decided column by column in `packages/db/dictionary/export-classes.json`: `export` as it is, `export_pseudonym` as a stable pseudonym (for example the customer's address on an RFQ becomes `p_...`, an HMAC under a random key made for each download and kept nowhere: the same inside one download, different in the next), `export_opt_in` only when you tick **Also include names, email addresses, phone numbers and typed notes**, and `never`.
- Only the Owner can download it (the Admin, managers and coordinators are refused). It is limited to three downloads an hour, and every download is recorded in the audit log (who, when, which classes, how many rows).
- The file is built inside your company's own data only: another company's rows cannot appear in it. A table of more than 200,000 rows is refused with a plain message (the file is built in memory).
- **Old labels are low-confidence.** For RFQs that closed before outcomes were enforced, the outcome row was filled in by a migration or a safety net (`how = system`, `recorded_by` `system:migration` or `system:integrity`) with a default reason, a missing close date was filled from other dates, and `UK` became `GB`. Train on `how = hand` or `mail` labels where you can.
- The same data dictionary for the whole product is `docs/records/DATA-DICTIONARY.md`.

## Things people ask

- **Why does an RFQ count for two people?** The figure RFQs handled counts every person who held it; the quotation counts for whoever sent it and the outcome for whoever held the RFQ at the end.
- **Why are recent RFQs not in the win rate?** Only decided RFQs count.

## Related screens

Policy, Audit log.

<!-- verified against: apps/web/app/(app)/reports/page.tsx, packages/outcome/src/service/reports.ts -->
