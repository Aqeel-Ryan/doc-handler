# After Won: partner protection document, booking confirmation, hand-over documents (plan, documents only, no code written)

Written 5 Dec 2026 against the owner's spec (Part 2, section 4 "After Won"). Tags: **[verified]** = read in the file named; **[unverified]** = inferred or not read. Roles, approvals and settings are in `docs/plans/ROLES.md`; this plan reuses its approval engine (ROLES section 7), the Owner/Admin split and the migration. Nothing here books anything in another system or pushes anything anywhere (spec D).

Files read: `packages/outcome/src/service/{outcome,handover,aftersales,archive}.ts`, `apps/api/src/modules/outcome/outcome.controller.ts`, `apps/api/src/modules/send/send.controller.ts`, `packages/quoting/src/send/{prepare,hash}.ts`, `packages/sourcing/src/service/{customer-guard,replies,chase}.ts`, migrations 0003, 0007, 0025, `e2e/specs/outcome.spec.ts`; the old export `packages/module-workflow/src/sales/customer.ts` (`bookingMessage`, lines 50 to 69, and its caller at line 246) and `packages/module-workflow/src/bookings/booking.ts`.

## 1. How the Won step and the hand-over work today [verified]

- `recordOutcome(... outcome:'won')` (`outcome.ts`) marks the sent quotation `accepted`, sets `rfq.status='won'`, `stage='closed'`, `won_at`, writes the `rfq_outcome` row, stops the partner chase, writes timeline and audit. It sends nothing and drafts nothing. The partner holding the accepted option is never contacted by Spot after Won.
- `handoverSheet(tx, rfqId)` (`handover.ts`) is one internal sheet, available the moment the RFQ is `won`. It shows: RFQ reference, won on, how recorded; **Customer** (name, contact, email, phone, customer reference); **Shipment** (per lane: mode, from, to, equipment); **Cargo** (goods, weight, volume, incoterm, ready date, needed by, dangerous goods, reefer, out of gauge); **Chosen option** (routing, via, coverage, transit days, items not priced); **Partner n** (lane, partner, rate and unit, total for the shipment, carrier, transit days, departure, rate valid until, routing, coverage, notes); **Money (internal)** (cost, markup on cost, sell price, profit, margin of the sell price); **Quotation** (version, valid until, language, sent date, terms as JSON); **References** (customer reference, customer mail subject, quotation version). It is headed "Internal: do not send to the customer". PDF through `renderHtmlPdf`, CSV through `csvText`, both as `GET rfqs/:id/handover.pdf|csv`; each download writes a `handover.sheet` timeline and audit row (`noteHandover`); `reopenRfq` reads that row to say "a hand-over was made".
- The Send route (`send.controller.ts`, `prepareSend`) is the only place mail leaves; partner kinds go through `assertNoCustomer` (`customer-guard.ts`) twice: when the text is written and again at send. It refuses the customer's name, the name as read from the mail, the contact's name and email, the customer's own reference, the requester and forwarder, and the words margin, mark-up, our cost, selling price. Attachments are supported for the quotation only (`attachmentShaFor` looks at `customer_quote.pdf_sha256`; `prepare.ts` line 88).
- Partner replies are stored in `partner_reply` with `request_id` pointing at the partner message the reply answers, plus `partner_reply_file` (malware-scanned, type- and size-limited, kept in object storage) [verified migration 0007]. The reply reader reads prices; a reply "is never silently dropped".
- Parties: `rfq_party` holds `consignee`, `shipper`, `notify` with `name`, `country`, `address_text` (a person-typed note of at most 300 characters), source `mail` or `person`; names are sanctions-screened [verified migration 0025]. There is no phone, email or contact on a party.
- The Outcome card test (`e2e/specs/outcome.spec.ts`) expects the hand-over links right after "Customer accepted" and a CSV containing the internal heading [verified].

## 2. What the old code sent to a partner (answer to (a), part 1) [verified in the export]

