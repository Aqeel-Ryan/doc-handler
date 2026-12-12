---
screen: The operator console
path: /operator, /operator/sign-in, /operator/companies/new, /operator/history
who: MARSA's owner only (the operator). Not for any company's people: a company person's sign-in opens nothing here, and the operator's sign-in opens nothing of a company.
updated: 2026-12-13
---

# The operator console (adding companies and setting their access period)

Verified against the code on 2026-12-13 (round 7.4).

## What this screen is for

The operator is the owner of MARSA. The operator adds companies and sets each company's access period (a start date and an end date), and sees how much each company is used. The operator never sees what a company holds: no RFQ, mail, price, customer, partner or document, and nothing about a company's people except the Admin's email address and a count of users. This is decisions 73 and 74. The console has its own address, its own sign-in and its own session, apart from the company screens.

## What you can do here

1. **Sign in.** Open /operator/sign-in. Type **Your email** and **Password**, then the 6-digit code from your authenticator app. Two-step sign-in is always required for the operator: the first time, the page shows a key to type into the app and asks for a code before it lets you in. The operator account is made on the server (`pnpm operator:create`); a lost password or authenticator is reset there too (with the reset option). There is no sign-up and no "forgot password" for the operator.
2. **Read the companies.** The page **Companies** has one row per company: name, country, the Admin's email address, the access dates, the state, how many users, how many mailboxes are connected, how many RFQs are open, won and lost (and a count of the others), the time of the last activity, and the model spend over 30 days and over all time. These are counts and dates only.
3. **Add a company.** Press **Add a company**. Fill **Company name**, **Country (two letters, for example QA)**, **The Admin's email address**, **Access starts** and **Access ends**, then press **Add the company**. The end date must be after today. A second company with the same Admin address is refused. The company and its Admin's invitation are made at once.
4. **The Admin's sign-up link.** It is never shown to the operator (it would let the operator become the Admin). It is emailed to the Admin's address when the company is added (valid 7 days). If it did not arrive or ran out, press **Send a fresh sign-up link to the Admin** beside the company: it goes to the registered address only and the earlier link stops working. Where the server has no system email, the page says the link was not emailed, and the person who runs the server prints one with `pnpm admin:invite`. The Admin opens the link, chooses a name and a password, and is then the company's Admin (see the guide "Sign up"). The Admin who loses a password uses **Forgot password?** (see the guide "Forgot password").
**Add a sample company.** Press **Add a sample company** (beside **Add a company**). Fill the same fields; **The prospect's email address** gets the one-time sign-up link by email, as for any company, and you never see it. The company is filled with made-up RFQs, partners and mail so the prospect can try the flow before connecting a mailbox. Every screen of it carries the line "Sample data: everything here is made up and nothing is sent.", no real mailbox or WhatsApp line can be connected to it, and nothing leaves it: pressing Send on a sample RFQ does the whole flow on screen and the message shows "Sample: not sent". The list marks it **Sample**; you see the flag and the counts, nothing else new. Its access dates work like any company's: when they end it is read only and then closes.

## Changing a company's access

5. **Extend.** Press **Extend** on a row, choose a new end date after the current one and after today, and press **Extend**.
6. **Suspend and lift.** **Suspend** (confirm with **Yes, suspend**) makes the company behave like an ended one until you press **Lift suspension**.
7. **End access.** **End access** (confirm with **Yes, end access**) ends the period today: mailbox reading stops now and the company's people can only look and export for 30 days. It is offered for active, not started and suspended companies.
8. **See the history.** The page **History** lists every operator action, newest first: who, what, when and which company. It cannot be changed or deleted.

## The access period: what a company's people experience

The state of a company is worked out from its dates, on the UTC calendar day. The end date is the first day without normal access.

- **Active**: from the start date up to, not including, the end date, and not suspended. Everything works.
- **Not started**: before the start date. People can sign in and look; nothing can be created or sent, and no mail is read.
- **Ended (read only)**: from the end date for 30 days. People sign in, see their RFQs and the Owner exports the company's data (on Reports). Nothing can be created, changed or sent, no mail is read, and the Inbox cannot read the mailbox. A line at the top of every page says "Your company's access period has ended. You can still look at your RFQs and export your data, but nothing can be created or sent."
- **Suspended**: the operator suspended it. It behaves like ended, with the line "Your company's access is suspended. ... Please contact MARSA."
- **Closed**: 30 days after the end date and later, whatever the suspension. Sign-in is refused with "Your company's access to MARSA Spot has ended and the account is closed. Please contact MARSA." Nothing is deleted by this.

In a read-only company a person can still sign in and out, change their own password, two-step sign-in and language, mark alerts as read, and, for the Owner, download the company's data. Nothing else can be changed. Background work that creates alerts, drafts or messages is switched off for that company.

## What a company should do when reminded

14 days, 7 days and 1 day before the end date, each active Owner and Admin gets one alert in the bell, **Your access period is ending** (for example "Your company's access to MARSA Spot ends in 7 days, on 2027-01-10. After that you can still look at your RFQs and export your data for 30 days."). To carry on, contact MARSA before the end date: only the operator can extend. If the date passes, the Owner should download the company's data from Reports within the 30 days. No email is sent for these reminders yet.

## What Spot never does here

- The operator never sees the content of any company, and no company person sees the console.
- The operator never sees or sets a password for a company person and never sees the Admin's sign-up link.
- It never deletes a company or its data: ending access only stops use.
- The history of operator actions cannot be edited or erased.

## Things people ask

**Can the operator read our RFQs or mail?** No. The console holds counts, dates, the names of companies and countries, and the Admin's email address.

**We were told our access has ended. Is our data gone?** No. For 30 days you can sign in and look, and the Owner can download everything. After that sign-in is refused; the data is not deleted by this.

**Who can extend our access?** Only the operator. Ask MARSA.

**Is two-step sign-in required for our people?** No (decision 76). It is each person's choice. Only the operator's account always needs it.

## Related screens

Sign in, Team, Reports, Alerts, Set up your company.

<!-- verified against: apps/web/app/operator/**, components/features/operator/*, lib/operator.ts, components/layout (access banner in app/(app)/layout.tsx), lib/alerts.ts; packages/kernel/src/access-period.ts, packages/access/src/access-reminders.ts, packages/access/src/operator/{account,fixed}.ts, apps/api/src/common/access.guard.ts, mail-access.ts; packages/db/migrations/0076_operator_console.sql; docs/records/rounds/ROUND-7.1-AGENT.md; docs/DECISIONS.md 73, 74, 76 -->
