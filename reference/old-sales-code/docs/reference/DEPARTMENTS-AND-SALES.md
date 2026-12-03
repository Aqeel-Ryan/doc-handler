---
type: reference
status: current
summary: "Departments, jobs, and the Sales, Operations, Customs, Transport and Accounts flows (module-workflow); what is not built yet."
aliases: ["Departments and workflow"]
tags: [marsa/workflow]
---
# Departments, jobs, Sales, Operations and Customs

How a freight forwarder's work is split between departments in MARSA, and how a customer enquiry becomes a booking with as
little typing as possible. Built on migrations 0026 (departments, jobs), 0027 (Sales), 0028 (HS code, Operations messages), 0029 (customs declaration, charges ledger), 0030 (Transport) and 0031 (Accounts). Package: `@marsa/module-workflow`.

## Company departments (migration 0032)

Every shipment passes through six **functions**: Sales, Documentation, Operations, Customs, Transport, Accounts. A company decides how its
people are grouped into **departments**: each department covers one or more functions, and every function belongs to exactly one department
(otherwise jobs would get stuck). Operations, Customs and Documentation can be one team in one company and three in another.

- **New company:** registering sends the Owner to `/setup`: pick a starting layout (every function on its own / five departments with Operations and documentation together / one team for the whole shipment file / one team for everything), adjust names and functions, then invite people (bulk add). Until the Owner confirms, `GET /me` says `setup.needs_setup` and Today redirects to the wizard. The five usual departments exist meanwhile.
- **Existing company:** migration 0032 gave each its five departments (Operations and documentation = Documentation + Operations), marked them confirmed (no wizard), and put every person in their department. Nothing changes for them; the Owner can edit in Settings > Departments (`/settings/departments`).
- **People:** one department each (`app_user.company_department_id`). They see and work the jobs of every function it covers (`Principal.functions`). Moving a person, or changing what a department covers, changes what they see at once and resets their shipment scope to the default for those functions. A department with people or open invites cannot be removed.
- **Adding people:** invite link per person (Team page) or bulk add: lines of `email, department` or a CSV, up to 200; each row succeeds or fails alone. Links are copied by the Owner, never emailed.
- **API:** `GET/PUT /company/departments` (Owner), `POST /team/invites/bulk`, invites and `PATCH /team/users/:id` take `department_id`. Code: `packages/access/src/company-departments.ts`.
- **In code, `Department` means a function** (the unit of the job chain). A company's grouping is a "company department" and is never called `Department`.

The chain is now `Sales -> Documentation -> Operations -> Customs / Transport -> Accounts`. Documentation owns the shipment file until the documents are in order
(steps: Shipment file opened, Documents in order); the automation then passes the job to Operations by itself (steps: Awaiting departure, In transit, Arrival notice issued,
Delivery order released). The old Review queue is shared by Documentation, Operations and Customs.

## Who sees what

A company registers itself at `/register` (the person becomes its **Owner**), sets up its departments, then invites people. A Public sign-up is Sales only unless the owner opens more (`REGISTER_MODULES`, default `sales`, `none` closes it); the platform operator can also create a company for a customer with chosen modules, which gives the first Owner a one-time invite link instead of a password.

**How a Sales job ends.** A company that has Operations hands a booked job on (the win is recorded and the job stays open until Accounts closes it). A company without Operations closes a job at "Booking confirmed" with **Mark as won** (`POST /jobs/:id/won`), and any open Sales job can be closed with **Mark as lost** (`POST /jobs/:id/lost`); both are done by a person, leave an event and an audit row, and show on the job as Won or Lost.
**Team member** (role `staff`) must have one **department**. The table shows the usual five (each covers the function of the same name; the default "Operations and documentation" covers Documentation and Operations):

| Department | Owns | Sees by default |
|---|---|---|
| Sales and customer service | enquiries, quotes, winning the job, client updates | its jobs; shipments it is on |
| Operations and documentation | the shipment file, documents, arrival notices, tracking | its jobs; every shipment |
| Customs clearance | declaration, duty, inspections, release | its jobs; every shipment |
| Transport | trucks, port appointments, delivery, empty return | its jobs; shipments it is on |
| Accounts | charges, invoices, supplier payments, job profit | its jobs; shipments it is on |

