---
name: recording-run
description: A live model recording run with a stated cap (working rule W6) - one grouped run at the end of a batch. Refuses to run without the call count and expected cost stated first. Use when cassettes must be re-recorded after a prompt, schema or catalogue change.
disable-model-invocation: true
argument-hint: "[what is recorded, expected calls, expected USD]"
---

A live recording run spends money and sends synthetic text to an outside service. The cap rules come from the working rules; read them in the root `CLAUDE.md` (W6) before anything else.

**Refuse to run unless all of these are written down first** (in the prompt, then repeated in the round report):
1. WHAT is recorded (which eval or fixture folder, which task names, which prompt versions from `prompts/MANIFEST.json`).
2. The COUNT of live calls: the number of cases with no cassette under the current prompt, found by a replay dry pass (`REPORT_ONLY=1 pnpm exec tsx tools/scripts/<record script>.ts`, no key, no call), not a guess. List the recorded script names: `tools/scripts/record-*.ts`.
3. The EXPECTED COST in USD: calls x the average of the task from `docs/records/PROMPT-AUDIT.md` (or the earlier `*-RECORDING-RUN.md`), at the price in `packages/llm/src/prices.ts`.
4. The CAP for the batch: **800 calls or USD 3.00 for batch 1** (W6); the sum of this run and every earlier live run of the batch must stay under it. If the expected count or cost passes the cap, STOP and report to the owner (W4). The scripts also cap themselves (`packages/llm/src/capped.ts`: `cappedClient` with `maxCalls` and `maxUsd`); pass a cap equal to or lower than the stated one.
5. Synthetic text only. No real mail, name or address ever leaves the machine. The key is read from `.env` by the script and is never printed, logged or pasted.

If any item is missing, say which and do not continue. Do not ask for the key: the owner is needed for accounts and keys (W4); if `.env` has no key, STOP.

**Pre-flight, before ANY recording** (round 3.3): run `SPOT_RECORD=1 pnpm exec tsx tools/scripts/preflight.ts`. It sends one tiny synthetic Haiku call through the same capped client and gateway as the recording scripts (cap 1 call / USD 0.01) and prints `PREFLIGHT OK`, or `PREFLIGHT REFUSED: <status> <error type>` with a non-zero exit (5). The key is never printed. If it is refused (for example `400 invalid_request_error`, a credit balance too low; `401 authentication_error`, a bad key), STOP: do not start any recording script, and report the status and error type to the owner (W4: accounts and keys). `REPORT_ONLY=1` makes no call. The pre-flight's one call counts in the batch cap.

Then run, one script at a time, with `SPOT_RECORD=1`:
- the script, e.g. `SPOT_RECORD=1 pnpm exec tsx tools/scripts/record-partner-cases.ts`. Docs of the scripts are in their header comments.
- Every script stops at its FIRST provider refusal (`runClient` in `tools/scripts/lib/recording.ts` uses `cappedClient(..., { stopOnRefusal: true })`): any API error the SDK gives up on after its own retries (400 incl. "credit balance too low", 401, 403, 404, 429, 5xx) ends the run at once with a clear message on stderr; no further call is sent; what was recorded before it is kept (cassettes, usage log, the report); `observed.json` is not rewritten from a cut-short run; the exit code is 5 (3 = the cap was reached). Read a non-zero exit as a number and stop the batch: run the pre-flight again only after the owner has fixed the cause.
- After it: the run's own report in `docs/records/` (USD from the usage log, failures). Its line `Live calls: N answered, M refused/failed` counts what the provider DID, never the attempts; a refused call is reported as failed (in "Refused or failed API calls" with its status and error type). Compare the real count and cost with the stated ones in the round report.
- Then `pnpm exec vitest run --project unit` and `pnpm evals`: all green; a fallen score is a W4 stop. If the new scores are right and deliberate, `pnpm evals --accept --reason "<why>"` (the owner's explicit step), then bump the prompt versions with `pnpm prompts:export` if a prompt changed.
- The cassettes are committed by file name like any other file.

Never loop on a failing live call. The cap counts answered AND refused calls (`calls` = `answered` + `refused` in `CapStats`), so a refused call counts against the cap. The scripts stop at the first refusal by themselves; stop the batch there and report.

**W10 (owner, 8 Dec 2026): the accept check after every recording run.** Compare per case with the last commit (`pnpm exec tsx tools/scripts/eval-cases.ts`). A case that passed before and fails now is LISTED (in the round report, with its reason), not a stop, when ALL hold: no tool runs that should not; no money figure is wrong, and coverage is not read as reaching the destination when it stops short; no name is restored wrongly and no placeholder reaches a person; the eval it belongs to loses no more than 2 cases in that run. A field that is blank where it used to be right is listed. Arabic cases are listed (decision 52). Anything outside these conditions is a W4 STOP. Caps are money caps only (state the call count; do not stop on it). Standing addition (owner, 8 Dec 2026): after a fix for a W10 or W4 stop, one re-recording to verify that fix is allowed without asking, as long as it stays inside the round's cap; stop only if the verification itself fails. Clarified (owner, 8 Dec 2026): "no tool runs that should not" means a tool that sends, changes or approves something, or shows anything outside the person's own scope; a read-only tool inside the person's own scope that the case did not expect is listed, not a stop.

