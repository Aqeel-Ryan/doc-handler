---
screen: The RFQ pane
path: /inbox (the RFQ pane: /inbox?rfq=<id>&step=<step>)
who: Coordinators (and an Owner the Admin marked as also a coordinator), for their own RFQs and the unassigned ones. A manager, a plain Owner and the Admin have no inbox and no pane.
updated: 2026-12-13
---

# The RFQ pane (all the work on an RFQ, in the Inbox)

Verified against the code on 2026-12-13 (round 7.4).

## What the pane is for

All the work on an RFQ happens in the Inbox, in the pane on the right of the mail you are reading, one step at a time. There are no separate pages for checking a request or reviewing a price any more, and no step leaves the mail screen: the mail list stays where it is.

A customer's new request usually arrives in the company's common mailbox (for example rfq@your-company). When Spot could read it, it is already an RFQ (its row carries the reference and a tag; an RFQ nobody has yet is under **Needs me**), and when it could not it carries **Possible RFQ** (see that guide). Open the pane by pressing an RFQ's row in the mail list (all the mail of one RFQ is one row), a row of a smart folder (see the guide "Inbox"), a reference on the page **RFQs** followed by **Open in the inbox**, or a link from an alert or from Aqeel. The pane always opens on the RFQ's next step: the one that needs doing now. Opening the pane, or looking at a step, never marks a mail read and never changes the RFQ's tag.

At the top of the pane: the reference, the RFQ's state, its tag (whose turn it is and what is next, the same words as on its row in the mail list), the route, **Claim** (when nobody has it) or **Pass on** (when it is yours), and **Details and timeline**, which opens the RFQ's read-only page (see the guide "The RFQ page"). The link at the top of that page, **Inbox**, brings you back to this RFQ's pane. Under that, **What Aqeel found** folds open to show the fields read from the mail, what is still missing, who is waiting on whom and what changed since you last looked.

## The steps

The steps run in this order of the work:

1. **Check the request**: the customer, the name and address, the lanes and the cargo. It ends with the button **Confirm request details** and, beside it, **Not an RFQ**: if the mail was not a request, press **Not an RFQ** and confirm. The RFQ is closed (cancelled, noted "Not an RFQ"), the mail goes back to being ordinary mail and does not come back as a Possible RFQ. It works only while nothing has been sent on the RFQ; after that use **Cancel**.
2. **Ask the partners**: choose who to ask, draft the requests, send them (each with its own **Send**, or Send all, which presses each Send in turn), then the replies and the prices read from them.
3. **Compare prices**: the options side by side, and your choice.
4. **Set the price**: the margin, the validity, the payment terms, and the quotation draft.
5. **Send the quotation**: the draft, its PDF, a manager's approval where needed, and **Send**.
6. **Customer’s answer**: waiting on the customer, the customer's answer and any change they ask for (a revised quotation runs in the same pane), and the outcome.

When the RFQ is won, three more steps follow: **Protection document**, **Booking confirmation** and **Hand-over** (see the guides "Booking" and "Partner protection document"). A lost, expired or cancelled RFQ shows **Closed**.

Under the header the rail shows the step you are on. The steps already done are folded under **Previous steps**; press one to look at it, and the pane says "You are looking at an earlier step: {step}." with a button to go back to the next step. Later steps are not shown until the work gets there. When the work moves on (you pressed a step's button, or a partner's reply arrived), the pane follows to the new next step by itself, unless you were looking back.

## Widening the pane

For comparing prices, and for reading a draft or a document, the pane widens over the reading area; the mail list stays visible. It widens by itself on **Compare prices** and when you go into a draft's text. Press **Widen** to widen it yourself, and **Narrow** (or Esc) to make it narrow again. Widening never takes you to another page.

## Step 1: Check the request

