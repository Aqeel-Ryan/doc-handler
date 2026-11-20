---
type: record
status: current
summary: "SYNTHETIC ONLY. How status mails are read, rules first then the model (Haiku, recorded), on 29 made-up carrier mails in English and Arabic."
tags: [marsa/tracking, marsa/eval]
---
# Status mails: rules, then the model (synthetic only)

> [!warning] SYNTHETIC ONLY: 29 made-up mails, labelled by the authors. It does not say how real carrier mail reads. Real mail goes through the same path: facts wait in the port-event queue for a person to confirm.

Written by `pnpm status:eval`. Model: `cassette:claude-haiku-5-5`. This run replayed the recordings in fixtures/status-mail-cassettes (no model call).

| | Facts found of those labelled | Wrong facts |
|---|---|---|
| Rules alone | 38% (8/21) | 0 |
| Rules, then the model where the rules find nothing | 90% (19/21) | 0 |
| English (rules + model) | 86% (12/14) | |
| Arabic (rules + model) | 100% (7/7) | |

| Check | Result |
|---|---|
| A status mail with no usable reference goes to a person (Inbox) | 100% (4/4) |
| A mail that is not a status mail gives no event and no Inbox item | 100% (5/5) |
| Read by rules / by the model / by neither | 8 / 11 / 10 |

A fact the model returns is kept only if its kind is ours, its date is real and not a week ahead, and every number in it appears in the mail's own text.

## Each mail

| Mail | Read by | Facts right | Wrong facts | Routed |
|---|---|---|---|---|
| en01 | rules | 1/1 | 0 |  |
| en02 | rules | 1/1 | 0 |  |
| en03 | rules | 1/1 | 0 |  |
| en04 | rules | 1/1 | 0 |  |
| en05 | rules | 1/1 | 0 |  |
| en06 | model | 1/1 | 0 |  |
| en07 | model | 1/1 | 0 |  |
| en08 | model | 1/1 | 0 |  |
| en09 | model | 1/1 | 0 |  |
| en10 | model | 1/1 | 0 |  |
| en11 | none | 0/2 | 0 | to a person |
| en12 | model | 1/1 | 0 |  |
| ar01 | rules | 1/1 | 0 |  |
| ar02 | model | 1/1 | 0 |  |
| ar03 | rules | 1/1 | 0 |  |
| ar04 | model | 1/1 | 0 |  |
| ar05 | model | 1/1 | 0 |  |
| ar06 | model | 1/1 | 0 |  |
| ar07 | model | 1/1 | 0 |  |
| nr01 | none | 0/0 | 0 | to a person |
| nr02 | none | 0/0 | 0 | to a person |
| nr03 | none | 0/0 | 0 | to a person |
| nr04 | none | 0/0 | 0 | to a person |
| ns01 | none | 0/0 | 0 |  |
| ns02 | none | 0/0 | 0 |  |
| ns03 | none | 0/0 | 0 |  |
| ns04 | none | 0/0 | 0 |  |
| tr01 | rules | 1/1 | 0 |  |
| tr02 | none | 0/0 | 0 |  |
