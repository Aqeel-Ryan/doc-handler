---
screen: Payment terms (optional, on Settings, a customer's page and the quotation)
path: /settings, /customers/<id>, /rfqs/<id>
who: Only the Owner switches it on, sets the company policy and writes a customer's terms. Coordinators read a customer's terms and choose terms on a quotation.
updated: 2026-12-04
---

# Payment terms

Verified against the code on 2026-12-04.

## What this screen is for

Payment and credit terms are optional. A company switch, **Offer payment terms on quotations** in Settings, turns them on, and it is off to start with. While it is off there are no credit fields anywhere, nothing is required, and the quotation and its PDF carry no payment terms. While it is on, stating terms on a quotation is still the coordinator's choice: a quotation can always go out with none.

## What you can do here

1. **Switch it on (Owner).** In Settings, section **Payment terms**, tick **Offer payment terms on quotations**. The company policy appears: **Standard terms offered (days, separated by commas)** (0, 7, 15, 30, 45, 60 to start with), **Default for a new customer** (payment in advance to start with), **Most days a coordinator may offer a customer with no terms of their own** (0 to start with, which means no credit unless the Owner sets days on the customer), and an optional credit cost (see 6). Press **Save settings**.
2. **Give a customer terms (Owner).** Open the customer. The **Payment terms** card has **Terms** (none set, payment in advance, payment on delivery or credit), **Credit days**, **Credit limit** with its **Currency of the limit**, a **Note** and a **Review date**. All are optional. Press **Save payment terms**. A coordinator can read the card but not change it.
3. **Choose terms on a quotation (coordinator).** Where you confirm the markup, **Payment terms** offers **No payment terms**, **In advance**, **On delivery** and **Credit**. For credit, **Days of credit** lists the standard days up to the days that customer may have (the customer's own days; the company's most when they have none). The form starts with the customer's own kind of terms, or the company's default for a new customer, but **No payment terms** is always there.
4. **More than allowed is refused.** If the days are more than the customer may have, Spot says: "More days than this customer may have. The Owner sets the days this customer may have on the customer record." There is no approval step: ask the Owner to change the customer.
5. **Read the limit warning.** When the customer has a credit limit and this quotation plus their other open and won quotations is over it, the quotation shows a warning: "This product does not know what has been paid; the figure counts open and won quotations only." Open means sent and not past its validity; won means accepted. Other currencies are converted with the company's exchange rates; with no rate for a pair, the warning says the comparison could not be made. It is only a warning: nothing is blocked.
6. **Credit cost (optional, Owner).** Tick **Credit costs money: raise the suggested markup when credit is offered** and give the percent per 30 days. When you choose credit, the suggested markup rises by that percent times the days over 30, shown with its working ("Credit for 45 days adds 2.25 points to the suggested markup"). It is only a suggestion: you still confirm the markup.

## What Spot never does here

- It never shows a credit field, or states terms, while the switch is off.
- It never puts the credit limit, the note or the review date on the PDF or in an email.
- It never blocks a quotation because of a limit, and it does not know what has been paid.
- It never lets a coordinator write a customer's terms or change the policy.
- It never sends anything by itself.

## Things people ask

**What do the PDF and the email say?** Only terms you chose: "Payment in advance", "Payment on delivery" or "Payment within 30 days", in English, Arabic or both (Arabic: الدفع خلال 30 يومًا). The email gets a line "Payment terms: ...". A company's own email wording can place it with {{payment_terms}}; without it the line is added at the end, and only when terms are stated.

**Why can I not choose Credit?** The customer has no credit days of their own and the company's most is 0, or the Owner has not set days. Ask the Owner.

**What if I switch it off again?** Terms already on old quotations are kept but never shown: the PDF and the screens say nothing of them.

**Can the standard list change?** Yes, in Settings. Customers keep their own days, but only days in the list can be chosen.

## Related screens

Settings, Customers, Compare and choose, and the quotation, Markup rules.

<!-- verified against: apps/web/components/features/settings/SettingsForm.tsx, customers/CustomerView.tsx, quotation/Quotation.tsx; apps/api/src/modules/settings/settings.controller.ts, customers/customers.controller.ts, quotation/quotation.controller.ts; packages/quoting/src/quotation/terms.ts, service.ts, templates.ts; packages/quoting/src/pdf/html.ts; packages/intake/src/service/customer-terms.ts; packages/db/migrations/0001_spot.sql, 0024_payment_terms.sql -->
