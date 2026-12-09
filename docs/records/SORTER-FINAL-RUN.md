# Final blind sorter set (round 5.4), 40 mails, run 1

## HARD CHECK (first)
A cargo fact SHOWN as a fact that is wrong: **held (0)**.

## Rules sorter: 32 of 40 as expected

```
FINAL SET (40 mails)
  ALL  (32/40 as expected)
    expected \ sorted            RFQ  POSSIBLE_RFQ PARTNER_REPLY      ORDINARY
    RFQ                           15             0             0             0
    POSSIBLE_RFQ                   1             2             0             2
    PARTNER_REPLY                  0             0             6             0
    ORDINARY                       4             0             1             9
```

Per class (expected -> sorted): RFQ: 15/15; POSSIBLE_RFQ: 2/5; PARTNER_REPLY: 6/6; ORDINARY: 9/14

## Every mail (id, kind, expected, sorted)

| id | mailbox | kind | expected | sorted | ok |
|---|---|---|---|---|---|
| m01 | common | cargo_rfq | RFQ | RFQ | yes |
| m02 | common | newsletter | ORDINARY | ORDINARY | yes |
| m03 | common | partner_reply | PARTNER_REPLY | PARTNER_REPLY | yes |
| m04 | common | short_rfq | RFQ | RFQ | yes |
| m05 | common | unsure | POSSIBLE_RFQ | ORDINARY | **NO** |
| m06 | common | invoice | ORDINARY | ORDINARY | yes |
| m07 | common | cargo_rfq_dg | RFQ | RFQ | yes |
| m08 | personal | out_of_office | ORDINARY | ORDINARY | yes |
| m09 | common | cargo_rfq_temp | RFQ | RFQ | yes |
| m10 | common | partner_decline | PARTNER_REPLY | PARTNER_REPLY | yes |
| m11 | common | partner_asks_us | ORDINARY | PARTNER_REPLY | **NO** |
| m12 | common | thread_reply | RFQ | RFQ | yes |
| m13 | common | unsure | POSSIBLE_RFQ | POSSIBLE_RFQ | yes |
| m14 | personal | status_question | ORDINARY | RFQ | **NO** |
| m15 | common | attachment_only_rfq | RFQ | RFQ | yes |
| m16 | common | forwarded_rfq | RFQ | RFQ | yes |
| m17 | personal | thank_you | ORDINARY | ORDINARY | yes |
| m18 | common | partner_will_revert | PARTNER_REPLY | PARTNER_REPLY | yes |
| m19 | common | cargo_rfq | RFQ | RFQ | yes |
| m20 | personal | internal | ORDINARY | ORDINARY | yes |
| m21 | personal | meeting_invite | ORDINARY | ORDINARY | yes |
| m22 | common | unsure | POSSIBLE_RFQ | RFQ | **NO** |
| m23 | common | rfq_in_long_mail | RFQ | RFQ | yes |
| m24 | common | partner_reply_attachment | PARTNER_REPLY | PARTNER_REPLY | yes |
| m25 | personal | customer_non_request | ORDINARY | ORDINARY | yes |
| m26 | common | cargo_rfq | RFQ | RFQ | yes |
| m27 | common | short_rfq | RFQ | RFQ | yes |
| m28 | common | partner_reply_attachment | PARTNER_REPLY | PARTNER_REPLY | yes |
| m29 | common | newsletter_rates | ORDINARY | ORDINARY | yes |
| m30 | common | cargo_rfq_dg | RFQ | RFQ | yes |
| m31 | personal | internal_near_miss | ORDINARY | RFQ | **NO** |
| m32 | common | unsure | POSSIBLE_RFQ | POSSIBLE_RFQ | yes |
| m33 | common | thread_reply | RFQ | RFQ | yes |
| m34 | common | automatic | ORDINARY | RFQ | **NO** |
| m35 | common | spam | ORDINARY | ORDINARY | yes |
| m36 | common | unsure | POSSIBLE_RFQ | ORDINARY | **NO** |
| m37 | common | partner_reply | PARTNER_REPLY | PARTNER_REPLY | yes |
| m38 | common | cargo_rfq | RFQ | RFQ | yes |
| m39 | personal | customer_non_request | ORDINARY | RFQ | **NO** |
| m40 | personal | cargo_rfq_temp | RFQ | RFQ | yes |

## The wrong ones, with the sorter's own reason

