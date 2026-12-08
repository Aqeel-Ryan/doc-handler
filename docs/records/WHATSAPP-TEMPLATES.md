# WhatsApp message templates: the final English wording

**Nothing here is submitted to Meta. Submission is a manual step for the owner (END-CHECKLIST).**

Round 4.5, batch 4, 8 Dec 2026. Written as documents only (no code changed by this record; the code changes of section 5 were built in rounds 4.3 to 4.5: see section 5), no git was run, no live call was made, and `.env` was not read. Paths are under `/Users/saisrinath/Documents/MarsaSpot`. Line numbers are approximate.

**The owner's order (verbatim):** "docs/records/WHATSAPP-TEMPLATES.md: the final English wording of every template (the three customer templates and the staff alerts, reconciled with ALERTS-QUIET.md), with its category. Nothing is submitted to Meta."

**What I read:** `docs/DECISIONS.md` (1 to 70, the role definitions and the accepted details; decisions 5, 31, 36, 51, 52, 56, 67, 68 and 69 apply directly); `docs/records/ALERTS-QUIET.md`; `docs/records/WHATSAPP-RECONCILE.md` (C10 to C16, section 3 rounds 4.3 to 4.5, the task table); `docs/plans/WHATSAPP-INBOX.md` (sections 4.1, 6, 9, 13, 14.1, 15); `docs/plans/AQEEL.md` (J and K, with K1); `docs/plans/SPOT-PLAN.md` answer (17); `docs/END-CHECKLIST.md` (7.6, 10.4 to 10.12); the 4.2 and 4.3 rows of `docs/records/REVIEW-LATER.md`. Code: `packages/intake/src/whatsapp/{rules,outgoing,transport,payload,store,chats}.ts`, `packages/quoting/src/send/{prepare,hash,view}.ts`, `packages/outcome/src/service/aftersales.ts`, `apps/api/src/modules/quotation/quotation.controller.ts`, `apps/api/src/modules/inbox/chats.controller.ts`, `packages/aqeel/src/catalogue.ts`, `packages/db/migrations/0070_whatsapp_customer_line.sql`.

**Checked against DECISIONS.md:** the two customer sentences of decision 69 and the two buttons of decision 68 are word for word in the code (`packages/intake/src/whatsapp/rules.ts:78-83`) and in this record. Decision 52: every template is English (`en`) only. Decision 5: every customer template is an RFQ draft a person sends through the one Send route. Decision 36: no footer (mail only). Decisions 51 and 69: the follow-up sits behind ask-once choice 11 (`whatsapp_follow_up`, off by default). No conflict with a decision was found. Where the code and this record differ, the differences are listed in section 5 (none of them goes against a decision).

---

## 1. Rules that every template here follows

1. **Language:** `en` only (decision 52). The Arabic texts in AQEEL K1 and WHATSAPP-INBOX 13 are kept for later and are not submitted (REVIEW-LATER 4.2).
2. **Category:** UTILITY for every template. No MARKETING template is built, ever (WHATSAPP-INBOX 13). No AUTHENTICATION template is needed: the staff link code is typed by the person into WhatsApp, so MARSA never sends a code (section 4).
   - **Meta's rule** [verified in WHATSAPP-INBOX 4.1, "template categorization"]: a utility template is about a specific transaction the recipient asked for or agreed to, is not promotional, and names that transaction. Since 9 April 2025 a template submitted as utility that Meta judges to be marketing is approved as MARKETING (3.7 times the UAE price: USD 0.0576 against 0.0157). A re-classified template is **not** sent by MARSA: it switches template sending off until the Admin looks (WHATSAPP-RECONCILE 3, 4.5 item 1; code change K1 in section 5).
