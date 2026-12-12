---
screen: RFQs
path: /rfqs
who: Coordinators (and an Owner the Admin marked as also a coordinator): their own RFQs and the unassigned ones. A manager has no link to it; the address shows them the RFQs of their coordinators, read only. The Admin and a plain Owner have no RFQs page.
updated: 2026-12-13
---

# RFQs (the list of every RFQ)

Verified against the code on 2026-12-13 (round 7.4).

## What this screen is for

The list of every RFQ you may see, in four tabs: **Ongoing**, **Won**, **Lost** and **Passed on by me**. It is for finding an RFQ and seeing where it stands. The work itself is done in the Inbox, in the RFQ pane (see the guide "The RFQ pane"). The open work that needs you is also in three smart folders in the Inbox (see the guide "Inbox"). The link **RFQs** is in the left menu, under **Inbox**, for those who read mail.

## What you can do here

1. **Choose a tab.**
   - **Ongoing**: open RFQs and paused ones.
   - **Won**: RFQs marked won.
   - **Lost**: lost, cancelled and expired RFQs.
   - **Passed on by me**: your own RFQs after you passed them on (the hand-over), from the last 90 days. They are still yours and you can still work on them.
2. **Read the table.** Columns: Request (the reference, the mode and any marks such as Image read: confirm, Waiting for your approval or Review open), Customer, Lane (the places, with "to confirm" on a place that is not confirmed), Status, Who (the person who has it, or **Claim**, or Unassigned) and Arrived (how it came). On a narrow screen each row is a card.
3. **Open an RFQ.** Press its reference. The RFQ page opens with its details and timeline, read only (see the guide "The RFQ page"). Its back link comes back to this list, on the tab the RFQ belongs to. To work on it, press **Open in the inbox** there.
4. **Claim an unassigned RFQ.** Press **Claim** in the Who column. If someone else pressed it a moment earlier you are told so, and the RFQ is theirs.
5. **Filter and sort.** The two small buttons above the table are **Filter** (type a reference, customer or lane under **Search**, choose a **Mode** or a **Status**; **Clear filters** resets) and **Sort** (**Newest first**, **Status** or **Who**). They work on the rows already on the page.
6. **Page through.** Each page holds 50 RFQs. **Next page** and **Previous page** appear when there are more.

## What Spot never does here

- It never shows a coordinator an RFQ that belongs to another coordinator: you see your own and the unassigned ones, as in the Inbox. The Owner and the Admin see no RFQs here.
- Nothing is sent from this page. The only change you can make here is **Claim**.
- It does not keep Possible RFQs: a mail that could not be read as an RFQ is not an RFQ yet, and is found in the Inbox under **RFQ mail**.

## Things people ask

**What is the difference between this list and the smart folders?** The smart folders in the Inbox (Needs me, Waiting on partners, Waiting on customer) hold the open work, with the mail beside it. This page lists every RFQ in four tabs, including won and lost ones.

**Where are won RFQs?** In the tab **Won**. After the hand-over they are also in **Passed on by me** for 90 days.

**Where are cancelled and expired RFQs?** In the tab **Lost**.

**Why is an RFQ I just passed on not under Ongoing?** After you pass an RFQ on it is yours still, and it moves to **Passed on by me**.

**Can a manager use it?** A manager has no link to it in the menu; their home is the **Approvals** page. If a manager opens the address, the list shows the RFQs of their coordinators, read only, and a reference opens the RFQ page. A manager has no inbox, so there is no **Open in the inbox** for them.

## Related screens

Inbox, The RFQ pane, The RFQ page, Manager's approval, Archive.

<!-- verified against: apps/web/app/(app)/rfqs/page.tsx, components/features/rfqs/RfqBoard.tsx, components/layout/Sidebar.tsx, lib/roles.ts; apps/api/src/modules/rfqs/rfqs.controller.ts (list: category, scope=passed, page); apps/web/app/(app)/rfqs/[id]/page.tsx (back link) -->
