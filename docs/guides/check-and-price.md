---
screen: Check the request, Review the price
path: /rfqs/<id>/check, /rfqs/<id>/price
who: Coordinators (and an Owner marked as also a coordinator) for the RFQs they may change. A manager and the Owner see the RFQ but do not work these screens.
updated: 2026-12-07
---

# Check the request, Review the price

Verified against the code on 2026-12-07.

## What these screens are for

Two screens that hold, in the order of the work, what used to be spread over the RFQ page. Nothing is answered for you: every answer is a tick, a choice, a typed correction or a note that you give, and one button at the end of each screen posts them all together. The server still makes every check, in one step: if one answer is refused nothing of the screen is kept, and the words of the refusal appear beside the answer they are about.

The RFQ page itself is now the overview: the facts, who has it, the timeline, the parties, the sanctions check, the answers to the customer, the outcome and the hand-over. It has a clear link to each of the two screens.

## Check the request (`/rfqs/<id>/check`)

1. If Spot does not know who the customer is, **pick the customer** from the list (and the contact).
1b. **Recommended from earlier reviews.** Values Spot filled in from earlier reviews (a place, a name, a customer, goods or a container type read from an image) are listed in a box with the mark Recommended, from N earlier reviews and an **Edit** button; the count says how many. There is no tick per field: the button at the bottom accepts what is shown, and **Edit** hands that field to you (a correction). Never a coverage answer, a price, a sanctions decision or a number from an image.
2. If the customer's name came from a mail, choose **This name is right**, or choose **Correct it** and type the name.
3. If the customer's address did not come from a verified sender, tick **This address is right**. (Name and address are one confirmation: they go together with the button.)
4. If fields were read from an image, compare each with the attachment, correct what is wrong, and tick **I checked these fields against the attachment**.
5. The places and the equipment are shown with the lanes; what is still missing is listed (fix it on the RFQ page). For a possible duplicate, write why it is not one: the note is the decision, and it releases the hold.
6. Under **Who to ask** the partners that fit are ticked; untick one, or tick one that nearly fits.
6b. **What the customer said about the pieces.** When the customer's mail states something about one piece (its size, its weight, that it cannot be stacked, dangerous goods, or a temperature), a card with this name lists each fact as plain words with its figure and the usual limit it is set beside, for example the longest piece against the inside length of a standard trailer. Under each flag you read "The customer wrote:" and the customer's own sentence, and "Limit: a standard dimension" or "Limit: an assumption". These are facts to look at, not instructions: the card never says what to do. A fact the customer did not state is not shown, and the card does not show at all when there is nothing to show. Beside each flag:
   - **Ask a colleague** makes a draft question about cargo acceptance for that flag (the same draft as the **Ask a colleague** card on the RFQ page: you give a colleague's address inside the company, press **Make the draft**, then read it and press **Send** yourself; see the guide "The RFQ page"). Only people who may change the RFQ see it.
   - **This was read wrongly: remove it** takes that fact off the RFQ when Spot read the sentence wrongly. It is recorded with your name on the timeline and in the audit log.
6c. **Same as an earlier RFQ of this customer.** When the customer has an earlier RFQ that you hold or held, and partners have not been asked yet and no quotation has been sent on this one, the box **Same as an earlier RFQ of this customer** lists them ("RFQ-2026-0100: Shanghai → Hamad (FCL)"). Choose one under **Choose an earlier RFQ…** and press **Copy**. It copies the places, the cargo, the equipment and the Incoterm, and only where this request has nothing yet; what it left alone is listed under "Not copied, because this request already has them". It never copies a price, a partner, the customer's name or their address. Each copied place shows the tag **Copied from RFQ-n** with an **Undo** that asks the question again.
6d. **Questions Spot does not ask twice.** A question you or the customer already answered is not put to you again, and it says how it was answered, as a line with a tick:
   - **Confirmed by you earlier on this RFQ**: you answered the same question, about the same words, on this RFQ before. Nothing wider is carried: another RFQ, another partner or other words ask again, and changing a fact the answer rests on (a place, the destination) asks again.
   - **Matches the customer's request**: a partner's coverage words agree with the customer's request, read from two different mails that did not come from the same party.
   - **Answered by the customer**: the customer's own reply to a question we sent named exactly one of the choices offered; the customer's sentence is shown beside the line.
   Each of these lines has **Undo**. Undo removes the answer and asks the question again; the same words never answer it a second time. Spot never carries or matches a price, a sanctions answer, an approval or a figure read from an image. Pressing **Looks right** (or any review button) on an unassigned RFQ claims it for you.
7. Press **Looks right, ask the partners**. Spot posts every answer on the screen and makes one request per partner. Nothing is sent: you read each request and press its own **Send**.

If the partners were asked already and a name or an address is still waiting, **Save these answers** posts the ticks without asking again.

## Review the price (`/rfqs/<id>/price`)

1. The replies and the prices are shown. **The comparison opens by itself** once a partner price is in: there is no "Close and compare" and no "Compare the prices". If new prices arrive later, press **Compare again**.
2. **Choose an option** (a radio; none is chosen for you, the **Lowest price** one is only marked). For the option you chose the screen shows what must be answered:
   - a price read from a partner's image: the figures with their fields and **I checked these against the attachment**;
   - the **coverage question** for each quote ("This rate covers delivery to ...?"), with the partner's own sentence and Spot's reading as text; Yes and No start empty. For a price read from an image Spot has no suggestion (nothing is confirmed yet);
   - a tick for each thing the option does not price ("Destination charges are not priced");
   - the cost, the **markup on cost** (the field starts with the suggested percent and shows what it comes to), the payment terms (only when the company switch is on; nothing is chosen to start with, and you pick one or **No payment terms**), **Valid until** (it starts at the earliest validity among the partner quotes of the option; when no partner gave one it is empty and you enter the date; a date later than the partner's shows the note "This is later than the partner's validity", and a date in the past is refused), the language of the quotation and whether to show direct or via. The draft button stays off, with a plain message, until the terms (when the switch is on) and the date are given.
3. Press **Make the quotation draft at X%**. The draft, its PDF and its Send appear on the same screen. A manager's approval, where the terms need it, is asked for after the draft.

### When the customer changed the request after a quotation was sent (a revised quotation)

Once you apply the customer's change (the Customer answer card), the screen works again even though a quotation was sent. A note says which version the customer holds and that what you confirm becomes the next version. The sent version is not touched: the customer keeps holding it until you press **Send** on the new one. Only what changed is asked again: an answer you gave on this RFQ that does not rest on the changed fact (for example the coverage answer, when only the number of containers changed) is carried and shown with a tag that says you confirmed it earlier on this RFQ, with an Undo; the option, what is not priced, the markup, the payment terms and **Valid until** are asked every time. The new draft's mail and PDF say "This replaces our quotation of <date> (version n)". The new version goes through every check at Send again (the content you read, the customer's address, sanctions, a manager's approval where it is needed, the validity, the sending limits and your mailbox). When it is sent, the earlier version is marked "Replaced by version n" in **Versions of this quotation**, and **Open** shows it read-only (its summary, its mail and its PDF). If you withdraw the new draft, the earlier version stays valid and standing.
4. Clear a sanctions match if one is open (only a named reviewer can).

## What is not merged

Send of a partner request, Send of the quotation, the sanctions review and the manager's approval keep their own buttons.

## What Spot never does here

It never sends by itself, never chooses a price, never confirms a name, an address or a figure for you. The pieces card never tells you whether to take the cargo or what to do about a flag.
