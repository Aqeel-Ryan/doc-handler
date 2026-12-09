---
screen: Policy
path: /policy
who: Only the Owner. Everyone else gets the plain not-found page.
updated: 2026-12-07
---

# Policy

Verified against the code on 2026-12-05.

## What this screen is for

How your company works in MARSA Spot: waiting times, working days and hours, markup, when a manager's approval is needed, payment terms, quotation terms, holidays and assignment rules. The Owner sets policy and does no technical set-up; the Admin sets up the system (see System). One page with sections one under another.

## What you can do here

The sections above Holidays save together with one **Save policy** button ("Saved" confirms). Holidays and assignment rules save on their own buttons.

1. **Waiting times.** **Alert when an RFQ is unclaimed for (working hours)**: 1 to 240, 4 to start with. The coordinators are told once; nobody else is. A mail that only looks like a request raises no alert.
2. **Working days and hours.** Tick the days (Friday and Saturday are off to start with), set **Starts** and **Ends**, and the **Time zone**. Waiting times and alerts count only these hours.
3. **Sales defaults.** **Default markup on cost (%)**, **Wait for partner replies (hours)**, **Quotation currency**, **Warn when an exchange rate is older than (days)** and **Volumetric divisor (cm³ per kg)** (6000 to start with). The minimum markup per mode is set on the Markup rules page. The markup is only a suggestion on the quotation: a coordinator confirms it. A quotation's validity is not a company setting: it starts at the partner's validity and the coordinator gives the date.
4. **When a manager's approval is needed.** **Approve the markup on a quotation**: Never (the start), When the markup is below the minimum, or Always; and **Remind the manager once after (working hours)**. It applies only while the Admin has switched Managers on and a coordinator has a manager. The approval step itself is in the RFQ pane (see "Manager's approval").
5. **Payment terms (optional).** **Offer payment terms on quotations** is off to start with; ticked, the policy appears: **Standard terms offered (days, separated by commas)** and **Most days a coordinator may offer a customer with no terms of their own**. These only limit what a coordinator can pick; nothing is pre-selected. A customer's standing terms are set on the customer's page. See payment-terms.
6. **Blocked countries.** The company's own list, empty to start; Spot ships no list. The Owner adds a country by its two-letter code (**Country code (two letters)**, **Add country**) and takes one off with **Remove**; each change saves at once and is audited. A route or party in a listed country opens a sanctions review.
7. **Holidays.** Choose a **Day**, optionally a **Note (optional)**, press **Add holiday**; **Remove** takes one off. Waiting times skip these days. It saves at once.
8. **Assignment rules.** Press **Add a rule**: Mode, **From country**, **To country**, **Cargo type**, **Assign to** (an active coordinator) and an **On** tick; **Move up** or **Move down**; **Save the rules**. When nobody is named in the mail, the first rule from the top that fits gives the RFQ to that coordinator. A rule that names nothing fits every RFQ; if none fits the RFQ stays unassigned.

Links on the page: **Email templates** and **Sanctions reviewers**. The Owner also has Customers (standing terms only), Markup rules, Destination tariff, Reports and the Audit log in the menu.

## What Spot never does here

- It never lets a coordinator, a manager or the Admin change policy; the server refuses it.
- It never shows the Admin any of these fields.
- Policy never sends anything.
- Assignment rules never override the person named in the mail, the mailbox the mail arrived in, or the customer's account owner; those come first.

## Things people ask

**Who gets a new RFQ?** In order: the person named in an inside colleague's mail; the owner of the coordinator mailbox it arrived in; the customer's account owner; the first matching assignment rule; nobody (unassigned, any coordinator can claim). Never the Owner, a manager or the Admin, unless the Admin marked the Owner as also a coordinator.

**Why can the Owner not see RFQs?** The Owner reads numbers per person, not RFQs. An Owner the Admin marks as also a coordinator works their own and unassigned RFQs like a coordinator.

**Why do working hours matter?** The unclaimed-RFQ alert counts only working hours, and so do the partner-reply deadline and the reminders to partners.

## Related screens

System, Team, Markup rules, Destination tariff, Customers, Reports, Audit log.

<!-- verified against: apps/web/app/(app)/policy/page.tsx, components/features/settings/PolicyForm.tsx, AssignmentRules.tsx; apps/api/src/modules/settings/settings.controller.ts; packages/db/migrations/0035_roles.sql -->
