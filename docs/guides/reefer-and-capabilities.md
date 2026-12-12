---
screen: Reefer cargo and partner marks
path: /inbox (the RFQ pane: the steps Check the request and Ask the partners)
who: Coordinators (and an Owner marked as also a coordinator), in their own RFQ pane. The assignee, or anyone while the RFQ is unassigned, can change what is described here.
updated: 2026-12-13
---

# Reefer cargo and partner marks (what a partner can handle)

Verified against the code on 2026-12-13 (round 7.4).

## What this screen is for

Cold cargo, dangerous goods and oversized cargo need a partner who can handle them. This guide covers three things in the RFQ pane: the reefer details of a request, the note on a shared (LCL) shipment that asks for a temperature, and the marks on each partner (Reefer, Dangerous goods, Oversized) that put the right partners first when you choose who to ask. The marks only order the list. They never hide a partner and they never tick one for you, and nothing is sent by them.

## What you can do here

1. **A reefer container needs its set temperature.** When the container type is a reefer (**20RF** or **40RF**) and no set temperature is known, the step **Check the request** shows the question "The container is a reefer: give its set temperature." Answer it there with the temperature (one figure for a set temperature, two for a range; Celsius or Fahrenheit). It has no "not a reefer" answer: if the container is not a reefer, change the container type under **Edit details** and the question goes. The set temperature and what the cargo is (the goods) must both be there before partner requests can start; the step lists either one as still missing.
2. **The three optional reefer details.** For a reefer container the equipment fields (on **New RFQ** and under **Edit details**) add **Ventilation (cbm per hour)**, **Humidity (%)** and **Power needed on the road leg**, each marked optional. None is needed to ask the partners. When you fill one in, the partner request carries it as a plain line (for example "Ventilation: 25 cbm per hour", "Humidity: 60%", "Power needed on the road leg: yes"), and the request asks the partner to give each reefer charge (generator set, plug-in power, monitoring) as a line of its own. The request never names the customer. The RFQ page shows the three details in words.
3. **Reefer, open top and flat rack read from the mail.** When a mail says something like 40ft reefer, 20 flat rack or 40 open top, Spot takes the container type from those words. A 45 foot container is never made a reefer, open top or flat rack. A reefer container with no temperature in the mail raises the question in item 1.
4. **A temperature on a shared (LCL) shipment.** When a temperature was asked for and the mode is LCL, a note says "A temperature was asked for on a shared (LCL) shipment. Chilled shared containers are uncommon." It sits in the cargo card under **Details** on the step **Check the request**. Beside it, **Ask a colleague** writes a draft question to a colleague inside the company about cargo acceptance. You read it and press **Send** yourself (see the guide "The RFQ pane", Ask a colleague). The note does not stop the request.
## Partner marks (what a partner can handle)

5. **See which partners can handle it.** On the step **Ask the partners**, when the request needs reefer, dangerous goods or oversized handling (open top, flat rack and out of gauge count as oversized), a note says "This request needs special handling. Partners that can handle it are listed first, then those not known, then those that cannot. Nobody is ticked for you: tick the ones to ask, and say what a partner can handle if you know."
6. **Set a mark.** Under each partner, for each thing this request needs, choose **Can handle it**, **Cannot handle it** or **Not known**. It is saved at once and recorded in the audit log. **Not known** takes the mark away. A mark stays on the partner for later RFQs.
7. **Marks learned from replies.** When a partner sends a price on a request that needed a capability, Spot marks it **Can handle it**. When a partner declines and its own sentence clearly names the capability (for example it does not take reefer cargo), Spot marks it **Cannot handle it** and shows the partner's words beside the mark ("Their words: ..."). A decline that names no capability, such as no space on that route, sets nothing. A mark that a person set is never overwritten by a reply. A mark learned from a reply with no sentence says "Learned from a reply."
8. **Tick who to ask.** Tick the partners you want and draft the requests as usual (see the guide "Partner prices").

## What Spot never does here

- It never sends a request by itself: every request goes only when you press **Send**.
- It never hides a partner or ticks one for you because of a mark. A partner marked **Cannot handle it** is listed last, still shown and still yours to tick.
- It never decides that a cargo is a reefer, or that it is not, without you answering the temperature question.
- It never writes the customer's name into a partner request.

## Things people ask

**Why is nobody ticked?** The request needs special handling. Tick the partners yourself.

**Where do I change a partner's marks outside an RFQ?** There is no marks column on the Partners page yet. You set them on the partner list of a request that needs them.

**A partner replied with a price but is still Not known.** The mark is learned from a price on a request that needed the capability. A price read on a request that did not need it teaches nothing.

**I do not know the temperature.** Ask the customer, or press **Ask a colleague**. The step does not let partner requests start without the set temperature of a reefer container.

**Are the ventilation and humidity required?** No. They are optional and are not checked before partners are asked.

## Related screens

The RFQ pane, Partner prices, Partners, New RFQ.

<!-- verified against: apps/web/lib/rfq.ts (REEFER_OPTIONAL, equipmentFields, equipmentText), components/features/rfqs/{CargoFields,CargoFlags,CargoQuestions}.tsx, components/features/sourcing/Sourcing.tsx (CapabilityMarks, Suggestions); packages/intake/src/service/{readiness,cargo-check}.ts, packages/intake/src/read/enquiry.ts; packages/sourcing/src/service/{capability,request-text}.ts; docs/records/rounds/ROUND-7.3-AGENT.md; docs/DECISIONS.md 72 -->