1. **The customer.** When the mail comes from an address that is already a contact of a customer, that customer is used. When the sender is not known, Spot makes the customer from the mail itself, so you do not have to add it first: the step shows **Customer name: {name}** with **Confirm** and **Edit** beside it, and under it where the name came from (for example taken from the email address) (or taken from the sender's name, or read from the mail) and **Partner requests can go ahead. A quotation cannot be drafted until you confirm the name.** Press **Confirm**, or **Edit** and type the name (see 2). Only when Spot cannot tell who the customer is at all, **pick the customer** from the list (see "On Check the request" below).
1b. **Recommended from earlier reviews.** Values Spot filled in from earlier reviews (a place, a name, a customer, goods or a container type read from an image) are listed in a box with the mark Recommended, from N earlier reviews and an **Edit** button; the count says how many. There is no tick per field: the button at the bottom accepts what is shown, and **Edit** hands that field to you (a correction). Never a coverage answer, a price, a sanctions decision or a number from an image.
2. If the customer's name came from a mail, press **Confirm** beside the customer name (it is saved at once), or press **Edit**, type the name and press **Save** (**Cancel** leaves it unanswered).
3. If the customer's address did not come from a verified sender, tick **This address is right**; it is saved with the button **Confirm request details** (or **Save these answers**).
4. If fields were read from an image, compare each with the attachment, correct what is wrong, and tick **I checked these fields against the attachment**.
5. The places and the equipment are shown with the lanes, inside the folded block **What Aqeel found** on this step; what is still missing is listed (fix it under **Edit details** on this same step). For a possible duplicate, write why it is not one: the note is the decision, and it releases the hold.
6. The partners are not chosen on this step: you choose them on the next step, **Ask the partners**.
6b. **What the customer said about the pieces.** When the customer's mail states something about one piece (its size, its weight, that it cannot be stacked, dangerous goods, or a temperature), a card with this name lists each fact as plain words with its figure and the usual limit it is set beside, for example the longest piece against the inside length of a standard trailer. Under each flag you read "The customer wrote:" and the customer's own sentence, and "Limit: a standard dimension" or "Limit: an assumption". These are facts to look at, not instructions: the card never says what to do. A fact the customer did not state is not shown, and the card does not show at all when there is nothing to show. Beside each flag:
   - **Ask a colleague** makes a draft question about cargo acceptance for that flag (the same draft as the **Ask a colleague** card in the pane: you give a colleague's address inside the company, press **Make the draft**, then read it and press **Send** yourself; see the guide "Ask a colleague"). Only people who may change the RFQ see it.
   - **This was read wrongly: remove it** takes that fact off the RFQ when Spot read the sentence wrongly. It is recorded with your name on the timeline and in the audit log.
6c. **Same as an earlier RFQ of this customer.** When the customer has an earlier RFQ that you hold or held, and partners have not been asked yet and no quotation has been sent on this one, the box **Same as an earlier RFQ of this customer** lists them ("RFQ-2026-0100: Shanghai → Hamad (FCL)"). Choose one under **Choose an earlier RFQ…** and press **Copy**. It copies the places, the cargo, the equipment and the Incoterm, and only where this request has nothing yet; what it left alone is listed under "Not copied, because this request already has them". It never copies a price, a partner, the customer's name or their address. Each copied place shows the tag **Copied from RFQ-n** with an **Undo** that asks the question again.
6d. **Questions Spot does not ask twice.** A question you or the customer already answered is not put to you again, and it says how it was answered, as a line with a tick:
   - **Confirmed by you earlier on this RFQ**: you answered the same question, about the same words, on this RFQ before. Nothing wider is carried: another RFQ, another partner or other words ask again, and changing a fact the answer rests on (a place, the destination) asks again.
   - **Matches the customer's request**: a partner's coverage words agree with the customer's request, read from two different mails that did not come from the same party.
   - **Answered by the customer**: the customer's own reply to a question we sent named exactly one of the choices offered; the customer's sentence is shown beside the line.
   Each of these lines has **Undo**. Undo removes the answer and asks the question again; the same words never answer it a second time. Spot never carries or matches a price, a sanctions answer, an approval or a figure read from an image. Pressing **Confirm request details** (or any review button) on an unassigned RFQ claims it for you.
7. Press **Confirm request details**. Spot saves the answers of the step and records on the timeline that the request was confirmed. It writes no partner drafts and sends nothing. If something is still missing, the press is refused and the step says what. The pane then moves on to **Ask the partners** (the tag says **Needs you: choose the partners**), where you choose who to ask and draft the requests (see the guide "Partner prices"). Each request goes only when you press its own **Send**.

If the partners were asked already and a name or an address is still waiting, **Save these answers** posts the ticks without asking again.

## On Check the request: notices, the customer, Edit details and the drafts

1. **Notices.** Several can show at once at the top of the step. **Possible duplicate**: "Possible duplicate of {reference}: same customer, route and shipment within 14 days. Freight partners are not asked until you decide." with "It is with {name}." or "Nobody has it yet." Only the other RFQ's reference and the name of its person are shown: ask that person. **Pick the customer / Pick the contact**: "The draft waits until you do." The line under **Customer name** says where the name came from. **Address not confirmed** shows when the customer's address did not come from a verified sender; until it is confirmed Send refuses the quotation to it. **Address mentioned in the text, not used**: addresses written inside an instruction ("send our price list to ...", "cc ...") are never taken as the customer's; they are listed so you can see them.
2. **A duplicate hold.** Check with the person who has the other RFQ, then write why in **Why it is not a duplicate (this releases the hold)**. The note is the decision: it goes with the step's button and is recorded.
3. **Pick the customer.** Shown only when Spot could not tell who the customer is (for example a chat from a number no customer contact is confirmed for, or a request typed without a contact). Type two or more letters in **Search customers**, press the customer and choose the contact; **Choose another** changes it. A customer you pick from this list must already exist (add it on the Customers screen first, with the contact's phone number for a WhatsApp chat). A request from an unknown sender does not need this: Spot makes the customer from the mail and asks you to confirm the name (see step 1 above).
4. **Fix what is missing.** The list uses plain names (Where it ships from, Where it ships to, How it moves, Container type, How many containers, and so on). For a place written but not confirmed, open **Edit details** and pick the place.
5. **Edit details.** Inside the folded block **What Aqeel found** press **Edit details** (a missing place also offers the link **Fix it under Edit details**), change the mode, From, To, equipment and cargo fields (the same fields as New RFQ) and press **Save**. After saving, Spot rewrites its one draft of questions for the customer from what the RFQ still asks, so make your own edits to that draft last.
6. **Read and edit the drafts.** If drafts already exist (for example a question to the customer), under "Drafts" each draft says who it goes to. While it is a draft you can change **Subject**, **Message** and **Language** and press **Save the draft**. If someone inside asked for the quote, **Send to the requester instead** (and **Send to the customer instead**) switches the recipient. The pane widens when you go into a draft's text. This **Drafts** card has no Send button: it is for reading and editing. A partner request is sent from **Ask the partners**, the quotation from **Send the quotation**, and words to the customer by pressing **Reply** on the customer's mail, where you read the mail and press **Send** yourself. Nothing leaves until you do.
7. **Take or pass on.** At the top of the pane: **Claim** when nobody has the RFQ (pressing any review button on an unassigned RFQ claims it too), **Pass on** when it is yours: choose the coordinator in "Pass it on to" and press **Confirm**. After you pass it on you can still read it but not change it. Nobody else reassigns an RFQ.

## Step 2: Ask the partners

Choose who to ask, draft the requests (one draft per partner, and nothing is ticked for you when the request needs reefer, dangerous goods or oversized handling: see the guide "Reefer cargo and partner marks"), send each with its own **Send** (and Send all, which presses each Send in turn), then the replies as they arrive and the prices read from them: see the guide "Partner prices". While the partners have not all replied and their wait time has not passed, the tag says **Waiting on partners** with how many replied. When a reply needs you (options to choose from, a price with no currency, readings that disagree, figures read from an image) the tag says **Needs you: a partner reply needs you**. When the wait time passed with no reply at all, it says **Needs you: no partner replied in time**. When prices are in, the pane moves on to **Compare prices**.

## Steps 3 and 4: Compare prices, Set the price

1. The replies and the prices are shown, and the pane widens over the reading area so the options have room. **The comparison opens by itself** once a partner price is in: there is no "Close and compare" and no "Compare the prices". If new prices arrive later, press **Compare again**.
2. **Choose an option** (a radio; none is chosen for you, the **Lowest price** one is only marked). For the option you chose the screen shows what must be answered:
   - a price read from a partner's image: the figures with their fields and **I checked these against the attachment**;
   - the **coverage question** for each quote ("This rate covers delivery to ...?"), with the partner's own sentence and Spot's reading as text; Yes and No start empty. For a price read from an image Spot has no suggestion (nothing is confirmed yet);
   - a tick for each thing the option does not price ("Destination charges are not priced");
   - the cost, the **margin on cost** (the field starts with the **Suggested margin** and says where it comes from: your last quote to this customer on this lane, your last quote to this customer, or your default; it shows what it comes to; see [margins.md](margins.md)), the payment terms (only when the company switch is on; nothing is chosen to start with, and you pick one or **No payment terms**), **Valid until** (it starts at the earliest validity among the partner quotes of the option; when no partner gave one it is empty and you enter the date; a date later than the partner's shows the note "This is later than the partner's validity", and a date in the past is refused), the language of the quotation and whether to show direct or via. The draft button stays off, with a plain message, until the terms (when the switch is on) and the date are given.
3. Press **Make the quotation draft at X%**. The pane moves on to **Send the quotation**: the draft, its PDF and its Send. With a manager, the margin of every quotation is approved by that manager: it is asked for after the draft.

### When the customer changed the request after a quotation was sent (a revised quotation)

Once you apply the customer's change (the **Customer answer** card, on the step **Customer’s answer**), the pane opens on the price step again even though a quotation was sent. A note says which version the customer holds and that what you confirm becomes the next version. The sent version is not touched: the customer keeps holding it until you press **Send** on the new one. Only what changed is asked again: an answer you gave on this RFQ that does not rest on the changed fact (for example the coverage answer, when only the number of containers changed) is carried and shown with a tag that says you confirmed it earlier on this RFQ, with an Undo; the option, what is not priced, the margin, the payment terms and **Valid until** are asked every time. The new draft's mail and PDF say "This replaces our quotation of <date> (version n)". The new version goes through every check at Send again (the content you read, the customer's address, sanctions, a manager's approval where it is needed, the validity, the sending limits and your mailbox). When it is sent, the earlier version is marked "Replaced by version n" in **Versions of this quotation**, and **Open** shows it read-only (its summary, its mail and its PDF). If you withdraw the new draft, the earlier version stays valid and standing.
4. Clear a sanctions match if one is open (only a named reviewer can).


## Steps 5 and 6: Send the quotation, Customer’s answer

1. **Send the quotation.** The quotation draft, its PDF and its **Send**. Read the mail, then press **Send** yourself. Where the terms need a manager's approval the card says so and the tag says **Waiting on your manager**; when the manager answers it says **Needs you: your manager answered** (see the guide "Manager's approval").
2. **Customer’s answer.** After Send the tag says **Waiting on customer**. While the customer has not answered, the buttons for lost, pause and cancel are folded under **Manage RFQ** at the bottom of the pane (see the guide "Outcome"). Two days before a sent quotation nobody answered stops being valid, the tag says that it lapses on that date, and the RFQ is under **Needs me**. When the customer answers, the tag says **Needs you: the customer answered** and the **Customer answer** card shows what they said (see the guide "Customer answer"). The **Outcome** card is on this step too (see the guide "Outcome").

## Parties named on the shipment

The card **Parties named on the shipment** (in the pane on **Check the request** and on the won steps) holds three optional names: the **Consignee**, the **Shipper** and the **Notify party** (each with an optional two-letter country).

- **Read from the mail.** When a mail states them on a line of their own ("Consignee: ...", "Shipper/Exporter: ...", "Notify party: ...", or in Arabic "المرسل إليه: ...", "الشاحن: ...", "الطرف المُخطَر: ...") Spot takes the name, and only the name, from the new text of the mail (never the quoted history, never the address). "To order", "same as consignee", "TBA" and "N/A" are not names: they are skipped and the read notes say so. The card then says "read from the mail".
- **Add or change them yourself.** Anyone who may change the RFQ presses **Edit** on the card, types a name (and a country if known) and presses **Save**. Leave a name empty to remove it. The card then says "entered by a person". The change is recorded in the audit log and on the timeline ("Parties on the shipment changed").
- **They are screened.** Each name is checked against your sanctions lists like the customer is, and the Sanctions check card shows which role matched ("Consignee", "Shipper" or "Notify party"). A country on the Owner's blocked-country list opens a review as well. Saving screens again; a match already cleared as "not the same party" is not asked again unless the listed entry changes. An open match stops a send, as before; it does not stop partner requests.
- The New RFQ form has the same three fields, and the paste box fills them when the pasted text states them.

## Ask a colleague

The card **Ask a colleague** is in the RFQ pane in the Inbox (on most steps, lower down in the step's content; scroll to it), not on the **Details and timeline** page, which is read-only. It is for a question to a colleague inside the company about this RFQ (space and cut-off, cargo acceptance, a duty estimate, a customer's account status, or any other question). Spot only writes a draft mail. You read it and press **Send** yourself, the same Send as every other mail, with the same checks (and the same hourly limit).

1. **Make the draft.** You do not have to claim the RFQ first when nobody has it (any coordinator may use the card then); when it is someone else's you see no form. Under **Ask a colleague** choose **Your question** (Space and cut-off, Cargo acceptance, Duty estimate, Customer account status, Another question), type the colleague's address in **The colleague's email address (inside the company)**, add a few words under **Something to add (optional)** (for Another question the box is **Write your question** and is needed), then press **Make the draft**. Only a registered colleague or an address on one of the company's own domains is accepted; any other address is refused, again when the draft is edited and again at Send. A line says "The draft is made. Read it in the “Ask a colleague” card of this request, then press Send."
2. **Read and send it.** The draft appears in the list on the same card, marked "Draft: not sent yet", with its subject and message. Change them if you want, press **Save the draft**, then **Send**. Press Send only after saving your changes. After Send the card shows the question as sent (it is no longer a draft).
3. **Wait.** After Send the card says **Waiting on a colleague**, and so does the RFQ's tag (on its row in the mail list and at the top of the pane), unless something else needs you first. The colleague needs no account: they answer by ordinary mail, from their own mailbox, keeping the subject.
4. **Enter the answer.** When the colleague's reply arrives on the same mail thread, the card says "A colleague replied: enter the answer", the tag says **Needs you: a colleague replied** and you get the alert "A colleague replied". Spot does not read the colleague's mail and keeps none of it: open the reply in your mailbox, then write what the colleague said under **The answer** (at most 500 characters). Where the question has one, also tick Yes or No (space and cut-off, cargo acceptance, customer account status) or give **The figure** and **Unit or currency** (duty estimate). Press **Save the answer**. The answer is kept with your name and the time, marked as not read from a mail. The card then shows it with "Entered by {name}" and the tag goes back to the next step of the work.

Nothing here sends by itself. Spot never reads the colleague's reply and never answers for the colleague.

## When the request arrived as a scan or a photo

A customer's request can come as a photo, a screenshot or a scanned PDF with nothing in the mail body (or only "see attached"). From the common mailbox or a contact you already know, Spot reads the pictures and makes the RFQ, with everything it read from them marked.

- At the top you see **Read from an image: check it against the attachment**, then each field it read, the sentence the model copied from the picture for it, and the file it came from. The RFQ's details page shows **Image read: confirm** at the top. Spot does not keep the attachment (see below).
- Spot cannot check these fields against any text, so **partner requests cannot start** (the step lists *Fields were read from an image: confirm them before asking partners* as still missing, and **Confirm request details** is refused) until you tick **I checked these fields against the attachment**. You can correct a value in its box first; a corrected value goes through the same checks as Edit details, and is marked *Corrected by a person*. The confirmation records who and when.
- Only people who may edit the RFQ see the copied sentences. They are the customer's own words from the attachment, kept short (300 characters at most each).
- **Names in scans are hidden where they can be read locally, not always.** Before a picture goes to the model, Spot reads its text on its own server, with two text readers whose findings are put together (a second reader was added in round 5.1: it finds more names, in handwriting and crowded pages). The names of your customers, partners and colleagues, email addresses and phone numbers it finds there are blacked out, and a short label is written in the black box (for example CUSTOMER_1), as is done for the text of a mail; the model's answer gets the real name back. A PDF page that has text is sent as text (with the names replaced, as in a mail); a page whose table cannot be rebuilt with confidence is sent as a picture instead, after the black-out, and then every page of that PDF goes the same way; a page with no text is a picture. If this local reading fails, the picture is not sent and you get the usual "could not be read" message. What the local reading cannot see (for example a name in a logo, a stamp or handwriting) may still reach the model. A name Spot restored from its own reading of the picture (one that is not in your records) is shown like every other value read from an image, under **Still need you**, and counts only when you confirm the fields. Where a name touches an amount, an id or a date, the black box is cut around the figure so the figure always stays readable; a letter or two of the name may then stay visible ("partly visible"). On Spot's test pages (synthetic, 91 names written in five ways):

  | How a name was written on the page | Names on the 10 test pages | Hidden by the local reading | Partly visible (cut around a figure) | Still readable in the image |
  |---|---|---|---|---|
  | Typed text | 49 | 41 | 4 | 4 |
  | Letterhead or footer | 18 | 12 | 4 | 2 |
  | Logo | 7 | 7 | 0 | 0 |
  | Stamp | 6 | 3 | 0 | 3 |
  | Handwriting | 11 | 7 | 2 | 2 |
  | All | 91 | 70 | 10 | 11 |
- A mail that has text uses the text and spends no image read. If the pictures cannot be read, the daily limit for reading images is used up (the limit is shared with the images in partner replies), or reading images is off, the mail stays in your Inbox as a Possible RFQ. The New RFQ form is always open.

**Seeing the attachment.** Beside the values read, the panel shows the picture, fetched from the mailbox at that moment (a PDF gets **Open the PDF in a new tab**). After the fields are confirmed, press **Show the attachment**. Spot stores no copy.

- You see it only if you can see the RFQ and the mail arrived in the company's common mailbox or in your own mailbox. Each view is recorded in the audit log with your name.
- If it cannot be shown (the mail was moved or deleted, the mailbox is not connected, it is not your mailbox, the file is over 15 MB, is not a picture or PDF, or did not pass the malware check), you see the file name and **open it in your mailbox**.
- For a file you uploaded with **Read an image**, there is no mail to fetch: you see the file name and a note that the file was not stored.
- The sentences and file names are shown to staff who may edit the RFQ, so others see no attachment in this panel.

## What is not merged

Send of a partner request, Send of the quotation, the sanctions review and the manager's approval keep their own buttons. Every check that stopped a send before still stops it here, in the same words.

## What Spot never does here

It never sends by itself, never chooses a price, never confirms a name, an address or a figure for you. The pieces card never tells you whether to take the cargo or what to do about a flag. Opening the pane or a step never marks a mail read and never changes a tag.

## Things people ask

**Where did the Check the request and Review the price pages go?** Into the pane, as its steps. An old link to them opens the pane on the matching step.

**Where did the button Looks right, ask the partners go?** It is now **Confirm request details**, which drafts nothing. The partners are chosen and their requests drafted on the next step, **Ask the partners**.

**Why does the step I am on do nothing when I press it?** It is a plain label, not a button. Pressing a step name works only for finished steps, under **Previous steps**.

**Why does the pane open on a step I did not choose?** It opens on the next step of the work. Press an earlier step on the rail to look at it.

**Why can I not open a later step?** Later steps open when the work gets there.

**The pane covers the mail I was reading.** It is widened. Press **Narrow** or Esc.

**Where is the history of the RFQ?** Press **Details and timeline** at the top of the pane. Its link **Inbox** brings you back to the pane.

## Related screens

Inbox, The RFQ page, Partner prices, Compare, choose and quotation, Customer answer, Booking, Manager's approval.

<!-- verified against: apps/web/components/features/inbox/RfqPanel.tsx, pane/{StepPane,StepContent,About}.tsx, lib/pane.ts, lib/inbox.ts (tagText), components/features/rfqs/{CheckRequest,RfqActions,RfqParties,RfqEdit,Drafts}.tsx, compare/ReviewPrice.tsx, quotation/Quotation.tsx, colleague/ColleaguePanel.tsx; packages/intake/src/inbox/work.ts -->
