# Sort held-out test data

Written blind to the sorter (the author did not read any sorter, rules, classifier or existing test code). Expected labels were written before any run.

- Set A may be used to fix rules.
- Set B is run once, untouched.

Fictional company Fastlane Freight (fastlane-freight.example); all other names, domains (.example/.test) and numbers are invented.


## Set A (40 mails)


| expected | count |
|---|---|
| ORDINARY | 12 |
| PARTNER_REPLY | 3 |
| POSSIBLE_RFQ | 2 |
| RFQ | 23 |

| language | count |
|---|---|
| ar | 20 |
| en | 20 |

| mailbox | count |
|---|---|
| common | 20 |
| personal | 20 |

| kind | count |
|---|---|
| allot | 2 |
| ambiguous | 2 |
| attachment_rfq | 2 |
| clear_rfq | 6 |
| forward | 3 |
| inside_request | 2 |
| invoice | 2 |
| meeting_invite | 1 |
| newsletter | 2 |
| not_rfq_lookalike | 2 |
| out_of_office | 1 |
| partner_reply | 3 |
| personal | 1 |
| status_update | 3 |
| thread_reply | 4 |
| vague_subject_rfq | 4 |


## Set B (40 mails)


| expected | count |
|---|---|
| ORDINARY | 12 |
| PARTNER_REPLY | 3 |
| POSSIBLE_RFQ | 2 |
| RFQ | 23 |

| language | count |
|---|---|
| ar | 20 |
| en | 20 |

| mailbox | count |
|---|---|
| common | 20 |
| personal | 20 |

| kind | count |
|---|---|
| allot | 2 |
| ambiguous | 2 |
| attachment_rfq | 2 |
| clear_rfq | 6 |
| forward | 3 |
| inside_request | 2 |
| invoice | 2 |
| meeting_invite | 1 |
| newsletter | 2 |
| not_rfq_lookalike | 2 |
| out_of_office | 2 |
| partner_reply | 3 |
| personal | 1 |
| status_update | 2 |
| thread_reply | 4 |
| vague_subject_rfq | 4 |