Owners and Managers see every department. A job in another department is **404, never 403** (its existence is not revealed).
A **Sales manager** works their **own** jobs, quotes and margins only (started by them, assigned, allocated or handed to them, or handed on by them; D-69 in [[docs/reference/DECISIONS]]). A **Sales coordinator** follows the same rule for their own jobs and for the Sales managers they are assigned to. Enquiries nobody owns yet are listed in the **Unallocated enquiries** queue for Owners and Managers, who are alerted when one waits more than `UNALLOCATED_ALERT_HOURS` (default 4).
Enforced in `packages/module-workflow/src/jobs.ts` on every query (`visibleDepartments`, `jobScopeSql`), on every route that carries a job id by one guard (`apps/api/src/common/job-scope.guard.ts`), and for shipments by the existing
row-level security: a team member's shipment scope follows their department (`defaultScopeFor`), including when an Owner moves them.
Prices, costs and margins are in the Sales panel only (`salesView`); no other department can read them.
The older roles (Documentation, Sales manager, Finance, Viewer) keep working; migration 0026 gave them a department.

## The job

One job per customer enquiry, moving `Sales → Documentation → Operations → Customs / Transport → Accounts`. Each department has its own steps
(`stages.ts`). A person finishes their last step and presses **Hand to …**; going back to the department that passed it on is
always allowed. Sales → Documentation opens the shipment file. Every step, automatic or human, is on the job's timeline
(automatic ones say "Automatic") and in the audit log as `service:sales-automation`.

## The Sales flow

1. **Enquiry**: an email arrives in a Sales person's (or an Owner's) connected mailbox. It is read (model if `LLM_MODE=live`,
   otherwise rules); if it is a request for a quote, a job is created. One mail makes one job.
2. **Partners**: the company uploads its freight partners and the routes they serve as CSV (`/partners`). The job's route
   (country, port, FCL/LCL) picks the partners to ask.
3. **Rate requests** are **drafted**, one per partner, with a deadline (default 48 h). A person sends them with one click.
4. **Replies** are matched by the id of what was sent (or the job reference + sender), read, and stored as quotes. When every
   partner has answered, or the deadline passes, the quotes are compared.
5. **Comparison**: cheapest in the company's quote currency among quotes that are not expired, sail after the cargo is ready,
   and arrive in time. Quotes that do not fit are shown with the reason. A person can pick another.
6. **Customer quotation**: cost + margin (default 12 %), valid no longer than the partner's own rate. Drafted; a person sends it.
7. **Customer says yes** (email, or recorded by hand): the **booking confirmation** to the chosen partner is drafted with the
   customer's details. Sending it makes the job "Booking confirmed". Sales hands it to Operations.

## Mail from customers: link first, classify, never guess

Every mail that reaches a Sales mailbox is handled in this order (`packages/module-workflow/src/sales/inbox.ts`). Only what the sender wrote **new** is read: the quoted history, an Outlook header block, the signature and legal footers are cut (`stripQuoted`, English, Arabic, French, German markers), and a reply's subject is ignored (it repeats the first mail's route). A forward keeps its content.

1. **A reply to something MARSA sent** (the reply chain, or the job reference plus who sent it): a partner's price, the customer's answer to a quotation, or their answer to our questions. A partner answering a request we have since *replaced* is recorded as stale and not used.
2. **Does it belong to a job we already have?** By the conversation (the job of the *nearest* mail we linked, so a new job opened on an old thread takes the thread over), by our `JOB-` reference, or by a container / booking / B/L number the customer quotes (an exact match to a number we hold; the check digit is not required, so shipper-owned boxes link). A mail that belongs to a job **never makes a second job**, with one exception: a whole enquiry on its thread. A route can mean a *reroute* or a *second shipment*, so it is judged by what the mail says, not by the route: it says it is new ("new order", "another shipment") and not a change → a new job (the old one untouched); it says it is a change ("change", "instead of", "amend") → a change to this job, even with a full route and even on a booked job; neither, the same route → a change; a different route with different goods → new; a different route with the same or no goods named → **a person decides** ("Mail that needs a person" on the Jobs page: *new shipment* or *change to JOB-x*), and nothing is created or changed on a guess.
   - Which job: **what the mail writes overrides the thread.** A job reference or a number we hold in the *new* text names the job even on a thread that has moved to another job; a reference only in the (inherited) subject does not.
   - Only the customer can change anything: the same address, or on a company domain a colleague (never on a public mail provider: only the exact address counts). The mail must also pass sender checks: **only the Authentication-Results our own mail provider stamped are believed** (identified by its server name: `mx.google.com`, `*.protection.outlook.com`; more with `TRUSTED_AUTH_SERVERS`), because a sender can add a header of their own; a mail with none is **unverified, not passed**. A failed DMARC (or SPF/DKIM with no pass) or a **Reply-To that differs from From** also means it is shown to a person and nothing is touched. The same for anyone else, and for a mail naming several jobs. A booking or B/L number has no check digit, so a link made only by one says so in the proposal.
   - It is classified (rules, and the language model when one is set up). **A mail can do several things**, and every intent is acted on:
     - **amendment**: the changes are held as a proposal beside the current values. Details that differ from the job count even without change-words. **Applying it (one click, only while the job is in Sales) revises the partner requests**: quotes received on the old details are set aside (status `stale`, never compared), the old requests are superseded, an unsent or unaccepted quotation is withdrawn, and *revised* requests are drafted saying the details changed. Dates alone do not stale quotes; the comparison re-checks them.
     - **status question**: a reply is drafted in the customer's words.
     - **document submission**: noted; the attachments file onto the shipment through the ingest, which also follows the linked conversation.
     - **cancellation**: never acted on, but the job is **paused**: unsent drafts withdrawn, quote deadline stopped, and no timer (comparing, chasing, customs, haulage, reminders) touches it; partners already asked are listed. A person confirms the cancellation or resumes the job.
