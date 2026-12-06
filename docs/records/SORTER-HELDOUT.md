# The held-out test of the sorter (F1)

Written 5 Dec 2026. The sorter is `packages/intake/src/sort/` (rules first, decision 32). The fixtures are `packages/intake/test/fixtures/sort-heldout/` (set A and set B, 40 mails each, with the mailbox kind, the language and the context of each mail), written BLIND by another agent: the expected labels were fixed before any run and are NOT edited here (where a label looks wrong or conflicts with a documented design it is listed under "Disagreements", not changed).

**Set B verdict: 0 RFQs were sorted as ordinary (the stop rule was more than 2). 0 ordinary mails were sorted as an RFQ. All 23 expected RFQs were sorted RFQ in both sets.** Set B: 32 of 40 as expected; the 8 others are listed below.

## How it is run

- `packages/intake/test/sort-heldout.unit.test.ts` (set A: a regression with the achieved result pinned; set B: informational, it never fails the suite) and `tools/scripts/sort-heldout-report.ts` (`pnpm exec tsx tools/scripts/sort-heldout-report.ts a` or `b`) print the tables. The shared code is `packages/intake/test/fixtures/sort-heldout-run.ts`.
- Each mail goes through `sortMail`, the ONE function the intake (`sortInbound`) and the list route (`marksForPage`) both call, with the inputs those two build: the facts (the fixture's mailbox kind; the mailbox address is the mail's first recipient; sender; subject; file names; the bulk headers read as `toInbound` reads them), the lookups (conversation links by the same hashes, `linkKeys`; known customer and partner senders; colleagues by the company's domains) and the body. Only the SOURCE of the lookups differs (the fixture's `context` instead of the database). The sorter never sees attachment text.
- Classes: **RFQ** = `rfq_linked` from anyone but a known partner, or a mail the rules settle (`settled`); **PARTNER_REPLY** = `rfq_linked` AND the sender is a known partner (how the intake tells it: the linked-mail hook finds the sender is a partner); **POSSIBLE_RFQ** = a sign no path settles, quiet bulk marks included; **ORDINARY** = `none`.
- The places: this repository holds no copy of the UN/LOCODE table that production reads (about 100,000 places), so the harness uses a general list of about 250 busier ports, airports and cities (`sort-heldout-places.ts`), written before any held-out mail was read. A route to a place missing from it is invisible to the harness although production would know it.
- The unit test also runs set B (it prints only with `SORT_HELDOUT_PRINT=1`) so that the suite notices a crash; its result is never an assertion.

## What was done, in order

1. The F2 definition of "settled" (the paths in `docs/records/INBOX-3B.md` section 1) was written first, then **set A was run once, untouched** (table A before, below).
2. The rules were fixed against **set A only** (rule changes below, each general: no fixture string or id appears in the code).
3. Set A was run again (table A after).
4. **Set B was run once, untouched** (the report script, read for the first time). No rule was changed after the set A fixes, before or after it. (The informational unit test, when it was first written, also executed set B once and printed nothing; no number from it was seen.)

## Rule changes made against set A (one line each: what, and why it is general)

