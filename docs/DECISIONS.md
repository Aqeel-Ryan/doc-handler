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
11. **Aqeel answers and prepares;** job-related actions only, by confirm card. WhatsApp for lookups, intake and alerts.
12. **Visibility:** a coordinator sees their own RFQs and unassigned ones. There is no "all RFQs" option.
13. **"Not read as RFQs"** lists only mail that has a real chance of being an RFQ. Ordinary mail is never listed, shown or put in front of anyone.
14. **"Start reading"** keeps the optional look-back of 1, 3 or 7 days.
15. **The product learns from reviews,** as in `docs/plans/LEARNING.md`.
16. **Partner protection document:** an optional step before the booking confirmation. The Owner uploads the document once for the whole company. A partner sees the shipper's details only in the booking confirmation.

## Role definitions (from the owner, 5 Dec 2026)

- **Sales coordinator:** all RFQ work as built. Partners and rate sheets as now. Sees own and unassigned RFQs only. A personal mailbox's cards and 'Not read as RFQs' rows belong to that mailbox's user only; no other role sees or acts on them.
- **Manager:** exists only when the Admin switches 'Managers' on (off by default). The Admin may assign one manager to each coordinator; a coordinator may have none. A manager can view the RFQs of their coordinators, including cost and markup, and approve or decline (with a reason) three things only: the markup on a quotation, the credit terms on a quotation, and a coordinator's choice to skip the partner protection document. Nothing else: no edit, send, claim, pass on, price change, customers, partners, settings or mail.
- **Owner:** performance reports per user (RFQs handled, time to quote, win rate, lost reasons, markup, partner response) and company policy: default and minimum markup, when approval is needed, payment-terms policy and customers' standing terms, quote validity, markup rules, destination tariff, who is a sanctions reviewer, template locks, learning settings, and the company's partner protection document (uploaded once, replaced when needed). The Owner does not work on RFQs and does no technical setup.
- **Admin (IT):** users and invitations, deactivation, mailboxes and the common mailbox, company domains, mail and WhatsApp integration, security settings, sanctions list files, caps, the Managers switch and the manager-to-coordinator assignments, the partner-protection switch and its two cases (new customers; existing customers booked with a new partner), backups and export. The Admin sees no RFQs, prices, markups or reports.
