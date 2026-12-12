---
screen: Set up your company
path: /setup
who: Only the Admin and the Owner. The Admin gets 3 questions, the Owner 5. Anyone else who opens the address is sent to their own home page.
updated: 2026-12-13
---

# Set up your company (the first questions)

Verified against the code on 2026-12-13 (round 7.4).

## What this screen is for

A few short questions that set up a new company. The Admin's questions are the technical set-up; the Owner's are the company's policy. Each answer sets a setting that already exists on a normal page (System set-up or Policy), nothing more. MARSA does not build workflows: the way an RFQ moves is the same for every company, and these questions only switch the optional parts on or off.

Until the person has answered or skipped, a line at the top of every page says "Set up your company with a few short questions." with the button **Start the questions**. It shows only to the Admin and the Owner.

## What you can do here

1. **Start.** Press **Start the questions** (or open the address /setup). If the company has Aqeel switched on, Aqeel asks one question at a time ("Question 1 of 3") and you move with **Next** and **Back**. If Aqeel is off, the same questions are on one plain page. Aqeel's part here is a fixed script: no model is called.
## The questions

2. **The Admin's three questions.**
   - Does your team share one mailbox for incoming requests? Type its address (leave it empty if there is none). This is the common mailbox address on System set-up, Integrations. The mailbox itself is connected afterwards on Mailboxes.
   - Will managers use MARSA to read their coordinators' RFQs and approve prices? Yes switches managers on.
   - Before a booking confirmation goes to a partner, should the coordinator be asked whether to send the company's protection document first? Yes switches the partner protection document on.
3. **The Owner's five questions.**
   - Which days does your team work? Sunday to Thursday, or Monday to Friday.
   - Which currency do your quotations use? US dollar, Euro, UAE dirham, Qatari riyal or Saudi riyal.
   - What default markup on cost, in percent, should MARSA start from? A number from 0 up to, not including, 100. Leave it empty to set none.
   - Do you offer payment terms on quotations? Yes or no.
   - How long should MARSA wait for partner replies? 1 day (24 hours), 2 days (48 hours) or 3 days (72 hours).
4. **Someone who is both.** A person who holds both the Admin's and the Owner's permissions gets both sets, the Admin's first, each question once. Today every account has one role, so in practice the Admin sees 3 questions and the Owner 5.
## Answering, checking and saving

5. **Not sure.** Every question has **Not sure, leave it off**. It saves nothing and the setting stays as it was.
6. **Check before anything is saved.** Press **Check my answers** (on the last question in Aqeel's version). A card **Check your answers** lists, for each answer, what it will be set to and what it is now. Press **Confirm and save**, or **Back** to change. Nothing is saved before **Confirm and save**.
7. **Skip.** **Skip for now** saves nothing and the line at the top goes away. The questions can be started again from the address /setup.
8. **After saving.** The page says "Done. Your answers are saved." with next steps: **Connect your mailboxes** (the Admin), **Open the Policy page** (the Owner) and **Go to my page**. Every answer can be changed later on its usual page.

## What is not asked here, and where it is set

The questions leave out Send, sanctions, security and cost settings on purpose. These stay on their own pages: working hours and time zone, blocked countries, approval rules, minimum margin, exchange rates and holidays (the Owner's Policy page); company domains, two-step sign-in for everyone, the mail gateway, the hourly send limit, the sanctions list age, image reads per day and Aqeel's limits (the Admin's System set-up). Each person's own switches (footer, weekly list and similar) are asked once, when they come up. People are added on Team and mailboxes on Mailboxes; neither is a question here.

## What Spot never does here

- It saves nothing until you press **Confirm and save**.
- It never changes a setting that is not one of the eight above: the server builds the change from your answers and sends it through the same checks and audit entry as the normal pages.
- It does not touch Send, sanctions, coverage or the order of the checks.
- It does not ask a model to decide anything.

## Things people ask

**I skipped. Can I do it later?** Yes, open /setup, or change each setting on its own page.

**Do I have to answer all of them?** No. A question left as Not sure saves nothing.

**Where did my answer go?** Into the setting the question names, for example the Owner's markup answer is the default markup on the Policy page. The change is in the audit log.

**Why do I not see the line at the top?** You answered or skipped, or you are not the Admin or the Owner.

**Does the Owner see the Admin's questions?** No. Only a person who holds both permissions sees both sets.

## Related screens

System set-up, Policy, Mailboxes, Team, Aqeel.

<!-- verified against: packages/kernel/src/onboarding.ts, apps/web/lib/onboarding.ts, apps/web/app/(app)/setup/page.tsx, components/features/settings/Onboarding.tsx, components/layout/OnboardingNotice.tsx, apps/api/src/modules/settings/settings.controller.ts (onboarding routes), docs/records/ONBOARDING-SETTINGS.md, docs/DECISIONS.md 71 -->
