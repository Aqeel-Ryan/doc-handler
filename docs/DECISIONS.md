# DECISIONS: the product owner's core decisions

Dated 5 Dec 2026. This file is the source of truth. Where any other document, plan, record or the code disagrees with it, this file wins and the other one is changed (or the owner changes this file, with a new date).

## How to use this file

- Every round's report has a line **"Checked against DECISIONS.md"** that lists every conflict found (decision number, what the code or document does, where). "No conflicts" is written out when there are none.
- Anything built that no decision covers is listed in the report as **"not covered by a decision"**. The owner accepts it (and it is then added here as a decision) or removes it.
- A decision is changed only by the owner, here, with a date.
- The audit of the code as built against this file is in `docs/records/DRIFT-AUDIT.md`.

## The decisions

1. **Standalone product.** RFQ to quotation, then a booking confirmation to the chosen freight partner and hand-over documents for operations and accounts. No operations, customs or accounting work inside the product.
2. **Built for the process every forwarder shares**, not for any company's reporting lines. Optional features are switches, off by default.
3. **Four roles:** Sales coordinator, Manager (optional), Owner, Admin.
4. **One common repository for RFQs.** A supervisor can allot by email to the common mailbox.
5. **A person presses Send.** Nothing leaves by itself.
6. **Credit terms are optional.**
7. **Modes: FCL, LCL, air, road.** Transshipment is not a second lane. When the customer's words state both legs plainly (by sea or air to a port or airport, then by road to a place), Spot makes both lanes itself, with their modes (after a container, a full truck; otherwise full or part load by the customer's words, then the cargo's nature, then its weight and volume), and asks no second-lane review; a person can still change or remove a lane. When it is not sure, and when a partner's price stops short, a second lane is added by a person after a review. *(Changed by the owner, 15 Dec 2026. Before: every second lane was added by a person after a review.)*
8. **The UI is simple and step by step.**
9. **Arabic is built in;** native review comes later.
10. **Manual steps wait until the end** (`docs/END-CHECKLIST.md`).
11. **Aqeel answers and prepares;** job-related actions only, by confirm card. WhatsApp for lookups, intake and alerts. *(5 Dec 2026, second batch)* Customers' WhatsApp conversations can come into the inbox (see decision 27 and `docs/plans/WHATSAPP-INBOX.md`).
12. **Visibility:** a coordinator sees their own RFQs and unassigned ones. There is no "all RFQs" option.
13. **Mail that is not an RFQ is ordinary mail:** shown in the user's inbox exactly as it is, never grouped, never a card, never the subject of an alert, never sent to the model, and nothing about it is stored. *(Rewritten 5 Dec 2026, third batch; replaces the earlier "Other group" wording.)*
14. **"Start reading"** keeps the optional look-back of 1, 3 or 7 days.
15. **The product learns from reviews,** as in `docs/plans/LEARNING.md`.
16. **Partner protection document:** an optional step before the booking confirmation. The Owner uploads the document once for the whole company. A partner sees the shipper's details only in the booking confirmation.

## Decisions of 5 Dec 2026, second batch (the product becomes email-first)

17. **The Admin is always a separate account.** When setting up users, the Admin may mark an Owner as also a coordinator. A Manager is its own account.
18. **Process choices where companies differ are not fixed in the product.** The first time a user meets one, they are asked; the answer is saved for that user; it is not shown in settings; it is changed by asking Aqeel.
19. **The product does not advise the user on pricing.**
    *Note (13 Dec 2026, decision 77): a suggested margin is never a figure of MARSA's own. It is the coordinator's own remembered margin or their own default, shown only as a suggestion that the person confirms.*
