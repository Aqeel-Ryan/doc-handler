---
type: guide
status: current
summary: "Editable email templates: a person's own over the company's (lockable by an Owner or Manager) over the system default, fixed merge fields per email type, the signature on every email, Arabic sent as text and HTML, who can read what, history and audit, and which emails are templated and which are not."
known-issues:
  - "The warnings about a saved template (and the messages of a transit record) are English on an Arabic screen; the editor and the draft show them as written."
  - "NOT TEMPLATED, still written by the code and unchanged: quotations (customer_quote) and the follow-ups to them (quote_followup), booking confirmations, invoices (customer invoices and supplementary invoices), payment reminders, enquiry clarifications, amendment requests and late-fee notices, arrival notices, delivery requests, truck bookings, the 'also hand over outside MARSA' introduction (outsideIntro), the document requests made by Operations' own pass (ops.ts) and by expected documents (phase9), and every WhatsApp message. Each needs its fields listed in email-templates/kinds.ts, its default written as data, and its drafting code switched to composeFromTemplates; the unit test that pins each default to the code's wording shows when they differ. Quotes and invoices were left out on purpose for now."
  - "The customs status notice is the template used when the milestone is about customs (held by customs, released by customs). Its default is the same text as the status update. Other customs events (declaration filed, duty paid) are not drafted to the customer by the system today, so they have no template."
  - "A request to a partner (rate request), to a haulier (truck request) and to a supplier is written in English only today, so those three have an English template and no Arabic one (the editor lists one language for them). The request to a supplier is drafted by the system, so a company template applies to it but a person's own does not, and it has no default CC (the table has no CC column) and no Template dropdown. Its text cannot be edited by hand, so a block on it (a required field empty) is cleared by correcting the invoice or the template and asking again."
  - "The Template dropdown on a draft is offered for the request for documents, its reminder, the handover introduction, the status update (including a customs milestone and a transshipment notice) and the chaser. The partner request, truck request and supplier request take the sender's own template when they are made and have no dropdown."
  - "Arabic and two-language emails go out as text and HTML on every path. Through Outlook's own reply-all the HTML is the message body (see Arabic: text and HTML), which Graph sends as ONE HTML body, not a text part and an HTML part, and whose effect on the quoted earlier messages has NOT been checked against a real Microsoft 365 mailbox: only the fake Graph in the tests has seen it. Send one Arabic reply inside a real Outlook conversation before the pilot and look at the quoted history (END-CHECKLIST)."
  - "A request to a SUPPLIER is made by the system with nobody as the sender, so it has no signature until someone presses Send; then it is added and the Send is answered \"read it again\" (once). Every other email draft is signed when it is made."
  - "A partner reminder greets the partner by the partner's name (\"Dear <name> team\"), because MARSA keeps a name for the partner company and no name for a person there. Add a contact name to the partner record if you want the person greeted."
  - "No email body is written by an AI today (Haiku only labels replies), so the rule that an AI draft must keep a template's fixed wording has nothing to apply to yet. What is recorded is which template and version wrote each draft (job_message.spec.template, supplier_request_draft.template, and an audit entry when a person switches template); nothing is written to the AI decision trail because no model was involved. When AI drafting is added it must start from composeFromTemplates and fill only the free-text fields."
  - "Default CC is a list of people registered in the company, checked when it is saved. The job's own contacts are added on the draft, never from a template."
  - "The merge fields eta, container_numbers and port_of_discharge are filled only when MARSA holds them for the job; otherwise they are empty (never invented). They are not required."
  - "The older company-wide notification_template table (status_update and payment_reminder) is separate and still works underneath the status update; it is not part of these layers."
tags: [marsa/workflow, marsa/ops]
---
# Email templates

Code: `packages/module-workflow/src/email-templates/` (`kinds.ts` the email types, their fields and the system defaults as data; `render.ts` validation and substitution; `engine.ts` layers, saving, locking, history, who may read what, drafting; `draft.ts` preview and the Template dropdown; `facts.ts` what MARSA holds about a job), `apps/api/src/modules/settings/email-templates.controller.ts`, migrations 0135 and 0136, `packages/mail/src/html.ts` (the HTML part). Screens: Settings > Email templates, and the Template dropdown on a draft.

## Which emails have templates

| Email type | Key | Languages | Module | Where it is drafted |
|---|---|---|---|---|
| Request for documents | `document_request` | English, Arabic | Operations | checklist request |
| Reminder for documents still missing | `document_followup` | English, Arabic | Operations | follow-up engine |
| Introduction of the next department | `handover_intro` | English, Arabic | Core | hand over with an email |
| Status update to the customer | `status_update` | English, Arabic | Core | "where is my shipment", a milestone, a transshipment notice |
| Customs status notice | `customs_status` | English, Arabic | Customs | a milestone "held by customs" or "released by customs" |
| Chaser for a message nobody answered | `chase` | English, Arabic | Core | chase tick (quotation, price request, document request, enquiry question) |
| Request for a rate to a partner | `partner_request` | English | Sales | start sourcing (a revised request too) |
| Request for a truck price to a haulier | `truck_request` | English | Transport | prepare haulage |
| Request to a supplier for the shipment an invoice is for | `supplier_request` | English | Accounts | an invoice that matches no job |

