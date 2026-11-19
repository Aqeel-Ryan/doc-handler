---
type: record
status: current
summary: "18 Nov 2026 snapshot of the whole build for brainstorming: principles, departments, Sales flow, mail rules, what is open. Written before the WhatsApp link-code chat and the GCP deploy; section 17 adds them."
aliases: ["Build overview", "MARSA overview"]
tags: [marsa/moc]
---
# MARSA: a freight-forwarder operating system. Build overview for ideation

*Written 18 Nov 2026 from the repository itself (docs, code, migrations, tests). Use it as context for brainstorming with an AI assistant. Section 14 lists what is open, and section 15 suggests where to start.*

---

## 1. What this is, in one paragraph

MARSA started as a **document-consistency tool** for sea-freight shipments (it reads every document on a shipment, cross-checks them, and raises findings with an owner, deadline and cost). It is being turned into an **operating system for a freight forwarder**: a company registers itself, splits its people into departments, and each department sees only its own part of the work. A customer enquiry arrives by email and is carried through quoting, booking, documents, customs, trucking and invoicing, with **as much automation as is safe and a person approving anything that leaves the building**. The target market is a Gulf (Qatar-first) forwarder, but the rules are pluggable by jurisdiction.

The owner's stated goal: *"replicate the workflow of a freight forwarder with as much accuracy as possible"*, choosing **safety over full automation** where they conflict.

---

## 2. The non-negotiable principles (these shape every design choice)