1. Arabic-Indic digits are turned into plain ones before cargo figures are looked for, and cargo units now include pieces, pallets, trucks, containers and the Arabic units (طن, طبلية, شاحنة, حاوية, قدم, صندوق): every Arabic mail writes its numbers that way, so no figure was ever seen.
2. More asks of us are recognised, English and Arabic ("what is/would ... cost", "how much is", "your price/rate", "can you help/handle/arrange", "who can help", "need/want to ship or move", "ما هو سعركم", "كم تكلفة", "تفيدونا بالتكلفة", "نبغى نشحن", "تقدرون"): a customer who does not write the word "quote" still asks.
3. "enquiry" and "inquiry" are asks.
4. "quote", "quotation", "enquiry", "rfq" and "عرض سعر" are asks and no longer also shipping words: counting one word twice made every bare "please quote" settle as an RFQ with nothing to read in it. Shipping words are now only the nouns of moving cargo.
5. Mail ABOUT cargo that is not a request (a status or arrival notice, tracking, a job application, a supplier's offer of its own services, an invoice; English and Arabic) with no ask anywhere in it is ordinary (`not_a_request`, subject first, the body only for the ask): they all share the words of a request and none of its intent.
6. A known freight partner never settles a new RFQ: a partner is not a customer, whatever its mail is about (this also stops a partner's rate offer from making an RFQ).
7. A mail that only points back to an earlier shipment ("same as before", "نفس السابق") with no route and no cargo figures is not settled: a person says which shipment.
8. An unsubscribe line in the body now makes a mail with only a weak sign ordinary (before it was ignored whenever the subject had a sign): a newsletter is a newsletter wherever the word is.
9. A known customer needs two request signs (shipping words, a route, cargo figures, an ask), not one, to settle ("known_customer_request"); a known customer whose file is named as a request ("طلب_شحن.pdf", "RFQ.pdf") settles ("known_customer_file"): the file is read at the click, never by the sorter.

## Set A, before the rules were fixed (first run, untouched)

```
SET A (40 mails)
  ALL  (22/40 as expected)
    expected \ sorted            RFQ  POSSIBLE_RFQ PARTNER_REPLY      ORDINARY
    RFQ                           18             5             0             0
    POSSIBLE_RFQ                   1             0             0             1
    PARTNER_REPLY                  3             0             0             0
    ORDINARY                       1             7             0             4
  COMMON mailbox  (10/20 as expected)
    expected \ sorted            RFQ  POSSIBLE_RFQ PARTNER_REPLY      ORDINARY
    RFQ                            9             4             0             0
    POSSIBLE_RFQ                   1             0             0             1
    ORDINARY                       0             4             0             1
  PERSONAL mailbox  (12/20 as expected)
    expected \ sorted            RFQ  POSSIBLE_RFQ PARTNER_REPLY      ORDINARY
    RFQ                            9             1             0             0
    PARTNER_REPLY                  3             0             0             0
    ORDINARY                       1             3             0             3
  language en, common mailbox  (6/9 as expected)
    expected \ sorted            RFQ  POSSIBLE_RFQ PARTNER_REPLY      ORDINARY
    RFQ                            6             1             0             0
    POSSIBLE_RFQ                   1             0             0             0
    ORDINARY                       0             1             0             0
  language en, personal mailbox  (6/11 as expected)
    expected \ sorted            RFQ  POSSIBLE_RFQ PARTNER_REPLY      ORDINARY
    RFQ                            5             0             0             0
    PARTNER_REPLY                  2             0             0             0
    ORDINARY                       1             2             0             1
  language ar, common mailbox  (4/11 as expected)
    expected \ sorted            RFQ  POSSIBLE_RFQ PARTNER_REPLY      ORDINARY
    RFQ                            3             3             0             0
    POSSIBLE_RFQ                   0             0             0             1
    ORDINARY                       0             3             0             1
  language ar, personal mailbox  (6/9 as expected)
    expected \ sorted            RFQ  POSSIBLE_RFQ PARTNER_REPLY      ORDINARY
    RFQ                            4             1             0             0
    PARTNER_REPLY                  1             0             0             0
    ORDINARY                       0             1             0             2

EVERY MISMATCH (id, mailbox, language, kind, expected, sorted, the rule that fired):
  A06   common   ar clear_rfq          expected RFQ           sorted POSSIBLE_RFQ  rule sign_unsettled  signs [known_customer, shipping_words, route]
  A08   personal ar vague_subject_rfq  expected RFQ           sorted POSSIBLE_RFQ  rule sign_unsettled  signs [known_customer, shipping_words, route]
  A09   common   en vague_subject_rfq  expected RFQ           sorted POSSIBLE_RFQ  rule body_words  signs [shipping_words, route]
  A10   common   ar vague_subject_rfq  expected RFQ           sorted POSSIBLE_RFQ  rule body_words  signs [shipping_words, route]
  A12   common   ar attachment_rfq     expected RFQ           sorted POSSIBLE_RFQ  rule sign_unsettled  signs [known_customer, shipping_words]
  A24   personal en partner_reply      expected PARTNER_REPLY sorted RFQ           rule known_sender [strong_signs]  signs [known_partner, cargo_figures, price_ask]
  A25   personal ar partner_reply      expected PARTNER_REPLY sorted RFQ           rule known_sender [strong_signs]  signs [known_partner, cargo_figures, price_ask]
  A26   personal en partner_reply      expected PARTNER_REPLY sorted RFQ           rule known_sender [strong_signs]  signs [known_partner, shipping_words, price_ask]
  A27   common   en newsletter         expected ORDINARY      sorted POSSIBLE_RFQ  rule bulk_header_sign  signs [shipping_words]
  A28   common   ar newsletter         expected ORDINARY      sorted POSSIBLE_RFQ  rule sign_unsettled  signs [shipping_words, route]
  A29   personal en invoice            expected ORDINARY      sorted RFQ           rule body_words [strong_signs]  signs [shipping_words, route, cargo_figures, invoice_words]
  A30   common   ar invoice            expected ORDINARY      sorted POSSIBLE_RFQ  rule weak_in_common_mailbox  signs [invoice_words]
  A32   personal ar status_update      expected ORDINARY      sorted POSSIBLE_RFQ  rule sign_unsettled  signs [shipping_words, route]
  A33   personal en status_update      expected ORDINARY      sorted POSSIBLE_RFQ  rule sign_unsettled  signs [shipping_words]
  A37   personal en not_rfq_lookalike  expected ORDINARY      sorted POSSIBLE_RFQ  rule sign_unsettled  signs [shipping_words]
  A38   common   ar not_rfq_lookalike  expected ORDINARY      sorted POSSIBLE_RFQ  rule sign_unsettled  signs [shipping_words]
  A39   common   en ambiguous          expected POSSIBLE_RFQ  sorted RFQ           rule body_words [strong_signs]  signs [known_customer, shipping_words, price_ask]
  A40   common   ar ambiguous          expected POSSIBLE_RFQ  sorted ORDINARY      rule no rule matched (body_words found nothing)  signs []

RFQs SORTED AS ORDINARY: 0
ORDINARY SORTED AS RFQ: 1
  A29 personal en invoice: body_words [strong_signs] signs [shipping_words, route, cargo_figures, invoice_words]
```

## Set A, after (the regression pinned in `sort-heldout.unit.test.ts`)

```
SET A (40 mails)
  ALL  (35/40 as expected)
    expected \ sorted            RFQ  POSSIBLE_RFQ PARTNER_REPLY      ORDINARY
    RFQ                           23             0             0             0
    POSSIBLE_RFQ                   0             2             0             0
    PARTNER_REPLY                  0             3             0             0
    ORDINARY                       0             2             0            10
  COMMON mailbox  (18/20 as expected)
    expected \ sorted            RFQ  POSSIBLE_RFQ PARTNER_REPLY      ORDINARY
    RFQ                           13             0             0             0
    POSSIBLE_RFQ                   0             2             0             0
    ORDINARY                       0             2             0             3
  PERSONAL mailbox  (17/20 as expected)
    expected \ sorted            RFQ  POSSIBLE_RFQ PARTNER_REPLY      ORDINARY
    RFQ                           10             0             0             0
    PARTNER_REPLY                  0             3             0             0
    ORDINARY                       0             0             0             7
  language en, common mailbox  (8/9 as expected)
    expected \ sorted            RFQ  POSSIBLE_RFQ PARTNER_REPLY      ORDINARY
    RFQ                            7             0             0             0
    POSSIBLE_RFQ                   0             1             0             0
    ORDINARY                       0             1             0             0
  language en, personal mailbox  (9/11 as expected)
    expected \ sorted            RFQ  POSSIBLE_RFQ PARTNER_REPLY      ORDINARY
    RFQ                            5             0             0             0
    PARTNER_REPLY                  0             2             0             0
    ORDINARY                       0             0             0             4
  language ar, common mailbox  (10/11 as expected)
    expected \ sorted            RFQ  POSSIBLE_RFQ PARTNER_REPLY      ORDINARY
    RFQ                            6             0             0             0
    POSSIBLE_RFQ                   0             1             0             0
    ORDINARY                       0             1             0             3
  language ar, personal mailbox  (8/9 as expected)
    expected \ sorted            RFQ  POSSIBLE_RFQ PARTNER_REPLY      ORDINARY
    RFQ                            5             0             0             0
    PARTNER_REPLY                  0             1             0             0
    ORDINARY                       0             0             0             3

EVERY MISMATCH (id, mailbox, language, kind, expected, sorted, the rule that fired):
  A24   personal en partner_reply      expected PARTNER_REPLY sorted POSSIBLE_RFQ  rule sign_unsettled  signs [known_partner, cargo_figures, price_ask, shipping_words, route]
  A25   personal ar partner_reply      expected PARTNER_REPLY sorted POSSIBLE_RFQ  rule sign_unsettled  signs [known_partner, cargo_figures, price_ask]
  A26   personal en partner_reply      expected PARTNER_REPLY sorted POSSIBLE_RFQ  rule sign_unsettled  signs [known_partner, shipping_words, cargo_figures, price_ask]
  A27   common   en newsletter         expected ORDINARY      sorted POSSIBLE_RFQ  rule bulk_header_sign  signs [shipping_words]
  A30   common   ar invoice            expected ORDINARY      sorted POSSIBLE_RFQ  rule weak_in_common_mailbox  signs [invoice_words]

RFQs SORTED AS ORDINARY: 0
ORDINARY SORTED AS RFQ: 0
```

Set A after: 35 of 40. The five that remain: A24, A25, A26 (partner replies: see "Partner replies" below), A27 (a newsletter with a List-Unsubscribe header and a sign in the subject: the owner-accepted quiet mark, class POSSIBLE_RFQ in this mapping, never stored), A30 (an invoice in the common mailbox: rule `weak_in_common_mailbox`).

## Set B (run once, untouched)

```
SET B (40 mails)
  ALL  (32/40 as expected)
    expected \ sorted            RFQ  POSSIBLE_RFQ PARTNER_REPLY      ORDINARY
    RFQ                           23             0             0             0
    POSSIBLE_RFQ                   0             1             0             1
    PARTNER_REPLY                  0             3             0             0
    ORDINARY                       0             4             0             8
  COMMON mailbox  (18/20 as expected)
    expected \ sorted            RFQ  POSSIBLE_RFQ PARTNER_REPLY      ORDINARY
    RFQ                           14             0             0             0
    ORDINARY                       0             2             0             4
  PERSONAL mailbox  (14/20 as expected)
    expected \ sorted            RFQ  POSSIBLE_RFQ PARTNER_REPLY      ORDINARY
    RFQ                            9             0             0             0
    POSSIBLE_RFQ                   0             1             0             1
    PARTNER_REPLY                  0             3             0             0
    ORDINARY                       0             2             0             4
  language en, common mailbox  (8/9 as expected)
    expected \ sorted            RFQ  POSSIBLE_RFQ PARTNER_REPLY      ORDINARY
    RFQ                            6             0             0             0
    ORDINARY                       0             1             0             2
  language en, personal mailbox  (6/11 as expected)
    expected \ sorted            RFQ  POSSIBLE_RFQ PARTNER_REPLY      ORDINARY
    RFQ                            5             0             0             0
    POSSIBLE_RFQ                   0             0             0             1
    PARTNER_REPLY                  0             2             0             0
    ORDINARY                       0             2             0             1
  language ar, common mailbox  (10/11 as expected)
    expected \ sorted            RFQ  POSSIBLE_RFQ PARTNER_REPLY      ORDINARY
    RFQ                            8             0             0             0
    ORDINARY                       0             1             0             2
  language ar, personal mailbox  (8/9 as expected)
    expected \ sorted            RFQ  POSSIBLE_RFQ PARTNER_REPLY      ORDINARY
    RFQ                            4             0             0             0
    POSSIBLE_RFQ                   0             1             0             0
    PARTNER_REPLY                  0             1             0             0
    ORDINARY                       0             0             0             3

EVERY MISMATCH (id, mailbox, language, kind, expected, sorted, the rule that fired):
  B24   personal en partner_reply      expected PARTNER_REPLY sorted POSSIBLE_RFQ  rule sign_unsettled  signs [known_partner, price_ask]
  B25   personal en partner_reply      expected PARTNER_REPLY sorted POSSIBLE_RFQ  rule sign_unsettled  signs [known_partner, cargo_figures, price_ask, shipping_words]
  B26   personal ar partner_reply      expected PARTNER_REPLY sorted POSSIBLE_RFQ  rule sign_unsettled  signs [known_partner, price_ask]
  B28   common   ar newsletter         expected ORDINARY      sorted POSSIBLE_RFQ  rule bulk_header_sign  signs [shipping_words]
  B29   common   en invoice            expected ORDINARY      sorted POSSIBLE_RFQ  rule weak_in_common_mailbox  signs [invoice_words]
  B31   personal en status_update      expected ORDINARY      sorted POSSIBLE_RFQ  rule bulk_header_sign  signs [shipping_words]
  B35   personal en meeting_invite     expected ORDINARY      sorted POSSIBLE_RFQ  rule body_words  signs [shipping_words]
  B39   personal en ambiguous          expected POSSIBLE_RFQ  sorted ORDINARY      rule no rule matched (body_words found nothing)  signs []

RFQs SORTED AS ORDINARY: 0
ORDINARY SORTED AS RFQ: 0
```

### The RFQs sorted ORDINARY in set B: none (0 of 23). The ordinary mails sorted RFQ: none.

### Every mismatch in set B and the rule that fired

| id | mailbox, language, kind | expected | sorted | rule |
|---|---|---|---|---|
| B24 | personal, en, partner reply | PARTNER_REPLY | POSSIBLE_RFQ | `sign_unsettled` (known_partner, price_ask): not linked, see below |
| B25 | personal, en, partner reply | PARTNER_REPLY | POSSIBLE_RFQ | `sign_unsettled`: not linked |
| B26 | personal, ar, partner reply | PARTNER_REPLY | POSSIBLE_RFQ | `sign_unsettled`: not linked |
| B28 | common, ar, newsletter | ORDINARY | POSSIBLE_RFQ | `bulk_header_sign` (List-Unsubscribe, List-Id, Precedence bulk and a shipping word in the subject): the quiet mark |
| B29 | common, en, invoice | ORDINARY | POSSIBLE_RFQ | `weak_in_common_mailbox` (invoice words in the common mailbox) |
| B31 | personal, en, status update | ORDINARY | POSSIBLE_RFQ | `bulk_header_sign` (Auto-Submitted and a shipping word in the subject): the quiet mark |
| B35 | personal, en, meeting invitation | ORDINARY | POSSIBLE_RFQ | `body_words`: the calendar text carries the company's own address "fastlane-freight.example", and "freight" in an address counts as a shipping word (a general weakness of the shipping-word rule: not tuned) |
| B39 | personal, en, ambiguous | POSSIBLE_RFQ | ORDINARY | no rule matched: "do you ship to Mombasa?" has no ask the rules know ("can you ship" is one, "do you ship" is not) and no sign |

## Partner replies (A24 to A26, B24 to B26): not a sorter fault, but the harness cannot link them

The three partner replies of each set answer a rate request WE sent ("In-Reply-To: <rate-req-...-p1@fastlane-freight.example>"). The fixture's `existingRfqThreadMessageIds` holds only the customer-side mails of the RFQs, never the rate requests we sent, so the conversation cannot be linked from the context given. In production MARSA stores the Message-ID of every mail it sends (`rfq_mail_link`, `rfq_mail_ref`, role `sent`) and the reply links. A mail sent by hand from Outlook has no stored id. The sorter now at least never turns such a mail into a new RFQ (rule change 6): it stays a Possible RFQ. Owner: should an unlinked reply from a known partner to a Message-ID on OUR OWN domain count as a partner reply? (It would be a new rule: nothing is built for it.)

## Disagreements between a label and a documented design (not changed)

- **Bulk mail with a sign in the subject** (A27, B28, B31): the owner-accepted detail ("Quiet mark for bulk mail", `docs/DECISIONS.md`) makes it a quiet "probably not RFQ" mark that stores nothing. The harness maps a quiet mark to POSSIBLE_RFQ (as the task said); the fixtures call such mail ORDINARY. Stored or counted nowhere, the quiet mark costs the person only a faint mark in the list.
- **Invoice words in the common mailbox** (A30, B29): the existing rule `weak_in_common_mailbox` keeps them as a Possible RFQ (`docs/records/INBOX-3B.md` section 1); the fixtures call them ordinary. Proposal P1 (the common mailbox: mail the rules cannot settle becomes a Possible RFQ) is not built; this rule is the narrow form that was.

## Cost of the remaining errors

Nothing is lost by a Possible RFQ that should be ordinary (a faint mark, no alert, nothing stored but codes). A lost RFQ (expected RFQ, sorted ORDINARY) costs one click: "Make an RFQ from this mail" is in the toolbar of every mail (`docs/records/INBOX-3B.md` section 3). Set A and set B each had 0.


---

# 6 Dec 2026: the owner's rulings on the sorter, and set C

The owner's answers 2, 3 and 5 are now general rules; **set B is used** (it moved to the regression tests with set A: `sort-heldout.unit.test.ts`, 36 of 40 pinned with four known mismatches). **Set C** is new: 40 mails written blind by an agent that had not seen the rules or sets A and B (`packages/intake/test/fixtures/sort-heldout/set-c.json`), expected labels fixed before the run.

## The rule changes (each general; no fixture string is in the code)

1. **No quiet bulk mark** (answer 2). Three states only: RFQ, Possible RFQ, ordinary. A List-Unsubscribe, List-Id or Precedence bulk/list header makes the mail ordinary whatever the subject says. `Auto-Submitted: auto-replied` (anything but `no` and `auto-generated`) is ordinary. `Auto-Submitted: auto-generated` with none of the list headers and a sign **in the subject** is a Possible RFQ (rule `auto_generated_sign`, never settled, the body is not opened); with no subject sign it is ordinary. Rules removed: `bulk_header_sign`; the `quiet` field is gone from the result.
2. **An invoice or statement in the common mailbox is ordinary unless the body asks for a rate** (answer 3). Invoice words alone are no longer a sign (rules `weak_in_common_mailbox` and `body_invoice_words` removed). Which rule makes such a mail Possible: when the body also asks for a rate, the rules that already settle or mark a request do (`strong_signs` settles it as an RFQ when the ask comes with a route or cargo; `sign_unsettled`/`body_words` marks it Possible when the ask stands alone). A mail that is only "see attached" with a PDF in the common mailbox stays Possible by `body_only_attachment` (answer 1: it waits for a click).
3. **Shipping words are never matched inside an email address, a domain or a web address** (answer 5): `scrubAddresses` runs before the shipping, cargo and ask patterns.
4. **"Do you ship to <place>?"** (and the Arabic forms) from an outside sender is a **Possible RFQ**: a new sign, `lane_question`, that counts as a sign but never settles. With cargo and a route in the same mail the usual paths settle it as an RFQ.

## Set C, run once, untouched

Counts: {'RFQ': 23, 'PARTNER_REPLY': 3, 'POSSIBLE_RFQ': 2, 'ORDINARY': 12}; languages {'en': 20, 'ar': 20}; mailboxes {'common': 20, 'personal': 20}. It includes, as asked: two purchasing-system mails (Auto-Submitted: auto-generated) with a real request, two newsletters with rate words in the subject, two invoices to the common mailbox, two "do you serve this lane" questions.

**Verdict: 1 RFQ was sorted as ordinary (the stop rule was more than 2), so the run went on. 0 ordinary mails were sorted as an RFQ.** 19 of the 23 expected RFQs were sorted RFQ, 3 Possible RFQ, 1 ordinary.

```
SET C (40 mails)
  ALL  (33/40 as expected)
    expected \ sorted            RFQ  POSSIBLE_RFQ PARTNER_REPLY      ORDINARY
    RFQ                           19             3             0             1
    POSSIBLE_RFQ                   0             2             0             0
    PARTNER_REPLY                  0             0             3             0
    ORDINARY                       0             3             0             9
  COMMON mailbox  (18/20 as expected)
    expected \ sorted            RFQ  POSSIBLE_RFQ PARTNER_REPLY      ORDINARY
    RFQ                            9             1             0             1
    POSSIBLE_RFQ                   0             2             0             0
    PARTNER_REPLY                  0             0             1             0
    ORDINARY                       0             0             0             6
  PERSONAL mailbox  (15/20 as expected)
    expected \ sorted            RFQ  POSSIBLE_RFQ PARTNER_REPLY      ORDINARY
    RFQ                           10             2             0             0
    PARTNER_REPLY                  0             0             2             0
    ORDINARY                       0             3             0             3
  language en, common mailbox  (9/10 as expected)
    expected \ sorted            RFQ  POSSIBLE_RFQ PARTNER_REPLY      ORDINARY
    RFQ                            5             1             0             0
    POSSIBLE_RFQ                   0             1             0             0
    PARTNER_REPLY                  0             0             1             0
    ORDINARY                       0             0             0             2
  language en, personal mailbox  (8/10 as expected)
    expected \ sorted            RFQ  POSSIBLE_RFQ PARTNER_REPLY      ORDINARY
    RFQ                            5             1             0             0
    PARTNER_REPLY                  0             0             1             0
    ORDINARY                       0             1             0             2
  language ar, common mailbox  (9/10 as expected)
    expected \ sorted            RFQ  POSSIBLE_RFQ PARTNER_REPLY      ORDINARY
    RFQ                            4             0             0             1
    POSSIBLE_RFQ                   0             1             0             0
    ORDINARY                       0             0             0             4
  language ar, personal mailbox  (7/10 as expected)
    expected \ sorted            RFQ  POSSIBLE_RFQ PARTNER_REPLY      ORDINARY
    RFQ                            5             1             0             0
    PARTNER_REPLY                  0             0             1             0
    ORDINARY                       0             2             0             1

EVERY MISMATCH (id, mailbox, language, kind, expected, sorted, the rule that fired):
  C07   common   en purchasing_system  expected RFQ           sorted POSSIBLE_RFQ  rule auto_generated_sign  signs [price_ask]
  C12   personal en attachment_only    expected RFQ           sorted POSSIBLE_RFQ  rule body_words  signs [price_ask]
  C20   personal en supplier_offer     expected ORDINARY      sorted POSSIBLE_RFQ  rule sign_unsettled  signs [shipping_words, cargo_figures]
  C27   personal ar colleague_please_quote expected RFQ           sorted POSSIBLE_RFQ  rule sign_unsettled  signs [shipping_words, cargo_figures]
  C28   common   ar purchasing_system  expected RFQ           sorted ORDINARY      rule automatic_header  signs []
  C36   personal ar personal_chatter   expected ORDINARY      sorted POSSIBLE_RFQ  rule body_words  signs [shipping_words]
  C39   personal ar status_update      expected ORDINARY      sorted POSSIBLE_RFQ  rule sign_unsettled  signs [shipping_words]

RFQs SORTED AS ORDINARY: 1
  C28 common ar purchasing_system: automatic_header
ORDINARY SORTED AS RFQ: 0
```

**Disagreements and what they mean (no rule was changed after this run):**
- **C28** (an Arabic purchasing-system mail, Auto-Submitted: auto-generated, with a real request, sorted ordinary by `automatic_header`): the subject carries no sign, so by the owner's own rule (answer 2: "plus a subject sign") it is ordinary. This is the one lost RFQ, and it is the rule working as written: a purchasing system whose subject is only a purchase-order number is not seen. Raising it is the owner's call (for example: opening the body of an auto-generated mail with no list header when the sender is a known customer).
- **C07** (the English purchasing-system mail): Possible RFQ (`auto_generated_sign`), expected RFQ: by the same rule an auto-generated mail is never settled.
- **C12, C27**: Possible RFQ, expected RFQ (a PDF-only enquiry and a colleague's "please quote" with no ask word the rules know).
- **C20, C36, C39**: Possible RFQ, expected ordinary (a supplier's offer, personal chatter and an arrival notice that contain shipping words).

Set B after the rule changes: 36 of 40; the four known: B24 to B26 (partner replies that cannot be linked: P4) and B31 (an auto-generated status update with a subject sign: a Possible RFQ by answer 2).

```
SET B (40 mails)
  ALL  (36/40 as expected)
    expected \ sorted            RFQ  POSSIBLE_RFQ PARTNER_REPLY      ORDINARY
    RFQ                           23             0             0             0
    POSSIBLE_RFQ                   0             2             0             0
    PARTNER_REPLY                  0             3             0             0
    ORDINARY                       0             1             0            11
  COMMON mailbox  (20/20 as expected)
    expected \ sorted            RFQ  POSSIBLE_RFQ PARTNER_REPLY      ORDINARY
    RFQ                           14             0             0             0
    ORDINARY                       0             0             0             6
  PERSONAL mailbox  (16/20 as expected)
    expected \ sorted            RFQ  POSSIBLE_RFQ PARTNER_REPLY      ORDINARY
    RFQ                            9             0             0             0
    POSSIBLE_RFQ                   0             2             0             0
    PARTNER_REPLY                  0             3             0             0
    ORDINARY                       0             1             0             5
  language en, common mailbox  (9/9 as expected)
    expected \ sorted            RFQ  POSSIBLE_RFQ PARTNER_REPLY      ORDINARY
    RFQ                            6             0             0             0
    ORDINARY                       0             0             0             3
  language en, personal mailbox  (8/11 as expected)
    expected \ sorted            RFQ  POSSIBLE_RFQ PARTNER_REPLY      ORDINARY
    RFQ                            5             0             0             0
    POSSIBLE_RFQ                   0             1             0             0
    PARTNER_REPLY                  0             2             0            
```


---

# 6 Dec 2026, part B: B1, B2, B4 and set D

**B1 (machine-sent mail).** `Auto-Submitted: auto-generated` is no verdict by itself: with no list header such a mail is sorted like any other (the subject first, the body opened when the subject does not settle it). A list header, or `auto-replied`, stays ordinary. **C28:** its Arabic subject was "طلب تسعير رقم ٧٧٠٣ - خدمات نقل" ("pricing request no. 7703 - transport services"): **yes, the word list lacked the request word**: "طلب تسعير" ("pricing request") and "تسعير" were not asks, and "نقل" is not a shipping word. The asks now include "طلب تسعير / طلب عرض سعر / طلب أسعار / تسعير". Rules removed: `auto_generated_sign`.

**B2 (Possible RFQ only when it may be an RFQ, decision 40).** Before the change, mail that was not an RFQ and was shown as Possible: set A 0; set B 1 (B31: a status update, rule `sign_unsettled`, sign `shipping_words`); set C 3 (C20 a supplier's offer: `sign_unsettled` with shipping words and cargo figures; C36 chatter: `body_words`, a shipping word; C39 an arrival notice: `sign_unsettled`, a shipping word). Tightened, as general rules: a lone shipping word is not a sign of a request; a known customer who writes nothing that asks (and no file) is ordinary; a known partner who asks nothing and quotes no rate is ordinary; cargo figures with no ask and no route are not enough when the subject is an offer, a notice or a bulletin (the not-a-request words grew: seasonal offers, discounts, gated in or out, vessel notices, Arabic arrival and update notices). After: sets A, B and C show **0** non-RFQ mails as Possible. **These tightenings were made while looking at sets B and C** (the owner's order was to tighten any rule that marks mail without a real sign): they are not a fair test of themselves; set D, written fresh, is.

**B4 (partner reply, decision 41).** New outcome by rules only: a known partner, the mail not linked to an RFQ, and either it answers a mail whose Message-ID is on our own domain (the body is not opened), or its body carries rate signs (an amount, or the words rates are given in, English and Arabic): "Partner reply, not linked". A known partner who asks us something of its own and quotes no rate is a Possible RFQ; one who writes nothing is ordinary. Sets A, B and C: every partner reply is now sorted as a partner reply (A 40 of 40, B 40 of 40).

## Set D, run once, untouched

Written blind. Counts: 21 RFQ, 3 partner reply, 3 Possible RFQ, 13 ordinary; 20 English, 20 Arabic; 20 common, 20 personal. It includes the three unlinked partner replies, the two requests from a known partner, the two purchasing-system mails with no sign in the subject, and the four mails that mention freight and ask for nothing.

**Verdict: 1 RFQ was sorted as ordinary (the stop rule was more than 2), so the run went on. 0 ordinary mails were sorted as an RFQ. Non-RFQ mails shown as Possible RFQ: 3.**

```
SET D (40 mails)
  ALL  (34/40 as expected)
    expected \ sorted            RFQ  POSSIBLE_RFQ PARTNER_REPLY      ORDINARY
    RFQ                           19             1             0             1
    POSSIBLE_RFQ                   0             2             0             1
    PARTNER_REPLY                  0             0             3             0
    ORDINARY                       0             3             0            10
  COMMON mailbox  (16/20 as expected)
    expected \ sorted            RFQ  POSSIBLE_RFQ PARTNER_REPLY      ORDINARY
    RFQ                            9             1             0             1
    POSSIBLE_RFQ                   0             0             0             1
    PARTNER_REPLY                  0             0             2             0
    ORDINARY                       0             1             0             5
  PERSONAL mailbox  (18/20 as expected)
    expected \ sorted            RFQ  POSSIBLE_RFQ PARTNER_REPLY      ORDINARY
    RFQ                           10             0             0             0
    POSSIBLE_RFQ                   0             2             0             0
    PARTNER_REPLY                  0             0             1             0
    ORDINARY                       0             2             0             5
  language en, common mailbox  (7/10 as expected)
    expected \ sorted            RFQ  POSSIBLE_RFQ PARTNER_REPLY      ORDINARY
    RFQ                            4             1             0             0
    POSSIBLE_RFQ                   0             0             0             1
    PARTNER_REPLY                  0             0             1             0
    ORDINARY                       0             1             0             2
  language en, personal mailbox  (9/10 as expected)
    expected \ sorted            RFQ  POSSIBLE_RFQ PARTNER_REPLY      ORDINARY
    RFQ                            5             0             0             0
    POSSIBLE_RFQ                   0             1             0             0
    PARTNER_REPLY                  0             0             1             0
    ORDINARY                       0             1             0             2
  language ar, common mailbox  (9/10 as expected)
    expected \ sorted            RFQ  POSSIBLE_RFQ PARTNER_REPLY      ORDINARY
    RFQ                            5             0             0             1
    PARTNER_REPLY                  0             0             1             0
    ORDINARY                       0             0             0             3
  language ar, personal mailbox  (9/10 as expected)
    expected \ sorted            RFQ  POSSIBLE_RFQ PARTNER_REPLY      ORDINARY
    RFQ                            5             0             0             0
    POSSIBLE_RFQ                   0             1             0             0
    ORDINARY                       0             1             0             3

EVERY MISMATCH (id, mailbox, language, kind, expected, sorted, the rule that fired):
  D03   common   en details_in_attachment expected RFQ           sorted POSSIBLE_RFQ  rule sign_unsettled  signs [shipping_words]
  D13   common   ar details_in_attachment expected RFQ           sorted ORDINARY      rule no rule matched (body_words found nothing)  signs []
  D27   common   en ambiguous_capability_question expected POSSIBLE_RFQ  sorted ORDINARY      rule no rule matched (body_words found nothing)  signs []
  D29   personal en mentions_freight_asks_nothing expected ORDINARY      sorted POSSIBLE_RFQ  rule sign_unsettled  signs [known_customer, shipping_words]
  D30   common   en invoice            expected ORDINARY      sorted POSSIBLE_RFQ  rule body_words  signs [price_ask, invoice_words]
  D35   personal ar mentions_freight_asks_nothing expected ORDINARY      sorted POSSIBLE_RFQ  rule body_words  signs [shipping_words, cargo_figures]

RFQs SORTED AS ORDINARY: 1
  D13 common ar details_in_attachment: no rule matched
ORDINARY SORTED AS RFQ: 0
```

**Every mismatch in one line:** D03 (details only in an attachment, common mailbox: Possible by `sign_unsettled`, expected RFQ: waits for a click); **D13** (an Arabic enquiry whose details are in an attachment: no rule matched: the one lost RFQ); D27 (an ambiguous "can you handle ..." capability question: ordinary, expected Possible); D29 (a known customer mentions freight and asks nothing: Possible by `sign_unsettled`, signs known customer and shipping words: **a non-RFQ shown as Possible**); D30 (an invoice with a rate-ask phrase in it: `body_words`, signs price ask and invoice words: **non-RFQ shown as Possible**); D35 (an Arabic note with cargo figures and a shipping word that asks nothing: `body_words`: **non-RFQ shown as Possible**). The three unlinked partner replies, the two partner requests and the two purchasing-system mails with no subject sign were all sorted as expected. No rule was changed after this run. Set D is pinned in `sort-heldout.unit.test.ts`.


## F3 and F4 (the fix round after set D): the rules behind the Possible mails and the lost RFQ

- **D29** (a known customer's thank-you that mentions a container, customs and a warehouse): rule `sign_unsettled`, signs known customer + shipping words. The rule was *"a known customer who writes with any request sign is a Possible RFQ"*, and a lone shipping word counted as a request sign. **Fixed as a general rule:** a known customer is a Possible RFQ only with a request-shaped sign (an ask, a lane question, a route, cargo in the subject) or a file.
- **D30** (a December lease invoice, "Please quote the invoice number on your transfer"): rule `body_words`, signs price ask + invoice words. "quote" matched as an ask. **Fixed:** "quote / cite / state / mention / include" followed by invoice, reference, number, PO, order, account, payment or bill tells the reader to cite something: it is no ask.
- **D35** (Arabic lunch chatter: "hungry as a 40 foot container ... like an urgent shipment"): rule `body_words`, signs shipping words + cargo figures. **Fixed:** cargo figures count as a sign of a request only when they are in the SUBJECT ("2 x 40HC FOB"); in a body they also sit in offers, notices and chatter.
- **D13** (an Arabic mail "attached are the shipment details, please send the best price", file `تفاصيل_الشحنة.pdf`): sorted ordinary because **the Arabic lists lacked both words**: "أفضل سعر / إرسال سعر" were not asks, and "تفاصيل / شحنة" were not file words, so a lone shipping word remained (ordinary under decision 40).
- **F4, the Arabic lists were compared with the English ones** and the gaps filled: asks (best price, send us a price, price enquiry, "how much would it cost", "what is the cost", "your prices", "can you ship / transport / arrange", "we want to ship", "we have a shipment", "please advise us"), shipping words (goods, cargo, parcels, sea / air / land transport, export, import, transit, manifest, commercial invoice), file words and request-file words (enquiry, inquiry, pricing, details, shipment, container, booking, specifications). **All of these Arabic lists are AI-written and unread by a native freight speaker**; the comment in `rules.ts` says so, and the native read is now at the top of `docs/LATER-ARABIC.md` and in `docs/END-CHECKLIST.md` as affecting sorting.
- After the fixes: set A 40/40, B 40/40, C 39/40, **D 38/40 (D03 and D27 remain: details only in an attachment from a common mailbox waits for a click, and an ambiguous capability question is ordinary)**. Set D is no longer a fair test of these rules (they were made after it was read). No new blind set was written, as ordered; the next one is in round 9.