`bookingMessage(job, partnerName, company, customer, quote)` in the old `sales/customer.ts` built the booking confirmation to the partner:
subject `[<job reference>] Booking confirmation: <origin> -> <destination>`; body: "Dear <partner> team, Thank you for your rate. Our customer has confirmed. Please book the shipment below at <rate> [with <carrier>][, sailing from <date>]."; then **Our reference**, **Route**, **Load**, **Cargo**, **Weight / volume**, **Incoterm**, **Cargo ready**, and one line **`Consignee / customer: <customer name> (<customer email>)`**; then "Please confirm the booking and send us the booking number, vessel and sailing date, the cut-off times, and the documents you need from the shipper."
So the old code sent the customer's name and email as the consignee, **no shipper line at all, no address, no phone, no country**. It was a draft a person approved. Separately the old booking module (`bookings/booking.ts`) kept `shipper_name`, `consignee_name`, `notify_name` read from the mail by labels ("Shipper:", "Consignee:", "Notify:"), names only ("the rest of the line (address, phone) is dropped"), and required the consignee before a booking was complete (`missingFor`). That booking module's data never went into the message.
Spot differs on purpose: the partner never sees the customer; shipper and consignee are explicit parties a person confirmed.

## 3. The flow as a state machine, per partner (one "leg")

A **leg** is one chosen partner on the accepted option: one leg on a one-lane RFQ; one per chosen partner on a two-lane RFQ (the partner and the lane(s) it prices come from `quote_option.partner_quote_ids` and the stored `components.legs`, the same source `handoverSheet` uses today [verified]). Each leg runs the machine below independently; the RFQ shows "Booking confirmed" only when every leg is `confirmed`.

| State | Meaning | Enters from | Who moves it out |
|---|---|---|---|
| `evaluating` | Won was recorded; Spot decides if a protection case applies. Instant, inside the Won transaction. | Won | the system, once, deterministic |
| `asking` | "Send the protection document to <partner> first?" waits for yes or no. | `evaluating` when switch is on, a ticked case applies | the coordinator |
| `protection_drafted` | A message to the partner exists as a draft with the company document attached. | `asking` + Yes | a person sends it (the normal Send route), or cancels the draft (back to `asking`) |
| `protection_sent` | The document message was sent by a person; waiting for the partner's reply. | the Send route (`recordSent`) | a reply arriving (to `reply_in`); a person marking "partner declined"; a person choosing to skip after waiting |
| `reply_in` | A reply on that message is on the RFQ (text and files). Nothing is sent by the arrival (Decision 5). | a reply linked to the message | the coordinator reads it; the confirmation is now ready |
| `protection_declined` | A person recorded that the partner refused the document, with a reason. Blocked. | `protection_sent` or `reply_in`, by a person | a person: "book anyway" (goes the skip route), or reopen the RFQ |
| `skip_pending` | Coordinator said No; the coordinator has a manager and Managers is on; approval requested ("Waiting for approval by <manager>"). | `asking` + No | the manager decides (approved: `ready`; declined: back to `asking` with the reason shown; cancelled when the manager is removed or Managers is switched off: back to `asking`) |
| `ready` | Booking confirmation drafted for this partner and can be sent, subject to the send guards (parties present, reply tick, sanctions, address rules). | no case applies; skip approved or recorded; `reply_in` | a person sends it |
| `confirmed` | A person sent the booking confirmation. This is "Booking confirmed" for the leg (answer (d)). | the Send route | a person recording "partner declined the booking" |
| `booking_declined` | A person recorded that the partner refused the booking, with a reason. Blocked. | `confirmed` | a person reopens the RFQ or chooses another partner by reopening |
| `cancelled` | The RFQ was reopened; sent messages stay on the RFQ; a new Won makes new legs. | any | none |

Transitions that must never happen by themselves (Decision 5): `protection_sent -> reply_in` changes state and alerts the coordinator but **sends nothing**; `reply_in -> ready` creates or refreshes a **draft** only. `asking`, `protection_drafted -> protection_sent`, `ready -> confirmed`, and the declined states are all person actions. There is no timer that sends, skips, approves or confirms.

Guards (each a 409/422 with a plain sentence, not a silent no-op): Send of the confirmation is refused unless the leg is `ready`, shipper and consignee details are complete (section 7), the leg's protection step is resolved (`no case`, skipped with approval or reason, or `reply_in` with the reply tick), the sanctions guard passes (the existing one, which screens parties), and the customer-address rules are untouched (the message goes to a partner).

## 4. Data model (new migration, next free number after ROLES' migration; applied migrations are never edited)

