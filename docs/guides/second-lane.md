---
screen: The second lane and the second-lane review
path: /inbox (the RFQ pane: the review cards and the "Lane" card on the steps Check the request and Compare prices)
who: Everyone who can open the RFQ can read it. Owner, the assignee, or anyone while the RFQ is unassigned can answer a review and add or remove the second lane.
updated: 2026-12-08
---

# The second lane and the second-lane review

Verified against the code on 2026-12-08.

## What this screen is for

A transshipment (the ship changing at a hub) is not a second lane. When the customer's mail plainly states both legs, for example by sea to Jebel Ali and then by truck to the customer's yard in Doha, or by air to Doha and then by truck to Riyadh, Spot makes both lanes itself and asks nothing (the road lane is a full or part load by the cargo's nature, weight and volume); you can edit or remove either. When it is not sure, or a partner's price stops short of the destination, Spot opens a **review** on the RFQ and asks you: "Does this RFQ need a second lane?". You answer; Spot adds nothing.

## What you can do here

1. **See that a review is open.** The review card shows in the RFQ pane in the Inbox, on **Check the request** and on **Compare prices**. Before the partners were asked, the RFQ's tag says **Needs you: check the request** and it is under **Needs me**. A manager's Approvals list marks the row **Review open**. You also get one alert for the RFQ when a new review opens ("a price stops short of the destination" or "the customer's mail names a second leg").
2. **Read the review card.** For a partner price: "This rate stops at {place}. Does this RFQ need a second lane?", with the partner's own words quoted and the partner's name. For the customer's mail: "The customer's mail names a second leg ({phrase}). Does this RFQ need a second lane?" The phrase is the short phrase Spot already shows on the RFQ as a flag; the mail itself is never kept.
3. **Answer "No, one lane is enough".** It is recorded with who and when ("Answered by Sara on 4 Dec: one lane is enough"). That partner quote is then marked as **not reaching the destination**: it stays in the comparison as incomplete, is never counted as the cheaper option and is never the suggested one. The comparison is built again for you if one was built.
4. **Answer "Yes, add a lane".** It is recorded, nothing is created, and the add-lane form opens with **From** already filled with the place the first rate stops at. If you close the form, the RFQ says "You said a second lane is needed: add it." with **Add a second lane**.
5. **Add a second lane (by hand).** Press **Add a second lane**. Choose the mode (any mode can follow any other: sea then road, sea then air, air then road, road then sea), fill **To** and the equipment fields of that mode. **From** is locked to where lane 1 ends, because the lanes must join (lane 1's To is lane 2's From, the same confirmed place). Press **Start somewhere else (lane 1 ends there too)** to unlock it: lane 1's destination then becomes that place too. Press **Add the second lane**. Two lanes at most are shown.
6. **Remove the second lane.** Press **Remove the second lane**, then **Yes, remove it**. The prices partners gave for lane 2 are set aside (marked superseded), unsent partner request drafts for lane 2 are withdrawn, and the chosen option and the comparison are cleared: compare again.
7. **Change a lane's To while there are two lanes.** In Edit details tick "If this lane ends somewhere new, the second lane starts there too". Without the tick Spot refuses, because the lanes would no longer join.
8. **Change my answer.** On an answered review press **Change my answer** and it opens again; the earlier answer, who and when stay in the timeline.

Every lane change and every answer is written on the timeline and the audit log. If partner requests or prices already exist, a lane change sends the RFQ back to "Getting partner prices": a new comparison is needed. Partner requests cannot start until **every** lane has its mode, confirmed places and equipment; the "Still missing" list says which lane lacks what ("Lane 2: ...").

## What Spot never does here

- Spot never creates a lane from a partner's price, or from a customer's words it is not sure of.
- On the add-lane form Spot never picks the mode or where the lane ends; the only thing it fills in is **From**, with the place the first rate stops at.
- Once a quotation was **sent**, the lanes and the reviews are locked: you can read them, and the page says "A quotation was sent, so the lanes can no longer be changed."

## Things people ask

**Why is a quote I said "one lane is enough" to still shown?** It is shown with its price and the reason "stops short", but it is never the cheaper or the suggested option. Press **Change my answer** if it should count after all.

**Why can I not start lane 2 somewhere else?** The lanes must join. Unlock From with **Start somewhere else**; lane 1 will end there too.

**Is the review opened again if I run the comparison again?** No. A review is raised once per partner quote (or once per phrase in the customer's mail).

## Related screens

The RFQ pane, Partner prices, Compare and quotation, Inbox, Alerts.

<!-- verified against: apps/web/components/features/rfqs/Lanes.tsx, RfqBoard.tsx, RfqEdit.tsx; apps/api/src/modules/rfqs/rfqs.controller.ts; packages/intake/src/service/lanes.ts, readiness.ts, inbound.ts; packages/quoting/src/compare/stop-short-answers.ts, build.ts -->
