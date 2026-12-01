---
type: record
status: current
summary: "SYNTHETIC ONLY. How well Build with Alex reads 62 made-up (a tuned set and a held-out set) English and Arabic requests into one of the five setting types (or declines): the rules alone, the model alone (Haiku, recorded), and what Alex does."
tags: [marsa/alex, marsa/eval]
---
# Build with Alex: reading a request, rules against the model (synthetic only)

> [!warning] SYNTHETIC ONLY: 62 made-up requests (18 in Arabic), labelled by the authors, including unusual phrasing, requests that need code and ones that are unclear. It does not say how people will really ask. Nothing here is applied: a proposal is previewed and the Owner approves it.

Written by `pnpm alex:build-eval`. The prompt was adjusted three times against the first set (a refusal on "email me the report", the Arabic word for a job, an unnamed view); the held-out set was written afterwards. Model: `anthropic:claude-haiku-5-5`. This run asked the model 62 times: 98813 input and 4179 output tokens. Right means the same kind of setting and the fields the label names (for a request that needs code: not turned into a setting; for an unclear one: Alex asks).

| Set | Requests | Rules alone | Model alone | **What Alex does** (model; rules when it gives no valid proposal) |
|---|---|---|---|---|
| Tuned on (the prompt was adjusted three times against it: reads high) | 44 | 43% (19/44) | 100% (44/44) (44 answered, 0 outside the schema) | **100% (44/44)** |
| Held out (written after the last adjustment, recorded once) | 18 | 28% (5/18) | 94% (17/18) (18 answered, 0 outside the schema) | **94% (17/18)** |

The held-out line is the honest one.

## By language

| | Requests | Rules | Model | Alex |
|---|---|---|---|---|
| English | 44 | 48% (21/44) | 98% (43/44) | 98% (43/44) |
| Arabic | 18 | 17% (3/18) | 100% (18/18) | 100% (18/18) |

## By kind

| Kind | Requests | Rules | Model | Alex |
|---|---|---|---|---|
| custom_field | 13 | 8% (1/13) | 100% (13/13) | 100% (13/13) |
| saved_view | 9 | 22% (2/9) | 89% (8/9) | 89% (8/9) |
| scheduled_report | 10 | 20% (2/10) | 100% (10/10) | 100% (10/10) |
| alert_rule | 9 | 22% (2/9) | 100% (9/9) | 100% (9/9) |
| notification_template | 4 | 50% (2/4) | 100% (4/4) | 100% (4/4) |
| unsupported | 12 | 100% (12/12) | 100% (12/12) | 100% (12/12) |
| unclear | 5 | 60% (3/5) | 100% (5/5) | 100% (5/5) |

## Where Alex read it wrongly

| Request | Wanted | Alex read | By |
|---|---|---|---|
| I'd like a bookmark for every task | {"kind":"saved_view","page":"tasks"} | not a setting (unclear) | model |
