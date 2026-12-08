# WHATSAPP-INBOX.md and AQEEL.md (WhatsApp part) reconciled with DECISIONS.md 1 to 70

Round 4.2, batch 4, 8 Dec 2026. This round changes documents only. No code was written, no git was run, no live call was made, and `.env` was not read. Paths are under `/Users/saisrinath/Documents/MarsaSpot`, and `file:line` values are approximate.

**The owner's order (verbatim):** "Reconcile docs/plans/WHATSAPP-INBOX.md and the WhatsApp part of AQEEL.md with DECISIONS.md 1 to 70. Report conflicts and correct the plans before building. Direct route only. Two numbers: a customer line and a staff line. No coexistence, no Tech Provider work. For the plan's other open questions take its defaults, except where a decision says otherwise, and list them in REVIEW-LATER.md."

**What I read:** `docs/DECISIONS.md` in full (1 to 70, the role definitions and the accepted details); `CLAUDE.md`; `docs/plans/WHATSAPP-INBOX.md`; `docs/plans/AQEEL.md`; `docs/records/ALERTS-QUIET.md`; the WhatsApp lines of `docs/plans/SPOT-PLAN.md` and `docs/END-CHECKLIST.md`; `docs/plans/ROADMAP.md` (batches). Code: `packages/aqeel/src/catalogue.ts`, `never.ts`, `money.ts`, `service/{ask,cards,context}.ts`; `apps/api/src/modules/aqeel/aqeel.controller.ts`; `packages/access/src/permissions.ts` (the matrix); `packages/kernel/src/visibility.ts`, `choices.ts`; `packages/intake/src/inbox/work.ts`; `apps/web/components/features/inbox/` (file list); `apps/api/src/modules/send/{send.controller,doors}.ts`; `packages/answers/src/service/record.ts`; `packages/quoting/src/approval/service.ts`; `packages/llm/src/gateway.ts` and `shield/`; `packages/vision/src`, `packages/filetext/src` (file lists); `apps/api/test/no-auto-send.unit.test.ts`; migrations `0001`, `0003`, `0027`.

**Checked against DECISIONS.md:** decisions 1 to 70, the role definitions and the accepted details. 24 conflicts were found in the two plans and are corrected below (section 1). Three items need the owner (section 4). One code-against-decision drift outside WhatsApp was found and is reported only (section 6, F1).

---

## 0. Headline findings

1. **Coexistence and the Tech Provider route are out.** Decision 67 says "direct connection only; coexistence with the phone app comes later". The order adds "no coexistence, no Tech Provider work". WHATSAPP-INBOX section 5, step W7, risks 1, 3, 10 and 11, Questions 1, 3 and 16 (the MARSA half), and END-CHECKLIST 10.10 are parked.
2. **Aqeel acts on WhatsApp, by a confirm button.** AQEEL F2 says "On WhatsApp: no card and no button", J1 says "no action runs", and WHATSAPP-INBOX section 6 says "nothing is acted on from WhatsApp". Decision 67 replaces this ("does the tasks that are possible, through Aqeel"). The order narrows it: each task needs a confirm button, and sending a prepared mail stays in MARSA. Section 5 below has the task table.
3. **Managers are on the staff line.** Today `aqeel.use` is granted to coordinators only (`permissions.ts:70`), and AQEEL J8 lets only "an active Owner or coordinator" link a number. Decision 67 names "a coordinator or a manager". A plain Owner (not also a coordinator) and the Admin have no staff line.
4. **A Manager approves or declines by button, but only where prices are allowed on WhatsApp.** This is the order's rule. Today the structural test `apps/api/test/no-auto-send.unit.test.ts:262-300` ("approvals send nothing and Aqeel never approves") forbids any file under an `aqeel` or `whatsapp` folder from reaching the approval module. Round 4.4 must amend that test narrowly. The plan's design (section 4.4 below) keeps the approval out of the Aqeel catalogue.
5. **Staff alerts follow `ALERTS-QUIET.md`, not the old five templates.** AQEEL J4 and K1 and WHATSAPP-INBOX 6.4 list `quote_expiring` (removed in ALERTS-QUIET) and `rfq_allotted` (the kind is `rfq_new`). They also miss 11 kinds that exist now. The rate in AQEEL J4 and J6 ("20 an hour") is stale: the owner set 6 an hour and 30 a day, working hours only (SPOT-PLAN answer (17), END-CHECKLIST 10.6).
6. **The quotation goes through the ONE Send route.** WHATSAPP-INBOX section 9 proposes a new `whatsapp.send` permission and a separate WhatsApp Send route. The order says "through the one Send route" (`POST /rfqs/:id/messages/:mid/send`, `rfq.send`). A person's own free-text reply in a chat is the WhatsApp equivalent of an inbox reply (decision 42). It is pressed by a person and never by a worker, but it is not an RFQ draft.
7. **Decision 30 removes the plan's "unmatched list", "Other" and "cards".** WhatsApp chats join the one inbox list. An RFQ chat gets the status tag and the right pane (decisions 60 and 61, `work.ts`). A non-RFQ chat is shown as it is. An enquiry from an unknown number gets the "Possible RFQ" mark (decision 40). It is not a card.
8. **Decision 69 overrides the plan's Question 8.** The follow-up template is built as a per-user switch, off by default, and changed through Aqeel. That makes it ask-once choice 11. It changes the planner's `propose_choice_change` line (built from `CHOICES`), so the Aqeel planner set must be **recorded again** (W6) in the batch-4 recording run.
9. **Decision 52 (English first) applies to templates.** Version 1 submits English templates only. The plan's Arabic template texts and the Arabic button labels are kept for later and are not submitted.
10. **Photos and documents depend on decision 70, which is not built.** No local reader exists in `packages/vision/src` or `packages/filetext/src` that blacks out names in scanned images. The gateway still sends images "as they are" (`gateway.ts:12-13`, the third-batch ruling that decision 70 replaces). Round 4.3's "Read" button needs the decision-70 reader. Until that reader exists, the button is hidden and a one-line reason is shown (accepted-details pattern). This is for the main session (section 6, F1).

