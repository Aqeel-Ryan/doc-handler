---
screen: Exchange rates
path: /exchange-rates (and "Warn when an exchange rate is older than (days)" in Settings)
who: Everyone who works RFQs can read the rates. The Owner and coordinators enter them. Only the Owner changes the age limit in Settings.
updated: 2026-12-04
---

# Exchange rates

Verified against the code on 2026-12-04.

## What this screen is for

When partners quote in different currencies, Spot puts every price in the company's quotation currency so the prices can be compared. It uses the rates on this screen, and only these. **Spot never fetches rates: you enter them.** Each rate has the day it is for (**As of**), who entered it and when.

**A price in a currency with no rate cannot be compared (it is not ranked).** The comparison says which rate is missing.

## What you can do here

1. **Read the rates.** The table shows the latest rate of each pair of currencies: the pair, the rate (for example "USD 1 = QAR 3.64"), the **As of** day, the age, **Entered by**, the note, and a **Stale** tag when the rate is older than the company's limit.
2. **Enter a rate.** Under **Enter a rate** choose **From** and **To** currencies, type the **Rate**, check the **As of** day (today to start with; it cannot be in the future) and, if you like, say where it came from (for example "QCB 3 Dec"). Under the form Spot writes the rate out as you type ("USD 1 = QAR 3.64") so you can see it is the right way round. Press **Save the rate**.
3. **Correct a rate.** A rate is never changed. Enter it again for the same day: the latest entry wins, and the earlier one stays in the history, marked as replaced.
4. **Read the history.** Under **History**, open a pair to see every entry with who entered it and when.
5. **Set the age limit (Owner).** In Settings, **Warn when an exchange rate is older than (days)**: 1 to 365, 7 to start with.

## What Spot does with an old rate

A rate older than the limit (a rate exactly at the limit is still fine) is still used. It shows **Stale** here, and the comparison shows a warning on every option whose price rests on it: "Exchange rate USD to QAR is 12 days old (limit 7): check it." The same warning is on the quotation draft when the chosen option used that rate. The warning never stops anything: the option is still ranked, can still be chosen, and the quotation can still be sent. It is never on the PDF or in the mail to the customer.

If a price needs two rates (for example EUR to USD, then USD to QAR), the warning appears when either one is old.

## What Spot never does here

- It never fetches or guesses a rate.
- It never changes or deletes a rate you entered.
- It never uses one company's rates for another.

## Things people ask

**Which rate does a price use?** The newest one for that pair whose day is on or before today. If only the opposite pair is entered (QAR to USD when the price needs USD to QAR), Spot divides by it. If neither is there, it goes through USD when both currencies have a rate to USD.

**Can I see which rate a price used?** Yes: on the comparison, under the price, with the day and who entered it.

**I entered a rate by mistake.** Enter the right one for the same day. The wrong one stays in the history, marked as replaced.

**Why is a currency missing from the list?** The list holds the main currencies of freight and the Gulf's neighbours. A currency that is not on it cannot be entered yet.

**Why does the comparison say a rate is missing?** The price is in a currency with no rate to the quotation currency. Enter it here and compare again.

## Related screens

Compare and choose, Quotation (both on the RFQ page), Settings.

<!-- verified against: apps/web/components/features/fx/ExchangeRates.tsx, apps/web/lib/fx.ts; apps/api/src/modules/fx/fx.controller.ts; packages/quoting/src/fx/*.ts, compare/build.ts, quotation/service.ts (fxWarnings); packages/db/migrations/0017_fx_rates.sql -->