3. **Otherwise a new enquiry** (only into a Sales mailbox, and not a mail that merely copies it). Enquiries naming no route are kept. **Our own staff** forwarding a customer's mail (Gmail or Outlook forwards, a pasted WhatsApp message, a forward to one's own inbox) is read as the **original customer's** mail, taken from inside the forward, and flagged unverified (a forward hides whether it was genuine); a partner's mail and a colleague's plain internal mail are not enquiries.
   - **Nothing is silently dropped.** What the rules cannot read (Arabic or another script, or a place and cargo that did not parse, when no language model is set up; a staff forward that cannot be read) goes to **"Mail that needs a person"** with the sender, subject and date to find it by (its text is never stored): *make a job from it* or *not for us*. With a language model its "not an enquiry" stands; newsletters, automatic replies and no-reply senders never reach a person.
   - **Questions only for what decides the partners' price**: the route (a place that names several ports: "Doha" is Doha port and Hamad Port), the equipment (FCL/LCL, the container, the size of an LCL load) and what the model is unsure of there. The value is left blank and the rate requests wait.
   - **Everything else is assumed, stated and correctable**: a numeric date is read the way the company's country writes it (day/month; month/day in the US and the Philippines) and "tons" as metric (US short tons only in the US). The assumption is on the job, stated in the reply to the customer ("we have taken … tell us only if it is wrong"), and corrected the moment they say otherwise. Nothing waits on it.
   - Goods, dates and Incoterm are asked in the same reply but never hold the job. Later rounds ask only about what still blocks.
   - The same customer, lane **and** shipment (nothing that identifies it differs: ready date, size, customer reference, goods; at least three agree) within 14 days is kept as a job but flagged as a possible duplicate and the partners are held. A regular shipper's weekly shipment with another ready date or reference is not flagged.

What the rules cannot do: read an Arabic or mixed-language mail for *values* without the model (they recognise the intent in Arabic; the value goes to a person), and tell a booking-number typo from a different job's number (it is shown to a person, never applied). `pnpm eval:inbound` runs the same cases through the rules and the live model (synthetic text only; it sends them to Anthropic).

### Late changes (after the job has left Sales)

The same change means different things depending on how far the job has gone, and being wrong costs a missed vessel, a fee or a penalty. For a change that arrives on a job in Documentation, Operations, Customs, Transport or Accounts, MARSA shows (on the job, to the department that holds it) the level, what it touches, the next cut-off and a drafted message to the carrier. **It never applies by itself.**

| The change arrives | What it means | Cost |
|---|---|---|
| before the shipping-instruction (SI) cut-off | update the shipping instructions with the carrier | none |
| after the VGM or cargo cut-off | may miss the vessel; needs the carrier's agreement | a late fee is possible |
| after the B/L is issued (or the cargo has sailed) | amend the B/L and correct the manifest | an amendment fee is usual |
| after the declaration is filed | amend the declaration with customs (and the B/L if it carries the detail) | a customs penalty is possible |