---

## 1. Conflicts (decision, plan text, where, how settled)

| # | Decision | Plan text | Where | How settled (correction made in the plan) |
|---|---|---|---|---|
| C1 | 67 (direct only; coexistence later); order | "a customer line (the company's number, coexistence if available)"; the whole route discussion; "Start the Tech Provider steps now" | WHATSAPP-INBOX 1.4, 1.7, 5, 5.6 recommendation, 17 (W7, risks 1, 3, 10, 11), 18 Q1, Q3, Q16 | Direct route only, on a new number registered for Cloud API only. Section 5 is kept as background and marked parked. W7 and the Tech Provider steps are removed from batch 4. Q1 and Q3 are settled by decision 67, and the MARSA half of Q16 is dropped. |
| C2 | 67 (staff line: coordinator or manager) | "Only an active Owner or coordinator can link"; "a person must be a linked, active Owner-as-coordinator or coordinator" | AQEEL J8.5; WHATSAPP-INBOX 6.6 | Coordinators, Owners marked also a coordinator (who act as coordinators), and Managers (only while the Managers switch is on) may link. A plain Owner and the Admin are refused. The Admin has no staff line (order). |
| C3 | 67 (does the tasks that are possible, through Aqeel); 11 (actions by confirm card); order (each by a confirm button) | "On WhatsApp: no card and no button. Any request for an act gets 'I can't do that here'"; "no action runs"; "nothing is acted on from WhatsApp; any act is 'open it in the app'" | AQEEL F2 (last bullet), J1, J9; WHATSAPP-INBOX 6 (first paragraph) | Each task built on WhatsApp is a card shown as a WhatsApp interactive message with a confirm button. The tap is the person's press. Send is never offered (see C4). The task table is in section 5. |
| C4 | Order ("sending a prepared mail stays in MARSA: alert and a link"); 5 | AQEEL tool 20 `propose_send` has channels app and whatsapp (C table: "a channel list (app, whatsapp)") | AQEEL C (`alex-tools.ts` row), E2 tool 20 | `propose_send` is not possible on WhatsApp. On WhatsApp, Aqeel answers with the draft's state and a link to it in MARSA. |
| C5 | 67 + role definitions (Manager: approve/decline markup, credit terms, protection skip); order (by button only where the Owner allows money figures on WhatsApp) | "approvals" are app-only; the no-auto-send structural test "Aqeel never approves" | AQEEL F1, F4; `no-auto-send.unit.test.ts:262-300` | The approve and decline buttons sit on the WhatsApp copy of the `approval_needed` and `approval_reminder` alert. Code builds them; they are not a planner tool, so the frozen catalogue is unchanged. They are shown only when `company_setting.whatsapp_prices_enabled` is true. Otherwise the alert carries a link. The tap runs the normal approvals route as the Manager, so every check of `decideApproval` runs (own work, terms hash, state). Round 4.4 amends the structural test to allow exactly one new module (section 3, 4.4). |
| C6 | 33 (WhatsApp text kept encrypted 30 days, Admin sets 7 to 90) | "owner decision, Question 2"; "the Owner sees only the retention and prices switches" | WHATSAPP-INBOX 1.3, 7, 10 (Tenancy), 18 Q2 | Settled by decision 33. Retention is an **Admin** setting (`whatsapp_retention_days`, 7 to 90, default 30). "Prices on WhatsApp" stays an Owner policy setting (END-CHECKLIST 10.6). |
| C7 | 30 (one list, no "Other" groups); 13; 40 (Possible RFQ) | "unattached ... shows in the unmatched list"; "An enquiry from an unknown number is a labelled card"; "ordinary chatter is 'Other'"; "Messages that join no RFQ (chatter, 'Other')" | WHATSAPP-INBOX 7, 11 (Joining 4, 5), 17 W2 | One list, holding mail and chats in time order. An RFQ chat is grouped under its RFQ like RFQ mail. A non-RFQ chat is an ordinary row, shown as it is, with no tag, no card and no alert. An unknown-number message that the rules think is an RFQ but are not sure about gets the Possible RFQ mark, with "Make an RFQ from it" and "Not for us". "Not for us" applies to everyone on the customer line, like the common mailbox, with a 12-hour undo (decision 40). |
| C8 | 32 (the model reads only RFQ mail); 13 | "a message that reads as an enquiry (the existing gate)" can read every chat | WHATSAPP-INBOX 11.5 | The rules sort the chat first, using the number, whether it is a known customer contact, the conversation (reply context, RFQ reference) and then the text. Only a chat the rules settle as an RFQ chat is sent to the model, and only through the gateway. A Possible RFQ is not read until a person presses "Make an RFQ from it" (F2 ruling). |
| C9 | 5, 31 (MARSA never changes read state by reading) | silent on read receipts | WHATSAPP-INBOX 14.4 | MARSA never calls Meta's mark-as-read and never sends a typing indicator. Either would put something in front of the customer that no person sent. A chat becomes read inside MARSA only when the user opens it. |
| C10 | Order ("through the one Send route"); 5 | "A new permission `whatsapp.send` ... The Send route is the same shape as email Send" | WHATSAPP-INBOX 9 | The quotation, the need-details template and the follow-up template are RFQ drafts and go through `POST /rfqs/:id/messages/:mid/send` with `rfq.send`. A free-text reply typed by a person goes through a chat reply route, which is the WhatsApp equivalent of the inbox compose and reply (decision 42). Both need a signed-in person's press. No worker, timer, model, Aqeel or webhook path can reach either one (structural test). |
| C11 | 68, 69 (templates; follow-up per-user switch) | "v1 builds no customer reminder template"; Q8 "no reminders template" | WHATSAPP-INBOX 13 (Quality bounds), 18 Q8 | The follow-up template is built as ask-once choice 11 (`whatsapp_follow_up`, off by default, decision 51) and is changed through Aqeel or on My choices (decision 39). When it is on, MARSA prepares the follow-up as a draft. The person presses Send (decision 5). |
| C12 | 69 (template texts) | `spot_quotation_follow_up` wording | WHATSAPP-INBOX 13 | Decision 69 gives the text of only two templates, and both plan texts match it word for word. For the follow-up, the plan's wording is taken as the default (REVIEW-LATER). |
| C13 | 52 (English first) | every template "in English (`en`) and Arabic (`ar`)"; Arabic button labels | WHATSAPP-INBOX 6.4, 13, 14.1; AQEEL K1, K step 11, step 14 ("ten template versions") | Version 1 submits English templates only. Arabic versions are kept in the plans as "later" and are not submitted. Reading Arabic STOP words stays, because honouring a stop is the safe direction. |
| C14 | ALERTS-QUIET (decision 37 item 7) | five templates: `rfq_allotted`, `rfq_unclaimed`, `partner_replied`, `customer_answered`, `quote_expiring`; mapping `customer answered = mail_on_rfq until Round 5` | AQEEL J4, K1; WHATSAPP-INBOX 6.4, 6.7 | The staff line carries exactly the ALERTS-QUIET kinds whose receiver can link a number. `quote_expiring` and `rfq_expired` are gone. `account_locked` goes to the Admin, who has no staff line. The rows are in section 3, 4.4. |
| C15 | SPOT-PLAN answer (17), END-CHECKLIST 10.6 (owner) | "Max 20 alerts per user per hour"; "Outbound: 20 alerts an hour per user" | AQEEL J4, J6 | At most 6 an hour and 30 a day per user, in working hours only (company calendar). Past the limit, one "more updates" message. Per-kind opt-in, off by default. |
| C16 | Order ("an unlinked number gets no reply") | "Unknown sender: one pointer reply, at most 3 an hour"; "Unknown number or wrong/used/expired code: the same single pointer" | AQEEL J6, J8.4 | Silence. Only a valid code gets an answer ("Linked ..."). A wrong, used or expired code gets no reply, and the failed-tries limit is still counted. |
| C17 | Order (each task by a confirm button); 11 | "On WhatsApp the RFQ is created at once (the owner said so)"; J1 "intake ... as an RFQ assigned to them" | AQEEL L3 Q9, J1, D10 | The newer order wins. Forwarded or typed text is read by the existing schema-bound reader and shown, and a "Create RFQ" confirm button follows (`create_rfq` card). Nothing is created before the tap. |
| C18 | 67; permissions | "Aqeel is for coordinators" (`aqeel.controller.ts:24-25`, `aqeel.use` coordinator only) | AQEEL L3 Q2; code | A Manager may use Aqeel on the staff line only. Round 4.4 adds the permission `aqeel.whatsapp` (coordinator yes, manager yes, owner no, admin no). An Owner marked also a coordinator works under the coordinator rules. In-app Aqeel is unchanged (coordinators only). |
| C19 | 12; role definitions (Managers do not see unassigned RFQs) | lookups "my RFQs, unassigned" for every linked person | AQEEL J1 | Every lookup runs through `rfqVisibleSql` with the person's real role. A Manager sees only the RFQs of their own coordinators, and only while the Managers switch is on. They see no unassigned RFQ. Tools that need `rfq.work` refuse a Manager with the same words as in the app. |
| C20 | 28 (name shielding); 70 | "`docs/plans/NAME-SHIELD.md` does not exist yet" | WHATSAPP-INBOX 12 | Stale. The gateway (`packages/llm/src/gateway.ts`) shields every model call. The WhatsApp profile name and every name in the chat are shielded through it. Phone numbers, BSUIDs and message ids are never sent (the shield's phone rule, `shield.ts:33`, also covers "whatsapp" cues). |
| C21 | 70 (local text extraction; scanned images blacked out first) | photos read "with the image reader (`packages/vision`)"; images go as they are | WHATSAPP-INBOX 8 (Photos) | A photo or document is read only when a person presses "Read". Text comes out locally first, and a text PDF is never sent as an image. For a scanned image, names and contact details are blacked out before anything goes to the model. Until that reader exists, the button is hidden and a one-line reason is shown. |
| C22 | 13 (non-RFQ mail: no alert, no card); 33 | "Messages that join no RFQ ... never become a card or an alert" | WHATSAPP-INBOX 7 | This agrees with the decisions. The wording is fixed to "ordinary chat". The text is still kept for the decision-33 days, because WhatsApp has no other copy (decision 27, "as far as WhatsApp allows"). Without it, the chat could not be shown "as it is". |
| C23 | 30, 59 to 63 (inbox built in batch 3) | "Decision 26 (bunching by context) is built in another plan" | WHATSAPP-INBOX 11 | Stale. The inbox, the right pane, the tags, Needs me and the smart folders exist (`packages/intake/src/inbox/work.ts`, `apps/web/components/features/inbox/`, `apps/api/src/modules/inbox/inbox.controller.ts`). WhatsApp is added as a second source to them. |
| C24 | Order (Admin has no staff line); 3 | "a person must be ... Owner-as-coordinator or coordinator" and the H1 settings line "Owner only" for `whatsapp_enabled` | AQEEL H1; WHATSAPP-INBOX 10 | The connection, the customer-line on/off switch and retention belong to the Admin, because the Admin holds "mail and WhatsApp integration". Prices on WhatsApp belong to the Owner. There is no `whatsapp_enabled` column today: round 4.3 adds the per-line on/off to the connection record. |

---

## 2. Stale references corrected

| Plan text | Now |
|---|---|
| AQEEL E "24 tools" | 26 tools. `list_my_choices` and `propose_choice_change` were added in step 3d (`catalogue.ts`). The list is frozen (`packages/aqeel/test/frozen-tools.unit.test.ts`). |
| AQEEL J1 "tools 1, 2, 3, 4, 13, 14 plus intake" | Replaced by the task table (section 5). |
| AQEEL J4 `rfq_allotted`; "`customer_answered` until Round 5" | The kind is `rfq_new`. `customer_answered` exists. The full list is in ALERTS-QUIET. |
| AQEEL J3 "Meta signatures carry no timestamp [unverified]" | Verified in WHATSAPP-INBOX 4.5. |
| AQEEL J8 `POST /whatsapp/link-code` "opens Account (or the Aqeel dock)" | Account page plus the Aqeel dock, which exists (`apps/web`). |
| AQEEL C `whatsapp.ts` row "remove image/document parse ... staff only" | The staff line is still text only. The customer line parses media (WHATSAPP-INBOX 8). The two lines are separate modules (a structural test). |
| AQEEL C `customer.ts ... dropped (no customer WhatsApp)` | The customer line exists (decision 67). The old `customer.ts` is still not ported: its ApprovalGate grant design is replaced by the one Send route. |
| AQEEL K2 single `WA_*` variables | A per-connection record, with the token and app secret sealed in the `WA` key ring. The `WA_*` names remain for local tests and single-company use (WHATSAPP-INBOX 10). |
| AQEEL K steps 11, 14; END-CHECKLIST 7.6 "five/six templates, en and ar" | The template set is in section 3, 4.5. English first (C13). |
| WHATSAPP-INBOX header "decisions 5, 11, 13, 25 to 29 read" | 1 to 70 (this record). |
| WHATSAPP-INBOX 7 "SPOT-PLAN item 6 storage rule ... owner decision" | Decision 33. |
| WHATSAPP-INBOX 9 `whatsapp.send` | `rfq.send` plus the one Send route (C10). |
| WHATSAPP-INBOX 12 NAME-SHIELD missing | `docs/plans/NAME-SHIELD.md` and the gateway exist (C20). |
| WHATSAPP-INBOX 14.1 `markSent` and `send-state` (old code) | `recordSent` / `markSentByPerson` in `@spot/quoting/send`, called from `apps/api/src/modules/send/send.controller.ts`. |
| WHATSAPP-INBOX 14.1 "choice 3 as the owner described it" | `plain_yes_from_customer` in `packages/kernel/src/choices.ts:36` (fallback `ask_me`), read in `packages/answers/src/service/record.ts:95`. The acceptance also needs the answer to name the latest version (`named === quote.version`). A button id names it. |
| WHATSAPP-INBOX 15 and AQEEL J10 "Graph API `v21.0`" | Re-check the version at build; the docs show `v27.0`. |
| WHATSAPP-INBOX 17 W0 to W8 | Replaced by rounds 4.3, 4.4 and 4.5 (section 3). |
| `apps/web/lib/inbox.ts:172` "Email only (WhatsApp is not built)" | The note stays true until 4.3. Habits stay email-only in 4.3 (see the REVIEW-LATER row on decision 37 signals). |
| `SystemForm.tsx:100` "WhatsApp comes later" | Replaced by the Admin connection screen in 4.5. |

---

## 3. Build order (rounds 4.3, 4.4, 4.5)

Each round follows W2 and W3. The rounds are tested with fake transports through the `HttpTransport` seam, hand-written Meta payloads and a fixed clock. There are no live calls. Model readings of chat fixtures are recorded only in the batch-4 grouped recording run (W6), with the call count and cost stated first.

### 4.3 Customer line (decisions 27, 33, 67, 68, 69, 70, and 5, 12, 13, 28, 30, 31, 32, 40, 44d, 60 to 62)
1. **Storage.** Migrations (new files only):
   - `whatsapp_connection`: purpose `customer|staff`, route `direct` only, phone number id, Messaging account id, last four digits, token and app secret sealed, verify value hash, status, on/off, last webhook, last `account_update`.
   - `wa_party`: line, number sealed plus HMAC, BSUID, profile name, linked contact with confirmed by/at, opt-in source/at/text version, `stopped_at`, last inbound = window start.
   - `wa_message`: direction, time, wamid, kind, `body_enc`, status and error, reply-to, sent by user, template name, content hash, rfq id, `expires_at`.
   - `wa_media`: held back until the owner rules on N1.
   - The wamid dedupe, kept 14 days.
   - `company_setting.whatsapp_retention_days` (7 to 90, default 30, Admin) and the grouping quiet minutes (default 2).
   - `rfq.source` gains `whatsapp`; `customer_answer` gains a source (`mail|whatsapp_text|whatsapp_button`) and a nullable wa message id beside `ledger_id`.
   - The outcome `how` gains `whatsapp`.
   - The key ring domain `WA` and `WA_PHONE_KEY` for the HMAC.
2. **Webhook.** `GET` (handshake) and `POST /webhooks/whatsapp/:connectionKey`. The raw body is checked against `X-Hub-Signature-256` with the connection's secret, in constant time. Each update is parsed on its own. The wamid makes a second delivery change nothing. Orphan statuses and edits are held until their message arrives. The answer is **200 after the row is saved**, and the rest goes on the queue. `revoke` removes the stored text; `edit` replaces it.
3. **Sorter by rules (decision 32), then the model only for RFQ chats.** The rules use the reply context to our message, an RFQ reference in the text, a known customer contact (a person confirmed the phone match once), and one open RFQ of that contact in 30 days. After that, an enquiry from a known contact becomes an RFQ with source `whatsapp`. The rules may read the text only when the number and the context do not settle it. An enquiry from an unknown number that the rules are unsure of gets the Possible RFQ mark; a clear one settles as an RFQ (decision 40, as C7). Fragments are read after a 2-minute quiet time. A non-RFQ chat is never read. The model is reached only through the gateway, with the profile name and the names in the chat shielded and no number, BSUID or wamid sent. Learning (decision 15) never takes chat text, only a person's corrected values (Meta terms 4.7; a test).
4. **The inbox list.** Chats sit in the same list as mail, with a WhatsApp mark. A row is one RFQ bunch (RFQ chat messages, grouped with that RFQ's mail) or one ordinary chat row (the messages of the number that joined no RFQ). RFQ chat rows carry the `work.ts` tag, appear in Needs me and in the smart folders, and open the right pane like RFQ mail. Visibility follows decision 12 for RFQ chats. Every coordinator sees ordinary chats on the customer line (plan Q10). A Manager sees only the RFQ chats of their coordinators. The Owner and the Admin see none. Nothing is marked read on Meta (C9).
5. **The reply box.** It shows the window ("Window open for 21 h" / "Window closed"). Inside the window a person writes the text. Outside it, only an approved template, only with a recorded opt-in on `wa_party`, and never after STOP. STOP and the Arabic stop words set `stopped_at`, no confirmation is sent, and when the reading is unsure the stop is applied and flagged for a person. A person records the opt-in (source, time, consent text version). Every reply is pressed by a person (C10). A reply on an unassigned RFQ chat claims the RFQ (decision 44d).
6. **The quotation on WhatsApp (decision 68).** It goes through the one Send route with a channel `whatsapp`. The person sees the PDF (the same file and hash as for email), the body and the two buttons, exactly as they will be sent. The hash covers the body, the buttons and the PDF hash. The route checks the window or the template, the opt-in, STOP, that the number is the RFQ's confirmed customer number (the existing "address not confirmed" rule), the sanctions guard, the approvals and the claim. The sent message is shown in the chat exactly as sent.
7. **Taps.** A button id is `quote:<quote id>:<version>:<hash prefix>:accept|ask`. A tap on the current version is a plain yes (source `whatsapp_button`, no model call). It follows ask-once choice 3 exactly like a plain yes in mail (`record.ts:85-100`). A tap on an older or replaced version, a closed RFQ or a changed RFQ shows "needs you" and is never taken as an acceptance. "Ask a question" shows "needs you" and sends nothing. Taps are idempotent.
8. **Customer templates (decision 69).**
   - `spot_quotation_attached`: document header plus two quick replies. It is used outside the window.
   - `spot_need_details`: it reopens a closed window when a questions draft exists.
   - `spot_quotation_follow_up`, behind the new ask-once choice 11 `whatsapp_follow_up` (off by default; Aqeel and My choices). When it is on, the follow-up is prepared as a draft after the company's customer-reminder wait time and raises `draft_ready`; the person sends it. At most one template per customer per RFQ per day.
   - Adding choice 11 changes the planner prompt. It needs a new prompt version (`pnpm prompts:export`), a re-recording in the batch-4 run and a new baseline.
9. **Media.** Download within 5 minutes, check the size (16 MB for images and voice, 25 MB for documents), the sha256 and the type by content, and run the malware scan before anything is shown. A voice note gets a player and is not transcribed. A photo shows as a thumbnail. Documents show as a file line. "Read" appears only on a person's press, goes through the decision-70 local reader, and is hidden with a reason until that reader exists. Storing the media bytes waits for N1. If the owner has not ruled by then, 4.3 ships text, the opt-in and the quotation, and shows media as "photo / voice note / document received, open it on the phone" with no bytes kept.
10. **Purge and audit.** `purgeWhatsApp` runs daily and deletes text and rows past `expires_at`, keeping only the hash, time, sender and template name on the RFQ timeline. Audit records the connection set by the Admin, each person's send (hash only), the purge counts and the retention change.
11. **Tests (minimum).**
    - No outbound row is ever created by a webhook on the customer line.
    - No read receipt is sent.
    - The Send route refuses a send when the window is closed, when STOP is set, when there is no opt-in, when the number differs or when the hash differs.
    - Taps: current, old and expired version, a double tap, a tap from another number, a forged id with a good signature, a tap after the RFQ closed.
    - A plain "yes" typed as text goes through the ordinary reader.
    - Shield: names are replaced before the model and put back after.
    - No WhatsApp text reaches learning.
    - Purge and revoke.
    - Visibility for a coordinator, another coordinator, a Manager, the Owner and the Admin.
    - `no-auto-send.unit.test.ts` is extended to the new folders. The customer-line code never imports the staff sender, and the staff sender never imports the customer-line code.

### 4.4 Staff line (decision 67; ALERTS-QUIET; decisions 5, 11, 12, 24, 51; role definitions)
1. **Identity.** Port the link-code mechanics (AQEEL B) with an HMAC registry and the number sealed, and add `whatsapp_identity`, `whatsapp_link_code` and `whatsapp_alert_pref`. Who may link: coordinators, Owners marked also a coordinator, and Managers (only while the Managers switch is on). A plain Owner and the Admin are refused in the app, before any code is issued. An unlinked number gets **no reply**. A valid code gets "Linked ...". Failed tries are counted in the database (5 an hour). Deactivation stops the link and erases the stored number. STOP, START and unlink work as in AQEEL J5. A link left idle for 90 days expires.
2. **Permission.** The new `aqeel.whatsapp` (coordinator yes, manager yes, owner no, admin no; matrix test and access walk). `ask()` is called with `channel: 'whatsapp'` and the person's real role. Tools refuse by role exactly as the app does (`rfqVisibleSql`, `canEditRfq`, `can`). If Aqeel is switched off for the company (decision 24), the staff line answers questions with one fixed line and still carries alerts, link, unlink and STOP.
3. **Money.** `stripMoney` runs as built. The Owner's policy page gets the "Prices on WhatsApp" switch (`whatsapp_prices_enabled`, already in migration 0027, off by default; END-CHECKLIST 10.6). Today no route sets it.
4. **Confirm buttons on WhatsApp.**
   - The card is the existing `aqeel_card` row, built by `buildCard` with the same digest and 30-minute expiry. It is sent as an interactive reply-buttons message: the facts as text, then a "Confirm" button with id `card:<card id>:<digest prefix>` and a "Dismiss" button.
   - A tap from the same linked number of the same user, inside 30 minutes, once, with the digest unchanged, is the person's press. A **press runner** in a new module outside the `aqeel` and `whatsapp` folders re-reads the user's current role and status, then calls the same `CARD_ROUTES` handler in-process with a session built for that user. Every check of the route runs, and the audit records `via: aqeel:<card>` and `channel: whatsapp`.
   - The `send` action is never built on WhatsApp.
   - Structural tests: the runner calls only `CARD_ROUTES` minus `send`; nothing under the `aqeel` or `whatsapp` folders imports a mutation; the webhook only records the tap.
5. **Alerts.** One dispatcher reads `alert` rows and sends the kinds below to a linked receiver who switched that kind on. Inside the window the message is free text. Outside it, a template whose variables are only the RFQ reference, an hour count or a date. Limits: 6 an hour, 30 a day, working hours only, then one "more updates" message. No alert text, name or amount ever goes into a template.

   | Kind (ALERTS-QUIET) | Receiver who can link | On the staff line |
   |---|---|---|
   | `rfq_new` | coordinator | yes |
   | `rfq_unclaimed` | coordinators | yes |
   | `mail_on_rfq` | assignee | yes |
   | `partner_replied` | assignee | yes |
   | `customer_answered` | assignee | yes |
   | `review_open` | assignee | yes |
   | `draft_ready` | assignee | yes. The message says a draft waits **in MARSA**, with a link. It never sends from WhatsApp. |
   | `chase_exhausted` | assignee | yes |
   | `mail_unhandled` | mailbox's person | yes |
   | `approval_needed` | manager | yes. Approve and Decline buttons only when prices are allowed on WhatsApp; otherwise a link. |
   | `approval_reminder` | manager | as `approval_needed` |
   | `approval_decided` | coordinator | yes |
   | `approval_withdrawn` | coordinator | yes |
   | `sanctions` | named reviewers who can link | yes, reference only. The decision stays in the app (Never list). |
   | `colleague_answered` | coordinator | yes |
   | `lcl_digest_ready` | that person | yes, with a link. Sending stays in MARSA. |
   | `account_locked` | Admin | no (the Admin has no staff line) |

6. **Manager approvals.** The message shows the request (markup %, credit terms, or protection skip) and the RFQ reference. **Approve** is a confirm button. **Decline** asks "Type the reason"; the Manager's next message (within 30 minutes) is shown back with a "Decline with this reason" button. The press runner calls the approvals route as the Manager, so `decideApproval` runs every check (own work, terms hash unchanged, request still current). The amended structural test allows exactly the runner module and the approvals route path, and nothing under `aqeel` or `whatsapp`.
7. **Tests.**
   - A stranger gets nothing.
   - A plain Owner and the Admin cannot link.
   - A Manager sees only their coordinators' RFQs and no unassigned one.
   - A sentinel amount never appears in a WhatsApp reply or a model request when prices are off.
   - Each card action, plus: an expired card, a reused card, a changed digest, a tap from another number, a deactivated user.
   - Send is never offered.
   - Approve and decline with prices on and off, plus own work and changed terms.
   - The alert limits and working hours.
   - Template parameters hold only the reference, hours or date.
   - Forwarded text with an injection creates nothing before the tap (AQEEL I11).

### 4.5 Templates, the Meta stand-in, END-CHECKLIST
1. **Templates record** (`docs/records/WHATSAPP-TEMPLATES.md`):
   - Every template's name, category (utility), language (`en`; Arabic marked "later"), body, variables with samples, buttons, the decision it comes from, and its Meta status.
   - Customer templates: `spot_quotation_attached`, `spot_need_details`, `spot_quotation_follow_up`.
   - Staff templates: one per staff-line kind in the 4.4 table, plus `spot_more_updates`.
   - A `wa_template` table, synced from `message_template_status_update`, `message_template_quality_update` and `template_category_update`. A RED, paused or re-classified template, or an `account_update` restriction, switches template sending off until the Admin looks.
2. **The Meta stand-in:** a fake Graph API and webhook sender, like `E2E_FAKE_SEND`, allowed only with a flag and never in production. It:
   - accepts sends and media uploads;
   - returns wamids;
   - emits signed webhooks (text, media, button taps, statuses, edits, revokes, template status, `account_update`);
   - approves or rejects templates on command;
   - drives the browser tests and a local demo.
3. **The Admin's connection screen:** connect a line (direct route), on/off, retention, health ("no webhook for N working hours"), quality and limit, and template status. It replaces "WhatsApp comes later".
4. **END-CHECKLIST items** (the main session edits that file):
   - park 10.10 (Tech Provider) per the order;
   - 10.12: two numbers, Cloud API only, not on any phone app; choose Meta local storage (UAE) **at registration**;
   - 10.3: per-connection records instead of single `WA_*`;
   - 7.6: English templates first, Arabic later, and drop `quote_expiring`;
   - add: the Owner approves the consent text (WHATSAPP-INBOX 13);
   - add: a payment method on file in Meta's Billing Hub;
   - add: the billing currency chosen at account creation;
   - add: re-check the rates after 1 Jan 2027;
   - keep 5.5 (lawyer) as a launch gate for any customer chat text reaching the model (N3).
5. **The batch-4 grouped recording run (W6):** the planner set again (choice 11) and the chat-reader fixtures, with the count and cost stated first, inside the batch cap.

---

## 4. Needs the owner (not settled; each changes what is stored or what the model reads, and no decision covers it)

| # | Question | Why it is open | What 4.3 does meanwhile |
|---|---|---|---|
| N1 | **Media files** (photos, documents, voice notes) kept, sealed, for the same days as the text? **SETTLED by the owner, 8 Dec 2026:** "kept like message text under decision 33: encrypted, 30 days (the Admin's 7 to 90), then deleted; malware-scanned; shown in the chat. With the direct route there is no phone app to open them on. A photo or document is read only when a person asks, through round 4.1. Voice notes can be played, not transcribed." | Was open: decision 33 covers "message text" only. | Built in round 4.3: `wa_media` (migration 0070), downloaded once by the worker, scanned with the partner-reply files' scanner, sealed in the object store, shown in the chat, read only on a person's press, deleted by the purge with its message (WHATSAPP-INBOX 8). |
| N2 | **The customer number record** (`wa_party`: number sealed plus HMAC, BSUID, profile name, link to a contact, opt-in, STOP): how long is it kept? | The order requires a recorded opt-in and "never after the customer said stop". Both must outlive the 30 days, or a stop is forgotten. Decision 33 does not cover the number or the profile name. | A party with an opt-in, a STOP or a confirmed contact link is kept, sealed, while the company exists. A party with none of these is deleted with its last message. This is an interim reading, marked pending. |
| N3 | **The model reads RFQ chats in production before the lawyer's reading** of Meta terms 4.1(b) and 4.7 (END-CHECKLIST 5.5 says "until the answer, customer WhatsApp text stays out of the model"). | The order says the model reads RFQ chats. END-CHECKLIST 5.5 says not until the lawyer answers. | Builds the reading. Development uses synthetic fixtures and replay only. The customer line ships switched off (the Admin's on/off), and the main session asks the owner whether 5.5 must be ticked before it is switched on. |

---

## 5. The Aqeel task table (staff line)

"Button" means a confirm button on WhatsApp as in 4.4 step 4. Role limits are exactly those of the web app. A Manager can use only the rows marked "Manager: yes".

| # | Task (tool) | Possible on WhatsApp | Why |
|---|---|---|---|
| 1 | `find_rfqs` | yes | A read, under the person's own visibility. Manager: yes (their coordinators' RFQs, no unassigned). |
| 2 | `rfq_status` | yes | A read. Manager: yes. |
| 3 | `what_needs_me` | yes | A read. For a Manager it lists the approval requests waiting on them. |
| 4 | `partners_not_replied` | yes | A read, with no money. Coordinator only. |
| 5 | `explain_why` | yes | It returns stored reasons only, with no money. Coordinator only. |
| 6 | `partner_response_times` | yes | Counts and hours, with no money. Coordinator only. |
| 7 | `past_partner_quotes` | only where prices are allowed | The partner rate is cost. When prices are off the answer is "Prices are shown in the app" with a link. |
| 8 | `outcome_stats` | yes (value stripped unless prices are allowed) | Counts are not money. Coordinator only. |
| 9 | `time_to_quote` | yes | Hours. Coordinator only. |
| 10 | `rfq_money` | only where prices are allowed | Cost, markup and price. Manager: yes when allowed (a Manager sees cost and markup in the app). |
| 11 | `read_partner_reply` | only where prices are allowed | The text can hold rates. When prices are off, the untrusted text is dropped as built (`ask.ts:150`). |
| 12 | `read_customer_mail` | yes | A read of RFQ mail the person may open in the app. The turn is tainted, so no card follows. |
| 13 | `guide_help` | yes | Guides only. |
| 14 | `open_screen` | yes | A link into MARSA. |
| 15 | `prepare_customer_questions` | yes, by button | It writes a draft and nothing leaves. Sending it stays in MARSA, with a link. |
| 16 | `prepare_reminder` | yes, by button | As 15. |
| 17 | `prepare_partner_followup` | yes, by button | As 15. The note is the person's own words. |
| 18 | `prepare_cover_note` | yes, by button (no preview unless prices are allowed) | The preview holds the price. |
| 19 | `prepare_rfq_from_text` | yes, by button | Forwarded or typed text is read and shown, then "Create RFQ" (the `create_rfq` card). Nothing is created before the tap (C17). |
| 20 | `propose_send` | **no** | The order: sending a prepared mail stays in MARSA (an alert and a link). Decision 5. |
| 21 | `propose_claim` | yes, by button | A job action by confirm card (decision 11). |
| 22 | `propose_pass_on` | yes, by button | As 21. |
| 23 | `propose_extend_deadline` | yes, by button | As 21. |
| 24 | `propose_outcome` | yes, by button | As 21. Won and lost go through the normal outcome route. |
| 25 | `list_my_choices` | yes | The person's own answers. Manager: yes (round 5.0: a Manager's own answers are the two WhatsApp updates of decision 51). |
| 26 | `propose_choice_change` | yes, by button | Decisions 18 and 51 ("changed by asking Aqeel"). This includes choice 11, the WhatsApp follow-up, and (round 5.0) the WhatsApp updates. Manager: yes, for a Manager's own two updates only (the card refuses any other choice). |
| - | Manager: approve or decline a request (not a tool; a button on the alert) | only where prices are allowed; otherwise an alert and a link | The order. The terms shown are money. |
| - | The Never list (confirm a markup, choose a price, sanctions decision, lane review, payment terms, settings, delete, send directly, change a recipient) | no | `never.ts`, unchanged. |

