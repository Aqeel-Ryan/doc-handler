---
screen: My weekly LCL list
path: /account/lcl-digest
who: Coordinators, and an Owner the Admin marked as also a coordinator. Each person sees only their own switch, address and lists. Everyone else gets "not found".
updated: 2026-12-07
---

# My weekly LCL list

Verified against the code on 2026-12-07.

## What this screen is for

A weekly list of your own LCL RFQs that you quoted or won, to send to one colleague inside the company. Spot only prepares the text. You read it, open it as a draft in your own mailbox and press Send yourself. This page holds your switch (on or off), the colleague's address, and the lists Spot prepared.

Spot asks you about it once, the first time you make a quotation for an LCL RFQ: "Do you want a weekly list of your own LCL RFQs, quoted and won, to send to one colleague?" with the answers **Yes, prepare it each week** and **No, leave it off**. Until you answer, it is off and the page says you are asked the first time you make a quotation for an LCL RFQ. The link **My weekly LCL list** on the Account page appears only after you have answered.

## What you can do here

1. **Give the address.** When the answer is yes, type the address of a colleague in **Who should the weekly list go to? A colleague's address inside the company.** and press **Save the address**. Only a registered colleague or an address on one of the company's own domains is accepted; any other address is refused. Until there is an address nothing is prepared, and the page says so.
2. **Change the switch.** While Aqeel is switched on for your company, the page shows your answer and says "To change this answer, ask Aqeel." Ask Aqeel (for example "turn on my weekly LCL list" or "stop the LCL list"): Aqeel shows a card and your own press on the card changes it. Aqeel changes only the switch; the address is always typed on this page. While Aqeel is switched off, the page itself has the two answers to choose from, and the choice is saved at once.
3. **Read your weekly lists.** Under **Your weekly lists** each list shows its subject, how many RFQs are in it, when it was prepared, the address it is for and the text. A list is prepared once for each finished week (Monday to Sunday, in the company's time zone), only when you were on and had an address, and only when you quoted or won at least one LCL RFQ of your own that week. A week with nothing to list makes no list. If there is none yet the page says "No list has been prepared yet."
4. **Open a list as a draft.** Press **Open as a draft in my mailbox**. The text goes into the Drafts of your own mailbox. Open your inbox, read it and press **Send** yourself. If you have not connected your own mailbox and allowed managing mail, the page says "Connect your own mailbox and allow managing mail first."
5. **Hear that a list is ready.** One alert, "Your weekly LCL list is ready", is written when a list is prepared; its button **Open my weekly list** opens this page.

## What the list holds

Your own LCL RFQs only (the ones assigned to you), grouped by lane. For each: the reference, whether it was quoted or won, the volume in cbm, the weight in kg, the ready date and the stage (the list says not stated where the RFQ has no volume, weight or ready date). It holds no price, no customer name, no cost and no markup.

## What Spot never does here

- It never sends the list. Nothing leaves Spot until you press Send on the draft in your own mailbox.
- It never sends to an address outside the company, and never takes the address from a mail or from Aqeel.
- It never includes another person's RFQs, and never shows your switch, address or lists to anyone else.
- A list never carries a price.

## Things people ask

**Why does the page say I will be asked later?** You have not yet made a quotation for an LCL RFQ, so Spot has not asked.

**I said yes but nothing was prepared.** Spot needs an address inside the company, and a finished week in which you quoted or won an LCL RFQ of your own.

**The page says the address is no longer inside the company.** The colleague's address no longer belongs to the company. Set it again with **Save the address**; no list is prepared for the old address and **Open as a draft in my mailbox** stays off until you do.

**Who can ask Aqeel to change it?** You can, for your own switch only. Aqeel never changes another person's answer.

**Can Spot send the list for me?** No. A person presses Send.

## Related screens

Account, Alerts, My choices, Aqeel, Inbox.

<!-- verified against: apps/web/app/(app)/account/lcl-digest/page.tsx, components/features/account/LclDigestView.tsx, components/features/choices/LclDigestAsk.tsx, app/(app)/account/page.tsx, lib/alerts.ts; apps/api/src/modules/choices/lcl-digest.controller.ts, choices.controller.ts; packages/outcome/src/service/lcl-digest.ts; packages/kernel/src/choices.ts -->