- **The level comes from the data:** the carrier's cut-offs (read from the booking confirmation's `cutoffs.si / vgm / cargo`, or entered by hand on the proposal; times are local at the port of loading), the documents on the file (a final B/L), the declaration's status and the job's stage. The furthest applicable level wins; with no cut-off recorded it says so and asks you to confirm them with the carrier.
- **What the mail can be about:** the job's details (route, mode, containers, weight, volume, goods, Incoterm, dates) and, because they are what late changes are really about, the **consignee, notify party, shipper and the VGM weight**. Each is shown beside what the documents say now.
- **Documents affected:** per field and level, each document with whether it is on the file and what it needs (*update*, *needs the carrier's agreement*, *amend the B/L (usually a fee)*, *the carrier corrects the manifest*, *amend the declaration with customs*, *re-issue*).
- **The message:** a draft to the carrier we booked with (the partner the booking confirmation went to, else the chosen quote's), worded for the level: update the instructions / can you accept it and can the vessel still be made / how to amend the B/L, the fee and the manifest. A person sends it; the carrier's reply is flagged for a person to read.
- **Apply** (one click, by the department that holds the job) updates **MARSA's record only**: the job's details and what we hold for the parties and the VGM. It does not change a B/L, a manifest or a declaration, and it does not revise partner requests (the cargo is booked). **Dismiss** withdraws the drafted message. A newer request replaces an earlier one (one draft to the carrier).

## The job page as Sales sees it

The Sales part of the job is four steps, each a section that opens and closes: **1 Partner quotes** (requests and the replies), **2 Compare and choose**, **3 Quote the customer**, **4 Booking**. The step being worked on is open and the others are folded to one line (what was done, in a chip: "Quotes in", "Chosen", "Accepted"); the next one opens by itself when the job moves on, and a job that has gone to another department is all folded. The same reading (`apps/web/lib/sales-progress.ts`, with tests) writes the header status ("Requests ready to send", "Waiting for partners (3 of 4 replied)", "Choose a quote", "Draft the quotation", "Quotation ready to send", "Waiting for the customer", "Send the booking confirmation", "Booking confirmed: hand the job on") and the chip of each step, so they cannot disagree; amber means Sales has something to do, blue means it is waiting. Once a quote is chosen the other partners' quotes are closed: they can be read, not answered or read again (choose another to reopen them), and the chosen one cannot be read again once a quotation exists. After a choice, step 3 shows the partner's carrier, rate, transit, sailing date and validity. The job's stage in the database still moves as before (a customer's acceptance does not move it; the booking confirmation does), and the page says what is true now.

The other departments' headers are worked out the same way (`apps/web/lib/dept-progress.ts`): Documentation says "Ask the customer for the documents", "Waiting for documents (3 of 4 received)", "Review the documents", "Documents in order: hand the job on"; Transport follows the delivery order (details, hauliers asked and replied, choose, book, appointment, out for delivery, delivered, empty returned). Operations and Customs show their stage name, which already follows what is recorded. Recording that a declaration was filed needs the declarant capability: a Customs person without it is told so on the page instead of getting an error. Entering the delivery address withdraws the draft that asks the customer for it; choosing a haulier withdraws the other truck requests that are still drafts. A status update drafted from a milestone (arrived, discharged, released) says what the milestone says, not the older stage.

**Documents against the job.** The consistency engine compares the documents with each other; `packages/module-workflow/src/file-match.ts` also compares them with the job Sales quoted: destination and origin port (by UN/LOCODE, only when both are known), gross weight (more than a fifth apart), container count, goods (no word in common) and Incoterm. A difference is shown on the Documents card and the header ("The documents differ from the job (2)"), keeps the file from calling itself in order and from passing the job to Operations by itself, and is a "missing" item on Customs' worksheet. A value that is absent on either side, or a port the table does not know, says nothing.

**"Done: move to ..." asks first.** `packages/module-workflow/src/stage-guard.ts` lists what is still open for the step being left (documents missing or to review, documents that differ from the job, no tariff code or filing, no departure or arrival recorded, no truck booked, no invoice issued, supplier charges unpaid). The server answers 409 `incomplete` with the list; the screen shows it with "Move on anyway" and "Not yet"; moving on anyway is written on the job's history (`stage.moved_anyway`). Going back, or Sales' own steps, never ask.

A vessel recorded as departed (by a person, or a confirmed port event) moves a job waiting at "Awaiting departure" to "In transit"; before, only the sailing date printed on the documents did. A job at any other step is left where it is.

Tariff codes are written with their dots (6908.90.00.0000) on screen and in the worksheet; times typed for a milestone, an appointment or a pre-notification slot are read in the zone the screens show (Qatar by default) and shown back in it. A partner's reply with an old `.doc` / `.xls` file names it and says to ask for `.docx`, `.xlsx` or PDF (the old formats are not read).

## What never happens by itself

Nothing is sent without a person pressing Send. The automation writes drafts and timeline entries only. Sending a draft is
`POST /job-messages/:id/send`, in the send controller: a person, their own mailbox with sending allowed
(default on: mail goes to the Owner), the hourly cap, the content hash of what they read, and a claim so a double click sends once.
`apps/api/test/no-auto-send.unit.test.ts` proves it structurally. Outlook, Google and IMAP/SMTP mailboxes can all send once the person allows it.

## Where the existing features live

| Feature | Owner | Who else touches it |
|---|---|---|
| Document validation (invoice vs packing list vs B/L vs certificate of origin) | **Operations and documentation** | **Customs** works on the same file and comments on errors that slip through |
| Document follow-up (chasing for missing or wrong documents) | **Operations and documentation** | **Sales** sees only whether the customer is at risk (counts and reasons, no document names) |
| HS code lookup | **Customs** | Operations flags a missing or doubtful description; Sales may enter a *provisional* code early |
| Tariff and duty lookup | **Customs** | Sales sees a duty estimate (and the customer quotation mentions it); Accounts reads the confirmed code and duty for billing |

The shipment file (documents, problems, follow-up messages) is shipment-file work: a team member does it only in Operations or Customs
(`FILE_WORK_PERMISSIONS`, enforced in the permission guard and in the Send route). Documentation and Operations are one department.
The duty estimate is cargo value x the rate the tariff prints, before exemptions, and says so; it is not a customs calculation.

## The Operations automation

When Sales hands a booked job over, the shipment file opens. Every minute (and on "Check now") each Operations job is looked at once:

- **Required documents missing** -> a request to the customer is drafted; a reminder 2 days after the last send or reply, up to 3 times, then a note to call.
- **Everything in and consistent** (no missing, nothing to review, no blocking problem) -> "Documents in order", and the job passes to Operations ("Awaiting departure") by itself.
- **Vessel has sailed** -> "In transit". **Arrival within 3 days** -> the arrival notice is drafted; sending it moves the job on.
- Customers' replies with attachments are filed on the shipment by the ordinary mail path (the job reference is the shipment reference), read and checked.

Reading and cross-checking documents is the existing consistency engine; Operations only reads its result (`fileSignals`). Drafts only.

## The Customs automation

When the job reaches Customs, the **declaration worksheet** is assembled from the shipment file (importer, B/L, vessel, containers, weights, goods, origin, invoice value) and the HS
code, with the duty estimate, and checked every minute for what is missing: HS code not confirmed, tariff line not found or PROHIBITED, a missing invoice / packing list /
B/L / certificate of origin, a blocking problem on the documents. Special goods and a missing importer registration number are warnings. It also watches the last free day.
**MARSA never files.** A person files in the customs system and records here the declaration number, a customs query, the duty paid and the release. The worksheet is
frozen once filed. Duty paid becomes two charges for Accounts (what was paid to Customs, and the same re-billed to the customer); zero duty makes none.

## The Transport automation

When Customs releases the job: the delivery order opens; the customer is asked for the delivery address (draft; reminder every 2 days, 3 times, then a note to call).
Once there is an address, every haulier in the haulier directory (CSV: haulier, email, port, area, equipment) that serves the port and area is asked for a price (drafts); replies
are read like freight quotes and compared in the invoice currency when all have answered or after 24 hours; a person picks one and sends the booking (draft). Sending the
booking commits the money: a cost, and the customer re-billed with the company's margin. The port appointment, the truck leaving, proof of delivery and the empty container's
return are recorded by the person who did them; the empty return date and the appointment are watched.

## The Accounts automation

The ledger the other departments built (freight sold and bought at acceptance, duty, haulage) becomes a **customer invoice drafted from the receivable charges** in the invoice
currency (rebuilt if a charge is added before it goes; an exchange rate is never guessed), numbered INV-year-nnnn, with the company's payment instructions. A person sends it; it is
then issued with a due date (credit days, default 30). After the due date a **payment reminder** is drafted (3 days after, then every 7, up to 3, then a note to call).
Payments (part or full) and supplier invoices / supplier payments are recorded by a person. **Job profit** (receivable less payable) is shown to Accounts and the Owner only.
When the customer has paid in full and every supplier is paid, the job is closed. The Receivables page is the credit-control list.

## Partner rate sheets

A partner's reply is read from its body and its PDF, Word (.docx), Excel (.xlsx), CSV or photo attachments (PDF text layer or OCR when live; Word and Excel by `packages/platform/src/ocr/office-text.ts`, which keeps a table row as one line). The old binary `.doc` and `.xls` formats are not read. A sheet with several container
sizes is read for the size on the job; a price taken from a sheet is marked "check against the attachment". A quotation laid out as a table with no colons ("Carrier   MSC") is read too.

## Sending from Outlook

"Allow MARSA to send" on an Outlook mailbox is a separate Microsoft consent (Mail.Send), like Google's. Sending is two Graph calls (create the message
from our MIME, then send it) in `packages/mail/src/send-door.ts`; reading Outlook stays GET-only. Replies are matched by the id Graph records.