- `company_setting` (from ROLES): `partner_protection_enabled bool DEFAULT false`, `protection_case_new_customer bool DEFAULT false`, `protection_case_new_partner bool DEFAULT false`. Written by the Admin only.
- `company_document`: `id, tenant_id, kind ('partner_protection'), version int, filename, mime ('application/pdf' only), bytes, sha256, object_key, uploaded_by, uploaded_at, replaced_at NULL, replaced_by NULL`. One current row per kind (partial unique index where `replaced_at IS NULL`). A replace inserts version n+1 and stamps the old row; rows are never deleted (history shows which file was in force). Only the Owner writes (`protection.document`); every coordinator reads the current one. Stored through the existing object store and malware scan (`ObjectStorePort`, `ScannerPort`, as for partner reply files) [verified they exist in `sourcing/contracts`].
- `booking_leg`: `id, tenant_id, rfq_id, generation int (1 per Won), partner_id, lane_ids uuid[], partner_quote_id, state, cases text[] (which cases applied at Won, frozen: 'new_customer','new_partner'), protection_answer ('yes'|'no'|NULL), answered_by, answered_at, skip_reason text (when No without a manager), skip_approval_id uuid NULL, protection_message_id, protection_document_id (the `company_document` row attached), reply_id (the `partner_reply`), reply_read_by, reply_read_at (the tick), declined_note, confirmation_message_id, confirmed_at, confirmed_by, booking_number, vessel_voyage, sailing_date, cutoff_note (typed by a person after the partner's reply; optional; they feed the operations document), created_at`. Unique `(rfq_id, generation, partner_id)`. RLS like every table; no DELETE for the app role.
- `rfq`: `booking_confirmed_at timestamptz NULL` (set when the last leg confirms; cleared on reopen). `won_at` and win-rate maths are untouched: Won still means the customer accepted.
- `rfq_message`: `kind` CHECK widened with `partner_protection` and `partner_booking`; both are partner kinds (added to `isPartnerKind` in `quotation/templates.ts` so `assertNoCustomer` and the partner-recipient rules apply) [verified `prepare.ts` line 46]. Add `leg_id uuid NULL`.
- `message_file` (new): `message_id, company_document_id, filename, sha256`. `attachmentShaFor` is generalised to read this table first and fall back to the quotation's `pdf_sha256`; `prepareSend` builds the attachment from either. The message hash already includes the attachment sha, so replacing the document changes the hash.
- `partner_reply`: `purpose text DEFAULT 'quote' CHECK IN ('quote','protection','booking')`, set from the kind of the message the reply answers, so the price reader is not run on a protection or booking reply: the reply is stored, its files are kept and scanned, and a person reads it [unverified: where the reply is linked to its request (`recordPartnerReply`, and the inbound intent `partner_reply`) was read in outline only; the branch point is a build-time check].
- `rfq_party`: add `contact_name, phone, email` (all optional, person-typed, length-capped) so the shipper's details can be complete; screened with the name as today.
- `alert.kind`: `protection_reply_in`, `protection_unanswered`, `booking_ready`, `booking_declined` (all to the assignee).
- Timeline kinds: `booking.cases`, `booking.protection_asked`, `booking.protection_yes`, `booking.protection_skipped`, `booking.protection_sent`, `booking.reply_in`, `booking.reply_read`, `booking.confirmed`, `booking.declined`, `booking.rfq_confirmed`; audit rows with the document id and sha256 on every protection message (so "each message carrying it records which file was sent").

## 5. How each step works

