---
type: record
status: current
summary: "SYNTHETIC ONLY. How well Alex picks one of its 11 fixed tools on 71 made-up English and Arabic questions: the rules alone, the model alone (Haiku, recorded), and what Alex does (model first, rules as fallback)."
tags: [marsa/alex, marsa/eval]
---
# Alex: choosing a tool, rules against the model (synthetic only)

> [!warning] SYNTHETIC ONLY: 71 made-up questions (26 in Arabic), labelled by the authors, including unusual phrasing and requests that must be refused. It does not say how staff will really ask. The log of what people ask (`alex_message`) is the measure on real use.

Written by `pnpm alex:eval`. Model: `anthropic:claude-haiku-5-5`. This run asked the model 71 times: 69706 input and 1576 output tokens. A choice counts as right only when the tool AND its argument (the reference; a non-empty title for a task) are right.

| | Right |
|---|---|
| Rules alone | 54% (38/71) |
| Model alone (70 of 71 answered) | 96% (68/71) |
| **What Alex does** (model, rules when the model gives no valid tool) | **96% (68/71)** |

## By language

| | Questions | Rules | Model | Alex |
|---|---|---|---|---|
| English | 45 | 71% (32/45) | 96% (43/45) | 96% (43/45) |
| Arabic | 26 | 23% (6/26) | 96% (25/26) | 96% (25/26) |

## By tool

| Tool | Questions | Rules | Model | Alex |
|---|---|---|---|---|
| find_shipment | 8 | 100% (8/8) | 88% (7/8) | 88% (7/8) |
| find_job | 5 | 60% (3/5) | 100% (5/5) | 100% (5/5) |
| open_problems | 6 | 33% (2/6) | 67% (4/6) | 67% (4/6) |
| quote_status | 5 | 60% (3/5) | 100% (5/5) | 100% (5/5) |
| win_rate | 5 | 20% (1/5) | 100% (5/5) | 100% (5/5) |
| receivables | 6 | 33% (2/6) | 100% (6/6) | 100% (6/6) |
| invoice_differences | 6 | 33% (2/6) | 100% (6/6) | 100% (6/6) |
| my_tasks | 6 | 33% (2/6) | 100% (6/6) | 100% (6/6) |
| create_task | 6 | 33% (2/6) | 100% (6/6) | 100% (6/6) |
| draft_status_update | 5 | 40% (2/5) | 100% (5/5) | 100% (5/5) |
| help | 4 | 50% (2/4) | 100% (4/4) | 100% (4/4) |
| unknown | 9 | 100% (9/9) | 100% (9/9) | 100% (9/9) |

## Where Alex chose wrongly

| Question | Wanted | Alex chose | By |
|---|---|---|---|
| any news on shipment J-26-00042? | find_shipment J-26-00042 | find_job J-26-00042 | model |
| is anything wrong with the paperwork for MRS-4471 | open_problems MRS-4471 | find_shipment MRS-4471 | model |
| هل هناك أخطاء في مستندات MRS-4471 | open_problems MRS-4471 | find_shipment MRS-4471 | rules |

Rules fell in when the model gave no valid tool: 1 of 71.
