---
screen: Manager's approval
path: /rfqs/<id>
who: Coordinators (and their own manager, read only) see it; only the manager a request is addressed to decides. The Owner and the Admin see no RFQ.
updated: 2026-12-05
---

# Manager's approval

Verified against the code on 2026-12-05.

## What this screen is for

When the company has Managers switched on and a coordinator has a manager, some choices on a quotation need that manager's approval before it can be sent. The approval card sits on the RFQ page, under the quotation. A company with Managers off, or a coordinator with no manager, works as before: a markup below the minimum is only a warning, and credit beyond what the customer may have is refused.

What asks for approval (the Owner sets the first in Policy; the others follow the rules already in force):

- **The markup**: never, only when it is below the company's minimum, or always (the Owner's choice, "Approval of the markup").
- **The credit terms**: credit within the days this customer may have needs nothing. Credit beyond them (still one of the company's standard terms) needs approval instead of being refused.
- **Skipping the partner protection document** (see the guide "Booking"): when a coordinator answers No to "Send the partner protection document to <partner> first?" and has a manager, the manager has to approve; the card says "Waiting for approval by <name>." If the manager declines, the Booking card shows "<name> declined skipping it:" with the reason and asks again. A coordinator with no manager gives a reason from the list and the skip is recorded without an approval.

## What you can do here

As the coordinator:

1. Make the quotation as usual. If approval is needed the draft is still made (the mail and the PDF), the manager is told, and the Send button is replaced by "Waiting for approval by <name>".
2. Read the card: it says what is waiting and why, for example "The markup on cost is 6%, below the company's minimum of 10%."
3. When the manager approves, the Send button comes back. You still press Send, and you still read the mail first. Approval sends nothing.
4. When the manager declines, the card shows their reason. The quotation cannot be sent as it is. You have two ways on: change the terms and make the quotation again (the manager is then asked about the new terms), or press **Ask again with this note**. The note is required (10 to 500 characters), whether or not the terms changed; the manager reads it next to their own earlier reason, which stays on the card and in the list of earlier requests.
4a. **Withdraw this request.** While a request is waiting you may take it back. The request is cancelled as "withdrawn", the manager is told, and the timeline says so. The quotation stays a draft you can edit; nothing is sent, and pressing Send does not ask again behind your back: the draft says the manager has not been asked yet, and **Ask the manager to approve** (no note needed after a withdrawal) asks again. If two requests wait for the same quotation, both are withdrawn together.
5. Any change to the commercial terms (the option, the cost, the markup, the selling price, the payment terms or the validity) cancels an approval, even one already given, and asks again. The check is made again when you press Send.

As the manager:

1. Open the RFQ from the alert or from your board ("Waiting for your approval"). You read it, with the cost, the markup and the selling price.
2. Press **Approve** (you may add a note) or **Decline** (a reason of 10 to 500 characters is needed).
3. When a coordinator asks again after a decline, you read their note and your earlier reason, and decide the new request.
4. That is all you can do: you cannot edit, send, claim, pass on or change a price.

## What Spot never does here

- It never sends the quotation by itself, and approving does not send it either.
- It never approves or declines by waiting: after the company's wait (default 4 working hours, set by the Owner) the manager gets ONE reminder, only in working hours. That is all.
- Nobody approves their own work, and the Owner and the Admin are never approvers. Aqeel never approves, and cannot ask for an approval.
- There is no approvals inbox, no approval from an alert and no bulk approval.

## Things people ask

- **What if my manager is changed or removed?** If the Admin gives you another manager, the waiting request moves to the new manager. If your manager is removed, or Managers is switched off, the waiting requests are cancelled and you go on under the no-manager rules. The timeline and the audit log say so.
- **What if I pass the RFQ on?** The waiting request is cancelled and the new person's manager is asked about the draft that stands.
- **Can the manager cancel a request?** No. They approve or decline; there is no cancel or withdraw for a manager, in the page or anywhere else. Only the coordinator who holds the RFQ may withdraw their own waiting request.
- **Where is it recorded?** On the RFQ timeline (asked, approved, declined, withdrawn, cancelled, moved, reminded) and in the Owner's audit log, with the hash of the terms.

## Related screens

The RFQ page, Quotation, Team, Policy.

<!-- verified against: apps/web/components/features/approvals/ApprovalCard.tsx, packages/quoting/src/approval/ -->
