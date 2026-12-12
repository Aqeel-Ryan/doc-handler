---
screen: Outcome (in the RFQ pane)
path: /inbox (the RFQ pane, step Customer’s answer, and the closed step)
who: Coordinators (and an Owner marked as also a coordinator), in the RFQ pane; changing the outcome needs the RFQ to be yours (or unassigned).
updated: 2026-12-13
---

# Outcome (in the RFQ pane)

Verified against the code on 2026-12-13 (round 7.4).

## What this screen is for

The **Outcome** card in the RFQ pane in the Inbox, on the step **Customer’s answer** (and on **Closed**, to read and reopen). It is not on the steps before the quotation was sent. It records how the RFQ ended: the customer accepted (won), the customer said no or went quiet (lost), the quotation ran out (expired), or it was cancelled. You can also pause an RFQ, and reopen one that was closed by mistake. For a won RFQ the pane moves on to the steps **Protection document**, **Booking confirmation** and **Hand-over**, where the **Booking** card takes over (see the guide "Booking").

## What you can do here

0. **Where the buttons are.** On **Customer’s answer**, while the quotation is sent and the customer has not answered yet, the buttons are folded under **Manage RFQ** at the bottom of the pane: **Lost**, **Pause** and **Cancel** (there is no **Customer accepted** there). When the customer has answered, the card is on the step itself, with **Customer accepted** as well.
1. **Record that the customer accepted.** Press **Customer accepted**, then **Yes, record it**. The sent quotation becomes accepted and the RFQ is closed as won.
2. **Record a loss.** Press **Lost**, choose a reason from the list (price, timing, competitor, never answered, customer cancelled the shipment, we could not serve it, duplicate, another reason), add a note if you like, then **Record as lost**. A reason is required.
3. **Pause.** Press **Pause**, optionally say why, then **Pause it**. Unsent drafts to partners and the customer are withdrawn and nothing is chased until you press **Resume**.
4. **Cancel.** Press **Cancel**, optionally choose a reason, then **Yes, cancel it**. Unsent drafts are withdrawn.
5. **Tell partners.** After a stop, the card says "Tell these partners: ..." with the names of partners who were asked for a rate and have not answered. Spot cannot call a sent request back; you write to them.
6. **Reopen.** On a closed RFQ press **Reopen**, add a note if you like, then **Yes, reopen it**. The old outcome stays under "Earlier outcomes". A won RFQ can be reopened even after a hand-over document was used; the card then says "If a hand-over sheet was already used, tell the team." and the timeline says so.
7. **After won: the Booking card.** On a won RFQ the **Booking** card is on the won steps of the pane. It holds the optional partner protection document, the booking confirmation to each partner, and, once a booking confirmation was sent, the four hand-over documents **For operations (PDF)**, **For operations (CSV)**, **For accounts (PDF)** and **For accounts (CSV)**. There is no hand-over sheet button on this card any more. See the guide "Booking".

## What Spot never does here

- It never sends anything from this card. Reminders to the customer are drafts that you read and send from the drafts list.
- It never decides for you. Only a quotation that ran out with no answer is closed by Spot itself (as expired); everything else is your click.
- The hand-over documents are internal, for your team only, and are headed "Internal: do not send to the customer". Nothing is booked or sent from them.

## Things people ask

**Why must I give a reason for a lost RFQ?** So the Archive can show why RFQs are lost.

**Does Spot remind the customer?** It writes a reminder draft after the company's waiting time (counted in working hours), at most two, and never on a day off. You send it or not. You also get an alert two days before the quotation runs out.

**What happens when a quotation runs out?** If there was no answer by its validity date the RFQ is closed as expired and you get an alert.

**The customer asked to cancel by mail.** The RFQ is paused and the card asks you to confirm the cancellation or resume it.

**Can I undo a cancel or a loss?** Yes, with **Reopen**. Drafts that were withdrawn stay withdrawn; write them again.

**Why can I not see the buttons?** The RFQ is not yours. You can read the card but not change it.

## Related screens

The RFQ pane, Booking, Compare, choose and quotation, Archive, Alerts

<!-- verified against: packages/outcome/src/service/{outcome,handover,aftersales}.ts, apps/api/src/modules/outcome/outcome.controller.ts, apps/web/components/features/outcome/Outcome.tsx, components/features/inbox/pane/{StepPane,StepContent}.tsx, apps/worker/src/main.ts -->
