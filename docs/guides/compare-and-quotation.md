---
screen: Compare and choose, Quotation
path: /inbox (the RFQ pane, steps Compare prices, Set the price and Send the quotation)
who: Coordinators (and an Owner marked as also a coordinator) in their own RFQ pane. The assignee, or anyone while the RFQ is unassigned, can change it.
updated: 2026-12-08
---

# Compare and choose, and the quotation

Verified against the code on 2026-12-08.

## What this screen is for

In the RFQ pane in the Inbox, the step **Compare prices** puts every partner price side by side (the pane widens over the reading area for it) in the company currency and says what each one prices and what it leaves out, for the RFQ's Incoterm and for whether our customer is the buyer or the seller. You choose one option. The step **Set the price** then adds the markup on cost, makes the PDF and writes the draft mail to the customer, and **Send the quotation** holds the draft and its Send. Nothing is sent until you press Send.

## What you can do here

1. **Compare the prices.** The comparison opens by itself once a partner price is in; press **Compare again** when new prices arrive. The mark **Lowest price** is on the cheapest option that is complete, eligible and carries no warning from its own sender. The other options are ranked below it, each with how much dearer it is. It is only a mark: nothing is chosen for you.
2. **Choose a complete option.** Press **Choose this option**.
3. **Choose an incomplete option.** An option is incomplete when something the Incoterm makes ours (origin or destination charges) was not priced. It is never marked Lowest price and never ranked above a complete option. You may still choose it: press **Choose this option**; a panel lists what is not priced, for example "Destination charges are not priced", each with a box "I understand this is not priced and will be stated as not included". **Choose with this acknowledgement** stays off until every box is ticked. The timeline records who acknowledged what.
4. **Make the quotation.** The selling price is the priced cost plus the markup, as usual. For an incomplete option the quotation says what is not included, one line per part: "Destination charges not included" (Arabic: رسوم الوجهة غير مشمولة) and "Origin charges not included" (رسوم المنشأ غير مشمولة), in the mail and on the PDF, in the language(s) of the quotation. Spot never says that something is included when it was not priced.
5. **Confirm the markup on cost.** Press **Use this markup** or type one. Beside it Spot shows the selling price, the margin of the selling price and the profit.
5a. **Payment terms (only while switched on in Policy).** Next to the markup, **Payment terms** starts with nothing chosen. You pick **No payment terms**, **In advance**, **On delivery** or **Credit** with **Days of credit** from the company's standard list, up to the days the customer may have; the draft cannot be made until you pick. The customer's standing terms are shown beside it as a fact, not selected. Terms you choose are on the PDF and in the email, in the quotation's language; the credit limit and the customer's note never are. If the customer has a credit limit and this quotation plus their other open and won quotations is over it, you see a warning here (never on the PDF or the email). The markup never moves because of credit. While the switch is off none of this appears. See [payment-terms.md](payment-terms.md).

6. **Read the exchange-rate line.** When a partner's price is in another currency, the row under the price says which rate it rests on, for example "USD to QAR 3.64, as of 3 Dec, entered by Sara". If a rate is older than the company's limit (7 days to start with; see [exchange-rates.md](exchange-rates.md)), the row also shows a warning: "Exchange rate USD to QAR is 12 days old (limit 7): check it." The option is still compared, ranked and choosable. The same warning is shown on the quotation draft when the chosen option used that rate. It is for you only: it is never on the PDF or in the mail. A price in a currency with no rate at all is not ranked, and the row says so.

7. **Confirm the coverage of every quote you choose.** Pressing **Choose this option** shows how Spot read the coverage ("Port to port", "Stops at Jebel Ali", or "Coverage not stated (taken as the lane asked)"), the partner's own sentence quoted when there is one, and asks once: "This rate covers delivery to <destination>?" (Arabic: هل يشمل هذا السعر التسليم إلى ...؟). The answer the reading suggests is highlighted, so one click confirms it: reaching the destination or not stated is suggested **Yes**; a rate that is limited, excludes delivery or covers to a different place is suggested **No, it stops at…** with that place filled in. **Sometimes no answer is suggested:** when the rate does not clearly stop short but the partner's sentence has limiting words (up to, only, until, ex, not included, excluded, on-carriage, for consignee's account, port-to-port, CY; حتى، لغاية، فقط، غير مشمول، لا يشمل، باستثناء، مستثنى، على حساب المرسل إليه، من ميناء إلى ميناء، النقل اللاحق، ساحة الحاويات) or names a place other than the lane's destination (its origin does not count), neither button is highlighted, the sentence is highlighted, and you read it and answer. Your answer is then not noted as an override. Only the partner's coverage sentence is checked, not the rest of the mail, and a place is detected only when it is written like a place the reference list (or, in Arabic, Spot's list of place names or your aliases) knows. The suggestion is only a suggestion: **your click** is what is recorded, with your name, the time, the suggestion and the reading, and the timeline says so; answering differently from the suggestion is noted (flag `coverage_override`). **No** asks "Where does the rate stop? (type the place)": pick the place from the list (Spot never guesses it), and Spot opens the second-lane review; the option is still chosen. A stated stop-short still opens the review by itself at comparison time (a No on it does not open a second one). The question is not asked again for the same quote, even after comparing again.
8. **A quote that says it stops short.** When a partner's own words say the rate stops before the destination (for example "up to Jebel Ali only"), Spot opens the second-lane review by itself when you compare, once, and puts one alert in the bell of the person who has the RFQ. The review is shown on this screen with the partner's words and the place. The review screen itself comes in the next round: for now there is nothing more to do about it here.