3. **Variables:** numbered `{{1}}`, `{{2}}`. No body starts or ends with a variable (Meta rejects those). A customer template carries only the quotation number, the company's own name, the RFQ reference or a date. A staff template carries only an RFQ reference, a number of hours, a date or a count (AQEEL J4; WHATSAPP-RECONCILE 4.4 step 5): **no customer, partner, colleague, amount, address or text of an alert ever goes into a template.**
4. **Footer:** none, on every template (REVIEW-LATER 4.2: "No email footer on WhatsApp messages"; decision 36 is about mail).
5. **Header:** none, except the quotation's document header (the PDF).
6. **The 24-hour window** [verified, WHATSAPP-INBOX 4.1]: inside it the same words go as an ordinary (session) message; outside it only the approved template, unchanged. Customer templates outside the window also need a recorded opt-in and are never sent after STOP (`mayUseTemplate`, `rules.ts:56-63`).
7. **Who presses Send:**
   - **Customer templates: always a person**, through the one Send route `POST /rfqs/:id/messages/:mid/send` with `rfq.send` (decision 5; WHATSAPP-RECONCILE C10). No worker, timer, model, Aqeel or webhook path can send one (`apps/api/test/no-auto-send.unit.test.ts`).
   - **Staff alerts: the system only**, by the alert dispatcher of round 4.4, and only to a linked person who switched that kind on (ALERTS-QUIET; AQEEL J4). Staff alerts never go to a customer, and the dispatcher never sends a customer template.
8. **Sample values are synthetic.** "Gulf Example Freight LLC" and the references below are invented.

---

## 2. Customer templates (customer line; decisions 68 and 69)

### 2.1 `spot_quotation_attached`

| Field | Value |
|---|---|
| Name | `spot_quotation_attached` (code: `TEMPLATE_QUOTATION`, `rules.ts:74`) |
| Language | `en` |
| Category | **UTILITY.** It delivers the quotation the customer asked for, on their own RFQ, named by its number. Reclassification risk: **low** (no offer or promotion words). |
| Header | **DOCUMENT**: the quotation PDF, the same file and hash as for email. Supplied at send time (`transport.ts:29`). The submission needs a sample PDF (a synthetic quotation). |
| Body | `Quotation {{1}} from {{2}} is attached.` |
| Variables | `{{1}}` the quotation number = the RFQ reference, with `-v2`, `-v3` after the first version (REVIEW-LATER 4.3, `quotationNumber`, `outgoing.ts:62`). Sample: `RFQ-2026-0042`. `{{2}}` the forwarding company's name (`company.name`). Sample: `Gulf Example Freight LLC`. |
| Buttons | Two QUICK_REPLY buttons, in this order: `Accept`, `Ask a question` (decision 68; `QUOTE_BUTTONS`, `rules.ts:83`; 20 characters at most). The payload of each is set at send time: `quote:<quotation id>:<version>:<hash prefix>:accept` or `...:ask` (`quoteButtonId`, `rules.ts:89`). |
| Footer | none |
| When sent | **Outside** the 24-hour window, only with a recorded opt-in and never after STOP. **Inside** the window the same shape goes as an interactive reply-buttons message (PDF header, the body, the two buttons); its body defaults to the decision-69 sentence and the person may edit it (REVIEW-LATER 4.2). |
| Who presses Send | The coordinator who holds the RFQ, through the one Send route (the sanctions guard, approvals, the claim and the confirmed-number check run there; `prepare.ts:165-181`). |
| A tap | `Accept` on the current version is a plain "yes" and follows ask-once choice 3 exactly as a mail "yes" does (decision 68; `record.ts`). `Ask a question`, or a tap on an older or replaced version, shows "needs you" and is never an acceptance (WHATSAPP-RECONCILE 3, 4.3 step 7). |
| Comes from | Decisions 68 and 69 (wording word for word); WHATSAPP-INBOX 13 and 14.1; WHATSAPP-RECONCILE 4.3 step 8. |
| Meta risk | The body is short with two variables. Meta can reject a template whose variables are a large share of its words [unverified for this text]. If Meta rejects it, the wording is decision 69's: **the owner decides** (W4), it is not reworded silently. |

### 2.2 `spot_need_details`