20. **The credit-limit warning stays:** a warning when a customer's credit goes over the limit the Owner set. It never blocks.
21. **The company's list of blocked countries stays.** The Owner keeps it; the product ships no list of its own.
22. **Sanctions screening is part of the product.**
23. **The checks between a new RFQ and a sent quotation are merged into two review screens** ("Check the request", "Review the price"). Both Send steps stay separate. *(Reworded by the owner, 12 Dec 2026, to match the build:)* On "Check the request" the button is "Confirm request details": it saves the person's answers and records that the request was confirmed, and it writes no partner drafts. The partners are chosen and their requests drafted on the next step, "Ask the partners".
24. **Aqeel is part of the product and on by default;** decision 2's "off by default" does not apply to it. The Admin can switch it off.
25. **Email-first.** The product lives in the user's mail: either inside their Outlook, or as its own inbox that can replace their mail client, so they never switch between the app and email.
26. **Mail is bunched by context, and RFQs are separated out,** so a user can respond and work from one place. *(Narrowed by decision 30: only RFQ mail is grouped.)*
27. **WhatsApp gets the same treatment** as far as WhatsApp allows.
28. **Name shielding:** customer names are replaced before text goes to the model and put back on return.
29. **High social intelligence and simplicity guide every screen.** Small features are where the product stands out.

*Decision 2 (second batch, 5 Dec 2026): ask-once choices (decision 18) are a code-level list, each with a question, its options and one line on what each does, in English and Arabic; allowed only where every option is safe and inside this file. Never a choice: Send by a person, approvals, role powers, visibility, sanctions and blocked-country checks, the no-customer-to-partner rule, the protection-document policy, the checks of what was read, Owner policy, Admin settings, anything about price.*

## Decisions of 5 Dec 2026, third batch (after the four plans)

