# Batch 4 report (8 Dec 2026)

Rounds 4.0 to 4.5 are committed on `main` (reports `ROUND-4.0.md` to `ROUND-4.5.md` in this folder). Decisions 67 to 70 were added first (`544be0a`). Every round had a fresh read-only review agent (W3), most more than once; every blocking finding was fixed and reviewed again before its commit; one pipeline run per commit tree (earlier stopped or failed runs are named in the round reports). Pipeline at the last round commit (`217ea9a`): unit 3283 tests, Arabic gate 8, evals OK, db 1566 tests, browser 421 passed 4 skipped (en full; ar short check); each round backed up with the verify exit code 0. Rounds 4.1 and 4.3 were built in parallel and committed in order (each kept out of the other's commit). The owner's W10 addition (one verifying re-recording after a fix, inside the cap) and W10 clarification (a read-only tool in the person's own scope is listed, not a stop) are in CLAUDE.md and the recording skill.

## Each round in five lines
- **4.0 Follow-ups from batch 3** (`98db450`). Coverage: a "No" makes the option incomplete at once, states the exclusion and marks the comparison again; "Lowest price, coverage not confirmed"; our tariff never fills a destination the partner's price reaches; places match exactly or by a confirmed alias; proposal C only ever gives a stop-short reading; a test for each case A to H. Cargo: the 8 blind mails explained, three general gate rules, the model on every RFQ mail, dangerous goods and temperature merged like the other facts (**what the product shows: 50 → 68 of 81, 0 shown wrong**). Learning: rule 7 (b) "Confirmed by arithmetic", the second reading of an image, the "far from earlier confirmed quotes" flag (flags only). Name shield: legal-form companies, every domain, phones after phone words, ids and amounts never touched. Review blocked once (proposal C on the text path; part-name matching): fixed.
- **4.1 Local reading before the model, decision 70** (`59aff45`). Text PDFs go as shielded text; every image is read locally first (Tesseract, English and Arabic, on our server, nothing sent outside; tested with the network blocked); names, emails and phones found are blacked out with their placeholder written in the box and restored like text; boxes are cut around amounts, ids and dates (never covered); only kinds and counts stored. Measured on 22 cases and 10 planted pages (91 names): **fields right 216 → 215, no money figure wrong, no name restored wrongly; 60 hidden, 7 partly visible, 24 still readable**, stated in the guides and END-CHECKLIST ("hidden where they can be read locally, not always"). Stopped three times (W4/W10), finished on the owner's rulings; review four passes.
- **4.2 WhatsApp plans reconciled** (`9a1e7ee`). WHATSAPP-INBOX.md and AQEEL.md's WhatsApp part against decisions 1 to 70: 24 conflicts corrected; the Aqeel task table; three owner items (N1 media, N2 the number record, N3 the model reading chats in production; N1 since ruled); build order for 4.3 to 4.5.
- **4.3 The customer line** (`936662b`). Chats in the one inbox; RFQ chats with tag, pane and Needs me; the model only for RFQ chats, shielded; text and files sealed for the retention days, malware-scanned, purged with no orphans; a person writes every reply; the 24-hour window; templates only approved, with an opt-in, never after STOP (also while the line is off); the quotation with Accept and Ask a question through the one Send route, Accept handled like a plain yes; choice 11 (planner v7, re-recorded); Managers get no chat; the mail hourly limit per person. Stopped once (pe31, ruled a stale expectation); review three passes.
- **4.4 The staff line** (`c783080`). Link by code (coordinators and Managers; unlinked numbers get silence); Aqeel with the same planner, frozen catalogue and the person's own scope (no prompt change); every task by a confirm button through the app's own routes; propose_send never (a prepared mail stays in MARSA); Manager approvals by button only with the Owner's prices switch on; alerts per ALERTS-QUIET with the staff templates; the sanctions alert never; with Aqeel off no lookups or tasks. Review two passes.
- **4.5 Templates record, Meta stand-in, grouped run** (`217ea9a`). WHATSAPP-TEMPLATES.md (3 customer and 16 staff templates to submit, all UTILITY, English; the sanctions template never sent or submitted; nothing submitted to Meta); a test-only stand-in for Meta running both lines end to end; hardened Meta file downloads; the Admin's connection screen (secrets sealed, a line on only after a sync); END-CHECKLIST 10.13 lists what cannot be tested without Meta. Review three passes.

## Stops and why
- **Round 4.1, W4/W10, three times:** (1) the measurement's limit: fields right fell 216 → 206 when party names were blacked out: the owner chose the placeholder in each box; (2) two names restored wrongly after the re-measure (a noisy OCR pass joining two columns; an Arabic name in the OCR's spelling): fixed and verified on the owner's word, with the W10 addition and the 4.1 cap raised to USD 3.00; (3) the third review's protected-words rule refused 9 to 13 images (fields 208 → 148 on replay): the owner chose "never cover a figure, never refuse the image".
- **Round 4.3, W4/W10, once:** planner case pe31 called a read-only tool the case did not expect: the owner ruled the expectation stale and clarified W10.
- No other stop.

## Scoreboard (replay, no live cost)

| eval | end of batch 3 | end of batch 4 |
|---|---|---|
| sorter A / B / C / D | 40 / 40 / 39 / 38 | 40 / 40 / 39 / 38 |
| enquiry | 82/82 | 82/82 |
| mail-classify, plain-request | 7/7, 1/1 | 7/7, 1/1 |
| customer-answer | 40/40 | 40/40 |
| mood-read | 28/29 | 28/29 |
| partner-quote (vs recorded) | 57/57 | 57/57 |
| partner-quote-fresh | 10/30 | 11/30 |
| partner-quote-heldout | 5/25 | 5/25 |
| partner-quote-blind | 16/30 (money wrong 0; stop-short read as reaching 0) | 16/30 (the same) |
| vision-read (fields) | 142/167 | 142/167 (now on blacked-out images) |
| **vision-second-read** (new) | - | **37/48** |
| aqeel-plan | 133/133 | 133/133 (planner v7) |
| aqeel-answer | 120/122 | 120/122 |
| aqeel-guide-real-wording | 3/5 | 3/5 |
| aqeel-polish | 19/20 | 19/20 |
| plain-request-aqeel | 10/10 | 10/10 |
| cargo-facts-blind (rules) | 57/81 | 57/81 |
| cargo-facts-merged | 77/81 | 77/81 |
| **cargo-facts-product** | 50/81 | **68/81**, 0 shown wrong |
| **whatsapp-chat-read** (new) | - | **104/119** |
| local reading (32 images, `LOCAL-READ-MEASURE.md`) | - | fields 216 → 215; 91 planted names: 60 hidden, 7 partly visible, 24 still readable |

## Click count and screen changes (one basis: the claim counts until it is truly gone; `click-count.spec.ts`)

| Case | Clicks, batch 3 | Clicks, batch 4 | Screen changes, batch 4 |
|---|---|---|---|
| (a) plain, known customer, text replies | 7 | 7 | **0** |
| (b) new customer | 8 | 8 | **0** |
| (c) reply is a scanned image | 8 | 8 | **0** |
| (d) customer revises after the first quotation | 6 | 6 | **0** |

## Model spend
- **Round 4.0:** USD 0.63 (118 calls: the shield re-keys and the shielded-versus-unshielded comparison), counted against the batch's grouped cap.
- **Round 4.1:** USD 2.59 of its own cap (USD 2.00, raised by the owner to USD 3.00; six runs, 155 calls).
- **Round 4.3:** USD 0.012 (the planner set again, 133 calls), grouped cap.
- **Round 4.5:** USD 0.004 (the grouped run: 17 calls; every other eval needed 0), grouped cap.
- Pre-flights: about USD 0.0003.
- **Batch 4 total: about USD 3.24** (grouped cap USD 3.00: about USD 0.65 used; round 4.1: about USD 2.59 of USD 3.00). No cap was passed; no call was refused.

## Open for the owner (full list: `docs/records/REVIEW-LATER.md`, the "FOR THE OWNER" and "OWNER DECISION" rows; each round report's owner list)
1. **Name shield, before the customer line goes on (decision 28): a name written after "Regards," on the same line reaches the model** (eval chat wa07; no record, legal form or phone word to find it). The shield is shared, so the same probably holds for RFQ email. A new rule changes what the model reads and re-keys recordings.
2. **WhatsApp production gates:** N3 (the model reading customer chats before the lawyer's answer: the lines ship switched off, END-CHECKLIST 5.5); N2 (how long a customer number record is kept); a STOP sent while the line is off from a number not yet held is dropped (keep a keyed hash?); a free-text reply on an RFQ chat runs no sanctions guard (mail inbox replies run none either); pe31 and the Possible RFQs filter.
3. **Staff line:** approval buttons and "Show the request" still work while Aqeel is off; the per-kind alert switches are on the account page, not ask-once (decision 51); which figures a Manager sees with prices on; short-lived sealed text on confirm buttons.
4. **Coverage and price** (round 4.0): with a "No", our tariff can stay in the cost while the quotation says "Destination charges not included"; a reaching rate with no tariff line still leaves the destination "missing"; the far flag uses quotes on RFQs the viewer may not see.
5. **Cargo:** dangerous-goods and reefer marks off until a person sets them when the two readings differ (partner requests then do not say "dangerous goods"; nothing holds Send); the sorter turns some of the blind mails away first; cb18 and cb21 need a prompt change; our own domain stays shielded (the 3.3 and 4.0 orders differ).
6. **Local reading:** names in stamps, handwriting and letterheads often stay readable (24 of 91 planted); the review's residuals (REVIEW-LATER "4.1 W3 (4th pass)").
7. **Manual (END-CHECKLIST):** the Meta account, the two numbers, template submission (19 templates) and approval, the consent text, payment and billing, the items that cannot be tested without Meta (10.13); the AI-written Arabic (`docs/LATER-ARABIC.md`), now including the WhatsApp screens.

Checked against DECISIONS.md: decisions 67 to 70 added and built where ordered (67 two lines, direct connection only, coexistence parked; 68 the quotation with Accept and Ask a question, Accept as a plain yes; 69 the customer templates word for word and the follow-up switch; 70 the local reading, text PDFs as text, names blacked out first, with its stated limit); 5, 12, 13, 19, 22, 28, 32, 33, 40, 42, 45, 47, 49, 51, 52, 57, 60 to 63 met; nothing is sent by itself; nothing reaches a customer or partner from WhatsApp without a person's press in MARSA; the conflict with decision 28 found by the new eval (wa07) is listed for the owner.
