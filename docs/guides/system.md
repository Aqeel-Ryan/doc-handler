---
screen: System set-up
path: /system/<id>
who: Only the Admin. Five pages: Domains, Integrations, Security, Caps and Partner protection document (described in the guide "Partner protection document"). Everyone else gets the plain not-found page.
updated: 2026-12-13
---

# System set-up

Verified against the code on 2026-12-13 (round 7.4).

## What this screen is for

How the system runs, for the Admin: company domains, the common mailbox address and the mail gateway, sign-in security, and the caps. The Admin sees no RFQ, price, markup or report, and none of those fields is on these pages. Company policy is the Owner's (see Policy). The Admin's first three questions (common mailbox address, managers, partner protection document) can be answered on the page /setup (see the Set up your company guide).

## What you can do here

1. **Domains** (Admin, Domains). Type a domain such as yourcompany.com and press **Add domain**. Mail from these domains counts as inside the company. A public webmail domain such as gmail.com is refused ("That is a public webmail domain, not a company one."). Remove one with its x button.
2. **Integrations.** **Common mailbox address**: the shared address customers write to; connect its mailbox on the Mailboxes page. The tick "Our mail arrives through a mail gateway": Spot then cannot tell who really sent a mail, so mail from inside the company goes to a person. WhatsApp comes later. Press **Save**.
3. **Security.** Two-step sign-in is each person's own choice and is off until they switch it on on their Account page (decision 76); nobody is forced, the Admin and the Owner included. The switch **Ask everyone for two-step sign-in** (off to start with) asks everyone to set it up on their Account page; it stops nobody from signing in. Known problem: the line above that switch on this page still says it is always required of the Admin and the Owner. That is old text; it is not true any more.
4. **Caps.** **Image reads allowed per day** (0 switches reading images off), **Most mails Spot sends in an hour** and **Sanctions lists are too old after (days)**; then **Aqeel, the assistant**: the switch (on to start with), questions per person per day, the most spent per person per day, days a conversation is kept, and how many model calls and what cost each person had in the last 30 days: counts only, never what was asked.

The Team page also holds the **Managers** switch, and the Mailboxes page the list of mailboxes.

## What Spot never does here

- It never shows the Admin an RFQ, a price, a markup or a report.
- It never lets anyone but the Admin change these settings.
- It never sends anything.

## Things people ask

**What does "Ask everyone for two-step sign-in" do?** Each person's Account page then says the company requires it and asks them to set it up, and they cannot turn it off. It does not stop anyone from signing in. With the switch off, each person decides for themselves.

**Who loads the sanctions list files?** The Admin, under Sanctions lists.

**I lost my authenticator.** An Admin or Owner who lost both their password and their codes asks the person who runs the server to run the reset command; it is written in the audit log.

## Related screens

Team, Mailboxes, Policy, Account, Audit log.

<!-- verified against: apps/web/app/(app)/system/[section]/page.tsx, components/features/settings/SystemForm.tsx, AqeelSettings.tsx; apps/api/src/modules/settings/settings.controller.ts; packages/access/src/mfa.ts (staffMfaEnforced is false); docs/DECISIONS.md 76 -->