30. **Only RFQ mail is grouped** (one bunch per RFQ) and gets the "What Aqeel found" panel. All other mail is shown as an ordinary inbox and handled as is. There are no "Partners" or "Other" groups: the inbox is one list in the mailbox's own order. *(Added by the owner, 12 Dec 2026, to match the build:)* The filter chip above the list is "RFQ mail"; it lists confirmed RFQ mail and Possible RFQ mail together.
31. **MARSA never changes a mail's read state by reading it.** A mail becomes read only when the user opens it or marks it.
32. **Mail is sorted by rules,** mainly from the subject, the sender and the conversation (the body is opened by the rules only when those do not settle it). The model reads only RFQ mail. *(CHANGED by the owner, 13 Dec 2026: a Possible RFQ, a mail with a sign the rules cannot settle, is now READ like request mail, at intake and when a person opens one Spot has not read. It becomes an RFQ only when the reading is sure; when it is not sure it stays a Possible RFQ with the reason; when it reads as not a request it is ordinary mail. A known partner's mail is never read as an RFQ: it is tagged "Partner replied". Ordinary mail is still never read.)*
33. **WhatsApp message text may be kept, encrypted, for 30 days** (the Admin may set 7 to 90), then deleted. Email text stays unstored.
34. *(Suspended by decision 58.)* **Outlook add-in:** Outlook's own Send is blocked on RFQ drafts where Microsoft allows it; everywhere else MARSA detects and records "sent outside MARSA". Soft block for a company's first month, then block. Microsoft 365 work mailboxes only, deployed by the Admin, no AppSource listing in the first version. Build order: MARSA's own inbox, then the read-only panel, then drafts and the guard.
35. **The inbox covers mail only:** read, reply, reply all, forward, new mail, attachments, search, read and unread, flag, archive, folders, signatures, drafts. No calendar, mail rules, contact sync, offline use, categories or shared calendars. A meeting invitation shows as a mail with "Open in Outlook".

*Other third-batch rulings:* a mail with a sign of being an RFQ that was not read as one stays in the ordinary list with a small "Possible RFQ" mark; selecting it shows a short panel with "Make an RFQ from it" and "Not for us" (this replaces "Mail that needs a person" and the "Not read as RFQs" list). "To do" holds only RFQ work waiting on this user. Social-intelligence signals: build only what the panel needs (the RFQ's state with who is waiting on whom, and one next-step button); the rest waits for the owner's word. WhatsApp: two numbers (a customer line and a staff line for Aqeel). Gmail stays internal-only until the owner decides on Google's verification and yearly assessment. Name shielding: the 40-call pilot is approved (cap USD 0.40), images stay as they are, no name-finder model. Sanctions: with lists loaded and no reviewer named, the Owner's policy page shows a plain warning, and a coordinator whose send is blocked by a match is told "No sanctions reviewer is named: ask the Owner."

## Decisions of 5 Dec 2026, fourth batch (after step 3a)

36. **Each coordinator has their own email footer:** their details, the company's details and a logo. They upload it themselves. Every mail they draft carries it. Only the user edits their own footer; the Owner's company templates for email wording are unchanged.
37. **All eight social-intelligence behaviours are built, on RFQ mail only** (who is who; who is waiting on whom and for how long; urgency and mood from the customer's own words, each label pointing to a sentence in the mail; what changed since the user last looked; the customer's habits from their own past actions; drafts from templates in the customer's language, no model-written prose; quiet by default; one obvious next step on every item). Shown to the person, never acted on, never about price. A failed model call shows nothing.
38. **"Passed on by me"** is the list of a user's own RFQs after hand-over. An RFQ moves there at the moment the user chose: after the partner's reply, or after sending the booking confirmation (ask-once choice 1). The user is asked on first use and can change it through Aqeel; a change applies to later RFQs only. *(Replaces the earlier meaning, an RFQ handed to another coordinator, which is removed when step 4 is built.)*

*Fourth-batch rulings on step 3a:* coordinators and also-coordinator Owners land on /inbox and the RFQ board stays in the rail; images are allowed only on /inbox and blocked in the frame until "Show images" *(CHANGED by the owner, 12 Dec 2026: pictures from the internet now load when a mail is opened, as in Outlook; the "Show images" button is gone; the frame still loads only https pictures, no scripts, no referrer, and the model never sees them)*; only the selected message is marked read; `mail.read` and `mail.manage` for coordinators, the common mailbox read-only for everyone with no per-user "seen" table; the IMAP manage tier is an explicit opt-in per mailbox by that mailbox's own user; "Open in Outlook" uses Microsoft Graph's message web link (Gmail and IMAP: a note only unless the provider documents a stable link). The consent flow for the manage permissions moves to step 3c. Ask-once choice 9: add the footer to replies and forwards too, or only to new mail (until the mechanism exists, the footer goes on everything).

## Decisions of 6 Dec 2026, fifth batch (after the 3d run)

39. **"My choices" page.** When Aqeel is switched off for a company, each user has a plain "My choices" page under their own account to change their ask-once answers. It is shown only then.
40. **"Possible RFQ" is only for mail the sorter thinks is an RFQ but is not sure about.** It is never used for mail that is simply not an RFQ. In the common mailbox, "Not for us" removes it for everyone, and any coordinator can undo it for 12 hours. *(Added by the owner, 12 Dec 2026:)* The "Possible RFQ" tag still shows on every such mail, in the full list and under the "RFQ mail" filter.
41. **"Link this mail to an RFQ"** appears only on mail the sorter thinks is a partner reply that is not yet linked to an RFQ. The coordinator picks one of their own RFQs.
42. **The mailbox in MARSA is the user's own mailbox:** he can do any mail action he wants, to anyone. MARSA's guarantees apply to what MARSA prepares. Everything is audited so the record shows what MARSA prepared and what the user wrote himself. (Replaces the earlier answers 10 and 11 on forwards and on "Continue in the RFQ draft".)

## Decisions of 6 Dec 2026, sixth batch (after Parts A, B and C)

43. **A confirmation is asked once per RFQ.** Anything a person confirmed on an RFQ answers every later review on the same RFQ that asks the same thing.
44. **MARSA never asks for what is already known.** (a) Two independent sources on the same RFQ agree: no review. (b) The customer's own answer to a question MARSA drafted counts as the confirmation. (c) After a revision, only what changed and what depends on it is re-asked. (d) Acting on an unassigned RFQ claims it. (e) Repeat order: "Same as RFQ-<n>" copies the confirmed fields of an earlier RFQ for one confirmation.
45. **One press of Send may send all the partner requests of an RFQ, shown together.** A person still presses Send.
46. **Learning has an early "suggested" stage, on from day one.** After 3 agreeing reviews from 2 different RFQs, the field is shown already filled in, marked "recommended, from 3 earlier reviews", with an Edit button. There is no confirm click per field: the screen's own button accepts what is shown.
47. **Each company's data is kept clean and structured to best practice,** so the company can use its own dataset for AI later. Per company only; nothing is pooled across companies. The export goes to the Owner. *(This gives the Owner an export of the company's own dataset; the role definitions' "the Owner sees no RFQ" still holds for the screens and reports.)*
48. **"Ask a colleague":** a coordinator can ask anyone inside the company a question about an RFQ by mail, and the reply links to the RFQ. The colleague needs no account.
49. **Cargo-fit flags:** piece size, piece weight, stackable, dangerous goods and temperature are captured when the customer states them, and flagged. Arithmetic only, no advice.
50. **LCL digest:** a per-user switch, off by default. A user who turns it on gets a weekly draft of their own LCL RFQs quoted and won, to send to operations.
51. **Anything that differs by how a company or a person works is a per-user switch:** off by default, asked the first time it applies to that user, affecting only that user, and changed by asking Aqeel, or on the My choices page when Aqeel is off. Owner policy and Admin settings stay as they are and are never switches.
52. **Arabic, for now, means the Arabic screen option and reading Arabic from document images.** Everything else is English first.

## Decisions of 7 Dec 2026, seventh batch (after batch 1)

53. **Revised quotation:** after a customer changes the request, a new version is issued on the same RFQ. The old one stays on record marked as replaced. The new one goes through the price review and Send again.
54. **The markup never moves because of credit.** The credit-cost uplift is removed.
55. **Payment terms (the credit duration offered) are picked by the coordinator.** Nothing is pre-selected.
56. **A quotation's validity defaults to the validity the freight partner gave.** MARSA supplies no validity of its own.
57. **The cheapest complete option is marked "Lowest price", not "Suggested".**

## Decisions of 8 Dec 2026, eighth batch (after batch 2)

58. **The Outlook add-in is parked.** Decision 34 is suspended. MARSA's own inbox is the product.
59. **The inbox, reading, replying, forwarding and attachments look and behave like Outlook:** the same layout, the same behaviour, the same shortcuts. Not Microsoft's icons, colours or branding. Only the right pane is MARSA's.
60. **All RFQ work happens in the right pane, step by step.** There are no separate review screens. The pane widens for comparing prices and reading drafts, and shrinks back.
61. **Every RFQ row carries a status tag saying whose turn it is and what is next.** It changes only when the work moves, never because a mail was read.
62. **"To do" becomes the "Needs me" filter on the mail list.**
63. **RFQs are found in two places.** Smart folders in the folder pane hold the open work: Needs me, Waiting on partners, Waiting on customer. The RFQs page (/rfqs, linked in the sidebar) lists every RFQ in four tabs: Ongoing, Won, Lost, Passed on by me. *(Reworded by the owner, 12 Dec 2026, to match the build; earlier: "The RFQ board becomes smart folders in the folder pane.")*
64. **A bare "$" is read as USD and a bare "dirham" as AED,** shown as assumed beside the price, editable, with no extra click.
65. **The accounts hand-over document shows the selling price and the partner amounts.** No markup percentage.
66. **Hand-over documents can be sent and downloaded.** Sending is a prepared mail to an inside address with the document attached; the coordinator presses Send.

## Decisions of 8 Dec 2026, ninth batch (after batch 3)

67. **WhatsApp has two uses.** A customer line: customers' messages come into the inbox. A staff line: a coordinator or a manager links their MARSA account and gets updates and does the tasks that are possible, through Aqeel. Direct connection only; coexistence with the phone app comes later.
68. **A quotation can be sent on WhatsApp as a PDF with "Accept" and "Ask a question".** A tapped Accept is treated like a plain "yes".
69. **Customer templates:** "Quotation {number} from {company} is attached." (with the two buttons) and "About your request {reference}: we need a few details to quote. Please reply here." A follow-up template is a per-user switch, off by default, changed through Aqeel.
70. **Text is taken out of PDFs and images locally before anything goes to the model, so names can be shielded.** A text PDF is sent as text when its tables can be rebuilt reliably; otherwise it is sent as images with names blacked out, like a scan. A figure is never covered and an image is never refused. Names in scans are hidden where they can be read locally, not always. *(Reworded 9 Dec 2026, batch 6; the earlier wording said text PDFs are never sent as images.)*

## Decisions of 9 Dec 2026, tenth batch (batch 6)

71. **Companies are set up by questions, not by building workflows.** The flow is fixed; an onboarding interview sets the switches and policy that already exist. There is no workflow builder.
72. **Reefer cargo is handled as its own equipment, and partners carry capability marks (reefer, dangerous goods, oversized)** so a request goes first to partners who can handle it. Whether a partner is capable of cold reefer is decided from user history as well if not given beforehand: users are asked per lane the first time and it is learned, or, if they do not know, updated from partner replies.
73. **There is an operator account, for MARSA's owner only,** to add companies and manage their access. The operator never sees a company's content.
74. **Each company has an access period with a start and an end date,** set by the operator.
75. **A company's people register through a one-time link sent to their email address,** and the sign-in page has "Forgot password" for everyone.
76. **Two-step sign-in is each person's own choice and is off until they switch it on.** Nobody is made to set it up, the Admin and the Owner included; anyone who has switched it on may switch it off again with a code. A company may still choose to require it for everyone in Settings; that choice is off by default. The operator's own account (decision 73) always requires two-step sign-in. *(Owner, 13 Dec 2026. This replaces the earlier rule that two-step sign-in is required of the Admin and the Owner.)*
77. **The margin on a quotation is the coordinator's, remembered per customer and lane, and approved by the manager for each shipment when a manager exists.** The number Spot adds on top of the partner's cost is now called the margin (a percent of the cost; the calculation is unchanged). Each coordinator may set their own default margin on the Account page, and when a quotation is sent Spot remembers the margin quoted for that customer and that lane for that coordinator. When the same customer asks for a quote again, the margin is suggested on the step where the price is set, after the partners reply, in this order: the coordinator's remembered margin for this customer on this lane, their latest remembered margin for this customer on any lane, their own default, else nothing. It is only a suggestion: the person confirms the margin on every quotation, and nothing is applied by itself. A coordinator sees, edits or removes their remembered margins in the Margins card on the customer's page; nobody else sees them. When the company has Managers switched on and the coordinator has an active manager, the margin of every quotation needs that manager's approval before it can be sent (the earlier approval rules of credit and of skipping the partner protection document are unchanged); with no manager there is no approval. There is no minimum-margin warning, no margin-rules page, and the Owner no longer sets a default margin, a minimum margin or when approval is needed. *(Owner, 13 Dec 2026. This replaces the Owner's margin rules, default and minimum margin, and the Owner's choice of when approval is needed.)*

## Decisions of 14 Dec 2026

78. **The right pane shows only what belongs to the step in hand, and must not flood the person.** On "Ask the partners", before any request has been sent, it shows only choosing the partners and the requests; replies, "Paste a reply", prices received and "Enter a quote by hand" appear once a request has gone out or a price is already there. Shipper and consignee are not shown as missing before the RFQ is won. "Paste a reply", "Enter a quote by hand" and "Ask a colleague" open and close; "Ask a colleague" is closed unless a question is still open. "What Aqeel found" is open on "Check the request", closed on the later steps, and always carries an arrow.
79. **"Trust this sender" is offered at the top of a mail opened in Junk, and moves that mail to the Inbox.** The sender goes on the person's own list, their mail is read even from Junk, and the mail moves when MARSA may manage the mailbox. *(Changes the 13 Dec version, where nothing was written to the mailbox.)* *(Added by the owner, 14 Dec 2026:)* their earlier mail still in Junk moves too (at most 50), and what arrived in the last 7 days is read.

80. **Ask the person as little as possible, and ask it in plain sight.** A port name the trade uses is read without asking. What still needs a person's word (a place, a ready date the mail only hints at, an Incoterm behind "door to door") is shown above the request with "Confirm" and "Edit"; nothing is set until Confirm.
81. **The customer's name:** a business address gives the company (its domain, spelled as the signature spells it when they agree) and the person (the part before the @). A webmail address gives the signature's company, else the part before the @.

82. **The quotation PDF carries the shipment table and the coordinator's own words.** Mode, from, to, port of loading, weight, volume, chargeable volume, Incoterm, cargo and whether it stacks (each only when known), then the price, then the coordinator's own lines: beside the price, surcharges and conditions, what is not included, a note and a closing line. These are set on the "Templates" page, which is the former "My footer" page. No figure is filled in for them.
83. **A draft to a customer says only what they can correct.** Never a place read by our own rule, a value only suggested to the coordinator, our doubt about a reading, an empty line or the same line twice.

## Decisions of 15 Dec 2026

84. **What partners charge where two lanes join is part of the price.** Lane 1's destination charges and lane 2's origin charges (terminal handling, release, transit formalities, pick-up) are added to the freight whenever the freight is ours. Partners are asked to list them. If a partner says its own charges there are not included and prices none, the option is incomplete and the quotation says so. *(Owner, 15 Dec 2026. Before: they were never added.)*

## Role definitions (from the owner, 5 Dec 2026)

*Wording corrected 8 Dec 2026 on the owner's order (batch 3, round 3.0): "quote validity" is removed from the Owner's policy list (the company validity setting was retired by decision 56); the "Passed on by me" accepted-details line points at decision 38 as built.*

- **Sales coordinator:** all RFQ work as built. Partners and rate sheets as now. Sees own and unassigned RFQs only. A personal mailbox's cards and 'Not read as RFQs' rows belong to that mailbox's user only; no other role sees or acts on them.
- **Manager:** exists only when the Admin switches 'Managers' on (off by default). The Admin may assign one manager to each coordinator; a coordinator may have none. A manager can view the RFQs of their coordinators, including cost and markup, and approve or decline (with a reason) three things only: the markup on a quotation, the credit terms on a quotation, and a coordinator's choice to skip the partner protection document. Nothing else: no edit, send, claim, pass on, price change, customers, partners, settings or mail. *(Amended 13 Dec 2026, decision 77: the markup is now called the margin, and a manager approves the margin of each quotation when a manager exists.)*
- **Owner:** performance reports per user (RFQs handled, time to quote, win rate, lost reasons, markup, partner response) and company policy: default and minimum markup, when approval is needed, payment-terms policy and customers' standing terms, markup rules, destination tariff, who is a sanctions reviewer, template locks, learning settings, and the company's partner protection document (uploaded once, replaced when needed). The Owner does not work on RFQs and does no technical setup. *(Amended 13 Dec 2026, decision 77: the Owner no longer sets the default or minimum markup (margin), the markup (margin) rules or when approval is needed.)*
- **Admin (IT):** users and invitations, deactivation, mailboxes and the common mailbox, company domains, mail and WhatsApp integration, security settings, sanctions list files, caps, the Managers switch and the manager-to-coordinator assignments, the partner-protection switch and its two cases (new customers; existing customers booked with a new partner), backups and export. The Admin sees no RFQs, prices, markups or reports.

**Second-batch additions to the role definitions (5 Dec 2026):** an Owner marked as also a coordinator works RFQs under the coordinator rules (own and unassigned) and still sees only aggregate reports as Owner; nobody approves their own work. The Owner's "reassign" goes: coordinators pass on their own RFQs; when the Admin deactivates a person their open RFQs go to unassigned and nothing else releases an RFQ. Sanctions matches are cleared only by users the Owner has named as sanctions reviewers. The Owner also holds assignment rules, working hours and holidays, and the blocked-country list; place aliases stay with coordinators; Aqeel usage counts for the caps are the Admin's (counts only). The audit log: the Admin sees security and setup events, the Owner sees business events, neither sees the other's. A second sign-in factor is required for Admin and Owner accounts.

## Accepted details (5 Dec 2026, after step 1)

- **"Passed on by me"**: *superseded by decision 38* (built in round 2.3: the user's own RFQs after hand-over; the earlier meaning, an RFQ handed to another coordinator, is removed).
- **The Owner reading the team list** to name assignees for assignment rules: accepted (names only).
- **The manager's board mark and the approvals route** (`/rfqs/:id/approvals/ask`): accepted, part of approvals.
- **Templates:** the Owner holds the company templates and their locks (`templates.manage`); coordinators keep their own templates.
- **Reports:** time to quote and partner response are shown in both working hours and calendar hours. Each act is credited to the person who did it: time to quote and markup to whoever sent the quotation; won, lost and expired to whoever held the RFQ when it closed; "RFQs handled" counts a person once for each RFQ they held. The Owner's reports show counts of sanctions matches opened, cleared and confirmed.
- **Approvals:** a manager approves or declines only (no cancel). A coordinator may withdraw their own pending request; the quotation returns to a draft and the timeline records it. After a decline the coordinator may ask again with a note, with or without changing the terms; the manager's earlier reason stays visible.
- **Sanctions alerts** go to the named reviewers only; the Owner gets none.
- **Managers** do not see unassigned RFQs.
- **Mood label sentence** (at most 300 characters) is kept until its RFQ is removed; the "calm" marker row; "Not for us" is per person (accepted 5 Dec 2026, after step 3b).
- **Mood cap:** 200 reads per company per hour, counted in the existing model usage log; at the cap no label is shown and the mail is not queued for later.
- **"To do":** counts only for Possible RFQs (no list, no flag).
- **Quiet mark for bulk mail:** a freight newsletter or other bulk mail with a subject sign becomes a quiet "probably not RFQ" mark that stores nothing, calls no model and is not counted in "To do". Sender-side bulk headers (List-Unsubscribe, List-Id, Precedence bulk or list, Auto-Submitted) are used by the sorter; they are headers, not body, so they sit inside decision 32.
- **New mail in the open inbox:** scrolled to the top, new mail is inserted at the top, unread, with the selected mail staying selected and open; scrolled down, the user's place is kept and a pill is shown. Neither marks anything read.
- **Alerts:** `quote_expiring` and `rfq_expired` stay removed provided expiry shows as a state on the RFQ's inbox row and on the board; `approval_withdrawn` is restored (the coordinator believes the quotation is ready and the customer is waiting on them: decision 37 item 7).
- **Known limits:** an IMAP sent mail's list row carries no RFQ mark; where "Make an RFQ from it" cannot work the action is hidden with a one-line reason (never offered to return an error); the PDF "View" is to be checked in Safari and Firefox (END-CHECKLIST).
- **Proposals, not built until the owner says:** P1 in the common RFQ mailbox only, mail the rules cannot settle becomes a Possible RFQ instead of ordinary mail; P2 in the common RFQ mailbox only, "Not for us" applies to everyone, shows who dismissed it and anyone can undo it; P3 intake reads every folder except Sent, Drafts, Deleted and Junk (depends on the cost figures in the F3 report).

