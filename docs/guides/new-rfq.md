---
screen: New RFQ
path: /rfqs/new
who: Coordinators, and an Owner the Admin marked as also a coordinator. The RFQ you create is assigned to you.
updated: 2026-12-13
---

# New RFQ

Verified against the code on 2026-12-13 (round 7.4).

## What this screen is for

For a request that did not arrive by mail: a phone call, WhatsApp, a visit. You either fill in the form, or paste the customer's words and let Spot fill the form for you to check. Mail sent to a connected mailbox becomes an RFQ by itself and does not need this screen.

## What you can do here

1. **Paste a request instead of typing.** In the box "Paste a request from WhatsApp, a phone note or an email", paste the text and press **Read it and fill the form**. Spot fills what it can read and shows "Read from the text:" and "Left blank:", plus any notes and "Still to ask the customer". Anything it could not read is left blank, never guessed. The first time you press **Read it and fill the form** (and the first time you read an image) a short notice says the text or picture is read by an AI model (Anthropic’s Claude) and is not kept; press Accept to go on. It is not shown again on that browser. An address written inside an instruction ("send ... to", "cc", "reply to", "أرسل", "نسخة") is never put in Contact email: it is shown as "Address mentioned in the text, not used". A contact email from pasted or typed text is "Address not confirmed" until you confirm it on the RFQ page; a quotation or questions cannot be sent to it before. Nothing is created until you press Create the RFQ. Always check each field.
2. **Choose the customer.**
   - **A customer we have**: type at least two letters in **Search customers**, press the right name. **Change** lets you pick another.
   - **A new customer**: fill **Company name**, and if you know them **Contact name** and **Contact email**. If similar names exist you see "These customers have a similar name. Use one if it is the same company." with a **Use** button for each.
