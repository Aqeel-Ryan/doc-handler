# ROADMAP: the order of the rounds (owner, 6 Dec 2026)

Sizes are one developer's days with tests, my estimate [unverified]; provider verification and native Arabic review are outside them. "Recordings" means the live-model recordings (cassettes in `fixtures/llm-cassettes`, keyed on the task name, the instructions, the schema and the text) that the round forces to be made again. A recording costs about USD 0.0004 a call on the model used so far (the whole Aqeel planner, 122 cases, is about USD 0.04); the cap rules of the earlier runs apply.

## Batches (owner, 7 Dec 2026)

| Batch | Contents | Status |
|---|---|---|
| 1 | Setup and evals; fixes; never ask twice; learning L2 with the suggested stage; data; colleagues, cargo fit, LCL digest, switches; price-proposals report | Committed (the grouped recording run was finished in batch 2, round 2.4) |
| 2 | Follow-ups; pricing rulings and the pricing round (with the lockout); revised quotation; After Won; grouped recording run | Committed: `docs/records/rounds/BATCH-2.md` |
| 3 | **Name shielding with the prompt changes** (`docs/plans/NAME-SHIELD.md`; everything that sends mail text to a model is re-recorded, so the audit's prompt changes in `docs/records/PROMPT-AUDIT.md` are applied here); **a partner-quote reader improvement loop** (the fresh set is at 9 of 29 and the held-out set is unscored: improve the reader, record, measure, at most a stated number of attempts under a stated cap, with the same accept rule as round 2.4); **learning L3 and L4** | next |
| 4 | Outlook add-in; WhatsApp | |
| 5 | Finishing work and proof (shortcuts, speed, the full access walk, a restore drill, the last blind sorter set, one blind end-to-end run; the polish feature stays off; native Arabic review is a manual item) | |

**Learned entries never go into a model prompt.** Code applies them after the reading, so learning forces no re-recording. Every recording run needs a live key, a stated count and cost first, and the cap of its batch.
