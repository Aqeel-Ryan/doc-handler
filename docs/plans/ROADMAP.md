# ROADMAP: the order of the rounds (owner, 6 Dec 2026)

Sizes are one developer's days with tests, my estimate [unverified]; provider verification and native Arabic review are outside them. "Recordings" means the live-model recordings (cassettes in `fixtures/llm-cassettes`, keyed on the task name, the instructions, the schema and the text) that the round forces to be made again. A recording costs about USD 0.0004 a call on the model used so far (the whole Aqeel planner, 122 cases, is about USD 0.04); the cap rules of the earlier runs apply. Since batch 3 every recording cap is a money cap, a pre-flight call comes first, and W10 decides what a case that passed before and fails now means.

## Batches (owner, 7 Dec 2026; updated 8 Dec 2026 at the end of batch 4: batch 5 is finishing work and proof)

| Batch | Contents | Status |
|---|---|---|
| 1 | Setup and evals; fixes; never ask twice; learning L2 with the suggested stage; data; colleagues, cargo fit, LCL digest, switches; price-proposals report | Committed (the grouped recording run was finished in batch 2, round 2.4) |
| 2 | Follow-ups; pricing rulings and the pricing round (with the lockout); revised quotation; After Won; grouped recording run | Committed: `docs/records/rounds/BATCH-2.md` |
| 3 | Follow-ups (cargo negations, decision 64, plain yes, hand-over mail, charge quantities); Outlook parity (decision 59); the right pane, status tags, Needs me, smart folders (60 to 63); name shielding with the prompt changes and cargo facts by the model, one full re-recording; the partner-quote reader loop with a new blind set; learning L3 and L4 | Committed: `docs/records/rounds/BATCH-3.md` |
| 4 | Follow-ups from batch 3 (coverage, cargo gates and flags, image checks, name shield); local reading before the model (decision 70); **WhatsApp** (decisions 67 to 69): plans reconciled, the customer line, the staff line, the templates record, the Meta stand-in; grouped recording run | Committed: `docs/records/rounds/BATCH-4.md` |
| 5 | **Finishing work and proof** (shortcuts, speed, the full access walk, a restore drill, the last blind sorter set, one blind end-to-end run; the polish feature stays off; native Arabic review is a manual item; one sealing for all stored files (owner, round 4.3); the owner items listed in BATCH-3.md and BATCH-4.md) | next |

**Learned entries never go into a model prompt.** Code applies them after the reading, so learning forces no re-recording. Every recording run needs a live key, a stated count and cost first, and the cap of its batch.