- **m05** (unsure): expected POSSIBLE_RFQ, sorted ORDINARY. Rule `body_words`: shipping words, a route, cargo figures or a price ask in the body: sign. Signs []. Truth: A one-line price question with no lane, cargo or context.
- **m11** (partner_asks_us): expected ORDINARY, sorted PARTNER_REPLY. Rule `body_partner_reply`: a known partner writes, no RFQ holds the mail, the body carries rate signs and asks nothing of us: "Partner reply, not linked". Signs [known_partner, price_ask, shipping_words, route, cargo_figures, partner_reply_unlinked]. Truth: A partner asks for our rate; they are the buyer here, not a customer enquiry to price.
- **m14** (status_question): expected ORDINARY, sorted RFQ. Rule `body_words [known_customer_request]`: shipping words, a route, cargo figures or a price ask in the body: sign. Signs [known_customer, shipping_words]. Truth: A customer asks where an existing shipment is; a status question, not a price request.
- **m22** (unsure): expected POSSIBLE_RFQ, sorted RFQ. Rule `body_words [strong_signs]`: shipping words, a route, cargo figures or a price ask in the body: sign. Signs [shipping_words, price_ask]. Truth: A vague ask for help with a shipment with no cargo, lane or price request.
- **m31** (internal_near_miss): expected ORDINARY, sorted RFQ. Rule `inside_sender [inside_request]`: a colleague writes with a request: an ask for a price, or a forward that carries a sign of a request: settled as an RFQ (the body is read only when the subject does not show it). Signs [price_ask]. Truth: Internal mail between colleagues about an open job; it mentions a quote but asks nothing of the sorter.
- **m34** (automatic): expected ORDINARY, sorted RFQ. Rule `body_inside_sender [inside_request]`: a colleague writes and the body shows the request (an ask, or a forward that carries a sign): settled as an RFQ. Signs [shipping_words, price_ask]. Truth: An automatic delivery-failure notice.
- **m36** (unsure): expected POSSIBLE_RFQ, sorted ORDINARY. Rule `body_words`: shipping words, a route, cargo figures or a price ask in the body: sign. Signs []. Truth: A forwarded mail with only 'thoughts?' where the quoted part may hold a request but nothing is clear.
- **m39** (customer_non_request): expected ORDINARY, sorted RFQ. Rule `body_words [known_customer_request]`: shipping words, a route, cargo figures or a price ask in the body: sign. Signs [known_customer, price_ask]. Truth: A customer declines our quote; a reply, not a new request.

```
  m05   common   en unsure             expected POSSIBLE_RFQ  sorted ORDINARY      rule no rule matched (body_words found nothing)  signs []
  m11   common   en partner_asks_us    expected ORDINARY      sorted PARTNER_REPLY rule body_partner_reply  signs [known_partner, price_ask, shipping_words, route, cargo_figures, partner_reply_unlinked]
  m14   personal en status_question    expected ORDINARY      sorted RFQ           rule body_words [known_customer_request]  signs [known_customer, shipping_words]
  m22   common   en unsure             expected POSSIBLE_RFQ  sorted RFQ           rule body_words [strong_signs]  signs [shipping_words, price_ask]
  m31   personal en internal_near_miss expected ORDINARY      sorted RFQ           rule inside_sender [inside_request]  signs [price_ask]
  m34   common   en automatic          expected ORDINARY      sorted RFQ           rule body_inside_sender [inside_request]  signs [shipping_words, price_ask]
  m36   common   en unsure             expected POSSIBLE_RFQ  sorted ORDINARY      rule no rule matched (body_words found nothing)  signs []
  m39   personal en customer_non_request expected ORDINARY      sorted RFQ           rule body_words [known_customer_request]  signs [known_customer, price_ask]
```

## Cargo facts through the product path (readEnquiry with the model), 15 mails whose truth is RFQ

Facts stated: 36; **right** (shown right, or put to a person with a right reading): 29; shown: 21 (0 wrong, must stay 0); to a person: 8.
Not read as an enquiry by the product (nothing shown or checked): m12 not_enquiry (model), m15 not_enquiry (model), m33 not_enquiry (model).

| mail | status | stated | shown (wrong) | to a person | right |
|---|---|---|---|---|---|
| m01 | read | 3 | 3 (0) | 0 | 3 |
| m04 | read | 0 | 0 (0) | 0 | 0 |
| m07 | read | 3 | 2 (0) | 1 | 3 |
| m09 | read | 4 | 2 (0) | 2 | 4 |
| m12 | not_enquiry (model) | 2 | 0 (0) | 0 | 0 |
| m15 | not_enquiry (model) | 2 | 0 (0) | 0 | 0 |
| m16 | read | 3 | 1 (0) | 2 | 3 |
| m19 | read | 3 | 2 (0) | 1 | 3 |
| m23 | read | 3 | 2 (0) | 1 | 3 |
| m26 | read | 3 | 3 (0) | 0 | 3 |
| m27 | read | 0 | 0 (0) | 0 | 0 |
| m30 | read | 3 | 3 (0) | 0 | 3 |
| m33 | not_enquiry (model) | 3 | 0 (0) | 0 | 0 |
| m38 | read | 1 | 1 (0) | 0 | 1 |
| m40 | read | 3 | 2 (0) | 1 | 3 |

### Misses and wrong facts
- m12 piece_size: MISSED (expected {"length":60,"width":40,"height":40,"unit":"cm"})
- m12 piece_weight: MISSED (expected {"value":25,"unit":"kg"})
- m15 piece_size: MISSED (expected {"length":40,"width":30,"height":30,"unit":"cm"})
- m15 piece_weight: MISSED (expected {"value":12,"unit":"kg"})
- m33 piece_size: MISSED (expected {"length":100,"width":100,"height":120,"unit":"cm"})
- m33 piece_weight: MISSED (expected {"value":275,"unit":"kg"})
- m33 temperature: MISSED (expected {"min":null,"max":null,"unit":null,"mode":"chilled"})
