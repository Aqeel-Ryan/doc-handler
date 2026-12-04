---
screen: Settings
path: /settings
who: Everyone signed in can read it. Only the Owner can change anything. A coordinator sees the fields switched off, and does not see "Assignment rules".
updated: 2026-12-04
---

# Settings

Verified against the code on 2026-12-03.

## What this screen is for

How your company works in MARSA Spot: who sees which RFQs, working hours, waiting times, defaults, safety checks, sign-in rules, company domains, holidays, assignment rules and place names. It is one page with sections one under another, not tabs. The left menu lists it under Settings.

## What you can do here (Owner)

Sections 1 to 5 (and the payment terms) save together with one **Save settings** button under them ("Saved" confirms). Domains, holidays, assignment rules and place names save on their own buttons.

1. **Who sees which RFQs.**
   - **Visibility**: "Each coordinator sees their own RFQs and the unassigned ones" or "Every coordinator sees every RFQ". The Owner always sees all.
   - **Common mailbox address**: the shared address customers write to (for example rfq@yourcompany.com). Connect its mailbox on the Mailboxes screen. Spot only reads it.
   - **Alert when an RFQ is unclaimed for (working hours)**: 1 to 240 hours, 4 to start with. The same time applies to a card under Mail that needs a person: past it, the Owner is alerted once.
2. **Working days and hours.** Tick the days (Friday and Saturday are off to start with), set **Starts** and **Ends**, and the **Time zone**. Waiting times and alerts count only these hours.
3. **Sales defaults.** **Default markup on cost (%)** (with what it comes to on a cost of 1,000.00: the sell price, the margin of the sell price and the profit), **Wait for partner replies (hours)** (1 to 720, 48 to start with; it sets the deadline on "Partner prices"), **Volumetric divisor (cm³ per kg)** (1000 to 20000, 6000 to start with: air freight is charged on the greater of the actual weight and the volume divided by this number, so with 6000 one cbm counts as 166.667 kg), **Quotation currency** (three letters) and **Quotation valid for (days)** and **Warn when an exchange rate is older than (days)** (1 to 365, 7 to start with; see [exchange-rates.md](exchange-rates.md)). The markup is only a suggestion on the quotation: a person confirms it. Payment terms are their own section (see 3a).
3a. **Payment terms (optional).** The switch **Offer payment terms on quotations** is off to start with. While it is off nothing about credit appears anywhere. When you tick it, the company policy appears: **Standard terms offered (days, separated by commas)**, **Default for a new customer**, **Most days a coordinator may offer a customer with no terms of their own** (0 to start with), and the optional **Credit costs money...** switch with **Credit cost (percent per 30 days)**. A customer's own terms are set on the customer's page. See [payment-terms.md](payment-terms.md).
4. **Safety checks.** **Sanctions lists are too old after (days)**; the switch "Coordinators may clear a sanctions hit" (off: only the Owner and people the Owner names as sanctions reviewers on the Team screen); and the read-only "Blocked countries" list (empty to start; editing it arrives later).
5. **Sign-in and mail.** The switch "Require two-step sign-in for everyone", and the tick "Our mail arrives through a mail gateway" (tick it when a gateway sits in front of your mailboxes: Spot cannot then tell who really sent a mail, so mail from inside the company goes to a person).
6. **Company domains.** Type a domain such as yourcompany.com and press **Add domain**. Mail from these domains counts as inside the company. A public webmail domain such as gmail.com is refused ("That is a public webmail domain, not a company one."). Remove one with its x button.
7. **Holidays.** Choose a **Day**, optionally a **Note (optional)**, press **Add holiday**; **Remove** takes one off. Waiting times skip these days. It saves at once.
8. **Assignment rules** (Owner only). Press **Add a rule**. Each rule has Mode (Any mode or one of five), **From country**, **To country** (two letters each, or empty for any), **Cargo type**, **Assign to** (an active person) and an **On** tick. Use the arrow buttons to **Move up** or **Move down**, **Remove** to delete, and **Save the rules**. When nobody is named in the mail, the first rule from the top that fits gives the RFQ to that coordinator. A rule that names nothing fits every RFQ. If no rule fits the RFQ stays unassigned. Known problem: the Cargo type choices "General cargo" and "Dangerous goods" are not accepted by the server when you save; "Reefer" and "Out of gauge" work.
9. **Place names.** The words your people write for a place and the place each means (Written as, Means, Where it came from: Starter, Confirmed or Added by hand). A place a coordinator confirms on an RFQ is added here by itself. The Owner can **Remove** one, or fill **Written as** and **Place code** (two letters then three, for example QAHMD) and press **Add place name**. Coordinators can read the list only.

## Sanctions lists and open matches

**Settings > Sanctions lists** shows the lists you loaded (the Owner loads them), their age and the blocked countries. At the top, the Owner and the people the Owner named as reviewers see **Open sanctions matches**: every possible match still waiting, for RFQs (including the consignee, shipper and notify party named on them), customers and freight partners (for example after a partner import), each with a link to the RFQ, the customer or the partners page and the two decisions, "Not the same party" and "Confirmed match", with a note of at least 10 characters. It is a name check, not clearance.

## What Spot never does here

- A coordinator cannot change any setting; the server refuses it.
- Settings never send anything.
- Assignment rules never override the person named in the mail, the mailbox the mail arrived in, or the customer's account owner; those come first.
- The blocked countries list is empty and cannot be edited from this screen yet.

## Things people ask

**Who gets a new RFQ?** In order: the person named in an inside colleague's mail; the owner of the coordinator mailbox it arrived in; the customer's account owner; the first matching assignment rule; nobody (unassigned, any coordinator can claim).

**How do I let coordinators see every RFQ?** Set Visibility to "Every coordinator sees every RFQ" and save.

**Why do working hours matter?** The unclaimed-RFQ alert counts only working hours. The partner-reply deadline and the reminders to partners count working hours too.

**Can I add gmail.com as my company domain?** No, public webmail domains are refused.

**What does "Require two-step sign-in for everyone" do?** Each person's Account page then says the company requires it and asks them to set it up, and does not offer to turn it off. It does not stop anyone from signing in: nothing blocks a person who has not set it up.

**Why is a place name here that I never added?** Places confirmed on an RFQ are added automatically, and new companies start with a set of starter names.

## Related screens

Team, Mailboxes, Account, Customers, Partner prices.

<!-- verified against: apps/web/app/(app)/settings/page.tsx, components/features/settings/SettingsForm.tsx, AssignmentRules.tsx, PlaceAliases.tsx; apps/api/src/modules/settings/settings.controller.ts; packages/intake/src/service/assignment.ts, unclaimed.ts, chase.ts; packages/db/migrations/0001_spot.sql (defaults) -->
