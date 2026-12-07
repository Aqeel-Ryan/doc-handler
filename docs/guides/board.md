---
screen: Where the RFQ board went
path: /rfqs
who: Everyone. The old address opens your own home: the Inbox for those who work RFQs, the Approvals page for a manager.
updated: 2026-12-08
---

# Where the RFQ board went

Verified against the code on 2026-12-08.

## What happened to the board

There is no RFQ board any more, and no **RFQs** entry in the left menu. All RFQ work is in the Inbox: the RFQs are rows of the mail list, each with a tag that says whose turn it is, and the work is done in the RFQ pane on the right, one step at a time. An old link or bookmark to the board opens your own home: the Inbox for a coordinator (and an Owner marked as also a coordinator), the **Approvals** page for a manager.

## Where each part of the board is now

1. **Your own RFQs.** In the Inbox: each RFQ's mail is one row with its tag. The smart folders at the top of the folder pane group them: **Needs me**, **Waiting on partners**, **Waiting on customer**, **Won** and **Passed on by me**.
2. **What needs you (the old To do).** **Needs me**: the smart folder, the entry in the **Filter** menu beside **Unread** and **Flagged**, and the chip near the top of the list. It lists exactly the RFQs tagged "Needs you", including work that came with no mail.
3. **Unassigned RFQs and Claim.** An unassigned RFQ is in **Needs me** for every coordinator, tagged **Needs you: nobody has this RFQ yet**. Open it and press **Claim** at the top of the pane. If someone else pressed it a moment earlier you are told so, and the RFQ is theirs.
4. **Passed on by me.** The smart folder of that name: your own won RFQs after hand-over. They are still yours and you can still work on them.
5. **Opening an RFQ.** Press its row: the pane opens on its next step. **Details and timeline** at the top of the pane opens its read-only page.
6. **Mails that could not be read.** In the Inbox, with the filter **Possible RFQs** (see the guide "Possible RFQ").
7. **A manager's list.** The **Approvals** page: the approvals waiting for the manager, and the RFQs of their coordinators, read only (see the guide "Manager's approval").
8. **New RFQ** is still at the top of the left menu.

## What Spot never does here

- It never shows a coordinator an RFQ that belongs to another coordinator: you see your own RFQs and the unassigned ones, exactly as before.
- The Owner and the Admin see no RFQs.

## Things people ask

**Where is the RFQs board?** It became the smart folders in the Inbox. Open **Needs me** first.

**How do I claim an unassigned RFQ?** Open it from **Needs me** and press **Claim** at the top of the pane.

**Where are won or lost RFQs?** Won ones are in the smart folder **Won** for 90 days (yours after hand-over in **Passed on by me**); lost, expired and cancelled ones are in the Archive.

## Related screens

Inbox, The RFQ pane, The RFQ page, Manager's approval, Archive.

<!-- verified against: apps/web/app/(app)/rfqs/page.tsx, lib/roles.ts (homeFor), components/layout/Sidebar.tsx, components/features/inbox/{FolderPane,InboxView}.tsx, lib/inbox.ts (SMART_WORDS); packages/intake/src/inbox/work.ts (loadWorkList) -->