## Not built yet

legacy `.doc` / `.xls` attachments; chasing a partner that has not replied; price negotiation rounds; looking an HS code up by description (the tariff lookup is by exact 12-digit code);
reading supplier invoices automatically (Accounts records their numbers by hand); several invoices per job or credit notes; taking the delivery address from the
customer's reply automatically (a person enters it); bank-statement matching. Document-request drafts go to the customer by default (the person can change the address).

### Late changes: routing to the department that holds the job

Operations (not Sales) judges a late change, talks to the carrier, amends the B/L and charges any fee. MARSA only does three things:

1. **Detects broadly.** On any job past Sales, a mail that reads as asking to change or cancel something counts, whatever the field. A false flag costs a glance; a miss can cost a vessel. This also applies when the sender could not be verified (flagged as such) or the mail could belong to several jobs.
2. **Hands over.** A `late_request` is created for the job with the customer's own new words (quoted history and signature cut, capped at 2,000 characters; this is the one place mail text is kept, because the holding department does not read the Sales mailbox), how far the job had gone, and the next cut-off. Everyone in the holding department, and the job's assignee, gets an in-app alert. The job page shows the request with "I'm on it" and "Mark as handled".
3. **Escalates.** Until someone says they are on it: a reminder after 30 minutes, the Owners and Managers after 2 hours (1 hour when the level is unknown or a cut-off cannot be placed, or when the next cut-off is within 12 hours), and again if a cut-off passes. Each step happens once. Alerts only; nothing is sent.

