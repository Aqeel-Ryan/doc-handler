---
screen: Compare and choose, Quotation
path: /rfqs/<id> (the "Compare and choose" and "Quotation" sections of the RFQ page)
who: Everyone who can open the RFQ can read it. Owner, the assignee, or anyone while the RFQ is unassigned can change it.
updated: 2026-12-03
---

# Compare and choose, and the quotation

## What this screen is for

"Compare and choose" puts every partner price side by side in the company currency and says what each one prices and what it leaves out, for the RFQ's Incoterm and for whether our customer is the buyer or the seller. You choose one option. "Quotation" then adds the markup on cost, makes the PDF and writes the draft mail to the customer. Nothing is sent until you press Send.

## What you can do here

1. **Compare the prices.** Press **Compare the prices**. The tick marks the cheapest option that is complete, eligible and carries no warning from its own sender. It is only a tick.
2. **Choose a complete option.** Press **Choose this option**.
3. **Choose an incomplete option.** An option is incomplete when something the Incoterm makes ours (origin or destination charges) was not priced. It is never suggested and never ranked above a complete option. You may still choose it: press **Choose this option**; a panel lists what is not priced, for example "Destination charges are not priced", each with a box "I understand this is not priced and will be stated as not included". **Choose with this acknowledgement** stays off until every box is ticked. The timeline records who acknowledged what.
4. **Make the quotation.** The selling price is the priced cost plus the markup, as usual. For an incomplete option the quotation says what is not included, one line per part: "Destination charges not included" (Arabic: رسوم الوجهة غير مشمولة) and "Origin charges not included" (رسوم المنشأ غير مشمولة), in the mail and on the PDF, in the language(s) of the quotation. Spot never says that something is included when it was not priced.
5. **Confirm the markup on cost.** Press **Use this markup** or type one. Beside it Spot shows the selling price, the margin of the selling price and the profit.

6. **Read the exchange-rate line.** When a partner's price is in another currency, the row under the price says which rate it rests on, for example "USD to QAR 3.64, as of 3 Dec, entered by Sara". If a rate is older than the company's limit (7 days to start with; see [exchange-rates.md](exchange-rates.md)), the row also shows a warning: "Exchange rate USD to QAR is 12 days old (limit 7): check it." The option is still compared, ranked and choosable. The same warning is shown on the quotation draft when the chosen option used that rate. It is for you only: it is never on the PDF or in the mail. A price in a currency with no rate at all is not ranked, and the row says so.

7. **Answer the coverage question.** When the partner's quote does not say where its rate stops, pressing **Choose this option** first asks once: "Does this rate cover delivery to <destination>?" (Arabic: هل يشمل هذا السعر التسليم إلى ...؟). **Yes** is recorded with your name and the time, and the timeline says so. **No** asks "Where does the rate stop? (type the place)": pick the place from the list (Spot never guesses it), and Spot opens the second-lane review; the option is still chosen. The question is not asked again for the same option, and never when the quote states its coverage.
8. **A quote that says it stops short.** When a partner's own words say the rate stops before the destination (for example "up to Jebel Ali only"), Spot opens the second-lane review by itself when you compare, once, and puts one alert in the bell of the person who has the RFQ. The review is shown on this screen with the partner's words and the place. The review screen itself comes in the next round: for now there is nothing more to do about it here.

## What Spot never does here

- It never lets you choose an option that is not eligible: expired; via a hub when the customer asked for direct only; routing not stated when the customer asked for direct only; leaving before the cargo is ready; arriving after the date it is needed. An acknowledgement does not change that.
- It never lets you choose an option whose freight is unpriced.
- It never sends anything by itself.

## Things people ask

**Why can I choose an incomplete option now?** Sometimes the customer pays the destination themselves. You say so by acknowledging it, and the quotation says it too.

**A partner gave me a price by phone. How do I say what it covers?** In "Partner prices", **Enter a quote by hand**: tick **The price covers** (origin, freight, destination) and add charge lines if you have them. See [partner-prices.md](partner-prices.md).

**Why does Spot ask whether the rate covers delivery?** Because the partner did not say where the rate stops, and a quotation to the customer should not promise delivery nobody priced. Your answer is kept with your name.

**Why is a hand-entered price still incomplete?** Under this Incoterm something is ours to pay that is neither ticked nor given as a charge line.

## Related screens

Partner prices (same page), Markup rules, Settings, Email templates (the quotation mail can use `{{exclusions}}`; without it the exclusion lines are added at the end).

<!-- verified against: apps/web/components/features/compare/Compare.tsx, quotation/Quotation.tsx, sourcing/Sourcing.tsx; packages/quoting/src/service/compare.ts (chooseOption), compare/ack.ts, compare/components.ts (comparedPrice), quotation/service.ts, pdf/html.ts; packages/sourcing/src/service/replies.ts -->