---

## 6. Other findings

- **F1 (code against decision 70, outside WhatsApp; for the main session).** The gateway's header (`packages/llm/src/gateway.ts:12-13`) still says "the images and documents of a vision call go as they are: third-batch ruling". Decision 70 now requires text to be taken out locally first, text PDFs never to be sent as images, and names and contact details in scanned images to be blacked out first. No local reader with blacking out exists, and ROADMAP has no round for decision 70. This round does not fix it. The WhatsApp "Read" button depends on it (C21).
- **F2.** The `whatsapp_prices_enabled` column exists (0027) but no route or screen sets it. Round 4.4 adds the Owner's switch.
- **F3.** The structural test "approvals send nothing and Aqeel never approves" needs a narrow change in 4.4 (C5). The change and its reason go in the 4.4 round report.
- **F4.** The ask-once choice list grows to 11. `catalogue.ts:22-27` (`CHOICE_GLOSS`) needs a gloss for `whatsapp_follow_up`, and the planner prompt is recorded again.
- **Launch gates (manual, not decisions):** END-CHECKLIST 5.5 (lawyer), the template approvals, the display names, business verification of the company, and Meta local storage chosen at registration.

## 7. Defaults taken (logged in REVIEW-LATER.md, round 4.2)

These are the plan's defaults where no decision overrides them, plus the small defaults this reconciliation needed:
- grouping quiet time, 2 minutes (Q11);
- data region UAE at registration (Q12);
- billing currency (Q15);
- the company's business verification (Q16, the company only);
- the opt-in recorded by a person, with the consent text for the Owner to approve (Q9);
- who sees a chat (Q10);
- the unknown-number Possible RFQ;
- one row per RFQ bunch and one ordinary chat row;
- reply rights on ordinary chats;
- the inside-window quotation body;
- the need-details template use;
- the follow-up template behaviour and wording;
- English-only templates;
- STOP words;
- no footer on WhatsApp;
- Manager Aqeel on WhatsApp only;
- the staff line when Aqeel is off;
- the decline reason flow;
- the approval-button rule applied to all three approval kinds;
- the alert limits and per-kind templates;
- silence for wrong codes;
- the WhatsApp card mechanics;
- the stand-in in 4.5 and the in-test fakes in 4.3 and 4.4;
- the media size caps;
- no voice transcription;
- the profile name shielded;
- the sanctions alert as reference only;
- RFQ-chat signals of decision 37 not in 4.3.