**Time.** A cut-off is a wall-clock time at the port of loading and is converted with that port's time zone (`ref_unlocode.timezone`) or a UTC offset stated on the booking confirmation. When the zone is not known the cut-off is shown as unconfirmed, never guessed. **Unknown level:** with no cut-off, no B/L and no declaration on file the level is *unknown* (treated as the dearest case), not "before the SI cut-off".

Not built (operations-side tools): customer fee notice, fee as a charge, a pending-confirmation state, choosing NVOCC vs carrier as addressee, per-reason readers.

**Operations tools on a late-change request** (job page, migration 0038). *Who issued it:* a house B/L number on the shipment file means we issued the B/L (the amendment is ours; the carrier is only told about the master), otherwise the carrier did. *Carrier state:* asked, then confirmed or refused; while asked the change is **pending**: the delivery order follows the B/L, not our record. *Fee:* recorded once as a payable on the job (the carrier's charge) and, when the customer pays, a receivable at cost. *Notice:* a draft to the customer with the fee and the risk, asking them to accept it before anything is started; one per request, never sent by itself. The queue lists the costliest looking reason first (cargo description or HS code, port of discharge, package count or marks, prepaid or collect, consignee or notify). The reason is only a tag from the customer's words; nothing is read or changed from it.

### Received quotes (Sales)

Every partner reply to a rate request is kept (`partner_reply`, migration 0039) and shown under **Received quotes**, above the comparison: what was read (rate, total for this job, carrier, sailing, transit, validity, the conditions as the partner wrote them), the partner's own email to read in the app (what they wrote new; quoted history cut; attachment names), and three actions:

- **Use this quote** (when the job is at Compare quotes): the same choice as in the comparison table.
- **Reply to the partner**: a draft (`quote_followup`) made on the job, edited and sent by a person like any other message. Their answer comes back through the same thread and is read like the first reply; a newer quote from the same partner replaces the older one in the comparison.
- **Enter the price**: for a reply where no price could be read, a person reads the email and types the price; it becomes the partner's quote (certain, "entered by hand").

Reading fixes (same release): a `From/To/Date/Subject` block at the very top of a mail is its heading, not quoted history (it used to blank the whole mail, so nothing was read); when a partner lists the freight in parts (O/F, BAF) and then a total, the total is the price, not the first part; origin/destination local charges (THC, documents, CFS) are never taken as the freight; transit ("T/T") and "Validity: till" are read; conditions ("subj to space", "must be palletized", "dest chgs not incl") are kept in the notes. Parts with no total are added up and marked low certainty; several unrelated prices are flagged, never silently taken.

Storage: partner replies are stored (capped at 20,000 characters, new text only). Customer mail is still not stored (the one exception is a late-change request).

Retention and access of stored partner replies: visible only to people who can see the job (Sales, and Owners/Managers); deleted with the company's records by the retention purge (it empties every table that carries the company id, and a test checks `partner_reply`, `late_request` and `user_alert` are reached). Jobs are never deleted one at a time. A reply over 20,000 characters is cut and shown as **TRUNCATED**. **Attachments (PDF, Excel) are NOT stored**: only their file names are kept, and a rate sheet attached to a reply is read for the price at the moment the mail arrives, then not kept. Opening the attachment means opening the original in the mailbox. That is the next gap; haulage replies in this section come after it.

### Partner replies: files, backfill, haulage, read again (migrations 0041, 0042)

- **The partner's files are kept.** The original PDF/Excel/CSV/image a partner attaches to a rate reply is stored after a malware scan (up to 10 files, 20 MB each; signature images are not documents; other types and failed scans are refused and named on the timeline). Object key `partner-replies/<company>/<reply>/<file>`: one company, one reply, never shared. Download only (never shown inline) for the people who can see the reply. **The company purge deletes these objects** before it commits, and refuses to run without the object store when such files exist, so they are never left behind. Document files of shipments are still not removed by the purge (keyed by content hash, may be shared).
- **Backfill.** `pnpm backfill:partner-replies` (dry run; `--yes` to store; `--reread` to also read again the ones with no price, open Sales jobs only; `--days`, `--tenant`) finds replies that arrived before they were kept, by the hash on the request they answered, in the connected mailboxes (Google, Outlook, IMAP).
- **Read again** (button on a reply): reads the stored text with today's rules. Adds the quote if none was read; CORRECTS a quote the rules read wrongly, in place, with the old and new figures on the timeline (and a warning when it was the chosen quote). A price a person entered is never re-read.
- **Haulage.** Hauliers' replies are shown to Transport as "Received haulage prices" with the same actions; Sales does not see them, and our replies to a haulier are Transport's messages.
- **W/M and R/T** (weight or measure, revenue ton) are read as the LCL per-cbm unit.
- **The carrier's answer to a late-change request** is read (accepted / refused / unclear when it says both or neither; the fee from a line about a fee; whether the vessel can still be made) and put on the request with a capped excerpt and an alert to the people who hold the job. It is a suggestion: carrier state, fee and charge are recorded only when a person presses "Record".

### What is read from a partner's quote, and what is never decided by the reader (migration 0043)

- **Every charge line is itemised**, by section: the freight (parts such as O/F and BAF are shown under an all-in line, never added on top), origin local charges, destination charges, other charges. Each line keeps its basis (per W/M, per container, per B/L, per shipment), the quantity the partner used and the partner's own line total. Section totals are per currency. The compared price is still the freight; origin and other charges are shown beside it as "not in the compared price".
- **Who pays and what is missing is said outright**: "Origin local charges are for the shipper's account", "Destination charges are NOT included (for the consignee's account)".
- **The partner's own schedule warnings are kept** ("arrives after your required date", "will not make it", "we miss the 27 Nov sailing"), shown in red on the reply and in the comparison. **A quote its own sender warns about is never the automatic suggestion.** If every fitting quote carries a warning, nothing is suggested.
- **Checks on the partner's numbers**: their arithmetic (rate x quantity vs their total), their quantity vs the job's (they priced 7.5 cbm, the job says 9), their section total vs their lines. Differences are said, not fixed.
- **Weight or measure**: an LCL rate is charged on the greater of cbm and tonnes, to a 1 cbm minimum.
- **Transit "30-32 days"**: the longer end is kept, because it is checked against the customer's deadline.
- **Not the price**: a minimum ("min USD 55"), an expired earlier rate when a new one is given, local charges on the same line as the freight, an hourly waiting charge. A surcharge "subject to PSS USD 300" is said beside the rate. Several options, or a dotted "3.700", are flagged low-certainty, never silently reduced to one reading.
- **Haulage**: per trip / truck / load, "QR", "all inclusive", and a lone figure (marked to check). A bare "riyals" is not guessed (Qatari or Saudi).
- List markers left by mail clients ("1." or "*" alone on a line) are removed before reading.

### The customer's answer to a quotation

Only a plain, unconditional yes is "accepted" (it moves the job on by itself). "We can't accept" is a refusal (it used to be read as a yes). A yes with a condition ("agreed subject to delivery by 20 Dec", "we accept but…", "only if…"), a counter-offer or "too expensive" is a question for a person: never an automatic yes or no. Arabic yes/no words are read.

### New enquiries (rules reader)

- A weight or volume given **per unit** ("18 tons each" for 2 containers, "450 kg per pallet" for 3 pallets) is multiplied by the units and stated as an assumption the customer sees; a volume is worked out from piece dimensions when none is given.
- **CHECK BEFORE YOU SEND** entries on the job (never acted on): dangerous goods, temperature-controlled cargo, out-of-gauge, air freight, more than one container size, more than one route in one mail.
- A mail that plainly asks for a price but cannot be placed (a port not in our table, "40ft reefer" with no count) goes to "Mail that needs a person" instead of being dropped.

### Other readers

- A customer's mail on a job: "wrong…", "should be…", "add 2 more pallets", "hold the cargo", "need it earlier" are changes; "Vessel delayed?" is a question, not a change.
- The carrier's answer to a late change: "we regret…" alone is not a refusal; a condition (LOI, original B/Ls returned, the shipper's written confirmation) makes it "not agreed yet" and is listed.
- Dates: "4-Dec-2026", "4 Dec 26", "26/11", "end Nov". Amounts: "1'850". "Friday" and "wk 49" are not guessed.