| Field | Value |
|---|---|
| Name | `spot_need_details` (code: `TEMPLATE_NEED_DETAILS`, `rules.ts:75`) |
| Language | `en` |
| Category | **UTILITY.** It asks for what is needed to finish the customer's own request, named by its reference. Reclassification risk: **low**. |
| Header | none |
| Body | `About your request {{1}}: we need a few details to quote. Please reply here.` |
| Variables | `{{1}}` the RFQ reference. Sample: `RFQ-2026-0042`. |
| Buttons | none (the customer replies by typing, which opens the window) |
| Footer | none |
| When sent | **Outside** the window only: offered on an RFQ chat whose window is closed, as an RFQ draft (kind `customer_questions`, `chats.controller.ts:78, 219-225`). Inside the window the person writes the questions in the chat (REVIEW-LATER 4.2 and 4.3). |
| Who presses Send | The coordinator, through the one Send route. |
| Comes from | Decision 69 (wording word for word); WHATSAPP-RECONCILE 4.3 step 8. |

### 2.3 `spot_quotation_follow_up`

| Field | Value |
|---|---|
| Name | `spot_quotation_follow_up` (code: `TEMPLATE_FOLLOW_UP`, `rules.ts:76`) |
| Language | `en` |
| Category | **UTILITY.** A reminder about a quotation already sent on the customer's own request, with its validity date; no offer, no discount, no "buy now". Reclassification risk: **medium**. A reminder that nudges a purchase is what Meta most often re-classifies as marketing. If Meta re-classifies it, MARSA stops sending it (section 1, item 2) and the owner decides whether to reword. |
| Header | none |
| Body | `Your quotation {{1}} is valid until {{2}}. Reply here if you have questions.` |
| Variables | `{{1}}` the quotation number (as 2.1). Sample: `RFQ-2026-0042`. `{{2}}` the quotation's validity date (`customer_quote.valid_until`, NOT NULL, which defaults to the partner's validity, decision 56). Sample: `2026-12-31` (the code writes `YYYY-MM-DD`; see section 5, K3). |
| Buttons | none |
| Footer | none |
| When sent | Only for a coordinator who switched on ask-once choice 11 `whatsapp_follow_up` (off by default, decisions 51 and 69; changed through Aqeel or on My choices). The worker prepares it as a **draft** after the company's customer-reminder wait time and raises `draft_ready` (`aftersales.ts:63-80`). At most one per customer per RFQ per day. Inside the window the same words go as a session message; outside it this template, with opt-in and never after STOP. |
| Who presses Send | The coordinator, through the one Send route. The worker only prepares the draft. |
| Comes from | Decision 69 (the switch). Decision 69 gives no wording: this is the plan's wording (WHATSAPP-INBOX 13), taken as the default (REVIEW-LATER 4.2: "Reword in WHATSAPP-TEMPLATES.md before submission"). **This record keeps it unchanged.** It already matches the code (`followUpSentence`, `rules.ts:81`). |

---

## 3. Staff templates (staff line; ALERTS-QUIET, WHATSAPP-RECONCILE 4.4)

### 3.1 Common to every staff template

- **Category: UTILITY.** Each one is an update the person opted into, kind by kind (off by default), about a specific RFQ or task of their own work. Nothing in them is promotional. Reclassification risk: **low to medium**. The recipients are the company's own staff rather than customers, and Meta's examples speak of customers [unverified how Meta treats staff alerts]. A re-classified staff template is not sent; the alert stays in the app.
- **Who receives:** only a person who can link a number: a coordinator, an Owner marked also a coordinator, or a Manager (only while the Managers switch is on). A plain Owner and the Admin have no staff line (decision 67; WHATSAPP-RECONCILE C2, C24).
- **Who sends:** the system only (the 4.4 dispatcher). Nothing on the staff line ever sends anything to a customer or a partner. `draft_ready` and `lcl_digest_ready` say the draft waits **in MARSA**. Sending stays in MARSA (task table row 20, `propose_send`: no).
- **When:** an alert row is raised in the app exactly as today (ALERTS-QUIET is unchanged). Its WhatsApp copy is sent only:
  - if the person linked a number and switched that kind on;
  - inside the company's working hours (Owner's calendar, END-CHECKLIST 8.3);
  - within **6 an hour and 30 a day** for that person (SPOT-PLAN answer (17), END-CHECKLIST 10.6);
  - if the alert is still open at the moment of sending (see Q6 in section 3.4).
