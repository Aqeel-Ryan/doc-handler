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

Then run, one script at a time, with `SPOT_RECORD=1`:
- the script, e.g. `SPOT_RECORD=1 pnpm exec tsx tools/scripts/record-partner-cases.ts`. Docs of the scripts are in their header comments.
- After it: the run's own report in `docs/records/` (live calls, USD from the usage log, failures). Compare the real count and cost with the stated ones in the round report.
- Then `pnpm exec vitest run --project unit` and `pnpm evals`: all green; a fallen score is a W4 stop. If the new scores are right and deliberate, `pnpm evals --accept --reason "<why>"` (the owner's explicit step), then bump the prompt versions with `pnpm prompts:export` if a prompt changed.
- The cassettes are committed by file name like any other file.

Never loop on a failing live call. A failed call counts against the cap. Stop at the first unexpected failure and report.
