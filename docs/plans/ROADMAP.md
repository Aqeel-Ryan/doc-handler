# ROADMAP: the order of the rounds (owner, 6 Dec 2026)

Sizes are one developer's days with tests, my estimate [unverified]; provider verification and native Arabic review are outside them. "Recordings" means the live-model recordings (cassettes in `fixtures/llm-cassettes`, keyed on the task name, the instructions, the schema and the text) that the round forces to be made again. A recording costs about USD 0.0004 a call on the model used so far (the whole Aqeel planner, 122 cases, is about USD 0.04); the cap rules of the earlier runs apply.

## Batches (owner, 7 Dec 2026)

| Batch | Contents | Status |
|---|---|---|
| 1 | Working setup and evals (1.0); fixes (1.1); never ask twice (1.2); learning L2 with the suggested stage (1.3); data (1.4); colleagues, cargo fit, LCL digest, switches (1.5); price-proposals report (1.6) | Rounds 1.0 to 1.6 committed. **The grouped recording run is NOT accepted: the evals fell (see `docs/records/rounds/BATCH-1.md`). The work is on the branch `wip/batch1-recording-run`; the owner decides.** |
| 2 | After Won (`docs/plans/AFTER-WON.md`); pricing rules, blocked countries, credit limit, lockout (the owner rules first on `docs/records/PRICE-PROPOSALS.md`) | next |
| 3 | Name shielding with the prompt changes (`docs/plans/NAME-SHIELD.md`; everything that sends mail text to a model is re-recorded, so the audit's prompt changes in `docs/records/PROMPT-AUDIT.md` are applied here); learning L3 and L4 | |
| 4 | Outlook add-in; WhatsApp | |
| 5 | Finishing work and proof (shortcuts, speed, the full access walk, a restore drill, the last blind sorter set, one blind end-to-end run; the polish feature stays off; native Arabic review is a manual item) | |

**Learned entries never go into a model prompt.** Code applies them after the reading, so learning forces no re-recording. Every recording run needs a live key, a stated count and cost first, and the cap of its batch.
