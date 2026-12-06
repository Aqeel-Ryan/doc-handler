---
screen: Settings
path: /settings
who: Coordinators, and an Owner the Admin marked as also a coordinator. Everyone else is sent to their own page (the Owner to Policy, the Admin to Team).
updated: 2026-12-05
---

# Settings

Verified against the code on 2026-12-05.

## What this screen is for

A coordinator's own settings: the company's place aliases, the words people write for a place and the place each one means. Company policy is the Owner's (Policy); how the system runs is the Admin's (Team, Mailboxes, Domains, Integrations, Security, Caps).

## What you can do here

1. **Read the place aliases.** Written as, Means, and where it came from: Starter, Confirmed or Added by hand. A place you confirm on an RFQ is NOT added here: Spot learns it (see What Spot has learned) and suggests it after 3 agreeing reviews from 2 requests. A new company starts with a set of starter names.
2. **Add one.** Fill **Written as** and **Place code** (two letters then three, for example QAHMD) and press **Add place name**. **Remove** takes one off.
3. **Open the sanctions lists.** The link under the aliases shows the lists and how old they are.

## What Spot never does here

- It never lets the Owner, a manager or the Admin change place aliases: they are the coordinators'.
- Settings never send anything.

## Things people ask

**Why is a place name here that I never added?** New companies start with a set of starter names, and names confirmed before places were learned stay here.

**Where are the working hours, markup and payment terms?** In Policy, which only the Owner opens. Ask the Owner.

**Where do I connect my mailbox?** Mailboxes in the same menu.

## Sanctions lists and open matches

**Sanctions lists** (a link at the bottom of this page for coordinators; "Sanctions lists" under Set-up for the Admin; "Sanctions reviewers" under Policy for the Owner) shows the lists the company loaded, their age and the blocked countries. The Admin loads the list files; nobody else does. The Owner sees **Sanctions reviewers**: the coordinators, each with a switch; only the people named there can clear a possible match ("Nobody is named yet, so no match can be cleared" is shown when none is). A named reviewer also sees **Open sanctions matches**: every possible match still waiting, for RFQs (including the consignee, shipper and notify party named on them), customers and freight partners, each with the two decisions, "Not the same party" and "Confirmed match", with a note of at least 10 characters. A reviewer sees the match and the RFQ's reference as text, not a way into a colleague's RFQ. A coordinator who is not a reviewer sees "Nobody is named to review sanctions matches yet. Ask the Owner to name a reviewer." or "Only a person the Owner named can decide this." Managers and the Admin never clear a match. It is a name check, not clearance.

## Email templates

The Owner opens **Email templates** from the Policy page: the wording of the emails Spot drafts, with a placeholder in double curly brackets where a detail goes, and a way to restore the built-in wording. Nobody else changes them.

## Related screens

Policy, Mailboxes, Team, Account.

<!-- verified against: apps/web/app/(app)/settings/page.tsx, settings/sanctions/page.tsx, components/features/settings/PlaceAliases.tsx, components/features/sanctions/*; apps/api/src/modules/settings/settings.controller.ts, sanctions/sanctions.controller.ts -->