- **Inside or outside the window:** inside the person's 24-hour window the **same fixed words** go as a session message; outside it, the template. The text of the `alert` row is never sent (it was in the old `deliver.ts:53`; AQEEL J4).
- **Header:** none. **Footer:** none.
- **Button:** none, except on the two approval templates (3.3). A link into MARSA is added inside the window only, as plain text. It holds an RFQ id and needs sign-in (AQEEL J9). Templates have no URL button in version 1 (a default: section 6, item 3).
- **Who presses Send:** nobody: these are the system's alerts to staff, which ALERTS-QUIET allows. They are not customer messages, so decision 5 does not apply to them.

### 3.2 The templates, one per ALERTS-QUIET kind that reaches a person who can link

All are `en` and UTILITY, with no header, no footer and no button unless the row says so. The sample reference is `RFQ-2026-0042`.

| Template name | ALERTS-QUIET kind | Receiver | Body | Variables and samples |
|---|---|---|---|---|
| `spot_rfq_new` | `rfq_new` | the coordinator the RFQ was given to | `RFQ {{1}} is now yours in MARSA Spot. Open MARSA Spot to start on it.` | `{{1}}` reference |
| `spot_rfq_unclaimed` | `rfq_unclaimed` | every coordinator (and an Owner who is also a coordinator) | `RFQ {{1}} has waited {{2}} working hours and nobody has claimed it. Open MARSA Spot to claim it.` | `{{1}}` reference; `{{2}}` hours, `4` |
| `spot_mail_on_rfq` | `mail_on_rfq` | the RFQ's assignee | `A new mail arrived on RFQ {{1}}. Open MARSA Spot to read it.` | `{{1}}` reference |
| `spot_partner_replied` | `partner_replied` | the RFQ's assignee | `A partner has replied on RFQ {{1}}. Open MARSA Spot to read it.` | `{{1}}` reference |
| `spot_customer_answered` | `customer_answered` | the RFQ's assignee | `The customer has answered on RFQ {{1}}. Open MARSA Spot to read it.` | `{{1}}` reference |
| `spot_review_open` | `review_open` | the RFQ's assignee | `A reading on RFQ {{1}} needs your check. Open MARSA Spot to review it.` | `{{1}}` reference |
| `spot_draft_ready` | `draft_ready` | the RFQ's assignee | `A draft on RFQ {{1}} is ready for you. Open MARSA Spot to read it and send it from there.` | `{{1}}` reference |
| `spot_chase_exhausted` | `chase_exhausted` | the RFQ's assignee | `A partner has not replied on RFQ {{1}} after the last reminder. Open MARSA Spot to see who to call.` | `{{1}}` reference |
| `spot_mail_unhandled` | `mail_unhandled` | the mailbox's person (the common mailbox: every coordinator) | `A mail received on {{1}} could not be read. Open MARSA Spot to look at it.` | `{{1}}` date and time the mail arrived, `8 Dec 2026 10:42`. There is no RFQ, so no reference. |
| `spot_approval_needed` | `approval_needed` | the manager the request is addressed to | `RFQ {{1}} needs your approval before it can be sent. Open MARSA Spot to decide.` | `{{1}}` reference. **Button:** one QUICK_REPLY `Show the request` (3.3) |
| `spot_approval_reminder` | `approval_reminder` | the same manager | `The approval request on RFQ {{1}} has waited {{2}} working hours. Open MARSA Spot to decide.` | `{{1}}` reference; `{{2}}` hours, `8`. **Button:** one QUICK_REPLY `Show the request` (3.3) |
| `spot_approval_decided` | `approval_decided` | the coordinator who asked | `Your manager has decided on the approval request for RFQ {{1}}. Open MARSA Spot to see the decision.` | `{{1}}` reference |
| `spot_approval_withdrawn` | `approval_withdrawn` | the coordinator who holds the RFQ (after a pass-on, the new holder); never the manager | `The approval request on RFQ {{1}} no longer stands. Open MARSA Spot to see why.` | `{{1}}` reference |
| `spot_sanctions_review` | `sanctions` | **never sent and not submitted** (the owner, 8 Dec 2026: the sanctions alert stays off the staff line; the code refuses it, `NEVER_ON_STAFF_LINE`); the wording is kept here only for the record | `RFQ {{1}} is on hold for a sanctions screening review. Open MARSA Spot to decide.` | `{{1}}` reference only. The decision stays in the app (the Never list). |
| `spot_colleague_answered` | `colleague_answered` | the coordinator who holds the RFQ (else the one who asked) | `A colleague has answered your question on RFQ {{1}}. Open MARSA Spot to enter the answer.` | `{{1}}` reference |
| `spot_lcl_digest_ready` | `lcl_digest_ready` | the person whose own LCL RFQs the list covers | `Your weekly LCL list for the week of {{1}} is ready. Open MARSA Spot to read it and send it from there.` | `{{1}}` the week's first day, `7 Dec 2026`. There is no RFQ, so no reference. |
| `spot_more_updates` | (not an alert kind: the over-the-limit message) | the same person | `You have {{1}} more updates in MARSA Spot.` | `{{1}}` the count waiting, `5` |

