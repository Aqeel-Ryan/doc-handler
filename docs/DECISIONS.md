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
7. **Modes: FCL, LCL, air, road.** Transshipment is not a second lane. A second lane is added by a person after a review.
8. **The UI is simple and step by step.**
9. **Arabic is built in;** native review comes later.
10. **Manual steps wait until the end** (`docs/END-CHECKLIST.md`).
11. **Aqeel answers and prepares;** job-related actions only, by confirm card. WhatsApp for lookups, intake and alerts. *(5 Dec 2026, second batch)* Customers' WhatsApp conversations can come into the inbox (see decision 27 and `docs/plans/WHATSAPP-INBOX.md`).
12. **Visibility:** a coordinator sees their own RFQs and unassigned ones. There is no "all RFQs" option.
13. **Ordinary mail** (no sign of being an RFQ) appears only in its own user's inbox, in an "Other" group. It is never a card, never the subject of an alert or reminder, and nobody is asked to review it. *(Replaces the earlier wording about "Not read as RFQs", 5 Dec 2026, second batch.)*
14. **"Start reading"** keeps the optional look-back of 1, 3 or 7 days.
15. **The product learns from reviews,** as in `docs/plans/LEARNING.md`.
16. **Partner protection document:** an optional step before the booking confirmation. The Owner uploads the document once for the whole company. A partner sees the shipper's details only in the booking confirmation.

## Decisions of 5 Dec 2026, second batch (the product becomes email-first)

17. **The Admin is always a separate account.** When setting up users, the Admin may mark an Owner as also a coordinator. A Manager is its own account.
18. **Process choices where companies differ are not fixed in the product.** The first time a user meets one, they are asked; the answer is saved for that user; it is not shown in settings; it is changed by asking Aqeel.
19. **The product does not advise the user on pricing.**
20. **The credit-limit warning stays:** a warning when a customer's credit goes over the limit the Owner set. It never blocks.
21. **The company's list of blocked countries stays.** The Owner keeps it; the product ships no list of its own.
22. **Sanctions screening is part of the product.**
23. **The checks between a new RFQ and a sent quotation are merged into two review screens** ("Check the request", "Review the price"). Both Send steps stay separate.
24. **Aqeel is part of the product and on by default;** decision 2's "off by default" does not apply to it. The Admin can switch it off.
25. **Email-first.** The product lives in the user's mail: either inside their Outlook, or as its own inbox that can replace their mail client, so they never switch between the app and email.
26. **Mail is bunched by context, and RFQs are separated out,** so a user can respond and work from one place.
27. **WhatsApp gets the same treatment** as far as WhatsApp allows.
28. **Name shielding:** customer names are replaced before text goes to the model and put back on return.
29. **High social intelligence and simplicity guide every screen.** Small features are where the product stands out.

*Decision 2 (second batch, 5 Dec 2026): ask-once choices (decision 18) are a code-level list, each with a question, its options and one line on what each does, in English and Arabic; allowed only where every option is safe and inside this file. Never a choice: Send by a person, approvals, role powers, visibility, sanctions and blocked-country checks, the no-customer-to-partner rule, the protection-document policy, the checks of what was read, Owner policy, Admin settings, anything about price.*

## Role definitions (from the owner, 5 Dec 2026)

- **Sales coordinator:** all RFQ work as built. Partners and rate sheets as now. Sees own and unassigned RFQs only. A personal mailbox's cards and 'Not read as RFQs' rows belong to that mailbox's user only; no other role sees or acts on them.
- **Manager:** exists only when the Admin switches 'Managers' on (off by default). The Admin may assign one manager to each coordinator; a coordinator may have none. A manager can view the RFQs of their coordinators, including cost and markup, and approve or decline (with a reason) three things only: the markup on a quotation, the credit terms on a quotation, and a coordinator's choice to skip the partner protection document. Nothing else: no edit, send, claim, pass on, price change, customers, partners, settings or mail.
- **Owner:** performance reports per user (RFQs handled, time to quote, win rate, lost reasons, markup, partner response) and company policy: default and minimum markup, when approval is needed, payment-terms policy and customers' standing terms, quote validity, markup rules, destination tariff, who is a sanctions reviewer, template locks, learning settings, and the company's partner protection document (uploaded once, replaced when needed). The Owner does not work on RFQs and does no technical setup.
- **Admin (IT):** users and invitations, deactivation, mailboxes and the common mailbox, company domains, mail and WhatsApp integration, security settings, sanctions list files, caps, the Managers switch and the manager-to-coordinator assignments, the partner-protection switch and its two cases (new customers; existing customers booked with a new partner), backups and export. The Admin sees no RFQs, prices, markups or reports.

**Second-batch additions to the role definitions (5 Dec 2026):** an Owner marked as also a coordinator works RFQs under the coordinator rules (own and unassigned) and still sees only aggregate reports as Owner; nobody approves their own work. The Owner's "reassign" goes: coordinators pass on their own RFQs; when the Admin deactivates a person their open RFQs go to unassigned and nothing else releases an RFQ. Sanctions matches are cleared only by users the Owner has named as sanctions reviewers. The Owner also holds assignment rules, working hours and holidays, and the blocked-country list; place aliases stay with coordinators; Aqeel usage counts for the caps are the Admin's (counts only). The audit log: the Admin sees security and setup events, the Owner sees business events, neither sees the other's. A second sign-in factor is required for Admin and Owner accounts.

## Accepted details (5 Dec 2026, after step 1)

- **"Passed on by me"** (a read-only board scope): kept for now, **to confirm** by the owner; not to be extended.
- **The Owner reading the team list** to name assignees for assignment rules: accepted (names only).
- **The manager's board mark and the approvals route** (`/rfqs/:id/approvals/ask`): accepted, part of approvals.
- **Templates:** the Owner holds the company templates and their locks (`templates.manage`); coordinators keep their own templates.
- **Reports:** time to quote and partner response are shown in both working hours and calendar hours. Each act is credited to the person who did it: time to quote and markup to whoever sent the quotation; won, lost and expired to whoever held the RFQ when it closed; "RFQs handled" counts a person once for each RFQ they held. The Owner's reports show counts of sanctions matches opened, cleared and confirmed.
- **Approvals:** a manager approves or declines only (no cancel). A coordinator may withdraw their own pending request; the quotation returns to a draft and the timeline records it. After a decline the coordinator may ask again with a note, with or without changing the terms; the manager's earlier reason stays visible.
- **Sanctions alerts** go to the named reviewers only; the Owner gets none.
- **Managers** do not see unassigned RFQs.

