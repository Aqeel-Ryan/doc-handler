---
screen: RFQs
path: /rfqs
who: Owner and coordinators. A coordinator sees their own RFQs and the unassigned ones (or every RFQ, if the Owner chose that in Settings). The Owner sees all.
updated: 2026-12-03
---

# RFQs (the board)

Verified against the code on 2026-12-03.

## What this screen is for

This is the home screen. It lists the RFQs (requests for a freight quotation) that are still open or paused, newest first, with who has each one and what it is waiting for. A request that arrives in a mailbox Spot is reading, or that someone enters with New RFQ, shows up here. RFQs that are won, lost, expired or cancelled are not on this board (the Archive screen is not built yet).

## What you can do here

1. **See your own work.** Choose **Mine** under "Whose RFQs". The other choices are **Unassigned** (nobody has taken it yet) and **All** (every RFQ you are allowed to see). Each choice shows a count.
2. **Choose what to list.** Under "Which RFQs", **To do** shows RFQs that are yours or unassigned. **All** shows every RFQ in the chosen group, including ones other people are working on. The address of the page remembers your choice, so a reload or a shared link keeps it.
3. **Claim an unassigned RFQ.** On a row with nobody in the Who column, press **Claim**. If someone else pressed it a moment earlier you see "Someone else claimed that RFQ a moment ago. It is theirs now." and the RFQ is theirs. Any coordinator or the Owner can claim.
4. **Open an RFQ.** Press its reference (the number in the Request column). The mode (sea, air, truck) is shown under it.
5. **Find a row.** Press the filter icon. You can type in **Search** (reference, customer or lane), pick a **Mode**, pick a **Status**, and press **Clear filters** to reset. Filtering works only on the rows already loaded (at most the newest 200).
6. **Change the order.** Press the sort icon and choose **Newest first**, **Status** (the ones that need you come first) or **Who**.
7. **Deal with the amber banners.** They appear only when the number is above zero.
   - "N unassigned" with **Show them** opens the Unassigned list with All selected.
   - "N mails need a person" (or "1 mail needs a person") with **Show them** opens the list of mail cards right on the board, and **Hide them** closes it. See the guide "Mail that needs a person".
8. **Start a new RFQ.** Press **New RFQ** at the top of the left menu.

The columns are Request, Customer, Lane, Status, Who and Arrived. A place shown with a small "to confirm" tag has been written but not yet confirmed as a real port, airport or town. Statuses you will see: To check, Getting partner prices, Compare the prices, Quote the customer, Waiting for the customer, Paused, Closed. "Arrived" says how it came, for example "from the common mailbox", "in a coordinator's own mailbox", "allotted by Sara", "forwarded by a colleague", "requested by a colleague", "created by you", "by an assignment rule" or "the customer's account owner".

## What Spot never does here

- Nothing is sent to anyone from this screen.
- It never changes an RFQ except when you press Claim.
- It never hides an RFQ from the Owner. A coordinator does not see RFQs that belong to other coordinators unless the Owner set "Every coordinator sees every RFQ" in Settings.

## Things people ask

**Why can't I see an RFQ my colleague has?** By default each coordinator sees their own RFQs and unassigned ones. The Owner can change this in Settings under "Who sees which RFQs". A coordinator who opens an RFQ they may not see gets the plain "not found" page.

**What does "To do" mean?** RFQs that are yours or nobody's. It does not mean "needs action". Mine plus To do is the same list as Mine plus All.

**Why is the number beside RFQs in the left menu bigger than the rows I see?** That number adds your To do count and the two banner counts (unassigned, and mails needing a person), so an unassigned RFQ can be counted twice. It shows only when something needs a person.

**Who can claim an RFQ?** Only an unassigned one. Once someone has it, it can be passed on by that person, or reassigned by the Owner, from the RFQ page.

**Where are won or lost RFQs?** Not on this board. The Archive screen is a "coming" page for now.

**Why does a lane show "to confirm"?** The place was typed but never matched to a known place. Open the RFQ and pick the place under Edit details before partners can be asked.

**Does a new mail become an RFQ right away?** Only when its mailbox has been started with **Start reading**, and only if Spot can read it as a request. Otherwise it waits as a card under "Mail that needs a person".

## Related screens

New RFQ, The RFQ page, Mail that needs a person, Mail not read as RFQs, Mailboxes, Settings.

<!-- verified against: apps/web/app/(app)/rfqs/page.tsx, components/features/rfqs/RfqBoard.tsx, RfqFilters.tsx, components/layout/Sidebar.tsx, app/(app)/layout.tsx, lib/rfq.ts; apps/api/src/modules/rfqs/rfqs.controller.ts (list, statusOf, arrivedOf); packages/kernel/src/visibility.ts; packages/intake/src/service/rfq.ts (claimRfq) -->