9. **Compare an RFQ with two lanes.** Above the table the lanes are named ("Lane 1: Shanghai → Jebel Ali · Lane 2: Jebel Ali → Doha"). An option is either a **Through rate** (one quote that prices both lanes) or **one quote per lane**: the table reads "Lane 1: Han River, USD 1,200 + Lane 2: Gulf Haulage, USD 400 = USD 1,600". Spot builds every through quote and every pairing of a lane-1 quote with a lane-2 quote (one quote per partner per lane, the newest); at most 12 options are compared, and the screen says when more were left out. A quote that waits for a person to say which lane it prices is left out, and a note says "N quotes wait for a lane assignment". If one lane has no price yet, no option is built and a note names the lane.
10. **Read what the two lanes add up to.** The price is the sum in the company currency (no exchange rate on a part: the option is not ranked). Valid until is the EARLIEST of the quotes. Transit is the sum of both when both are stated, with the note "Transfer time between lanes is not included" (a through rate has no such note); if one is not stated, no total is shown. Each leg's routing is shown; **direct only** makes any via-hub leg ineligible. If lane 2 leaves before lane 1 arrives (when both dates are known) the option is not eligible: "Lane 2 leaves on ..., before lane 1 arrives on ...". A warning from the sender of either quote means the option is never the tick.
11. **Incoterm across two lanes.** Origin charges are lane 1's, destination charges are the LAST lane's, freight is the freight of both; a charge a quote lists at the lane join (lane 1's destination, lane 2's origin) is never added. A part that is ours to pay and that nobody priced makes the option incomplete, never cheaper. Our destination tariff may fill a destination gap at the final destination only, and says so. A quote that stops short of ITS lane's destination makes the option incomplete; stopping at the lane join is fine.
12. **The coverage question on two lanes.** Each quote of the option is asked about the destination of the lane it prices (lane 1: the place where the lanes join; lane 2 or a through rate: the final destination), one question after the other; **Choose this option** sends all the answers together (an array of answers in question order).
13. **The quotation for two lanes.** The cost is the option's price and there is one selling price. The PDF lists both legs (service, from, to, equipment, and each leg's transit time and the total when both are stated); the routing "Direct" or "Via transshipment" per leg only when you tick it. The draft mail lists both legs under the price. Neither shows the cost, a partner name, the markup or a rate-sheet name. The validity is the earliest.

## What Spot never does here

- It never lets you choose an option that is not eligible: expired; via a hub when the customer asked for direct only; routing not stated when the customer asked for direct only; leaving before the cargo is ready; arriving after the date it is needed. An acknowledgement does not change that.
- It never lets you choose an option whose freight is unpriced.
- It never sends anything by itself.

## Things people ask

**Why can I choose an incomplete option now?** Sometimes the customer pays the destination themselves. You say so by acknowledging it, and the quotation says it too.

**A partner gave me a price by phone. How do I say what it covers?** In "Partner prices", **Enter a quote by hand**: tick **The price covers** (origin, freight, destination) and add charge lines if you have them. See [partner-prices.md](partner-prices.md).

**Why does Spot ask whether the rate covers delivery?** Because the partner did not say where the rate stops, and a quotation to the customer should not promise delivery nobody priced. Your answer is kept with your name.

**Why is a hand-entered price still incomplete?** Under this Incoterm something is ours to pay that is neither ticked nor given as a charge line.

## Prices read from an image

A partner price that was read from a photo or a scan is **Not confirmed** in the comparison until a person confirms its figures in the RFQ pane (the step **Ask the partners**). Until then the option is not eligible: it shows the reason *Read from an image: confirm the figures before this can be chosen*, it is never marked Lowest price, and Choose is refused. After the confirmation (and a new comparison) it is an ordinary option.

## Related screens

Partner prices (same page), Markup rules, Policy, Email templates (the quotation mail can use `{{exclusions}}` and, for two lanes, `{{legs}}`; without them the lines are added at the end).

<!-- verified against: packages/quoting/src/compare/lanes.ts, compare/build.ts (two lanes), compare/choose-coverage.ts, compare/coverage-limits.ts; apps/web/components/features/compare/Compare.tsx, quotation/Quotation.tsx, sourcing/Sourcing.tsx; packages/quoting/src/service/compare.ts (chooseOption), compare/ack.ts, compare/components.ts (comparedPrice), quotation/service.ts, pdf/html.ts; packages/sourcing/src/service/replies.ts -->