### Comparison by Incoterm, options, rate basis, and the live model (migration 0044)

- **Compared price follows the job's Incoterm**: EXW = origin + freight + destination; FOB/FCA/FAS = freight + destination; CFR/CIF/CPT/CIP = destination only; any other or no Incoterm = freight only (said on screen). A quote that does not price a needed part is **INCOMPLETE**: never eligible, never suggested, shown after the complete ones with what is missing. A price a person entered by hand is taken as the whole compared price. The customer quotation's cost is still the freight total of the chosen quote (not the compared price): a decision still open.
- **Several priced options in one mail**: none is taken and nothing is suggested. The reply is kept with its options; a person chooses one ("Use this option") or enters the price.
- **Rate basis** is shown as the partner wrote it ("per W/M", "per 40HC", "per trip").
- **Live model**: the enquiry schema must stay within the API's limit of 16 optional fields (a unit test counts them). A model call that FAILS is logged and is never treated as "not an enquiry": the mail is judged as if there were no model.
- `pnpm report:auto-answers` lists quotations accepted or declined by the automation with the customer's words re-fetched from the mailbox. `pnpm eval:unseen <folder>` runs an unseen mail set (rules and live) against fixture jobs and scores it.

### No mail is dropped; replies to our own messages; destination tariff; the model reads quotes (migrations 0045, 0046)