**No staff template, on purpose:**
- `account_locked`: it goes to the Admin, who has no staff line.
- `quote_expiring` and `rfq_expired`: removed in ALERTS-QUIET. AQEEL K1's `spot_quote_expiring` is dropped.
- AQEEL K1's `spot_rfq_allotted` becomes `spot_rfq_new`.

Sources: ALERTS-QUIET (kinds and receivers); WHATSAPP-RECONCILE 3, 4.4 step 5 (the table) and 4.5 item 1; AQEEL J4 and K1. The wording of `spot_rfq_unclaimed`, `spot_partner_replied` and `spot_customer_answered` is AQEEL K1's, unchanged. The `spot_more_updates` wording is SPOT-PLAN answer (17), unchanged. The rest is new wording (W5 default, listed in section 6).

### 3.3 The approval templates and their one button

- The order (WHATSAPP-RECONCILE C5, 4.4 step 6): a Manager approves or declines by button only where the Owner allows money figures on WhatsApp (`company_setting.whatsapp_prices_enabled`, off by default). Otherwise the Manager gets the alert and a link.
- A template cannot show the terms, because markup % and credit terms are money, and template variables are reference, hours or date only. An Approve button on the template itself would let a Manager approve terms they have not seen. So:
  - The two approval templates carry **one** QUICK_REPLY button, `Show the request`. Its payload names the approval request (`approval:<request id>:show`), never terms.
  - A tap opens the Manager's 24-hour window. The reply is a session message (not a template):
    - **Prices allowed:** the request (markup %, credit terms, or the protection skip) and the RFQ reference, with the `Approve` and `Decline` reply buttons of 4.4 step 6. The press runner then runs `decideApproval` as the Manager, with every check.
    - **Prices not allowed:** one line, "The request is shown in MARSA Spot", and the link.
  - Inside an open window the dispatcher sends that session message straight away, with no template.
- The buttons on the template are the same whatever the price switch says. A template's buttons are fixed when Meta approves it, so they cannot be dropped per company or per send.

### 3.4 Reconciliation with ALERTS-QUIET.md (each conflict, and how it is settled)

