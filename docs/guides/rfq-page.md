---
screen: The RFQ page
path: /rfqs/<id>
who: Anyone who may see the RFQ: coordinators (their own RFQs, unassigned ones and ones they created, forwarded, requested or passed on) and a manager (their coordinators' RFQs). Nobody changes an RFQ here: the work is in the Inbox's RFQ pane. A manager decides an approval addressed to them here.
updated: 2026-12-13
---

# The RFQ page (details and timeline)

Verified against the code on 2026-12-13 (round 7.4).

## What this screen is for

One RFQ's details and its history, to read. All the work on an RFQ happens in the Inbox, in the RFQ pane, step by step beside its mail (see the guide "The RFQ pane"); this page changes nothing. Open it with **Details and timeline** at the top of the pane, by pressing a reference on the page **RFQs**, from a manager's **Approvals** page, or from the Archive. An RFQ you may not see shows the plain "not found" page.

## What you can read here

0. **The way back.** At the top left is a back link. When you came from the pane (**Details and timeline**) it says **Inbox** and brings you back to that RFQ's pane. When you came from the page **RFQs** (or any other way) it says **RFQs** and returns to that list, on the tab the RFQ belongs to (**Ongoing**, **Won** or **Lost**).
1. **The header.** The big word is the RFQ reference. Under it is the customer, or "No customer yet". The pill at the right is the status. Pills can say **Sender not verified** (Spot could not check who really sent the mail), **Possible duplicate** and **Image read: confirm**.
2. **Notices.** A possible duplicate says "Possible duplicate of {reference}: same customer, route and shipment within 14 days. Freight partners are not asked until you decide." with "It is with {name}." or "Nobody has it yet." Only the other RFQ's reference and the name of its person are shown, nothing else of it and no link. A held RFQ says why it is held.
3. **The work on this RFQ.** If the RFQ is yours to work, a card says that all the work happens in the inbox, step by step, beside its mail, with the button **Open in the inbox**: it opens the RFQ's pane on its next step. An unassigned RFQ you may claim has the same button; you claim it in the pane.
4. **The lanes and the facts.** The Lane card (or "Lanes" when there are two) shows the mode, From, To, the equipment and the transshipment choice (Direct only, Via a hub, or Transshipment is acceptable). **The facts** shows goods, weight, volume, Incoterm, whether your customer is the buyer or the seller, cargo ready, needed by and pieces. **Check before you send** lists dangerous goods, reefer, out of gauge and any flags. **What Spot took as read** lists the assumptions Spot made; **Still to ask the customer** lists open questions.
5. **Who has it.** **Assigned to** names the person, or "Nobody yet". It also shows how the RFQ arrived, who requested or forwarded it, and the contact.
6. **Parties named on the shipment.** The consignee, the shipper and the notify party, read only here (they are changed in the pane).
7. **A manager's approval.** When an approval was asked for, its card shows what is waiting and why. Only the manager it is addressed to sees **Approve** and **Decline** (see the guide "Manager's approval").
8. **The timeline.** Each line has the time, what happened (for example RFQ created, Assigned, Claimed, Passed on, Details changed, Customer picked, A mail arrived, Draft written) and who did it, or the tag **Automatic**.
9. **Going back.** At the bottom, **Open in the inbox** (for those who work RFQs) or **Back to approvals** (for a manager).

## What Spot never does here

- Nothing is sent from this page and nothing about the RFQ is changed here: no claim, no pass on, no edit, no drafts. That is all in the RFQ pane in the Inbox.
- It never shows a coordinator an RFQ that belongs to another coordinator.

## Things people ask

**Where did the buttons go (Edit details, Claim, the drafts, the partner prices)?** Into the RFQ pane in the Inbox, as its steps. Press **Open in the inbox**.

**Can a manager change an RFQ here?** No. A manager reads it, and approves or declines what is addressed to them.

**Why do I not see Open in the inbox?** You have no inbox (a manager), or the RFQ is not yours to work (for example you passed it on).

**What does an unconfirmed customer name stop?** A quotation draft. You confirm the name on the step **Check the request** in the pane (**Confirm** beside the customer name).

## Related screens

Inbox, RFQs, The RFQ pane, Manager's approval, Archive.

<!-- verified against: apps/web/app/(app)/rfqs/[id]/page.tsx, components/features/rfqs/{Lanes,RfqParties}.tsx, approvals/ApprovalCard.tsx, lib/rfq.ts, lib/pane.ts (paneHref), lib/roles.ts; the back link reads ?from=inbox -->
