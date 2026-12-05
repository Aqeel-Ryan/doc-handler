---
screen: Partner prices
path: /rfqs/<id> (the "Partner prices" section of the RFQ page)
who: Everyone who can open the RFQ can read it. Owner, the assignee, or anyone while the RFQ is unassigned can change it.
updated: 2026-12-04
---

# Partner prices

Verified against the code on 2026-12-04.

## What this screen is for

This section of the RFQ page is where you ask freight partners (agents, shipping lines, airlines, hauliers) for their price on the shipment, keep their replies, and keep the prices read from them. Spot suggests the partners whose routes fit, writes one request per partner as a draft, and later reads the replies. When you have enough prices you close the asking. Comparing prices and quoting the customer are not built yet.

## What you can do here

1. **See where you are.** The pill says **Asking partners** (requests started) or **Closed for replies** (you pressed Close and compare). Under the title: "The requests wait as drafts: one goes only when you press Send on it, from your own mailbox. A request never names the customer."
2. **Choose who to ask.** Under "Who to ask", every partner whose routes fit is ticked, with its kind, the reason it fits and its email addresses. Under "Nearly fit: tick one to ask it as well" are partners that serve the two countries but not this mode or port; they start unticked. Untick or tick as you like. On an RFQ with two lanes the list is shown for each lane ("Lane 1: Shanghai to Jebel Ali", "Lane 2: ...") with the reason each partner fits; a partner that fits both lanes is one choice. If a place on the RFQ is not confirmed, a notice explains that nobody can be matched yet.
3. **Press Draft the requests.** Spot writes one draft per ticked partner and moves the RFQ to "Getting partner prices". You see "Drafts written: n. Already asked before: m. Nothing was sent." A partner who already has an open request on this RFQ is not asked twice; pressing again later picks up partners you ticked since. The button is off while the lane is incomplete or nothing is ticked. Above it, "The requests cannot be drafted yet. Still missing:" lists what to fix (see the RFQ page guide). If nobody covers the lane you see "Nobody covers this lane yet. Tick a partner that nearly fits, or add one on the Partners page."
4. **Edit or throw away a request draft.** Under "Requests to partners" each draft says "To: {partner}", the kind (Request for a price, Reminder, Question about the reply) and its status (Draft, Sending, Sent, Did not go). While it is a Draft you can change **Subject** and **Message** and press **Save the draft**, or **Throw this draft away**, or **Send** it (from your own mailbox, which must be allowed to send; save your changes first). Send is refused, with the reason, when the text names the customer or a possible sanctions match waits for review. The address line cannot be changed on this screen. The save is refused if the text names the customer, the contact, the requester or the forwarder, includes their email addresses or the customer's own reference, or mentions a margin or our cost. The message reads, for example, "This text names the customer or the person who asked ... Partners must never see it: remove it."
5. **Watch the deadline.** "Replies are expected by {when}." The deadline is set when you first press Draft the requests: the company's "Wait for partner replies (hours)" from Settings (48 to start with), counted in WORKING hours: the company's working days, hours and holidays, so a deadline never falls on a day off and a weekend does not use up the wait. To wait longer choose **12 hours**, **1 day**, **2 days** or **3 days** in "Wait longer by" and press **Extend**. It adds working hours to the current deadline (or to now, if it has passed) and sets the stage back to asking partners.
6. **Read replies.** Under "Replies" each reply shows the partner, the time, a pill (A price was found; Several prices: pick one; The partner said no; The partner asked a question; No price found), whether it came by **Mail** or was **Pasted in**, "Read by", and **Read the reply** to open the text. Attachments can be downloaded; one may show "Not kept: it may harm the computer", "Not kept: too many or too large" or "Not kept: this kind of file is not accepted". Long replies keep only the first part.
7. **Read again.** Press **Read again** on a reply to have Spot read it afresh.
8. **Ask a question.** Press **Ask a question**, type your question (leave it empty to ask for what is missing) and press **Write the question as a draft**. A draft to that partner appears under Requests to partners. Nothing is sent.
9. **Paste a reply.** For an answer that came by phone message, chat or another mail: under "Paste a reply" choose **Which partner**, paste **What they wrote** and press **Add the reply**. Spot tells you what it found, for example "The reply was read and a price was found. It is in the table below." or "No price could be found in that reply. You can enter it by hand." Pasting the same reply again says "That reply was already added."
10. **Enter a quote by hand.** Under "Prices received" press **Enter a quote by hand**. Choose the partner, then fill **Currency** (three letters), **Price** (above zero), **The price is** (per container, per cbm, per kg, per truck, per pallet, or for the whole shipment), and optionally **Transit time (days)**, **Leaves on**, **Valid until**, **Carrier**, **Route** (Not stated, Direct, Via a hub with **Hub port**), **The price starts at** and **The price stops at** (the port, the airport or the door), **Stops at this place (if named)** and **Notes**. Press **Save the quote**. Under **The price covers** tick what the price already includes: origin charges, freight (ticked to start with) and destination charges. A box that is ticked and has no charge line is counted as included in the price you typed. Under **Charge lines** you may add lines by part of the journey (origin, freight, destination, other) with a name, an amount, a currency and what it is charged per: origin and destination lines count for that part, and freight and other lines are added to the freight. The comparison treats the price as complete only when the boxes and lines cover what the Incoterm makes ours. **Correct** shows the same boxes and lines.
11a. **Each value shows the sentence it came from.** Under the price, the transit time, the validity date, the route, where the price stops and the carrier, the table shows, small and in quotation marks, the sentence of the partner's mail the value was read from. A long sentence is folded: press "The sentence it came from" to open it. For an air reply that lists weight breaks, the line "Chargeable weight 480.0 kg (volume 2.88 cbm x 166.67 = 480 kg, actual 450 kg); break +300 kg applies: USD 3.10/kg; total USD 1,488.00" shows how the break was picked. A value you typed or corrected has no sentence and says "Typed by a person". Spot reads the whole reply (subject, text and the text of attachments) and only keeps a value whose sentence is really in the mail, whose figures are in it, and whose currency and unit are stated; anything else is left out, with the reason shown under the reply. If Spot's two readings of the price differ, or the price is written with a dot and three digits (3.700), or an air reply lists weight breaks and the request holds no weight or volume, nothing is taken: the readings are listed with their sentences and you choose with **Use this one** (or enter the price by hand). A price with no stated unit is not taken: the figure is shown for you to read. A price or table with no currency stated is not taken either, but its rows are listed with the currency left blank (the row for the lane you asked about first, when Spot can tell it): type the currency under **Set the currency** (three letters, for example USD) and press **Use this one**. Spot never chooses a currency for you. Only the price and unit of the row are taken: check the validity and the other details and add them with **Correct**.
11. **Correct a quote.** On a row of the table press **Correct**, change what is wrong and press **Save the correction**. The table columns are Partner, Price, Total, Transit time, Valid until, Route, Where the price stops, Where it came from (Read from a reply or Typed in) and How sure (Sure, Probably right, Not sure). Total shows "Not worked out" when Spot could not add it up.
12. **Use my rate sheets.** Under "Prices received" press **Use my rate sheets** to price this RFQ's lane from your own active rate sheets (see [rate-sheets.md](rate-sheets.md)). Each matching sheet line becomes a price marked **From your rate sheet** with the sheet's name, version and line number instead of a partner's name, and **How the price was worked out** lists the steps with their line numbers. A price from a sheet cannot be corrected here (change the sheet: a new version). Pressing the button again changes nothing that is the same. If nothing could be priced, the message says why. Nothing is sent.
13. **Close and compare.** Press **Close and compare** to stop asking partners and keep the prices you have. Any request drafts not yet sent are thrown away. The RFQ status becomes "Compare the prices" and the pill reads "Closed for replies". You can close only when at least one price is in, or the deadline has passed; otherwise you are told to wait or extend. The comparison itself is not built yet.

