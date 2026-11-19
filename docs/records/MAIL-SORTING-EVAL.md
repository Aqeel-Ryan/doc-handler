---
type: record
status: current
summary: "SYNTHETIC ONLY. How the mail sorter does on 42 made-up mails: the rules, the model (Haiku, recorded), and how often they agree."
tags: [marsa/inbox, marsa/eval]
---
# Mail sorting: rules against the model (synthetic only)

> [!warning] SYNTHETIC ONLY: 42 made-up mails, labelled by the authors, in English and Arabic. It does not say how real customer mail sorts. The shadow-mode agreement report (`GET /inbox/agreement`) is the measure on real mail.

Written by `pnpm sorter:eval`. Model: `cassette:claude-haiku-5-5`. This run replayed the recordings in fixtures/sorter-cassettes (no model call).

| | Kind of mail | Priority |
|---|---|---|
| Rules against the labels | 95% (40/42) | 98% (41/42) |
| Model against the labels | 100% (42/42) | 95% (40/42) |
| Rules and model agree | 95% (40/42) | |

## By kind

| Kind | Mails | Rules right | Model right |
|---|---|---|---|
| Pre-alert | 4 | 100% (4/4) | 100% (4/4) |
| Booking confirmation | 4 | 100% (4/4) | 100% (4/4) |
| B/L instruction | 4 | 100% (4/4) | 100% (4/4) |
| Booking request | 4 | 100% (4/4) | 100% (4/4) |
| Rate request | 5 | 100% (5/5) | 100% (5/5) |
| Status enquiry | 5 | 100% (5/5) | 100% (5/5) |
| Complaint | 4 | 100% (4/4) | 100% (4/4) |
| Documents sent | 4 | 75% (3/4) | 100% (4/4) |
| Internal | 4 | 100% (4/4) | 100% (4/4) |
| Not about a shipment | 4 | 75% (3/4) | 100% (4/4) |

## Where the rules and the model differ

| Mail | Label | Rules | Model |
|---|---|---|---|
| dd3 | document_delivery | bl_instruction | document_delivery |
| ns4 | not_shipment | document_delivery | not_shipment |
