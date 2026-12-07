---
screen: Archive
path: /archive
who: Coordinators see their own closed RFQs; a manager sees those of their coordinators, read only. The Owner and the Admin do not have an archive (the Owner reads reports). Reopen needs the RFQ to be yours.
updated: 2026-12-08
---

# Archive

Verified against the code on 2026-12-08.

## What this screen is for

Closed RFQs (won, lost, expired, cancelled) and the numbers read from them, so you can find an old one and see how the sales are going.

## What you can do here

1. **Filter.** Choose an **Outcome**, type a reference or customer in **Search**, set **From** and **To** dates (the day the RFQ closed), then **Filter**.
2. **Read a row.** Each row shows the reference (a link to the RFQ), the customer, the lane, the outcome and when it closed, the reason for a lost one, and the selling price for a won one.
3. **Read the numbers.** The strip at the top shows the win rate (won out of won, lost and expired; cancelled RFQs are left out), the counts for each outcome, the average time from the RFQ arriving to the quotation going out, why RFQs were lost (most common first) and how fast each partner answers.
4. **Reopen.** On a row you may change, press **Reopen** and confirm with **Yes, reopen it**. The RFQ is open again, back in your Inbox (its tag and the smart folders show it), and keeps its history.
5. **Older ones.** When the list is long, **Older ones** shows the next page.

## What Spot never does here

- Nothing is sent from this screen.
- The numbers come only from what is stored. Nothing is guessed, and you only count RFQs you are allowed to see.

## Things people ask

**Why does a coordinator not see another coordinator's RFQ?** The Archive follows the same visibility as the Inbox's RFQs: your own and the unassigned ones.

**Is a cancelled RFQ a lost one?** No. Cancelled RFQs are listed but not counted in the win rate.

**What is the time to quote?** From the RFQ being created to the first quotation sent, over the RFQs created in the period.

**What are partner response times?** From a request being sent to the partner's first reply, over requests sent in the period.

**I reopened an RFQ and it vanished.** It is open again: find it in the Inbox (its row, or the smart folder **Needs me** when it needs you).

## Related screens

Outcome (in the RFQ pane), The RFQ page, Inbox

<!-- verified against: packages/outcome/src/service/archive.ts, apps/api/src/modules/archive/archive.controller.ts, apps/web/app/(app)/archive/page.tsx -->