## Two lanes on one RFQ

When the RFQ has two lanes (for example a sea lane and a road lane that join), nothing changes for a partner that fits one lane, and a few things are added.

- **One request per partner.** Under the suggestions it says "One request per partner: partners that cover both lanes are asked for a rate per lane or a through rate." A partner that fits both lanes gets ONE request that lists them ("Lane 1: Shanghai (CNSGH) to Jebel Ali (AEJEA) by sea, 2 x 40HC", "Lane 2: Jebel Ali to Doha by road, 1 truck") and asks for a rate per lane, or a through rate for both (say which), whether the routing is direct or via which port, and whether the rate covers delivery to the final destination. A partner that fits one lane is asked about that lane only. Each draft says "Asks about both lanes: a rate per lane, or a through rate." or "Asks about lane 2 only." The request still never names the customer.
- **Which lane does this price cover?** A price read from a reply to a request that listed both lanes is not compared yet. In the **Lane** column of Prices received it shows "Which lane does this price cover?" with **Lane 1**, **Lane 2** and **Both: through rate**; press one. A price read from a reply to a one-lane request already belongs to that lane. Quotes show "Lane 1", "Lane 2" or "Both lanes: through rate".
- **Several prices in one reply** (the "Use this one" choices): choose first which lane the price you pick covers.
- **Paste a reply** and **Enter a quote by hand** have a lane chooser; on a hand-entered price it is required. Correcting a price can change its lane.
- **Use my rate sheets** prices each lane on its own and says per lane what happened ("Lane 2: not priced. No line of your rate sheets matches this lane.").
- If a lane is added or removed after requests were written, unsent drafts are written again for the new lanes (nothing is sent); a request that was already sent stays with the partner and is listed so you can write to them again if you need to.
- Reminders: a request that lists two lanes is still one request and gets one reminder at a time.

