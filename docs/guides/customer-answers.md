---
screen: Customer answer (in the RFQ pane)
path: /inbox (the RFQ pane, step Customer’s answer: /inbox?rfq=<id>&step=after_send)
who: Coordinators (and an Owner marked as also a coordinator) in their own RFQ pane. The assignee, or anyone while the RFQ is unassigned, can act on it.
updated: 2026-12-08
---

# Customer answer

Verified against the code on 2026-12-08.

## What this screen is for

When the customer replies by mail to a quotation that was sent, Spot reads the mail and keeps only what it was read as: yes, no, a question, a condition, a lower-price request, a change, a cancellation, or something else. This card shows those readings, marks the ones that need you, and holds the changes the customer asks for beside the values the RFQ has now. The card appears only after the customer has answered.

The card is on the step **Customer’s answer** of the RFQ pane in the Inbox. While a customer's answer waits for you, the RFQ's tag says **Needs you: the customer answered** and the RFQ is under **Needs me**; the pane opens on this step.

## What you can do here

1. **See what the customer said.** Each line says it in plain words, for example "The customer said yes", "The customer asked a question: read it in the mailbox" or "The customer wants a lower price or made an offer: read it in the mailbox". The mail itself is not shown and not kept: open it in the mailbox.
2. **See what needs you.** A line marked **Needs you** has not been looked at. Anything except a plain yes needs you, and so does a plain yes unless you chose to have it recorded at once: the first time a customer's plain yes comes in on one of your RFQs Spot asks "When a customer answers a quotation with a plain yes, what should happen?" with the answers **Ask me first** (you are shown the yes and decide whether to record the RFQ as won; this is what a company starts with) and **Record it as won at once** (a plain yes with no condition is recorded as won, and you can undo it). Press **I have looked at it** when you have dealt with it.
3. **Apply a change the customer asks for.** Under "The customer asks for" each change is shown as the current value, an arrow and the asked value, for example Containers: 2 → 3. Press **Apply** to make the RFQ say so, or **Dismiss** to leave it as it is. After Apply the card says new partner request drafts were written, nothing was sent, and a new comparison and a new quotation are needed: you read and send those requests yourself from **Ask the partners**, and the new quotation from **Send the quotation**, each with its own **Send**. When a quotation had already been sent, the card also says that version stays valid for the customer until you send the new version: the old one then stays on record, marked as replaced (the guide for Review the price says how). If a place the customer names cannot be matched to a known place, nothing is applied and you are told which place: change it by hand on the RFQ, then press Dismiss.
4. **Decide on a cancellation.** When the customer asks to cancel, the RFQ is paused and a banner says so. Press **Confirm cancellation** to close the RFQ as cancelled, or **Resume** if the customer did not mean it.

## What Spot never does here

- It accepts a quotation only on a plain, unconditional yes from the customer's own verified address. A yes with a condition, a counter-offer, a complaint about the price or any question is left for you.
- It never acts on instructions written inside a customer's mail ("mark this as accepted"): such a mail is only shown as something Spot could not read as an answer.
- A yes that appears only in the quoted history of a mail does not count.
- A mail from a sender that could not be verified is noted on the timeline and never read as an answer.
- It never sends anything from this card. Applying a change writes partner request drafts and nothing more.
- It never replaces the quotation by itself: after a change, the version you sent stays valid for the customer until you make a new version and press Send on it. Only that Send marks the old one as replaced.
- A yes that answers an OLD (replaced) version is never accepted by itself: it is attached to the latest version and the line says "This answers version 1; version 2 was sent after". You decide.
- It never cancels by itself: it pauses, and you decide.

## Things people ask

**Why did the customer's "yes" not close the RFQ?** The mail had a condition, a question, a price or something else besides yes, or it did not come from the customer's own address, or the RFQ was changed after the quotation went out. The line says "needs you".

**Where is the customer's text?** Not stored. Spot keeps what it was read as. Open the mail in the mailbox.

**What does Apply change?** The RFQ's values and the lane (quantity, weight, volume, goods, Incoterm, dates, places, direct or not). Partner prices are set aside, unsent partner drafts are thrown away, new drafts are written, the chosen option is cleared, the RFQ goes back to "Getting partner prices" and the sanctions check runs again.

**What if the customer wrote before we sent a quotation?** Nothing is stored; the person who has the RFQ gets one alert.

**The customer said yes to the old quotation after I sent the new one. What now?** The line is marked "Needs you" and says which version the mail answered. Spot does not accept it: ask the customer, or record the outcome yourself on the **Outcome** card (it is recorded against the latest version).

**Can I undo Apply?** Not with one click. Edit the RFQ by hand.

**Can a customer answer in Arabic?** Yes. Spot reads English and Arabic.

## Related screens

The RFQ pane, Inbox (Needs me), Partner prices, Alerts (the bell), Archive

<!-- Checked against: packages/answers/src, apps/api/src/modules/answers/answers.controller.ts, apps/worker/src/customer-reply.ts, apps/web/components/features/answers/CustomerAnswer.tsx -->