- **Ledger (`inbound_mail`).** Every mail the Sales flow sees ends as **handled** (linked to a job, or a reply that was read), **job**, **person** (a triage card or a flagged job, with the reason), or **noise**, always with a stated reason; only the sender, the subject (300 characters), the time and the outcome are kept, never the body. "Ignored" carries its reason in its type, a unit test enforces it, and a database test sends a matrix of every shape of mail and fails if any ends in none. A failure while processing puts the mail in front of a person with the error. Not noise any more: a colleague's plain mail, a partner's unprompted mail with a price or a job reference, a mail on an unknown conversation or job reference, a Cc-only mail that reads like an enquiry, documents with no text. Noise: automatic or bulk mail, our own mail, small talk, a partner circular, a mailbox that is not Sales'. `pnpm reprocess:unseen-mail` finds mail with no trace in a connected mailbox and runs it again.
- **Replies to our own messages are classified like any other mail.** WHO answered decides the path: a partner or haulier (the request had a partner) is read for the price or the carrier's answer; anyone else is a customer, and the mail is classified (change, cancellation, question, documents) and acted on exactly as a mail on the job's thread, including late-change routing. The message answered only adds context: the quotation reply is read for accept / decline / question (a yes with a change in it goes to a person), our questions' answers are applied, other replies are noted for the department. **The sender check runs on every path**: customers' replies, partners' replies (an unverified "quote" is kept to read but never priced), staff forwards, and our own staff's plain mail.
- **Destination tariff** (`/tariff`, Sales' managers and Owners): our own charges per port, mode and container size, with basis. A FOB/FCA quote with no destination charges is completed from it ("our tariff" is said on screen); without a line it is INCOMPLETE. **The customer quotation's cost follows the compared price when complete**; when a part is missing the cost stays the freight total, the quotation says FREIGHT ONLY and what is missing, and a person fixes it and drafts again.
- **The model reads partner quotes, the rules check it** (`LLM_QUOTE_MODEL`, default `claude-sonnet-5-5`; `LLM_MODE=live` and a key): the model returns the full structure (all-in rate and its basis, every charge line, options, warnings, what is not included); the rules check it: every figure must appear in the mail, the currency, parts vs the all-in line, line arithmetic, dates, and the rules' own reading of the same mail. A disagreement about the price (a figure that is not in the mail, a different price from the rules, a price the model calls a refusal) takes nothing: both readings go to a person ("Use this option"). Other findings keep the quote, marked low certainty, with the finding. A partner's own subtotal is never added as a charge. If the model is down or answers badly, the rules read, as before.

## The margin on a shipment (0047)

The margin is Sales' decision, per shipment. The company default (Settings) is only where the field starts; the server never applies it to a customer quotation by itself.

- Sales confirms a margin for the **chosen partner quote** (`POST /jobs/:id/customer-quote { margin_pct, note? }`: the margin in the call IS the confirmation, and it drafts the quotation). With no margin and none confirmed for the quote that is chosen now, nothing is drafted.
- It is kept on the job (`margin_pct`, `margin_quote_id`, who, when, an optional note for Accounts). Choosing another partner quote means confirming again, because the cost it applies to has changed.
- Once the customer has accepted, the margin is final: Accounts already holds the charges built from it.
- Accounts (and the Owner) see it on the job's Accounts page: the percentage, who and when, the note. Costs and the partner's price stay in Sales.
- Costs Sales did not quote (haulage) are re-billed with the shipment's margin when there is one, else the company default.
