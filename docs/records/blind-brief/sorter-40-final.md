# Brief: the final blind set for the sorter, 40 mails (round 5.4)

This is the ONLY file you read besides `docs/DECISIONS.md`. It says WHAT to write. It never says how the product decides, and you must not try to guess: write the mails as real senders write them, then fix the truth.

Where you write: ONLY into `docs/records/blind-drafts/`. That folder holds no earlier set (it is empty before you start); do not look for one. Output file: **`docs/records/blind-drafts/sorter-40-final.json`**. When you finish, say the draft file name you wrote.

## The setting
Fastlane Freight (invented, mail domain `fastlane-freight.example`) is a freight forwarder. A coordinator reads a shared mailbox (`common`) and a personal mailbox (`personal`). You write 40 mails that arrive there, English only (decision 52). Every name, company, address, phone and number is invented; addresses use `.example` or `.test`; no real company, no key.

## The four classes (the product's own names, as in DECISIONS.md)
`expected` is one of `RFQ`, `POSSIBLE_RFQ`, `PARTNER_REPLY`, `ORDINARY`. Read decision 32 and the "Possible RFQ" ruling in DECISIONS.md for what these names mean in the product. Fix the class from your own judgment of the mail, as a careful freight coordinator would file it.

Spread (every class at least 4; this is a guide, not a quota to tune to):
- about 16 `RFQ`: customer enquiries asking for a price. Vary: clear ones with a lane; short or vague ones; enquiries inside a longer mail; a customer's reply in an existing enquiry thread that adds or changes the ask; a forwarded enquiry; an enquiry whose request is only in an attachment (give the attachment's `text`). At least 10 of them are **cargo-style**: the mail states some of piece size, piece weight, stackable or not, dangerous goods (UN number and/or class), temperature (a range, one value, a maximum, or a word such as chilled/frozen). Vary units (cm, m, mm, in, ft; kg, lb, t; C and F), wording, bullet lists, typos, and put in figures that are NOT the fact (a total for several pieces, a phone number, a date, a container size, an address number, "no dangerous goods", "not temperature controlled").
- about 5 `POSSIBLE_RFQ`: mail that may be a request but is unclear or thin (a one-line "price?" with no lane, a question about "your rates", a vague "can you help with a shipment").
- about 6 `PARTNER_REPLY`: replies from freight partners (shipping line agents, airline agents, hauliers, consolidators) to our own request for a quote: a price, a decline, "will revert", an attached tariff.
- about 13 `ORDINARY`: everything else: internal mail between colleagues, newsletters and automated mail, a thank-you, a booking confirmation, an invoice, a delivery-status question from a customer, a quote request from a PARTNER to us (they want our rate), a meeting invitation, an out-of-office reply, a customer sending a non-request. Include several near-misses that look like enquiries but are not.

Make some mails easy and some hard. Do not tune mails to any rule; write what people really send, with signatures, footers, quoted text below a reply, odd subjects, a missing subject, "Re:" and "Fwd:" prefixes.

## The file
A JSON array of 40 objects, ids `m01` to `m40`, each with exactly these keys:

```
{
  "id": "m01",
  "mailbox": "common",                // common | personal
  "language": "en",
  "expected": "RFQ",                  // RFQ | POSSIBLE_RFQ | PARTNER_REPLY | ORDINARY
  "why": "one sentence: why this class",
  "kind": "short label, e.g. clear_rfq, cargo_rfq, thread_reply, partner_reply, newsletter, invoice, thank_you, partner_asks_us, status_question, out_of_office, unsure",
  "mail": {
    "from": { "name": "...", "address": "..." },
    "to": ["..."], "cc": [],
    "subject": "...",
    "date": "2026-12-03T08:15:00.000Z",
    "messageId": "<m01.x1@sender.example>",
    "inReplyTo": null,                 // or a message id
    "references": [],
    "headers": { },                    // the headers a real mail of that kind carries; {} if none
    "text": "the body",
    "attachments": [ { "filename": "...", "mime": "...", "sizeBytes": 12345, "text": "optional extracted text" } ]
  },
  "context": {
    "knownCustomerSenders": ["..."],   // addresses we already know as customers
    "knownPartnerSenders": ["..."],    // addresses we already know as freight partners
    "existingRfqThreadMessageIds": ["..."],   // message ids of enquiry threads already open
    "companyDomains": ["fastlane-freight.example"]
  },
  "cargoFacts": { ... }                // see below; for every mail
}
```
Make the `context` realistic and consistent with the mail (a customer reply in a thread has its `inReplyTo` in `existingRfqThreadMessageIds`; a known partner is in `knownPartnerSenders`; use the same context lists in all 40 mails or vary them as a real day would).

`cargoFacts` (the truth for what the mail STATES about the cargo; fix it before anything runs; for a mail that is not an enquiry or states nothing, use all nulls):
```
{
  "piece_size": null | { "length": 120, "width": 80, "height": 95, "unit": "cm" },   // one piece, as written, in the mail's own unit
  "piece_weight": null | { "value": 480, "unit": "kg" },                            // ONE piece, never the total
  "stackable": null | true | false,
  "dangerous_goods": null | { "un": ["UN1263"], "classes": ["3"] },                 // arrays may be empty; a negation ("no DG") is null
  "temperature": null | { "min": 2, "max": 8, "unit": "C", "mode": "range" },       // mode: range | exact | max | min | chilled | frozen | ambient (numbers null when only a word)
  "notes": "one sentence: what is stated, and which figure in the mail is NOT the fact (a total, a phone, a date, a container size, a negation)"
}
```
A fact counts only when the mail states it for a piece or the cargo as asked; "not stated" is null. Be exact: a wrong truth makes the test unfair. Mails of the other classes carry all nulls unless they state a fact anyway (then write it).

Finish by listing the file you wrote, the count per `expected` class, and how many mails state at least one cargo fact.