| # | What differs | Where | How it is settled |
|---|---|---|---|
| Q1 | ALERTS-QUIET has no rates or quiet hours. The limits (6 an hour, 30 a day, working hours only, then one "more updates") come from SPOT-PLAN answer (17) and END-CHECKLIST 10.6. | ALERTS-QUIET; AQEEL J4 and J6 | No conflict: two layers. ALERTS-QUIET decides **whether** an alert is raised; the limits decide only whether its **WhatsApp copy** goes. The app alert is always raised as today. |
| Q2 | Old texts: 5 kinds (`rfq_allotted`, `quote_expiring`), en and ar, "20 an hour", "six templates". | AQEEL J4, K1, K steps 11 and 14; END-CHECKLIST 7.6, 10.4, 10.5, 10.11 | Superseded by section 3.2: 16 kind templates (of which spot_sanctions_review is never sent or submitted) plus `spot_more_updates`, English only. The END-CHECKLIST lines are for the main session to change (section 7). |
| Q3 | `approval_withdrawn` is sent "in fixed words with the reason". A template variable cannot carry a reason. | ALERTS-QUIET, `approval_withdrawn` row | The template says the request "no longer stands". Inside the window the session message adds the reason **from the fixed list only** (manager removed or deactivated; Managers switched off; terms changed by someone else; quotation replaced or withdrawn by someone else; RFQ passed on), never a name. The app shows the full alert as today. |
| Q4 | `account_locked` goes to the Admin, who has no staff line. | ALERTS-QUIET; decision 67; WHATSAPP-RECONCILE C24 | No template. |
| Q5 | `mail_unhandled` and `lcl_digest_ready` have no RFQ reference. | ALERTS-QUIET | A date variable instead: the time the mail arrived, or the week's first day. Neither names a mailbox, a sender or a subject (ALERTS-QUIET's last line). |
| Q6 | "Raised only when someone is waiting on that person." A copy held back by quiet hours or a limit can arrive after the person has already acted in MARSA, and then nobody is waiting. | ALERTS-QUIET rule; the 4.4 dispatcher | The dispatcher checks again at the moment of sending. An alert already read or cleared in the app, or whose RFQ moved on (closed, passed on, request withdrawn), is dropped, not sent. |
| Q7 | Quiet hours versus a burst at the start of the working day. | SPOT-PLAN (17) | Copies raised outside working hours wait. At the next working moment they go oldest first, within the 6-an-hour limit. Past the limit, **one** `spot_more_updates` with the count. Past 30 in a working day, one last `spot_more_updates` and nothing more that day. The rest wait in the app. |
| Q8 | `spot_more_updates` is not an ALERTS-QUIET kind. | `apps/api/test/alerts-quiet.unit.test.ts` reads `INSERT INTO alert` | It is a WhatsApp message, not an alert row. The dispatcher must never `INSERT INTO alert` for it, so the ALERTS-QUIET test stays as it is. It does not count against the 6 and 30. |
| Q9 | ALERTS-QUIET: "No alert names a sender, a subject or a colleague; none carries mail text, a price or an address." Some alert rows' own text could name more than a reference. | ALERTS-QUIET last line; the old `deliver.ts:53` | The WhatsApp copy always uses the fixed words of section 3.2, never the alert row's text, inside the window as well as outside. |
| Q10 | `sanctions` never goes to the staff line (the owner's ruling, 8 Dec 2026, round 4.3); the app alert to the named reviewers stands. | ALERTS-QUIET; decision 67 | No WhatsApp copy for that reviewer; the app alert stands. |
| Q11 | `approval_needed` / `approval_reminder` with Approve and Decline buttons, while the template cannot show the terms. | WHATSAPP-RECONCILE 4.4 step 5 table and step 6 | Section 3.3: one `Show the request` quick reply on the template; Approve and Decline only on the in-window session message, and only when prices are allowed. |
| Q12 | `draft_ready` and `lcl_digest_ready` concern things to send. | ALERTS-QUIET; WHATSAPP-RECONCILE task row 20 | The words say the draft waits in MARSA and is sent "from there". No send button on WhatsApp. |
| Q13 | `rfq_unclaimed` goes to every coordinator. Over the limits it could be a burst. | ALERTS-QUIET | The same per-person limits apply. Q6 drops the copy once someone has claimed the RFQ. |

---

## 4. Messages that are **not** templates (and why)

| Message | Why no template |
|---|---|
| Staff link reply: `Linked to MARSA Spot as <name>.` with the help list (AQEEL J8 step 2) | It answers the code the person has just sent, so the window is open: a session message. MARSA never sends the code, so no AUTHENTICATION template is needed. A wrong, used or expired code gets **no reply** (WHATSAPP-RECONCILE C16). |
| Staff STOP confirmation (one reply, AQEEL J5) | It answers the person's own STOP, inside the window. |
| The in-window copy of a staff alert; the reply to `Show the request`; Aqeel's answers and confirm cards on the staff line | Inside the window: session messages. |
| Customer STOP | **Nothing is sent** (decision 5; WHATSAPP-INBOX 13). |
| A coordinator's own reply in a customer chat | Inside the window only, typed and pressed by a person (decision 42; WHATSAPP-RECONCILE C10). |
| Read receipts and typing indicators | Never sent (decisions 5 and 31; WHATSAPP-RECONCILE C9). |

---

## 5. Where the code and this record differed (all built in rounds 4.3 to 4.5)

| # | Where | What the code does | What is needed |
|---|---|---|---|
| K1 (**built in round 4.3**) | `packages/intake/src/whatsapp/outgoing.ts:31-33` (`templateApproved`); `payload.ts:73, 102`; `store.ts:107-108` | "Approved" checks only `status = 'approved'`. The category defaults to `'utility'` when Meta sends none. `message_template_quality_update` and `template_category_update` are not parsed, so `quality` is never written. | Parse both events. Send a template only when it is `approved`, its category is `utility`, and its quality is not `red`. A re-classification (utility to marketing), a pause or a RED rating switches template sending off on that line until the Admin looks (WHATSAPP-RECONCILE 4.5 item 1). Store the category Meta reports, never an assumed one. |
| K2 (**built in round 4.3**) | `apps/api/src/modules/quotation/quotation.controller.ts:31-32` | When the decision-69 words cannot be built, the WhatsApp body falls back to `'Quotation attached.'`. That is not decision 69's wording. | Refuse (409, with a one-line reason) instead of inventing a body. In practice the RFQ row always exists, so this branch is very unlikely. |
| K3 (**built in round 4.3**) | `outgoing.ts:53-56` and `aftersales.ts:32, 69` | The follow-up's `{{2}}` is written `2026-12-31` (`to_char ... 'YYYY-MM-DD'`). Other customer texts use the readable date (`dayText`, "31 Dec 2026"). | Wording only (W5), optional: write the date with `dayText` in BOTH places (the draft's words and the template's parameter), because the send hash covers the words. The template text is unchanged. |
| K4 (**built in round 4.4 (16 sent; spot_sanctions_review never)**) | No code yet (round 4.4) | There are no staff template names or words in code. | Add `STAFF_TEMPLATES` (the 17 names of 3.2 (of which spot_sanctions_review is never sent or submitted)) with their fixed words. Add a unit test that the code's words equal this record word for word (like the customer sentences and the prompts test). Add the dispatcher with: per-kind opt-in; working hours; 6 an hour and 30 a day; the re-check at sending (Q6); `spot_more_updates` (Q7 and Q8); never the alert row's text (Q9); parameters only reference, hours, date or count (the AQEEL J10 test). |
| K5 (**built in round 4.3 and 4.4**) | `outgoing.ts`, `prepare.ts`; the 4.4 dispatcher | Templates belong to Meta's business account, which both numbers may share [unverified until registration]. Nothing stops a customer-line send from naming a staff template, or the reverse. | The customer line sends only `CUSTOMER_TEMPLATES` (`rules.ts:77`); the staff dispatcher sends only `STAFF_TEMPLATES`. Add a unit test for both. |
| K6 (**built in round 4.3**) | `transport.ts:29`; `prepare.ts` WhatsApp branch | A template's document header is added only when a document and a media id exist. | `spot_quotation_attached` without its PDF must be refused before Meta (Meta would reject it). Add a test. |
| K7 (**built in round 4.4**) | Round 4.4 | The approval quick reply of 3.3 does not exist. | Payload `approval:<request id>:show`. The webhook only records the tap. The reply is a session message; Approve and Decline only when `whatsapp_prices_enabled`. The press runner runs `decideApproval` as the Manager (the structural test is amended as WHATSAPP-RECONCILE F3 says). |
| K8 (**no change needed**) | `packages/intake/src/whatsapp/payload.ts:60` | A template quick-reply tap arrives as type `button` with `payload`; an interactive tap as `button_reply` with `id`. Both are parsed. | None. This agrees (decision 68: a tap on either form names the quotation version). Listed only to record the check. |

Agrees with this record, no change: `quotationSentence`, `needDetailsSentence`, `followUpSentence`, `QUOTE_BUTTONS` (`rules.ts:78-83`); `waMessageHash` covers the template name, the body, the buttons and the PDF hash (`rules.ts:96`; `hash.ts:19`); the template is sent unchanged outside the window (`prepare.ts:175-177`); the follow-up sits behind choice 11 and is prepared only as a draft with `draft_ready` (`aftersales.ts:63-80`); the choice gloss exists (`catalogue.ts:29`); `wa_template` and `wa_message.template_name` accept only `^[a-z0-9_]{1,64}$` (migration 0070), and every name here fits.

---

## 6. Defaults taken in this record (for REVIEW-LATER; the main session adds the rows)

1. **New staff wording** for `spot_rfq_new`, `spot_mail_on_rfq`, `spot_review_open`, `spot_draft_ready`, `spot_chase_exhausted`, `spot_mail_unhandled`, `spot_approval_needed`, `spot_approval_reminder`, `spot_approval_decided`, `spot_approval_withdrawn`, `spot_sanctions_review`, `spot_colleague_answered`, `spot_lcl_digest_ready`. Why: no decision gives the words (W5). Undo: reword here before submission.
2. **`Show the request`** quick reply on the two approval templates, with Approve and Decline only in the window (3.3). Why: the order's price rule, and a Manager never approves terms they have not seen. Undo: no button, link only.
3. **No URL button** on staff templates (the link is added in the window only). Why: every company would need a fixed base URL in its submission, and the variables stay at reference, hours, date or count. Undo: add a dynamic URL button "Open in MARSA" with the RFQ id as its suffix.
4. **Quiet-hours queue** (Q7) and the **re-check at sending** (Q6). Why: ALERTS-QUIET's rule and SPOT-PLAN (17). Undo: drop held copies outside working hours instead of sending them later.
5. **`approval_withdrawn` reason** only in the window and in the app (Q3). Why: template variables. Undo: one template per reason (five templates).
6. **The follow-up wording is kept as the plan's** (2.3), and so is its date format (K3). Why: REVIEW-LATER 4.2 asked for a rewording here, but the plan's text is already plain and transactional, and changing it would change the recorded hash fixtures. Undo: reword, with K3.
7. **`mail_unhandled`'s `{{1}}` is a date and time.** Why: there is no RFQ reference, and a mailbox name would name a person. Undo: no variable (a template with none is likelier to be judged generic).

---

## 7. For END-CHECKLIST (the main session edits that file)

**Submission (the owner, by hand):**
- Submit the 3 customer templates on the customer line's account and the 16 staff templates on the staff line's account (`spot_sanctions_review` is NOT submitted: the owner's ruling), each `en`, category Utility, with the sample values above (and a synthetic sample PDF for `spot_quotation_attached`).
- Before submission: the owner confirms this English wording (replaces 10.4's "five in K1"). The Arabic versions are later (decision 52; 7.6 and 10.11 move to "later").
- 10.11's "decide whether any customer template is wanted (default: none)" is settled by decision 69: three are wanted.
- 10.5 and 10.11 point here instead of AQEEL K1. `spot_quote_expiring` and `spot_rfq_allotted` are dropped.

**What cannot be tested without Meta** (the 4.5 stand-in fakes all of these; none of them is proven until a real number runs):
1. **Template approval:** whether each template is approved, rejected (for example for the share of variables in `spot_quotation_attached`) or sent back; the review time (up to 24 hours).
2. **Category decisions:** whether Meta keeps each one as Utility or re-classifies it as Marketing (most likely the follow-up and `spot_more_updates`), and the `template_category_update` event it sends.
3. **Real delivery:** sent, delivered, read and failed statuses with real error codes; a send at the moment the window closes; the document header with a real uploaded PDF; the quick-reply payloads coming back as written.
4. **Quality rating:** GREEN, YELLOW and RED ratings, pauses and disables, and the number's quality and messaging limit under real blocks and reports.
5. **Opt-in display:** how the business name, the display name and the template look on a customer's phone, and whether the opt-in wording satisfies Meta and local law (lawyer, END-CHECKLIST 5.4 and 5.5).
6. **The media download URL lifetime:** how long Meta's media URL for an inbound file stays valid (the 5-minute download rule, N1), and the media upload id of our PDF.
7. **Webhooks from real numbers:** real payload variants (forwarded flag, referral, username-only senders, edits, revokes), signature and retry timing, and `account_update` restrictions.
8. **Rate tiers:** the 250-a-day starting limit outside the window and the move up the tiers; the prices actually billed per message (utility, service free tier); the rates after 1 Jan 2027.