3. **Choose how it moves.** Pick one of: Sea, full container; Sea, part container; Air; Truck, full load; Truck, part load. The extra boxes change with the mode (for example container type and how many containers, and for a reefer container the three optional boxes Ventilation, Humidity and Power needed on the road leg: see the guide "Reefer cargo and partner marks"; cbm and kg; pieces and chargeable weight; how many trucks and truck type; pallets, kg and cbm).
4. **Say where from and where to.** Type a port, airport or town in **From** and **To**. When you leave the box or press Enter, Spot checks the place. You see the code (known), "taken as ..." with **Change** (a guess you can correct), or "Which place do you mean?" with choices (one may be tagged "closest match"). You can also press **Search for a place**, type in **Place name** and press **Search**. When you pick a place, Spot remembers it: "Saved: next time ... means ...".
5. **Fill the cargo.** **Goods**, **Total weight (kg)**, **Total volume (cbm)**, **Pieces, one line per size**, and tick **Dangerous goods**, **Needs a reefer (temperature controlled)** or **Out of gauge** where they apply.
6. **Fill terms and dates.** **Incoterm** (or Not stated); **Our customer is the** Buyer or Seller (Spot suggests one from the lane: buyer when the goods come into your company's country, seller when they leave it; you can change it); **Cargo ready**; **Needed by**; **Transshipment**: Direct only, Transshipment is acceptable, or Via a named hub (then type **Which hub** as a place code such as AEJEA; the server accepts only a code there, not a name).
7. **Press Create the RFQ.** You land in the Inbox, with the new RFQ's pane open on **Check the request**. You must have a customer, a mode, and text in both From and To, or you see a message saying which is missing.

## What Spot never does here

- It does not send anything to the customer or to partners.
- It does not store the pasted text.
- It does not guess a field it cannot read; the field stays blank.
- It does not check form-made RFQs for duplicates (only RFQs read from mail get the "Possible duplicate" check).
- It lets you enter only one lane. A second lane is not available yet.

## Things people ask

**I typed a new customer but the RFQ says "Pick the customer". Why?** A new customer is created only when you give a company name and a contact email, and no customer already has that name. With a name only, or when several customers have the same name, the RFQ is made but held: the RFQ pane says "Pick the customer. The draft waits until you do." Add the customer on the Customers screen, then pick them on the RFQ page.

**If I type a name that already exists?** When exactly one customer has that name, Spot uses it.

**Who gets the RFQ?** You do. It appears as "created by you".

**The paste read the wrong thing.** Correct the field before pressing Create, or fix it later with **Edit details** in the RFQ pane (on **Check the request**).

**Can I attach files?** No: the form keeps no attachments. But you can have Spot read a picture of a request: see *Read an image* below.

**Do I have to fill everything?** No. Only customer, mode, From and To. But partner requests cannot start until the lane and equipment are complete (the step **Check the request** in the RFQ pane lists what is missing).

**Why did my hub get refused?** "Via a named hub" is checked like From and To: type the name (or the five-letter code) and Spot confirms it, or shows suggestions to pick from. It is never chosen for you. If it stays in doubt the save answers "Pick the place from the list." and nothing is saved.

## Read an image

Under the paste box, **Read an image** takes a photo, a screenshot or a scanned PDF of a customer's request. Choose up to 5 images, or one scanned PDF of up to 10 pages (5 MB a file), and press **Read the image and fill the form**.

- Spot fills the form like the paste box does, and shows each field it read with the sentence it copied from the picture. Check each one against the picture before you press **Create the RFQ**. Nothing is guessed: a value that is not in the sentence the model copied is dropped and left blank.
- The RFQ you make is marked **Read from an image: check it against the attachment**, and partner requests wait until someone presses **Confirm these fields** in the RFQ pane (see the guide "The RFQ pane"). The picture itself is not kept.
- **Names in scans are hidden where they can be read locally, not always.** Before a picture goes to the model, Spot reads its text on its own server, with two text readers whose findings are put together (a second reader was added in round 5.1: it finds more names, in handwriting and crowded pages). The names of your customers, partners and colleagues, email addresses and phone numbers it finds there are blacked out, and a short label is written in the black box (for example CUSTOMER_1), as is done for the text of a mail; the model's answer gets the real name back. A PDF page that has text is sent as text (with the names replaced, as in a mail); a page whose table cannot be rebuilt with confidence is sent as a picture instead, after the black-out, and then every page of that PDF goes the same way; a page with no text is a picture. If this local reading fails, the picture is not sent and you get the usual "could not be read" message. What the local reading cannot see (for example a name in a logo, a stamp or handwriting) may still reach the model. A name Spot restored from its own reading of the picture (one that is not in your records) is shown like every other value read from an image, under **Still need you**, and counts only when you confirm the fields. Where a name touches an amount, an id or a date, the black box is cut around the figure so the figure always stays readable; a letter or two of the name may then stay visible ("partly visible"). On Spot's test pages (synthetic, 91 names written in five ways):

  | How a name was written on the page | Names on the 10 test pages | Hidden by the local reading | Partly visible (cut around a figure) | Still readable in the image |
  |---|---|---|---|---|
  | Typed text | 49 | 41 | 4 | 4 |
  | Letterhead or footer | 18 | 12 | 4 | 2 |
  | Logo | 7 | 7 | 0 | 0 |
  | Stamp | 6 | 3 | 0 | 3 |
  | Handwriting | 11 | 7 | 2 | 2 |
  | All | 91 | 70 | 10 | 11 |
- Each image or page counts against the company's daily limit for reading images (set by the Admin under Caps; partner replies use the same limit). When it is used up, or the picture cannot be read, you get a plain message and the form stays open: type the request by hand as always.

## Related screens

Inbox, The RFQ pane, Customers.

<!-- verified against: apps/web/app/(app)/rfqs/new/page.tsx, components/features/rfqs/NewRfqForm.tsx, CargoFields.tsx, ModePicker.tsx, components/features/places/PlaceField.tsx, lib/rfq.ts; apps/api/src/modules/rfqs/rfqs.controller.ts (create, read-text, read-image, createSchema) -->