**Not templated** (still the code's wording): quotations and their follow-ups, invoices (customer and supplementary), booking confirmations, payment reminders, and the others listed in the known issues above.

## Layers, most specific first

The person's own template, then the company's, then the system default. An Owner or Manager can **lock** a company template (legal wording, a disclaimer): a locked one wins over everyone's own, saving one's own for it is refused, and choosing another layer for one draft with the Template dropdown is refused too. A person can reset their own (back to the company's or the default); an Owner or Manager can reset the company's. Each language (English, Arabic) is its own template. The system default is shipped as data in `kinds.ts`; the drafting code keeps the same wording as its fallback and `email-templates.unit.test.ts` fails if they differ, for every type and every variant (a milestone with and without a container, a revised rate request, a truck request with and without a delivery date, a first and a second reminder), so nothing a customer receives changes until a template is edited.

## What a template holds

Subject, body, a signature block, and a default CC list. A thread keeps its `Re: ...` subject whatever the template says.

**A line that holds only an empty field leaves the text** (with one blank line, so no gap is left): an optional paragraph such as the note on a revised rate request, or the "Delivery wanted" line of a truck request, disappears when it has no value. A field inside a sentence is just replaced by nothing.

## The signature

A person's signature (Settings, kept per person) goes on **every email they send, templated or not**, and it is on the draft **from the moment the draft is made**, so the person who approves reads the text that will go.

- A draft a signed-in person makes carries their signature. A draft the system makes with nobody signed in (a reminder, a clarification, a status reply) carries the job's assignee's, because that is who will normally read and send it (a trigger on `job_message`, migration 0137). The Template dropdown keeps it when it writes the draft again.
- A locked company template's signature is the company's and nothing is added after it; a signature a template itself carried is left as it is.
- What was added is recorded in the draft's `spec.signed`. **Send asks again only when the signature on the draft is not the sender's signature as it is now**: they changed it in Settings after the draft was made, or somebody else is sending a draft written for the assignee. Then Send swaps the added one for the sender's (or takes it off when the sender has none), answers "Your signature was added at the end of this message. Read it again, then send.", and the old approval no longer matches. It is never changed without the person seeing it.
- Not covered: a request to a supplier (made by the system, no sender yet): its signature is added when someone presses Send, with the same "read it again" once. WhatsApp has none.

Tests: `email-templates.db.test.ts` ("the sender's signature is on every email they send": signed at creation by the assignee and by a signed-in person, changed after creation, another person sending, the Template dropdown) and `supplier-request.db.test.ts`.

## Arabic: text and HTML

An email whose language is Arabic, or English and Arabic, is sent as `multipart/alternative`: the plain text first, then an HTML part made from **the same approved text** (`packages/mail/src/html.ts`, nothing added or reworded; `textOfHtml` gives the text back exactly and a test compares it). Arabic is `dir="rtl" lang="ar"`, English `dir="ltr" lang="en"`, and a two-language email is the English block, the divider, then the Arabic block. In Arabic text each run of Latin letters and digits (a job number, a booking or B/L number, container numbers, a date, a port name, a phone number) is wrapped in `<bdi dir="ltr">`, so its characters stay in order. English emails stay plain text. What is stored, hashed and approved is the text, never the HTML.

**Outlook's own reply-all (a reply inside a conversation).** Checked against the current Microsoft Graph reference, [message: replyAll](https://learn.microsoft.com/en-us/graph/api/message-replyall?view=graph-rest-1.0) (page updated 2026-06): the least-privileged permission, and the only one listed for delegated work or school, personal Microsoft accounts and application permissions, is **Mail.Send**, with "Not available" for a higher one (so no Mail.ReadWrite); and "when using JSON format: specify either a comment or the **body** property of the `message` parameter. Specifying both will return an HTTP 400". So an Arabic or two-language reply is sent with `message.body = { contentType: "html", content: <the HTML of the same approved text> }` and no `comment`, and an English reply stays the plain-text `comment`. The page does not say whether Outlook keeps the quoted earlier messages when the body is given instead of a comment, and it has no example of a body. That has not been tried on a real mailbox (the tests use a fake Graph that refuses comment and body together, as the page says); see the known issue above. Graph takes one body, so this path sends HTML only, not a text part and an HTML part. Test: `thread-send.db.test.ts`. The approval is unchanged. Tests: `apps/api/test/email-multipart.unit.test.ts` (the renderer and the MIME) and `email-templates.db.test.ts` (sent through the Send route and read back as a mail program would).

## What a partner, a haulier or a supplier is never shown: our customer

The customer is ours to know. No default of `partner_request`, `truck_request` or `supplier_request` has a customer field, and none of their merge fields holds the customer's name, email or contact. The fields that **do** carry customer facts, by design: on `truck_request`, `deliver_to` and `collect_from` (the delivery address is where the haulier must go) and `cargo_summary`; on `partner_request`, `shipment_details` and `route` (cargo, weight, ports, dates). None of these holds the customer's name or contact.

**`partner_name` and no `customer_name`.** `partner_request`, `truck_request` and `supplier_request` have **no** `customer_name` field and each has **`partner_name`** (the freight partner, the haulier or the supplier: on `truck_request` it is the same value as `haulier_name`, on `supplier_request` the same as `supplier_name`). Saving a template for one of them that uses `{{customer_name}}` is refused, and the message says "did you mean {{partner_name}}". A template that was **already saved** with it (saved before the field was taken away) is not an error but gets a **warning naming `partner_name`**: the editor shows it above the text, and a draft made from the template carries it (`spec.template[].warnings`, shown on the draft); the field renders empty, never the customer's name.

The reminder (`chase`) is shared with the customer, so it keeps `customer_name`, and has `partner_name` and `recipient_name`. On a reminder to a **customer**, `customer_name` and `recipient_name` hold the customer's name and `partner_name` is empty. On a reminder about a **rate request** (to a partner), `partner_name` is the partner's name, `recipient_name` is the greeting ("Dear Gulf Freight Partners team," or "Dear Partner," when there is none; the Arabic is "الشريك الكريم"), it is always written in English, and **`customer_name` is empty**: a company template that still says `{{customer_name}}` gets a warning naming `partner_name` (and `recipient_name`), and the draft says "Dear ," at that place until the template is changed. So no field on a partner-, haulier- or supplier-facing email holds the customer. Tests: `email-templates.unit.test.ts` ("what a partner, a haulier or a supplier is never shown: our customer", "merge fields of the types that go to a partner, a haulier or a supplier") lists every field of those types whose name mentions a customer, consignee, shipper, buyer, client or contact and fails when one is added, renders each with a job whose customer has a recognisable name and email and checks neither appears; `email-templates.db.test.ts` checks the warning on a template saved before, in the editor and on a real draft.

## Merge fields

`{{name}}`, a fixed list per email type shown in the editor (customer name, job number, job number with booking and B/L numbers, B/L number, booking number, container numbers, ETA, port of discharge, sender name, sender role, company name, and per type for example the requested documents, who takes over, the route, where it stands, the latest milestone, what was sent and when, the partner or haulier or supplier name, the deadline, the shipment details). Substitution is text only: nothing is run, a value that looks like a field or like code stays as it is, and a field only ever holds what the drafting code already knows about the job, read as the person (so nothing they cannot see). Saving refuses an unknown or misspelled field and braces that do not close, naming the nearest real field and listing them all.

## A required field left empty

If a template uses a required field (job number, company name, the list of requested documents, where it stands, the partner's name...) and it has no value, the draft is still made but is marked and cannot be sent: the draft shows which field is empty and its Send button is off, and the Send route refuses with the field's name. Editing the draft's text clears the mark (the person has read it and filled it in). For a request to a supplier the mark is `supplier_request_draft.blocked_fields` (migration 0136).

## Who can read what

A person's own templates and history are theirs to read and change. **An Owner or Manager can read, but not change, any person's own templates and their history** (Settings > Email templates, "People's own templates"; `GET settings/email-templates/people`, `.../:kind/:lang/of/:userId`, `.../history?scope=user&user_id=`), and each such read is an audit entry (`email_template.read_other`). Another person is refused (403). No route changes someone else's template: saving and resetting always act on the person signed in. The company's templates can be read by the company's people and written by an Owner or Manager; another company sees nothing. A template can only be edited, read or listed for an email type whose module the company has (the Core types are always there); another module's types answer 403 `module_not_licensed`.

## What did not change

Every email is a draft a person approves on the Send route (ApprovalGate, the content hash they read), sent from their own mailbox in the job's thread. Recipients are the job's customer and its contacts, not the template's.

## History

Every save, reset, lock and unlock is a row in `email_template_version` (who, when, what) and an audit entry; a reset keeps the history. Migration 0135's rollback refuses while any template, version or signature exists; migration 0136's refuses while any supplier request records which template wrote it.

Tests: `email-templates.unit.test.ts` (every default pinned to the code's wording, the empty-line rule), `email-multipart.unit.test.ts`, `email-templates.db.test.ts`, `supplier-request.db.test.ts`, `rollback-guards.db.test.ts` (0135, 0136), and the browser journey `e2e/specs/email-templates.spec.ts` (the Owner edits and locks, a team member sees the lock and writes their own, the preview shows a job's data, the Template dropdown picks the layer, a held-back draft is released).
