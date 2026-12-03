# Product brief, the parts Round 2 (intake) builds to (verbatim from the product owner's prompt of 3 Dec 2026)

## 4. Principles
- Build the process every forwarder shares (an RFQ comes in, someone prices it, the customer gets a quotation). Do not model any company's reporting lines.
- A person decides and presses Send. The automation writes drafts and timeline entries only. Every email goes from the sending person's own mailbox.
- Nothing is guessed: not a port, a price, an exchange rate, a customer, a margin or a second lane. What can't be read goes to a person with the reason.
- Nothing is silently dropped. Customer mail text is not stored (sender, subject, time and outcome only). Partner replies are stored, capped, with their files.
- Partners never see the customer's name or contact details.

## 5. People and access
- Two roles only: **Owner** (settings, users, partners, rates, policies; can also do everything a coordinator does) and **Sales coordinator**. There is no sales manager role and no approval step anywhere.
- Visibility is a company setting: "own and unassigned" (default) or "all RFQs". The Owner sees all. An RFQ a person may not see answers 404, never 403.
- Cost and margin are visible to anyone who can see the RFQ.
(Decided after the brief: "own" = the assignee; the user who created, forwarded or requested it; and the coordinator who passed it on, read-only after passing. Coordinators manage partners, partner routes and rate sheets.)

## 6. Intake: one common repository
**Sources.** (1) the company's common RFQ mailbox (for example rfq@company); (2) each coordinator's own connected mailbox; (3) mail from inside the company to either of those; (4) the New RFQ form, including text pasted from WhatsApp or phone notes. All land in one RFQ queue. A public web form is later, not now.

**Who is "inside the company".** A registered user, or any address on a company domain listed in Settings (never a public webmail domain), whose mail passes the sender check. A supervisor does not need to be a user. An inside mail that fails the check goes to a person and is not read.

**Assignment, first match wins:**
1. **Allotted in the mail** (inside senders only): a coordinator is in To or Cc beside the common mailbox, or the new text starts with an allot line (`allot: sara`, `allotted to: sara@...`, `@sara`), matched against email, display name or a short handle on the user. A name that matches nobody, or two people, leaves it unassigned with the reason shown.
2. **Arrived in a coordinator's own mailbox**: that coordinator.
3. **Existing customer**: the customer's account owner, if one is set.
4. **Lane rules** (optional, Owner sets them): mode, origin, destination or cargo type to a coordinator.
5. **Otherwise unassigned**: any coordinator can claim it. Unclaimed after a company-set time in working hours (Friday and Saturday off, holidays) alerts all coordinators and the Owner, once.

A coordinator can pass their own RFQ to another coordinator; the Owner can reassign any. Both are audited and shown on the timeline.

**Three shapes of inside mail:**
- **A forward of a customer's mail** (forward subject, a forwarded header block in English or Arabic, or an attached .eml/.msg). The customer is the innermost sender from outside the company, including forwards of forwards. No outside sender found: the draft is held until the coordinator picks the customer.
- **A plain request** ("Please quote ABC Trading, 2 x 40HC Shanghai to Hamad, contact Ahmed"). Rules first, Haiku for what the rules can't decide. Extract customer company, contact name and email, route, cargo, equipment, Incoterm and dates; every value must appear in the mail or it stays blank. Match the customer against existing records: one clear match uses it; a new company with an email address creates it; no email or several matches holds the RFQ until the coordinator picks the contact.
- **Anything else from inside**: a card under "Mail that needs a person" (make an RFQ from it, or not for us).

**Who gets the reply.** The quotation and any questions go to the customer, never back to the inside sender, who is never added to To or Cc automatically. The draft shows the recipient ("To: customer X, requested by Y") with a one-click "send to the requester instead", recorded on the timeline. Sending is from the coordinator's own mailbox. When the customer's original Message-ID is known (the mail is in a connected mailbox or attached), set In-Reply-To and References so the customer sees one conversation; otherwise use "Re: original subject". The common mailbox is in Cc by default (editable), so the repository holds the whole conversation.

Keep from the old code: link-first (a mail that belongs to an RFQ never makes a second one), the duplicate guard (same customer, route and shipment within 14 days is flagged and partners are held), and "Mail that needs a person".

## 7 (part). The RFQ
- **An RFQ starts as one lane**: origin to destination, in one mode (**FCL, LCL, AIR, FTL or LTL**), with that mode's equipment (container type and count; cbm and kg; pieces and chargeable weight; trucks and type; pallets). Places are UN/LOCODE, with the company's alias memory, never guessed. This is the normal case. MARSA never splits an RFQ into lanes by itself.
- Cargo facts (goods, weight, volume, pieces, dangerous goods, reefer, Incoterm, ready and needed-by dates) belong to the RFQ.
- Transshipment is not a second lane. The RFQ carries a preference: "direct only", "transshipment acceptable" (default) or "via a named hub".
- The same review ("second lane?") is raised, once, when the customer's own mail names two modes or an inland place beyond a port ("by sea to Jebel Ali, then truck to Doha"). The reader does not create the second lane; the coordinator confirms and adds it. (Built in the second-lane round; the reader only REPORTS it in Round 2.)
- Questions for the customer are still only what decides the price (a place that names several ports, the equipment, the mode).

## Kept from the old Sales module (Round 2 parts)
- Mail reading: cutting quoted history, signatures and footers (`stripQuoted`), `forward.ts`, the sender check (only our own mail provider's Authentication-Results are believed; Reply-To different from From is unverified), link-first handling, the inbound ledger (every mail ends as handled, RFQ, person or noise, with a reason; none is dropped), "Mail that needs a person", the duplicate guard.
- The enquiry readers in `enquiry.ts` (sea, air, road; rules plus model; pieces; per-unit weights), `ambiguity.ts` (questions only for what decides the partners' price; everything else an assumption that is stated and correctable), `enquiryFlags` (dangerous goods, reefer, out-of-gauge).

## 15. AI use
Anthropic only. Haiku by default for classifying mail and extracting RFQs and inside requests. Rules first wherever rules can decide. Record and replay model calls in tests so the suite costs nothing. Log every call with its task and cost. A failed call is never treated as the model's opinion.

## 17 (part). Tests that must exist
- Assignment: allotted by To/Cc, by allot line, by own mailbox, by account owner, by lane rule; an outsider's allot line ignored; an unknown name left unassigned; the unclaimed alert fires once.
- Inside mail: inline forward, attached .eml, Arabic Outlook forward, forward of a forward, no outside sender; a plain request naming an existing customer, a new customer with an email, no email, two possible matches; "send to the requester" chosen; the inside sender never in To or Cc by default.
- Modes: FCL, LCL, AIR, FTL and LTL alone.
- Fixtures are synthetic.