## What Spot never does here

- **It sends nothing.** Requests, reminders and questions are drafts; there is no Send button in the app yet.
- A request never names the customer, the contact, the requester or our margin, and an edit that adds them is refused.
- It never asks the same partner twice for the same RFQ while a request is open.
- It never turns a reply from an unverified sender into a price.
- It never compares prices, adds a markup or writes the customer quotation here: that is the next step on the same page (see [compare-and-quotation.md](compare-and-quotation.md)).

## Things people ask

**Why is "Draft the requests" greyed out?** Something is still missing on the RFQ (for example a place not confirmed), or no partner is ticked. Fix the list shown above the button.

**Why is a partner I know not suggested?** Partners are matched by country to country, by port if the route names one, and by mode. The partner must be switched On in Partners. Check its routes there.

**Can I send a request to a different email address?** Not on this screen. The addresses come from the partner.

**Why was my edit refused?** The text mentioned the customer, the person who asked, their email, the customer's reference, or the words margin, markup, our cost, selling price or sell rate. Remove it and save again.

**How do replies arrive?** By mail, when the mail reaches a mailbox Spot is reading, comes from a known active partner address, and is tied to the RFQ (the RFQ reference in the subject, or the same thread). A reply you get another way is pasted in.

**Why is there no Close and compare button?** It is shown only when it would work: a price is in, or the deadline has passed. Otherwise wait, extend (1 day, 2 days, 3 days, 5 days, 1 week, 2 weeks or 30 days), or enter a price.

**Are reminders sent to slow partners?** Spot drafts up to two reminders only for requests that were sent, the first after the company's wait and the second 72 working hours after the first (never on a day off: it is ready at the next working start); because sending is not built yet, you will not see them today.

## Prices in photos and scanned files

When a partner's reply has no usable price in its text but carries a photo, a screenshot or a scanned PDF (JPEG, PNG, WebP, GIF, or a PDF with no text layer), Spot sends the page images to the model and reads the price the same way as from a mail. A mail whose text already gave a price does not spend an image read.

- **There is no text to check the figures against**, so a price read this way is marked *Read from an image: check it against the attachment*, shown with the attachment link and the sentences the model copied from the image. It is never the automatic suggestion and **cannot be chosen** until you press **Confirm these figures** (you can correct a figure first). The confirmation records who and when; afterwards the price reads *Read from an image, confirmed by <name> on <date>*.
- **Limits:** at most 5 images or 10 PDF pages per mail, and 5 MB a file. Files over the limit are listed as *not read: over the limit*, never dropped silently. Each file keeps its own status (read, or not read with the reason).
- **Daily cap:** the Owner sets *Image reads allowed per day* in Settings (each image or page counts as one; 0 switches reading images off). When the day's reads are used up, the reply says *Today's limit for reading images has been reached. Enter the figures by hand.* The company's own day (its time zone) decides when the count starts again.
- **When the image cannot be read** (too blurred, cut off, not a price list) the reply says *This file could not be read: <reason>* and offers **Enter the price by hand**. That button is always there, whatever the cap.

## Related screens

The RFQ page, Partners, Settings, RFQs.

<!-- verified against: packages/sourcing/src/quote/grounded.ts, ground.ts, model.ts; packages/db/migrations/0019_quote_evidence.sql; apps/web/components/features/sourcing/Sourcing.tsx, lib/sourcing.ts; apps/api/src/modules/sourcing/sourcing.controller.ts; packages/sourcing/src/service/sourcing.ts, customer-guard.ts, partners.ts (matchPartners), chase.ts, replies.ts; packages/db/migrations/0001_spot.sql (rfq_wait_hours default 48); docs/plans/SPOT-PLAN.md (Round 3 findings) -->
