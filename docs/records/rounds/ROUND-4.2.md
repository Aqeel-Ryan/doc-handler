# Round 4.2: WhatsApp plans reconciled (documents only)

8 Dec 2026, batch 4. Done in parallel with round 4.0 and reviewed with it (W3, two passes, `ROUND-4.0.md`); committed right after round 4.0 (`98db450`), before round 4.1's code, because the rounds that build WhatsApp (4.3, 4.4) follow from it. No code, no migration, no model call.

## What was done (`docs/records/WHATSAPP-RECONCILE.md`)
- `docs/plans/WHATSAPP-INBOX.md` and the WhatsApp part of `docs/plans/AQEEL.md` reconciled with DECISIONS.md 1 to 70: **24 conflicts** (C1 to C24), each corrected in the plans (marks "[reconciled 8 Dec, batch 4]"). The main ones: coexistence and Tech Provider work parked (decision 67, the order); two numbers, a customer line and a staff line; Managers may link the staff line, the Admin and a plain Owner may not (role definitions); Aqeel acts on WhatsApp by a confirm button, never `propose_send` (sending a prepared mail stays in MARSA: an alert and a link); Manager approvals by button only when the Owner allows money figures on WhatsApp; storage settled by decision 33; one list (no "unmatched list" or "Other"), a Possible RFQ only when the rules are unsure (decision 40; the three documents aligned after the W3 review); no read receipts or typing; the quotation through the one Send route; decision 69's follow-up switch as ask-once choice 11, off by default (the planner prompt changes: re-recorded in round 4.5); English-only templates (decision 52); staff alerts as ALERTS-QUIET; photos read only through the local reading of decision 70.
- The Aqeel task table: 26 tools, each with whether it is possible on WhatsApp and why (`propose_send` never; the money tools only when prices are allowed).
- The build order for rounds 4.3, 4.4 and 4.5.
- **For the owner (not settled), with interim choices:** N1 media bytes (none kept; "received, open it on the phone"); N2 the customer-number record (kept only while it holds an opt-in, a STOP or a confirmed contact link); N3 the model reading RFQ chats in production (END-CHECKLIST 5.5, the lawyer: built and tested on fixtures only, the customer line ships switched off). From the W3 review: a sanctions alert on the staff line goes through Meta (left off until ruled); the staff line with Aqeel switched off; the customer line's visibility and who may reply to an ordinary chat.

## Defaults
28 REVIEW-LATER rows dated 2026-12-08 marked "4.2" (committed with round 4.0).

Checked against DECISIONS.md: touched 5, 11, 12, 13, 21, 24, 27, 30, 31, 32, 33, 36, 40, 45, 51, 52, 60, 61, 67, 68, 69, 70; conflicts: the 24 listed, all corrected in the plans; no test: 67, 68, 69 (plans only; built in 4.3 to 4.5); not covered by a decision: N1, N2, N3 and the review's owner items (listed, not built).