**A. Partner protection document (optional).**
- Owner: Settings > "Partner protection document": upload (PDF, up to 10 MB, scanned), shows file name, version, who and when; Replace adds a new version. Coordinators see the current name, never upload.
- Admin: Admin panel switch "Partner protection document" (off by default); when on, two ticks: "New customers", "Existing customers booked with a new partner" (both, either or neither).
- At Won (`evaluating`): switch off, or no ticked case applies: leg goes to `ready` straight away. A ticked case applies: `asking` (section 6(b) decides what is new). If the switch is on and no document is uploaded, "Yes" is unavailable and the page says so: "The company has no partner protection document yet. Ask the Owner to upload it. You can answer No." (No then follows the skip rules.)
- Yes: a draft `partner_protection` is created to the partner's saved addresses (as partner requests are), with the current `company_document` attached; the draft view shows the file name and version; the person reads it and presses Send. The text carries the company name, the partner, and our RFQ reference only: no route, cargo, customer, price. `assertNoCustomer` checks it when written and again at send (existing code, now with the new kind). If the Owner replaces the document after the draft was made, the draft shows "A newer version of the document exists" and Send is refused (409 `document_replaced`) until the person refreshes the draft (one click).
- No: with Managers on and a manager assigned: `skip_pending` and a `protection_skip` approval request (ROLES 7); otherwise the coordinator's reason (10 to 500 characters) is recorded on the leg and in the audit log and the leg is `ready`.

**B. Booking confirmation.** A draft `partner_booking` for the leg's partner (one per leg), made when the leg becomes `ready`: subject `[<our reference>] Booking request: <route>`; text: the partner's accepted rate and carrier and departure from their own quote (their own figures; no cost of ours, no markup, no sell price), our reference, route per lane, equipment and load, cargo, weight, volume, incoterm, ready date, special cargo flags, then the parties block (section 6(a)), then the request for booking number, vessel and sailing date, cut-off times and documents needed. Only this message shows the shipper's details to a partner. The person sends it; `recordSent` moves the leg to `confirmed`; when every leg is `confirmed`, `rfq.booking_confirmed_at` is set and the RFQ shows "Booking confirmed". If the leg's step was a protection reply, the page shows the reply and files next to the draft and requires the tick "I have read the partner's reply" before Send enables (recorded: `reply_read_by/at`).

**C. Hand-over documents.** Available once every leg is `confirmed`: two documents, each PDF and CSV (section 6(e)). Before then the card says what is still open ("Lane 2: waiting for the partner's reply to the document").

**D.** Nothing is booked in any other system and nothing is pushed anywhere: no outbound call except the Send route; the documents are downloads.

## 6. Answers to the questions (each with my default and rationale)

### (a) Exactly which shipper and consignee fields does the booking confirmation carry? What did the old code send?
Old code: see section 2: only "Consignee / customer: name (email)", nothing for the shipper.
**Default for Spot.** A **parties block** with, for each of Shipper, Consignee and (only if there is one) Notify party: **name, country, address** (the `address_text` a person typed, up to 300 characters), and optional **contact name, phone, email** (new `rfq_party` fields, person-typed). Required before Send: shipper name, country and address; consignee name, country and address. Notify is optional. Anything missing is listed on the page as "Needed before sending", with inline fields to fill it (these edits are screened for sanctions as parties are today). **Never in the message**: the customer's name, contact name, email, phone, reference, the customer mail subject, the requester and forwarder, our cost, markup, profit, sell price, other partners' rates, payment terms. If the customer is also the shipper or consignee, a person presses "Use the customer's name" which copies the name into the party as a person's act (source `person`); that copied text is allowed by the check below because it is inside the structured parties block.
Rationale: a partner needs the parties on the shipping documents, not the customer relationship; the old code leaked customer contact details and still lacked the shipper; the `rfq_party` table already exists and is already screened.
**Change to the no-customer check** for `partner_booking` only: before `findForbidden` runs, the exact party blocks (taken from `rfq_party` and rendered by Spot) are removed from the text; the rest of the text must still be free of the customer's name, emails, references, requester and forwarder and the margin words. A person who types the customer's email into free text is still refused. A shipper contact email that equals the customer's email is allowed only inside the block. This is the one place the rule has an exception, and it is structural, not a switch. The protection document message has no exception.

