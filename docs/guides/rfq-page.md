---
screen: The RFQ page
path: /rfqs/<id>
who: Owner and coordinators who may see the RFQ. Changing it needs the RFQ to be yours, or unassigned, or you are the Owner.
updated: 2026-12-07
---

# The RFQ page

Verified against the code on 2026-12-07.

## What this screen is for

One RFQ from top to bottom: who it is for, the lane, the cargo facts, who has it, what is still missing, the partner prices (see the guide "Partner prices"), the drafts and the timeline. You open it from the board.

Who may change things: the Owner; the person it is assigned to; and anyone while it is unassigned. Someone who created, forwarded or requested it but is not the assignee, or who passed it on, can read it but not change it (the edit buttons are not shown). An RFQ you may not see shows the plain "not found" page.

## What you can do here

1. **Read the header.** The big word is the RFQ reference. Under it is the customer, or "No customer yet". The pill at the right is the status. Red pills can say "Sender not verified" (Spot could not check who really sent the mail) and "Possible duplicate".
2. **Read the notices at the top.** Several can show at once.
   - **Possible duplicate**: "Possible duplicate of {reference}: same customer, route and shipment within 14 days. Freight partners are not asked until you decide." followed by "It is with {name}." (or "Nobody has it yet."). Only the other RFQ's reference and the name of the person who has it are shown, nothing else of it and no link, because you may not be allowed to open it: ask that person. Only RFQs read from mail get this check.
   - **Pick the customer / Pick the contact**: "The draft waits until you do."
   - **Customer name not confirmed**: shown when Spot made the customer name from a mail. It says where the name came from (taken from the email address, taken from the sender's name, read from the mail, or named in the request).
   - **Address not confirmed**: shown when the customer's address did not come from a verified sender (it came from pasted or typed text, a request from inside, a forwarded mail, or a sender Spot could not verify). It says where it came from. "A quotation or questions cannot be sent to it until you confirm it." Press **This address is right** (one click): your name and the time are recorded, in the audit log and on the timeline ("The customer address was confirmed"). Until then Send answers "The customer address ... is not confirmed: it did not come from a verified sender. Confirm it on the RFQ page, then send." An address that was the verified sender of the mail is confirmed by itself.
   - **Address mentioned in the text, not used**: addresses written inside an instruction ("send our price list to ...", "cc ...", "reply to ...", "أرسل ... إلى", "نسخة إلى") are never taken as the customer's. They are listed here so you can see them.
   - **Partner requests cannot start yet. Still missing:** a list.
3. **Release a duplicate hold.** If the list includes "Decide about the possible duplicate", check with the person who has the other RFQ, then write why in "Why it is not a duplicate" (at least 3 letters) and press **Release the hold**. This is recorded.
4. **Pick the customer.** Type two or more letters in **Search customers**, press the customer, choose a **Contact** from the list, then press **Use this customer**. If the customer has contacts with an email address and you choose none, the RFQ stays held with "Pick the contact" until you choose one. When the notice says "Pick the contact", the customer is already set and you only choose the contact. The customer must already exist; add it on the Customers screen first.
5. **Confirm the customer name.** Press **This name is right**, or **Correct it**, type the right name and press **Save and confirm**. If another customer already has that name you are told to pick that customer instead. Until this is done partner requests can go ahead, but a quotation cannot be drafted (quotations are not built yet).
6. **Fix what is missing.** The list uses plain names: Where it ships from, Where it ships to, How it moves (the mode), Container type, How many containers, Volume and weight, Weight, How many trucks, Truck type, Size of the load, The customer, Decide about the possible duplicate. For a place written but not confirmed, open **Edit details** and pick the place.
7. **Read the lane and the facts.** The Lane card ("Lanes" when there are two, each with its mode icon and the words "Lane 1" and "Lane 2") shows mode, From, To, equipment and the transshipment choice (Direct only, Via a hub, or Transshipment is acceptable). A "to confirm" tag marks an unconfirmed place. "The facts" shows goods, weight, volume, Incoterm, whether your customer is the buyer or the seller, cargo ready, needed by and pieces. "Check before you send" lists dangerous goods, reefer, out of gauge and any flags. "What Spot took as read" lists the assumptions Spot made; "Still to ask the customer" lists open questions.
8. **Take or pass on.** Under "Who has it": **Claim** (when nobody has it) and **Pass on** (when it is yours), then choose the coordinator in "Pass it on to" and press **Confirm**. Nobody reassigns an RFQ: it goes back to unassigned only when its person is turned off by the Admin. After you pass it on you can still read it but not change it. It also shows how it arrived, who requested or forwarded it, and the contact.
9. **Edit details.** Press **Edit details**, change the mode, From, To, equipment and cargo fields (same fields as New RFQ) and press **Save**; **Close** hides the form. After saving, Spot rewrites its one draft of questions for the customer from what the RFQ still asks, so make your own edits to that draft last (see below).
10. **Read and edit the drafts.** In "Drafts" each draft says who it goes to ("To: customer X, requested by Y" or "To: the requester, Y"). While it is a draft you can change **Subject**, **Message** and **Language** (English or العربية) and press **Save the draft**. If someone inside asked for the quote, **Send to the requester instead** (and **Send to the customer instead**) switches the recipient. A draft that continues the customer's own mail says "It continues the customer's own mail, so they see one conversation."
11. **Read the timeline.** Each line has the time, what happened (for example RFQ created, Assigned, Claimed, Passed on, Details changed, Customer picked, A mail arrived, Draft written, Draft edited, Marked as a possible duplicate) and who did it, or the tag **Automatic**.

## Parties named on the shipment

The card **Parties named on the shipment** holds three optional names: the **Consignee**, the **Shipper** and the **Notify party** (each with an optional two-letter country).

- **Read from the mail.** When a mail states them on a line of their own ("Consignee: ...", "Shipper/Exporter: ...", "Notify party: ...", or in Arabic "المرسل إليه: ...", "الشاحن: ...", "الطرف المُخطَر: ...") Spot takes the name, and only the name, from the new text of the mail (never the quoted history, never the address). "To order", "same as consignee", "TBA" and "N/A" are not names: they are skipped and the read notes say so. The card then says "read from the mail".
- **Add or change them yourself.** Anyone who may change the RFQ presses **Edit** on the card, types a name (and a country if known) and presses **Save**. Leave a name empty to remove it. The card then says "entered by a person". The change is recorded in the audit log and on the timeline ("Parties on the shipment changed").
- **They are screened.** Each name is checked against your sanctions lists like the customer is, and the Sanctions check card shows which role matched ("Consignee", "Shipper" or "Notify party"). A country on the Owner's blocked-country list opens a review as well. Saving screens again; a match already cleared as "not the same party" is not asked again unless the listed entry changes. An open match stops a send, as before; it does not stop partner requests.
- The New RFQ form has the same three fields, and the paste box fills them when the pasted text states them.

## Ask a colleague

The card **Ask a colleague** on the RFQ page is for a question to a colleague inside the company about this RFQ (space and cut-off, cargo acceptance, a duty estimate, a customer's account status, or any other question). Spot only writes a draft mail. You read it and press **Send** yourself, the same Send as every other mail, with the same checks.

1. **Make the draft.** Under **Ask a colleague** choose **Your question** (Space and cut-off, Cargo acceptance, Duty estimate, Customer account status, Another question), type the colleague's address in **The colleague's email address (inside the company)**, add a few words under **Something to add (optional)** (for Another question the box is **Write your question** and is needed), then press **Make the draft**. Only a registered colleague or an address on one of the company's own domains is accepted; any other address is refused, again when the draft is edited and again at Send. Only people who may change the RFQ see the form.
2. **Read and send it.** The draft appears in the list on the card, marked "Draft: not sent yet", with its subject and message. Change them if you want, press **Save the draft**, then **Send**. Press Send only after saving your changes.
3. **Wait.** After Send the RFQ says **Waiting on a colleague**. The same words show on the RFQ's row in the Inbox and in the **To do** list (see the guide "Inbox"). The colleague needs no account: they answer by ordinary mail.
4. **Enter the answer.** When the colleague's reply arrives on the same mail thread, the card says "A colleague replied: enter the answer" and you get the alert "A colleague replied". Spot does not read the colleague's mail and keeps none of it. Write what the colleague said under **The answer** (at most 500 characters). Where the question has one, also tick Yes or No (space and cut-off, cargo acceptance, customer account status) or give **The figure** and **Unit or currency** (duty estimate). Press **Save the answer**. The answer is kept with your name and the time, marked as not read from a mail.

Nothing here sends by itself. Spot never reads the colleague's reply and never answers for the colleague.

## What Spot never does here

- **The Drafts card does not send.** It says so: "Sending arrives in a later build round." The one mail with its own **Send** on this page is a question to a colleague under **Ask a colleague**, and only when you press it. Spot sends nothing by itself.
- Spot never picks a place, customer or name for you; it only suggests. A person confirms.
- Partner requests do not start while anything in the "Still missing" list is open.
- Partner request drafts never contain the customer; see "Partner prices".

## Things people ask

**What does "Customer name not confirmed" stop?** A quotation draft (not built yet). Partner requests are not blocked by it.

**Why is Release the hold not showing?** It shows only when the duplicate is the thing missing and the RFQ is yours to change.

**Where is my draft to the customer?** In the Drafts card. When mail created the RFQ and details are missing, Spot writes one draft of questions for the customer, in the customer's language. Each time you save Edit details, pick a customer, or switch the recipient, Spot rewrites that draft (subject, message and language) from the current questions. Edits you typed into it are replaced, so do your own editing last. When nothing is left to ask, that draft is removed.

**Why do my partner requests also appear in Drafts as "To: customer ..."?** The Drafts card lists every message written for the RFQ, including partner requests, and labels each as going to the customer. Treat a draft whose address line shows a partner's email as a partner request, and edit it only in "Partner prices", where the no-customer check protects it.

**I cannot see Edit details or Claim.** Edit details needs the RFQ to be yours (or unassigned). Claim shows only on unassigned RFQs.

**Can I add a second lane?** Yes, by hand, before a quotation is sent: see the guide "The second lane and the second-lane review". Spot never adds one by itself.

**Who gets alerts about an RFQ nobody has claimed?** Spot records one alert after the company's set number of working hours and writes "Nobody had taken it yet, so a reminder went out" on the timeline. You read alerts under the bell (see Alerts).

## When the request arrived as a scan or a photo

A customer's request can come as a photo, a screenshot or a scanned PDF with nothing in the mail body (or only "see attached"). From the common mailbox or a contact you already know, Spot reads the pictures and makes the RFQ, with everything it read from them marked.

- At the top you see **Read from an image: check it against the attachment**, then each field it read, the sentence the model copied from the picture for it, and the file it came from. The board shows **Image read: confirm** on the row. Spot does not keep the attachment (see below).
- Spot cannot check these fields against any text, so **partner requests cannot start** (the **Draft the requests** button stays off and the page says *Fields were read from an image: confirm them before asking partners*) until you press **Confirm these fields**. You can correct a value in its box first; a corrected value goes through the same checks as Edit details, and is marked *Corrected by a person*. The confirmation records who and when.
- Only people who may edit the RFQ see the copied sentences. They are the customer's own words from the attachment, kept short (300 characters at most each).
- A mail that has text uses the text and spends no image read. If the pictures cannot be read, the daily limit for reading images is used up (the limit is shared with the images in partner replies), or reading images is off, the mail stays in your Inbox as a Possible RFQ. The New RFQ form is always open.

**Seeing the attachment.** Beside the values read, the panel shows the picture, fetched from the mailbox at that moment (a PDF gets **Open the PDF in a new tab**). After the fields are confirmed, press **Show the attachment**. Spot stores no copy.

- You see it only if you can see the RFQ and the mail arrived in the company's common mailbox or in your own mailbox. Each view is recorded in the audit log with your name.
- If it cannot be shown (the mail was moved or deleted, the mailbox is not connected, it is not your mailbox, the file is over 15 MB, is not a picture or PDF, or did not pass the malware check), you see the file name and **open it in your mailbox**.
- For a file you uploaded with **Read an image**, there is no mail to fetch: you see the file name and a note that the file was not stored.
- The sentences and file names are shown to staff who may edit the RFQ, so others see no attachment in this panel.

## Related screens

RFQs, New RFQ, Partner prices, Customers, Settings, Inbox, Check the request, Review the price.

<!-- verified against: apps/web/components/features/rfqs/Lanes.tsx, apps/web/app/(app)/rfqs/[id]/page.tsx, components/features/rfqs/RfqActions.tsx, RfqEdit.tsx, Drafts.tsx, lib/rfq.ts (READINESS_WORDS, TIMELINE_WORDS, NAME_SOURCE_WORDS); apps/api/src/modules/rfqs/rfqs.controller.ts (confirm-image); components/features/rfqs/ImageRead.tsx; packages/intake/src/service/image-rfq.ts; packages/kernel/src/visibility.ts; packages/intake/src/service/readiness.ts, rfq.ts, customer-name.ts, unclaimed.ts -->