1. **Nothing is sent without a person pressing Send.** Automation writes *drafts and timeline entries only*. A structural test (`apps/api/test/no-auto-send.unit.test.ts`) proves no send path exists outside the one Send route. Sending also goes through: the person's own mailbox with sending allowed, **Sandbox mode** (default on: mail is redirected to the Owner with `[SANDBOX]`), an hourly cap, a content hash of what the person actually read, and a claim so a double click sends once.
2. **Never guess; blank it and ask, or hand it to a person.** Ambiguous values (e.g. "Doha" = Doha port or Hamad Port; "03/04"; "tons") are left blank or stated as an assumption, never silently chosen. Every mail ends as *handled / became a job / needs a person / noise*, always with a reason: **no mail is silently dropped** (an `inbound_mail` ledger records this).
3. **Information is department-scoped.** A job in another department is **404, never 403** (its existence isn't revealed). Prices, costs and margins are visible to Sales only, and then deliberately shared with Accounts (see §8).
4. **MARSA never does the regulated act.** It never files a customs declaration, never issues or amends a B/L, never moves money. It prepares, watches, drafts and records; a person does the real thing in the real system and records the result.
5. **Mail text is mostly not stored.** MARSA keeps *what was understood* (fields, prices, dates), not the email. Deliberate exceptions, each decided by the owner: partner rate replies (new text, capped at 20,000 chars, files kept after a malware scan), and late-change requests (a 2,000-char excerpt, because the holding department doesn't read the Sales mailbox). A person can fetch the live mail from the mailbox on request (see §7), and it is not stored.
6. **Applied migrations are never edited**, only added to (checksummed).

---

## 3. The people and the departments

A company registers at `/register`; the person becomes its **Owner**. The Owner runs a **setup wizard** that defines the company's **departments**. Underneath, every shipment passes through six **functions**:

`Sales → Documentation → Operations → Customs / Transport → Accounts`

A company groups these functions into departments however it likes (e.g. Operations + Documentation + Customs as one team, or six separate teams). Each function belongs to exactly one department. A team member belongs to one department and sees and works the jobs of every function it covers. Owners and Managers see everything. In code, `Department` means a *function*; a company's grouping is a "company department".

| Function | Owns |
|---|---|
| Sales and customer service | enquiries, partner quotes, customer quotation, winning the job, status replies |
| Documentation | the shipment file until documents are in order |
| Operations | arrival notices, tracking, delivery order, late-change handling |
| Customs | HS code, duty, the declaration worksheet (never files) |
| Transport | hauliers, port appointment, delivery, empty return |
| Accounts | charges ledger, invoice, payments, supplier payments, profit |

There is also a **platform operator** sign-in (`/operator`) that can suspend/close/reopen companies; a person can delete their own account; an Owner can close the company (30-day retention, then purge).

**Stages per function** (a person finishes the last step and presses "Hand to …"; going back is always allowed):
- Sales: Enquiry received → Getting partner quotes → Compare quotes → Customer quote → Awaiting customer → Booking confirmed
- Documentation: Shipment file opened → Documents in order (then auto-handed to Operations)
- Operations: Awaiting departure → In transit → Arrival notice issued → Delivery order released
- Customs: Preparing declaration → Declaration submitted → Inspection/queries → Duty paid → Cleared and released
- Transport: Planning delivery → Port appointment booked → Out for delivery → Delivered → Empty container returned
- Accounts: Charges collected → Customer invoiced → Awaiting payment → Paid and closed

---

## 4. Architecture and tech

- **Monorepo (pnpm)**, Node 22, TypeScript. Local infra via Docker Compose: **Postgres 16** (row-level security per tenant), **Redis** (BullMQ queues), **MinIO** (S3-compatible, versioned), **PaddleOCR** sidecar.
- `apps/api` NestJS REST API (every route declares a permission; sign-in sessions with CSRF; thin controllers). `apps/worker` BullMQ consumers plus timers (mail reading every 120 s, comparing due jobs every 60 s, department ticks every minute). `apps/web` Next.js.
- Packages: `access` (roles, sessions, departments), `mail` (Outlook/Gmail/IMAP connectors, parsing, send door), `kernel` (domain model, rules schema, audit), `db` (SQL migrations, `withTenant`), `module-workflow` (jobs, departments, the whole Sales workflow and the other departments' automation), `module-consistency` (document ingest → extract → verify → reconcile → findings), `module-requirements` (Qatar import rules), `module-tracking`, `platform` (S3, queue, LLM, OCR, malware scan adapters).
- **48 numbered migrations** (0001 to 0048; five more agent-prototype files share the numbers 0032 to 0036 and belong to the unwired chat, see [[docs/plans/STALE-CHAT-CODE]]). **Multi-tenant** by Postgres RLS, failing closed. Module boundaries enforced by lint (one known pre-existing violation in `tools/scripts/seed-demo.ts`).
- Tests: ~850 unit and ~500 DB tests, plus golden-corpus and live-model evals. Tests refuse live network calls unless recording.
- **Mailboxes:** Outlook / Microsoft 365 (Graph, read-only plus a separate Mail.Send consent), Gmail (read + a separate send consent), generic IMAP/SMTP. Mail connections are encrypted at rest (`MAIL_TOKEN_KEY`).

---

## 5. The AI in the system (and how it is kept honest)

- **Two models, rules as the safety net.** A fast model (Claude Haiku 5.5) classifies and reads enquiries/customer mail; a stronger one (Claude Sonnet 5.5) reads **partner quotes into a full structure**. With the model off (`LLM_MODE` not live), pure **rules/regex readers** do the job at lower quality.
- **The model proposes, the rules check.** For partner quotes: rate × quantity must equal the total, parts must sum to the all-in, every number must appear in the mail, currency and dates are checked against deadlines. If the model's price and the rules' price disagree, the outcome is **`options`**: nothing is taken, a person sees both readings.
- **A failed model call is not an opinion.** It is logged and the mail is judged as if there were no model (a past live bug, schema over the API's 16-optional-field limit, silently dropped every enquiry for a while; fixed, and the ledger now makes such drops visible).
- **Measured:** about 6 s and ~$0.014 per partner-quote mail at Sonnet 5.5; classification is far cheaper. Eval of the live model on 18 synthetic enquiry cases: 18/18 vs rules 17/18. A 52-mail "unseen set" scored only 10/52 strict on both modes the first time; the causes (replies to our own messages never classified, dropped Cc-only/attachment-only mail, etc.) were fixed. **That set is now "seen"; a fresh one is needed to measure honestly.**
- **Privacy (open, D-08):** with the model live, customer email text goes to Anthropic. Fine for synthetic/test data; a data-residency decision is needed before real customer mail.

---

## 6. The Sales workflow, end to end (the most developed part)

1. **Enquiry arrives** in a Sales (or Owner/Manager) mailbox. Linked to an existing job if it belongs to one (by reply chain, `JOB-YYYY-NNNN` reference, or a container/booking/B-L number it quotes). A mail that belongs to a job **never makes a second job**. Otherwise it is classified and, if it asks for a price, a **job** is created.
2. **Clarify.** Questions are asked of the customer **only for what decides the partner's price** (route, equipment, LCL size). Dates and "tons" are *assumed per the company's country and stated* ("we have taken … tell us only if it is wrong"). Rate requests are **held until the route is clear**. Odd cargo (DG, reefer, OOG, air, mixed sizes, second route) raises "CHECK BEFORE YOU SEND".
3. **Partners.** The company uploads freight partners and routes (CSV). Matching partners get a **drafted rate request** each, with a deadline (default 48 h). A person sends them.
4. **Replies are read** (body, plus PDF/CSV/photo attachments; Excel not yet). Every reply is kept under "Received quotes", itemised (freight vs origin vs destination vs other charges, basis, what is *not* included, the partner's own warnings, W/M handling, transit ranges). A warned quote is never the automatic suggestion.
5. **Compare, by Incoterm.** EXW = origin + freight + destination; FOB/FCA = freight + destination; CFR/CIF = destination; otherwise freight. A quote missing a needed part is **INCOMPLETE and never suggested**. Our own **destination tariff** (per port, mode, container size) can complete a FOB/FCA quote ("our tariff"). Cheapest complete quote that fits the dates wins as the *suggestion*; a person can pick another.
6. **Margin (new).** See §8.
7. **Customer quotation** is drafted from cost + the confirmed margin, valid no longer than the partner's own validity, with a duty note if an HS code and cargo value are known. A person sends it. The cost basis says "FREIGHT ONLY" and what is missing when the compared price is incomplete.
8. **Customer replies.** A reply to the quotation is read as accepted / declined / question. **Only a plain, unconditional yes counts as accepted** (a past bug read "can't accept" as accepted); conditions, counter-offers and price pushback are questions for a person. Acceptance creates the receivable and payable charges for Accounts and drafts the **booking confirmation** to the chosen partner. Sending it makes the job "Booking confirmed"; Sales hands it to Documentation.
9. **Amendments before booking:** details that differ from the job are *proposed* beside current values; one click applies them and **revises the partner requests** (old quotes go stale, old requests are superseded, an unsent quotation is withdrawn). **Cancellation never auto-acts** but **pauses the job** (drafts withdrawn, timers stop); a person confirms or resumes.
10. **Duplicates:** the same customer + lane + shipment (≥3 agreeing identifiers, none differing) within 14 days is kept but flagged and the partners are held.

---

## 7. "Mail that needs a person" (built this week)

Anything MARSA won't act on by itself lands in a card on the Jobs page. The reasons are now truthful (e.g. "Documents, no request", "Follows a mail already waiting", "Reply on an unknown conversation", "From a freight partner", "Sender could not be verified", "Only copied on it", "Could not be read (language)").

For each mail the person can now, **without leaving MARSA**:
- **Show mail:** fetched live from the mailbox (never stored). It is found by the provider id kept when the mail was queued; if that fails (Outlook ids change when a mail is moved), by its **Message-ID** asked of the provider directly (Outlook filters across all folders; Gmail `rfc822msgid`); and only then by the old date-window search. Every candidate is checked against the stored hash; a successful find heals the stored id. Works for old mail; fails only if the mail was deleted/moved to junk or the mailbox needs reconnecting.
- **Merge into a job:** the AI suggests the job (rules score references, the customer's own reference, numbers held, sender, ports/goods; the model chooses among the best only when it is *confident*). On merge, the mail is read against what the job already holds and treated like a mail from that customer: proposed changes, documents noted and filed on the shipment if one is open, drafted replies. The person's choice stands in for the sender checks. Nothing is sent.
- **Make a new job** or **Ignore.**

A real example that drove this: three test mails, one pack of five shipping PDFs (quotation, booking confirmation, SLI, invoice, packing list) with no request in the text, plus two forwards of it. The system had no concept of "documents with no request", and forwards of a mail already in the list were mislabelled as an unknown conversation.

---

## 8. The margin (built this week)

- The company has a **default margin** (Settings; 12 % unless changed). It is **only where the field starts**.
- After Sales chooses a partner quote, they **confirm a margin for that shipment** (live preview: cost + % = customer price; optional note for Accounts). The server **refuses to draft a quotation without a margin Sales confirmed** for the quote chosen *now*; choosing another quote means confirming again.
- It is stored on the job (percentage, which quote, who, when, note). It becomes **final once the customer accepts**, because Accounts already holds the charges built from it.
- **Accounts sees it** ("Margin set by Sales": %, custom vs default, who/when, note). Costs and the partner's price stay in Sales. Haulage re-billing uses the shipment's margin, else the default.
- **Semantics to decide:** the margin is a **markup on cost** (sell = cost × (1 + m)). Accounts' profit figure is **profit as a share of sales**. 20 % markup shows as ~16.7 % profit. Needs a business decision on which the team means by "margin".

---

## 9. After Sales: the other departments

- **Documentation / Operations.** Opening the shipment file triggers the original consistency engine (reads documents with OCR + model, cross-checks them against each other and offline validators, e.g. ISO 6346, IMO, IBAN; raises findings with owner/deadline/cost; one planted-discrepancy golden corpus; a deliberate trap: "W.L.L" vs "WLL" must *not* be a finding). Missing documents → a request drafted to the customer, reminders at 2 days up to 3 times, then "call". All in order → passes itself to Operations. Sailed → "In transit". Arrival within 3 days → arrival notice drafted.
- **Customs.** Assembles a declaration worksheet (importer, B/L, vessel, containers, weights, goods, origin, value) plus HS code and duty estimate; checks for what's missing, prohibited lines, special goods, last free day. **Never files.** A person files and records the number, queries, duty paid, release. Duty paid becomes two charges (paid to Customs; re-billed to the customer).
- **Transport.** After release: ask the customer for the delivery address (draft), ask every matching haulier for a price (directory CSV), compare, a person picks and sends the booking. Sending commits the money. Appointment, truck left, proof of delivery, empty return are recorded by people; the empty return and appointment are watched.
- **Accounts.** A **ledger** (`job_charge`) links Sales → Customs → Transport → Accounts. A customer **invoice is drafted** from receivable charges (INV-year-nnnn, payment instructions), a person sends it, due date from credit days (default 30), reminders after due (3 days, then every 7, up to 3). Payments, supplier invoices and supplier payments recorded by people. Job profit is shown to Accounts and the Owner only. Fully paid + suppliers paid → job closes. A Receivables page is the credit-control list. **MARSA moves no money.**

---

## 10. Late changes (after the job has left Sales)

The same change means different things depending on how far the job has gone, and a wrong call costs a missed vessel, a fee or a penalty. So MARSA **detects broadly, hands over, escalates, and never applies by itself**:
- **Level** (computed from carrier cut-offs read off the booking confirmation, documents on file, declaration status): before SI cut-off (free) → after VGM/cargo cut-off (may miss the vessel, possible late fee) → B/L issued (amendment fee, manifest) → declaration filed (customs penalty possible). Cut-offs are port-local time-zone correct; unknown → shown as unconfirmed, never guessed; **"unknown" is treated as the costliest case**.
- A `late_request` goes to the department holding the job, with alerts and escalation (30 min reminder; Owners/Managers at 2 h, or 1 h when unknown/within 12 h of a cut-off).
- Operations tools: who issued the B/L (house vs carrier), carrier asked/confirmed/refused, fee recorded as a payable (and a receivable at cost if the customer pays), a drafted customer fee/risk notice, a drafted request to the carrier. The carrier's reply is read as accepted/refused/unclear + fee as a *suggestion* with "Record" buttons.
- "Apply" updates **MARSA's record only**, never a B/L, manifest or declaration.

---

## 11. Mail handling rules worth knowing

- Only what the sender wrote **new** is read (quoted history, signatures, legal footers stripped; English/Arabic/French/German markers).
- **Sender trust:** only `Authentication-Results` stamped by the mailbox provider's own server are believed; free-mail needs the exact address; Reply-To mismatch or failed auth = "needs a person". The check runs on every path (customer replies, partner replies, staff forwards).
- **Staff forwards** (Gmail/Outlook forwards, pasted WhatsApp text) are read as the *original customer's* mail, flagged unverified.
- A partner writing unprompted: a price or job ref in it goes to a person; a rate circular is noise.
- Noise (no-reply senders, newsletters, auto-replies, bounces) is recorded as noise with a reason.

---

## 12. UI surfaces (Next.js)

Today · Review queue · All shipments / shipment file · Jobs (list, job page with department panel, stepper, per-day collapsible timeline) · Partners and Hauliers (CSV imports) · Destination tariff · Receivables · Alerts · Team (invites, bulk add) · Settings (company, departments, Sales settings, purge) · Account (connect Outlook/Gmail/IMAP, allow sending) · Guided first shipment · Help. The job timeline ("What happened") is one dropdown per day in Qatar time, all closed until opened. The job page also shows who sent the enquiry and lets Sales **view the original mail** (fetched live, never stored; section 17).

---

## 13. Quality and testing approach

- Rules-first with a model option; the same cases run through both (`pnpm eval:inbound`). A fresh unseen set is run **once**, not tuned on.
- Bugs have repeatedly been found by the owner pasting **real mails**, and fixed by reproducing with the real stored text (not the paste). A sweep of every free-text reader found, e.g., "can't accept" read as accepted, "USD 50 / W/M" read as a lump sum, Incoterm-blind comparison.
- Golden corpus (Argus lifecycle with four planted findings and one trap), synthetic corpus (8 shipments, 10 planted errors, 1 clean control).
- DB tests prove tenant isolation, RLS fail-closed, append-only audit, dedupe, no-send.
- **Honest limits:** the web UI has mostly been verified through server-rendered HTML and live API calls, not by a human or browser screenshots; Gmail lookups were written and type-checked but only Outlook was connected for live tests. One pre-existing failing test (`login.db.test.ts`, the `Secure` cookie flag outside production).

---

## 14. What is not built / open questions

**Not built**
- Excel rate sheets; chasing a partner that hasn't replied; price-negotiation rounds with partners.
- HS code lookup by description (lookup is by exact 12-digit code). The tariff DB file isn't in git, so HS lookups show "unavailable" locally.
- Reading supplier invoices automatically; several invoices per job; credit notes; bank-statement matching.
- Taking the delivery address from the customer's reply automatically.
- Per-field numeric confidence scores; per-reason readers for late changes.
- Deleting **one** customer's or partner's stored mail on request (only the full company purge exists).
- Shipment document files are not purged with the company (content-hash keys, may be shared).
- `rereadReply` and hand-entered prices don't re-run the comparison by themselves.

**Open decisions**
1. LLM data residency / privacy before real customer mail (D-08).
2. Margin semantics: markup on cost vs share of sales price; and whether quotation cost should keep using the freight total when destination charges are missing.
3. A **fresh unseen mail set** to re-measure classification honestly.
4. Settings/purge access control before a second company/user (D-24).
5. How much of the "documents with no request" case should be automated, e.g. auto-attaching a document pack from a known customer to their open job, vs always asking.
6. Whether Operations/Customs/Accounts need their own free-text readers (today they only announce replies on the timeline).

---

## 15. Good directions to ideate on (suggestions, not commitments)

- **Customer-facing layer:** a portal or tracked status page; WhatsApp for customers (today WhatsApp is staff-only, section 17; staff forwards of a customer's WhatsApp already work as pasted text); automatic status updates.
- **Pricing intelligence:** margin recommendations from history (lane, customer, win/loss), partner scorecards (reply speed, price vs market), auto-chasing slow partners.
- **Smarter document packs:** auto-match a pack of shipping documents to the right job and run the consistency engine on arrival; validate the pack against the quotation/booking.
- **Customs depth:** HS classification by description with reasoning shown; duty simulation; pre-clearance checks.
- **Exceptions desk:** a single view of everything needing a person across departments, ranked by money/time at risk (cut-offs, free days, due invoices).
- **Accounts:** auto-reconcile payments, supplier-invoice reading, profit-per-job dashboards, margin realised vs margin promised.
- **Trust and rollout:** per-company autonomy dials (draft-only → auto-send for low-risk message types behind explicit opt-in), audit and "why did it do that" explanations, a measured accuracy dashboard.
- **Productising:** onboarding for a second forwarder, jurisdiction packs beyond Qatar, pricing/packaging for small vs large forwarders.

---

## 16. Vocabulary

- **Job:** one per customer enquiry; moves through the departments. **Shipment (file):** the document record opened at hand-off to Documentation.
- **Partner:** a freight supplier (carrier, NVOCC, agent) we ask for rates. **Haulier:** a trucking supplier.
- **RFQ / rate request:** the drafted ask to a partner. **Partner quote:** a reading of their reply.
- **Incoterm:** who pays for what leg (EXW, FOB, FCA, CFR, CIF…); drives which charges count in the comparison.
- **SI / VGM / cargo cut-off:** carrier deadlines (shipping instructions, verified gross mass, cargo gate-in). **B/L:** bill of lading. **LCL / FCL:** less/full container load.
- **Draft-and-approve:** the automation writes it, a person reads and sends it.
- **Triage item:** a mail MARSA put in front of a person instead of acting.
- **Late request:** a change/cancellation request on a job already past Sales.

---

## 17. Added after this snapshot (19 Nov 2026)

The sections above describe the build as of 18 Nov. Three things landed after, and one was clarified.

- **WhatsApp for staff, read-only.** A person makes a one-time code on **Account > WhatsApp**, sends it from their phone to the company's WhatsApp number, and from then on can ask for the status of a shipment (`MRS-4448`) or a job (`JOB-2026-0004`), their queue, and what is waiting for them to confirm. It runs as that person (same role, department and shipment scope), never sends to anyone else, and does not confirm values (a button opens the web review). Migration 0048. It needs Meta's WhatsApp Business keys and a public webhook; not yet tried against real Meta. Details: [[docs/reference/WHATSAPP-CHAT]], decision D-51.
- **One WhatsApp, not two.** `main` had built a bigger agentic chat (decision cards, files from the chat, Telegram). In the second merge this branch's smaller bot won and the other is unwired and waiting for deletion: [[docs/plans/STALE-CHAT-CODE]], D-50. The older chat notes ([[docs/archive/WHATSAPP-USE-CASES]], [[docs/archive/WHATSAPP-PLAN]], [[docs/archive/TELEGRAM-SETUP]]) describe that bigger chat.
- **The job remembers its enquiry mail.** New jobs keep where the mail lives (mailbox and message ids, never the text). The job page shows sender, date and subject, and a button fetches the original mail live. The same live fetch backs **Show mail** and **Merge into a job** on the Jobs page ([[docs/reference/DEPARTMENTS-AND-SALES]]).
- **Google Cloud deployment.** One Dockerfile with four targets (api, worker, web, migrate), a Cloud Build file, a generator for the Cloud Run services (each with a ClamAV sidecar), and a storage adapter for Google Cloud Storage that needs no stored keys. OCR is off there. Production storage is decision D-52. How to deploy: [[docs/guides/DEPLOY-GCP]].
- **Where the docs now live.** Rules and facts in `docs/reference/` (now also [[docs/reference/COMPANY-LIFECYCLE]] and [[docs/reference/WHATSAPP-CHAT]]), how-to in `docs/guides/`, dated snapshots in `docs/records/` (this note). Index: [[docs/README]].