### (b) How are "new customer" and "new partner" decided?
**Default (the spec's proposal):** a customer is new until one of their RFQs has reached "Booking confirmed" (`rfq.booking_confirmed_at IS NOT NULL` for another RFQ with the same `customer_id`); a partner is new until the company has a reply to a protection document from them on record (a `booking_leg.reply_id` for that `partner_id`), or a confirmed booking with them (`booking_leg.state='confirmed'`).
Details: evaluated once at Won and frozen on the leg (`cases`), so a later booking does not change an earlier decision. An RFQ with no customer record (`customer_id` NULL, only a name read from the mail) counts as a new customer (the safe side). Case 2 applies only to a customer who is not new. If the customer is new and both cases are ticked, the question is asked once. Partners are matched by `freight_partner.id`; a second address of the same partner is the same partner. A merged duplicate customer: the existing merge keeps history and so keeps the status [unverified: a customer merge function was not read]. Reopen and re-win: legs are regenerated; `confirmed` of the earlier generation counts only if it really was confirmed.
Rationale: "new" should mean "we have no record of a safeguard or a completed booking", which Spot can state from its own rows, with no extra flag for a person to keep right.

### (c) How is the partner's reply recognised? What does the coordinator see and confirm before the confirmation is released?
**Default:** a reply **counts as arrived** when it is linked to the protection message: through the normal inbound linking (In-Reply-To and the thread keys recorded when the message was sent, `rfq_mail_link`), or a person pastes the reply on the RFQ page (the existing paste route), both of which create a `partner_reply` with `request_id` = the protection message and `purpose='protection'`. Any reply on that message counts; Spot does **not** try to read the partner's words or check that a signature is on the file (a signed file is kept as a reply file; its presence is shown, not judged).
The coordinator then sees: the reply text (capped as for all partner replies), its files with scan status, who sent it and when, and the document that was sent (file name, version, sha). Before Send of the confirmation they must tick "I have read the partner's reply" (recorded with name and time); if the reply is a refusal they press "The partner declined the document" instead (leads to `protection_declined`). The confirmation draft is made as soon as the reply is in; the tick enables Send.
Rationale: spec says arrival unblocks; Decision 5 says a person acts; interpreting a legal reply by software is a risk the spec does not ask for; the tick is the human check with a record.

### (d) What does "Booking confirmed" mean? One definition.
**Default: the moment a person sends the booking confirmation** (the Send route's `recordSent` for the leg; for several legs, when the last one is sent).
Why not the others: the partner's reply read as a confirmation needs a reader and acceptance step, and the spec itself says "a person sends it; then the booking is confirmed and the RFQ shows Booking confirmed". A separate person click adds a step with no new information. The label is honest from our side ("we have asked the partner to book and recorded it"); the partner's later answer (booking number, vessel, cut-offs, or a refusal) is kept as a reply on the RFQ, the coordinator may type the booking number and sailing date onto the leg (they appear in the operations document), and if the partner refuses a person records "partner declined the booking" which sets the leg to `booking_declined` and removes "Booking confirmed" (the RFQ shows "Booking declined by <partner>"). State this in the UI text so nobody reads "confirmed" as the carrier's guarantee.

### (e) Fields of the operations document and the accounts document, and which money figures each shows
Today: one sheet, all fields in section 1, and **all five money figures (cost, markup on cost, sell price, profit, margin of the sell price)**, plus each partner's rate and total, plus customer name, contact, email and phone. Splitting it:
**Operations document** (what the people who run the shipment need; no money of ours):
- Reference: our RFQ reference, won on, booking confirmed on, per partner: partner name, partner contact address used, carrier, booking number, vessel and voyage, sailing date, cut-off note (typed), documents the partner asked for (typed), the partner's reply and files named (not embedded).
- Shipment: per lane: mode, from, to, equipment; routing (direct or via), via port, coverage, transit days.
- Cargo: goods, weight, volume, pieces, incoterm, ready date, needed by, dangerous goods, reefer, out of gauge.
- Parties: shipper, consignee, notify (all fields in (a)).
- Customer contact for operational follow-up: name, contact, email, phone, customer reference (this document is internal, never sent to a partner).
- Protection record: which cases applied, whether the document was sent, which file and version, the reply received, or skipped and by whom and why.
- **Money: none** (not even the partner's rate or total).
**Accounts document** (what the people who invoice and pay need):
- Reference and parties: RFQ, customer legal name and the invoicing contact (name, email, phone, customer reference), the partners by name.
- Quotation: version, date sent, valid until, language, payment terms as words (advance, on delivery, credit with days) and whether an approval was involved (who approved and when, from the approval table).
- **Money shown**: the customer's **sell price** and currency (the receivable); per partner the **partner rate and total, currency and rate validity** (the payable) and the **total cost**; payment terms. **Not shown by default: markup on cost, profit and margin of the sell price.** Accounts need the receivable and the payables; the markup is the commercial decision and stays with the RFQ, the manager and the Owner's reports.
- Per lane payables on a two-lane RFQ, each with its lane label as today (`laneLabel`).
Both documents keep the heading "Internal: do not send to the customer"; PDF and CSV from the same fact list (as `handoverFacts`, `handoverCsv`, `handoverHtml` do now), generated on demand from stored rows, never stored, each download timeline- and audit-logged (`handover.operations`, `handover.accounts`). Question Q-E asks whether accounts should also see markup and profit (keeping today's content).

### (f) What if the partner declines the document, declines the booking, or does not answer?
- **Declines the document:** a person records it (with a reason) on the leg: `protection_declined`; the confirmation stays blocked; the RFQ shows "<partner> declined the protection document". The coordinator's choices: (1) "Book anyway": this is the same as answering No (a recorded reason, and the manager's approval when Managers is on and a manager is assigned); (2) reopen the RFQ to source another partner (the existing reopen; a new quotation basis then needs the normal approvals). Spot never decides this on its own and never books around a refusal.
- **Declines the booking:** a person records "partner declined the booking" with a reason; the leg is `booking_declined`; "Booking confirmed" is removed; the hand-over documents are unavailable; the assignee is alerted; nothing is sent. The coordinator reopens the RFQ (existing reopen, with its note) to choose another option, or leaves it open and talks to the customer. The partner stays "not new" only if a reply to a document or a confirmed booking exists on record; a decline does not make them known.
- **Does not answer:** the same chase as partner requests, reusing `chaseTick` (`sourcing/service/chase.ts`) logic: after the company's wait (`rfq_wait_hours`, working hours) a **reminder draft** to the partner is made (a person sends it); a second after 72 working hours; at most two; then one alert to the assignee (`protection_unanswered`) and the chase stops [verified pattern in `chase.ts`; extending it to `partner_protection` messages is new code]. The confirmation stays blocked; no timer unblocks it. The coordinator may choose "Skip after waiting", which is the No route (reason, plus approval where it applies). The same applies to an unanswered booking confirmation: reminders as drafts, alert, then the person decides; the leg stays `confirmed` because the person sent it.

## 7. Two-lane RFQs
The machine runs per leg; each leg has its own question, its own document message, reply, tick and confirmation draft. A partner who prices both lanes as a through rate is one leg covering `lane_ids` of both. A partner who appears on two legs of the same RFQ (two separate quotes) gets one document message only: the second leg reuses the first leg's reply when the first is `reply_in` or later (same RFQ, same partner, same document version). Documents appear when every leg is `confirmed`. "Booking confirmed" shows when all legs are `confirmed`; the card lists each leg's state.

## 8. UI steps (RFQ page, a "Booking" card replacing the single hand-over links on the Outcome card)
1. After "Customer accepted": the Outcome card shows Won as today; the Booking card appears below it with one block per partner.
2. If a case applies: "Send the protection document to <partner> first?" with Yes / No; Yes disabled with the plain sentence when no document is uploaded; No asks for the reason (or says "Waiting for approval by <manager>").
3. Yes: the draft opens in the normal draft view with the attached file named; Send as usual.
4. Waiting: "Sent <date>, waiting for <partner>". On arrival: an alert, the reply and files shown, the tick.
5. "Needed before sending": shipper and consignee fields not yet complete, with fields to fill in.
6. The booking confirmation draft and Send.
7. After Send: "Booking confirmed", the partner's later reply shown, optional typed booking number, vessel, sailing date and cut-offs.
8. The hand-over documents: four links (operations PDF and CSV, accounts PDF and CSV).
Admin: switch and two ticks in the Admin panel. Owner: document upload and replace in Settings. All text in English and Arabic like the rest of the product; the manager's read-only RFQ page shows the Booking card without buttons except the approval.

## 9. How the existing Won and hand-over code changes
- `recordOutcome` (won branch): after the update, call `startBooking(tx, actor, rfqId)` in the same transaction to create the legs and evaluate the cases. Lost, cancelled and expired are unchanged. `reopenRfq`: cancels the legs (`cancelled`), clears `booking_confirmed_at`, and its "a hand-over was made" note reads `kind LIKE 'handover.%'` (old rows of kind `handover.sheet` still count).
- `OutcomeState.handoverAvailable` (true when won) becomes `booking: { state, legs[...] }`; the Outcome card's `handover-links` test ids move to the new documents and appear only when every leg is `confirmed`.
- `handover.ts`: `handoverSheet` is split into a loader (kept, with the won check relaxed to "won") and `operationsDoc` and `accountsDoc` builders, each with `...Facts`, `...Csv`, `...Html`, `...Pdf`. `noteHandover` takes the document name. The font and heading code is reused. The old single `handover.pdf|csv` routes are replaced by `handover/operations.pdf|csv` and `handover/accounts.pdf|csv` (the old routes answer 404; [unverified: no deployed database holds links to them]).
- `outcome.controller.ts`: new routes for the booking card (`GET booking`, `POST booking/legs/:leg/protection` with yes/no and reason, `POST .../reply-read`, `POST .../declined`, `POST .../booking-declined`, `POST .../details`), all `run(... edit)` so visibility and edit rules apply; none sends mail; Aqeel is not decorated on them except nothing (Aqeel never sends or approves).
- `send.controller.ts` / `prepare.ts`: new kinds, attachment from `message_file`, the document-replaced guard, the reply-tick guard, the parties-complete guard, the exception to `assertNoCustomer` for `partner_booking`; `recordSent` moves the leg state and, for the last leg, sets `rfq.booking_confirmed_at`.
- `aftersales.ts` is unchanged (it only touches open RFQs); `chase.ts` is extended to the new message kinds.
- e2e: `outcome.spec.ts` second test changes (Won no longer shows documents; confirm, then documents).
- `access` (ROLES): coordinator only works the Booking card; manager reads it and approves; Owner uploads the document; Admin sets the switches; the Owner and Admin see no RFQ so no card.

## 10. Tests
Unit (pure): case evaluation (switch off; each case alone; both; neither); new-customer and new-partner rules; state machine transitions and illegal transitions refused; the party block renderer and the no-customer exception (strips only the block); document text contains no customer value.
DB: 
1. Switch off: Won gives `ready` straight away with a confirmation draft; no protection question.
2. Case "new customers" alone: new customer asks; existing customer does not.
3. Case "existing customer + new partner" alone: asks only for an existing customer with a partner never seen; a new customer does not ask.
4. New customer, both cases ticked: one question.
5. Existing customer + existing partner (a confirmed booking on record): no question, `ready`.
6. Yes: draft made with the attachment and recorded document id and sha; text has nothing about the customer; Send via the normal route only; no send by any worker (extend `no-auto-send.unit.test.ts`).
7. No, coordinator has no manager (and Managers off): reason recorded, audit row, `ready`.
8. No, with a manager: `skip_pending`, alert to the manager, the leg cannot become `ready`; approval makes it `ready`; decline returns to `asking` with the reason; the manager removed while pending cancels and returns to `asking`.
9. No document uploaded and the switch on: Yes refused (422) with the plain sentence; No works.
10. Owner replaces the document: new version; an existing draft refuses Send with `document_replaced` until refreshed; older sent messages keep their recorded version; coordinators cannot upload (403); the Admin and manager cannot upload (403).
11. Confirmation blocked until the reply: Send refused (409) in `protection_sent`; the reply arriving moves to `reply_in` and makes the draft sendable only after the tick; the arrival sends nothing (assert no `sent` row created).
12. The document message contains nothing about the customer: the customer's name, email, contact, reference, requester, forwarder as text or recipient are refused at write and at send; the generated text has no route or cargo.
13. Booking confirmation: shipper and consignee required; customer values in free text refused; party block allowed; no cost, markup or sell price in the text; only partner kinds addressed to partner addresses.
14. Two lanes: two legs, independent states; one partner on both lanes: one document message; "Booking confirmed" only after both legs; a decline on one leg leaves the other.
15. Partner declined the document and the booking: states and alerts; documents unavailable; reopen cancels legs.
16. Unanswered: reminder drafts only, then one alert, never a state change by time.
17. Hand-over: both documents, PDF and CSV, correct facts; operations has no money; accounts has sell, partner payables, no markup or profit; both carry the internal heading; unavailable before every leg is confirmed; each download is logged; a CSV cell starting with `=` is neutralised (existing `csvCell`).
18. Access (with ROLES section 5): the Booking routes 404 for another coordinator, Owner, Admin and another company; 403 mutating for the manager; the replies and files are visible only through the RFQ.
e2e: Won with switch off; a case with Yes through Send and reply; a case with No and skip; no document uploaded; the Owner replaces the document; two lanes; the downloads.

## 11. Sizes (days, one developer, including tests; assumes ROLES items 1 to 3 and 6 exist)
| # | Work | Size | Days |
|---|---|---|---|
| 1 | Migration and data model | M | 2 |
| 2 | Leg state machine, case evaluation, Won hook, reopen handling | L | 4 |
| 3 | Owner document upload/replace (versions, scan, storage); Admin switches | M | 2 |
| 4 | Protection message draft; attachments through the Send route (`message_file`); document-replaced guard; kinds | M | 3 |
| 5 | Reply recognition (`purpose`), alerts, reminder drafts via the chase, reply-read tick | M | 3 |
| 6 | Skip and approval (reuses the engine) | S | 1.5 |
| 7 | Booking confirmation text, parties fields and form, readiness guards, `assertNoCustomer` exception | M | 3 |
| 8 | Hand-over split: operations and accounts, PDF and CSV | M | 2.5 |
| 9 | UI: Booking card, states, Owner and Admin screens, English and Arabic | L | 4 |
| 10 | e2e and the DB tests above | M | 2.5 |
| | **Total** | | **27.5** |

## 12. Build order and risks
Order: ROLES 1 to 3 and 6 first. Then AFTER-WON 1, 2 (state machine with the case evaluation, no messages yet) -> 3 (the document) -> 7 and 8 (parties and the hand-over split can run in parallel with 4 and 5) -> 4 -> 5 -> 6 -> 9 -> 10. The booking card UI is last because it only shows states that exist by then.
Risks: (1) the one-lane versus two-lane mapping of partners to legs depends on `components.legs` which is read only in `handover.ts` [verified there; its use elsewhere unverified]; (2) generalising attachments in the Send route touches the most sensitive code in the product (hash, claim, sanctions); needs the same test depth as the quotation PDF; (3) the exception to the no-customer rule for the booking message is the only one in the product and must be structural (strip the Spot-rendered block, never an allowlist of words); (4) the reply linker for a protection reply is not read in detail [unverified]; if a partner replies from another address or a new thread, the reply lands as "mail that needs a person" and the coordinator pastes it; (5) "Booking confirmed" after our own send may be read as the partner's guarantee, mitigated by the text and the declined path; (6) the company document is the Owner's legal text: Spot does not read it, so a document that names a customer would be sent; the upload screen warns and the filename is shown on every message; (7) the e2e Won test changes.

## 13. Questions for the owner (each with my default)
- **Q-A** Shipper and consignee fields in the confirmation (6(a)): name, country, address required; contact name, phone, email optional; never the customer's details unless a person copies them in as the shipper or consignee. Default as written. Is address required for both?
- **Q-B** New customer and new partner (6(b)). Default as the spec proposed; an RFQ with no customer record counts as new.
- **Q-C** Reply recognition (6(c)): any reply on that message counts; a person ticks that they read it; nothing is read by software. Default as written.
- **Q-D** "Booking confirmed" (6(d)): the moment a person sends the confirmation. Default as written.
- **Q-E** Accounts document (6(e)): sell price, partner payables, total cost and payment terms; **no markup, profit or margin**. The current sheet shows all of them. Do you want them kept for accounts? Default: left out.
- **Q-F** Operations document: no money at all, not even partner rates. Default as written.
- **Q-G** Declines and silence (6(f)): all manual, reminders only as drafts, "book anyway" equals a skip with the approval rules. Default as written.
- **Q-H** Documents available only when every leg is confirmed (default), or per confirmed lane?
- **Q-I** May a protection document be sent more than once to the same partner on later RFQs? Default: asked each time a ticked case applies; after a reply is on record the partner is no longer new, so case 2 stops asking. Case 1 (new customer) still asks every new customer, even for a known partner.
- **Q-J** The document file: PDF only, up to 10 MB. Default as written.
- **Q-K** Who is alerted when the reply arrives: the assignee only. Default yes.
