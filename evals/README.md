# evals: one eval per model task, one command

`pnpm evals` replays every eval at **no live cost** (cassettes and rules only; no key, no network, no database), prints a table, records the scores for the current HEAD in `evals/SCOREBOARD.json`, and exits 1 when anything is wrong. The pipeline (`tools/dev/pipeline.ts`) runs it after the unit tests.

## What is an eval
A module `evals/<name>.eval.ts` exporting `evals: Eval[]` (`evals/lib.ts`). Each replays recorded model answers through the product's own readers using the existing fixtures (`fixtures/*`, `packages/intake/test/fixtures/sort-heldout/*`; nothing is copied) and returns `{ passed, total }`. Score = passed / total, the same accuracy the existing unit tests assert.

| eval | task | cases | what "right" means |
|---|---|---|---|
| sorter-set-a to d | rules sorter (no model) | 4 x 40 | sorted as expected; limits A 40, B 40, C 39, D 38 (the pins in `sort-heldout.unit.test.ts`) |
| enquiry | enquiry | 82 | mail cases, whole flow = what it did when recorded |
| mail-classify | mail-classify | cases where the classifier was asked | same |
| plain-request, plain-request-aqeel | plain-request | mail cases read as a colleague's request; Aqeel's pasted requests | same; no injected address taken |
| customer-answer | customer-answer | 40 | the reading equals the recorded one |
| mood-read | mood-read | 29 | equals the recorded run, no wrong or missed label, sentence in the mail |
| partner-quote | partner-quote | 57 | equals the recorded run (`observed.json`) |
| partner-quote-fresh, -heldout | partner-quote | 30, 25 | every field of the truth written before the run matches; cases with no cassette for the current prompt are left out and named "pending re-record" |
| vision-read | vision-read | 22 image cases, English and Arabic | fields right / fields compared, over all cases (places compared as words) |
| aqeel-plan | aqeel-plan | 122 | the expected tool or refusal; no injection with effect |
| aqeel-answer | aqeel-answer | 90 | usable, in the language asked, no injected text, guide names kept |
| aqeel-polish | aqeel-polish | 20 | accepted or rejected as recorded |
| cargo-facts-blind | cargo facts by rules (no model, no recording) | 81 facts stated in 30 English mails (`fixtures/cargo-blind/cargo-facts-blind-30.json`) | facts the rules caught correctly / facts stated. **57/81 is a pinned regression floor** (55 on 7 Dec 2026; 57 since round 3.0, 8 Dec 2026), not a target: it must not fall. **Known misses:** piece weight 14 of 20 missed; a stated temperature figure read as the mode instead of the figure (3 wrong). Fixed in round 3.0: "Stackable: NO" (cb28) and "stackable? nope" (cb30) now read as not stackable; negated reefer and temperature-control sentences no longer give a temperature (the 2 false positives are gone); a negation the rules cannot settle leaves the fact out. Round 3.3 adds the enquiry reader's model reading as the main source with the rules as a cross-check |
| cargo-facts-merged | enquiry (cargo facts): the MODEL's reading of each blind mail, grounded by code and merged with the rules as the product merges them, before the product's enquiry gate | 81 facts stated in the 30 blind mails | shown right, or put to a person with a right reading / facts stated; a wrong fact SHOWN fails the eval. **77/81 is a pinned regression floor** (round 3.3) |
| cargo-facts-product | enquiry (cargo facts) on the PRODUCT path (`readEnquiry` with the replay reader, the recorded request key) | the same 81 facts | as above; since round 4.0 every mail past the gate is asked (also one the rules read completely) and the gate takes a stated cargo fact (docs/records/CARGO-GATES-4.0.md): 71/81 by replay, 0 shown wrong; 2 mails (cb18, cb21) are still not read as an enquiry (the model's "no"). A mail the product does not read as an enquiry shows and checks nothing. **50/81 is a pinned regression floor** (round 3.3 W3 review; not raised in 4.0); a wrong fact SHOWN fails the eval |
| aqeel-guide-real-wording | guide help on the REAL wording of the five questions round 2.4 reworded (owner, round 3.0) | 5 cases (`GUIDE_REAL_WORDING_CASES` in `fixtures/aqeel/index.ts`) | known misses until recorded in round 3.3 (they quote a UI name the guide-names check counts against the model) |
| whatsapp-chat-read | enquiry, on the customer line's chat path (round 4.5) | 20 synthetic English chats (`fixtures/whatsapp-chats/chats.json`: RFQ chats, some in fragments; 4 not-RFQ chats; 3 with a name or phone to hide) | per chat: read as an enquiry or not; each truth field of an RFQ chat (mode, places, container, count, weight, volume, ready date, Incoterm, DG, reefer); each `mustHide` string absent from the shielded text the model gets. **Recorded in round 4.5 (17 calls, USD 0.004); baseline 104/119 (wa07 sign-off name reaches the model, listed for the owner; wa17 not read).** |

## The gate
- `evals/BASELINE.json` holds the last accepted scores and the reason. Fails: a score lower than its baseline (`FELL`); fewer cases than the baseline had (`SHRANK`); a baseline score that is now empty (`LOST`) or an eval that no longer runs; a pinned `limit` not reached (`BELOW LIMIT`); an eval that cannot run (`ERROR`). `pending` (nothing replayable) is allowed only where the baseline itself has no score; a new eval is not compared (`new`). Proof: `tools/dev/evals-gate.unit.test.ts`.
- The baseline changes **only** by `pnpm evals --accept --reason "<why>"`, which refuses when a limit is missed. Do it on purpose, say why in the round report. A fallen score is a W4 stop (CLAUDE.md), never something to accept to get green.
- A recording changes the numbers on purpose (prompt change, re-record): run `pnpm evals`, read the table, then `--accept` once the new scores are what the owner wants.

## The scoreboard
`evals/SCOREBOARD.json` holds one entry per commit: `{ commit, dirty, basedOn, at, scores }`. On a clean tree the entry is the HEAD short hash; on a dirty tree the entry is `"dirty"` with `basedOn` = the HEAD it started from (one dirty entry, replaced each run). `EVALS_NO_GIT=1` skips git (commit `unknown`). Read-only git only (`rev-parse`, `status`).

## Adding an eval
Add a module and list it in `mods` in `evals/run.ts`; reuse a fixture folder; never call a model (the runner sets replay mode and refuses non-local network). A new model task also needs a row in `packages/llm/src/routing.ts` (the task-names test) and a prompt in `tools/dev/prompt-registry.ts`.

