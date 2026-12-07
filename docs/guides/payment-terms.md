---
screen: Payment terms (optional, on Policy, a customer's page and the quotation)
path: /settings, /customers/<id>, /inbox (the RFQ pane, step Set the price)
who: Only the Owner switches it on, sets the company policy and writes a customer's terms. Coordinators read a customer's terms and choose terms on a quotation.
updated: 2026-12-08
---

# Payment terms

Verified against the code on 2026-12-08.

## What this screen is for

Payment and credit terms are optional. A company switch, **Offer payment terms on quotations** in Settings, turns them on, and it is off to start with. While it is off there are no credit fields anywhere, nothing is required, and the quotation and its PDF carry no payment terms. While it is on, the coordinator picks the terms on every quotation: nothing is chosen for you, not even **In advance**. **No payment terms** is an explicit choice, so a quotation can still go out with none, but you have to say so.

## What you can do here

1. **Switch it on (Owner).** In Policy, section **Payment terms**, tick **Offer payment terms on quotations**. The company policy appears: **Standard terms offered (days, separated by commas)** (0, 7, 15, 30, 45, 60 to start with) and **Most days a coordinator may offer a customer with no terms of their own** (0 to start with, which means no credit unless the Owner sets days on the customer). These are limits on what can be chosen, never a pre-selected answer. Press **Save settings**.
2. **Give a customer terms (Owner).** Open the customer. The **Payment terms** card has **Terms** (none set, payment in advance, payment on delivery or credit), **Credit days**, **Credit limit** with its **Currency of the limit**, a **Note** and a **Review date**. All are optional. Press **Save payment terms**. A coordinator can read the card but not change it.
3. **Choose terms on a quotation (coordinator).** Where you confirm the markup, **Payment terms** starts with nothing chosen (**Choose payment terms**). You pick **No payment terms**, **In advance**, **On delivery** or **Credit**. For credit, **Days of credit** lists the standard days up to the days that customer may have (the customer's own days; the company's most when they have none); it also starts with nothing chosen (**Choose the days**), not even the smallest day, and the draft button stays off until you pick one. Beside the choice Spot states the customer's standing terms as a fact ("This customer's standing terms: 30 days"); it never selects them for you. While nothing is chosen the draft button stays off and says why.
4. **More than allowed is refused.** If the days are more than the customer may have, Spot says: "More days than this customer may have. The Owner sets the days this customer may have on the customer record." There is no approval step: ask the Owner to change the customer.
5. **Read the limit warning.** When the customer has a credit limit and this quotation plus their other open and won quotations is over it, the quotation shows a warning: "This product does not know what has been paid; the figure counts open and won quotations only." Open means sent and not past its validity; won means accepted. Other currencies are converted with the company's exchange rates; with no rate for a pair, the warning says the comparison could not be made. It is only a warning: nothing is blocked.
6. **The markup does not move for credit.** Choosing credit never changes the suggested markup: there is no credit cost in Spot. (Earlier versions had an Owner setting for it; it was removed, and each company's old value was written to the audit log.)

## What Spot never does here

- It never shows a credit field, or states terms, while the switch is off.
- It never puts the credit limit, the note or the review date on the PDF or in an email.
- It never blocks a quotation because of a limit, and it does not know what has been paid.
- It never pre-selects payment terms, and never changes the markup because of credit.
- It never lets a coordinator write a customer's terms or change the policy.
- It never sends anything by itself.

## Things people ask

**What do the PDF and the email say?** Only terms you chose: "Payment in advance", "Payment on delivery" or "Payment within 30 days", in English, Arabic or both (Arabic: الدفع خلال 30 يومًا). The email gets a line "Payment terms: ...". A company's own email wording can place it with {{payment_terms}}; without it the line is added at the end, and only when terms are stated.

**Why can I not choose Credit?** The customer has no credit days of their own and the company's most is 0, or the Owner has not set days. Ask the Owner.

**What if I switch it off again?** Terms already on old quotations are kept but never shown: the PDF and the screens say nothing of them.

**Why is nothing chosen?** The coordinator picks the terms (a decision of the Owner of the product). Pick one, or **No payment terms**; the draft cannot be made until you do.

**Can the standard list change?** Yes, in Policy. Customers keep their own days, but only days in the list can be chosen.

## Related screens

Policy, Customers, Compare and choose, and the quotation, Markup rules.

<!-- verified against: apps/web/components/features/settings/PolicyForm.tsx, customers/CustomerView.tsx, quotation/Quotation.tsx; apps/api/src/modules/settings/settings.controller.ts, customers/customers.controller.ts, quotation/quotation.controller.ts; packages/quoting/src/quotation/terms.ts, service.ts, templates.ts; packages/quoting/src/pdf/html.ts; packages/intake/src/service/customer-terms.ts; packages/db/migrations/0001_spot.sql, 0024_payment_terms.sql -->
