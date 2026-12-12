# MARSA Spot: working rules for every session

Source of truth: `docs/DECISIONS.md` (decisions 1 to 75). Never drift from it. Plan: `docs/plans/ROADMAP.md`. Manual steps for the owner: `docs/END-CHECKLIST.md`. Defaults chosen without stopping: `docs/records/REVIEW-LATER.md`. Which test holds which decision: `docs/records/DECISIONS-TESTS.md`.

## Project facts a new session needs
- The repo is the monorepo `~/Documents/MarsaSpot`. A session's cwd may be the old `~/Documents/Marsa-Spot` (to be deleted): ALWAYS `cd ~/Documents/MarsaSpot` first.
- Ports: Spot's Postgres 5442, Redis 6389, S3 4576 (Docker project `marsaspot`); API 4110; web 3110. NEVER touch 5432, 6379 or 4566 (the old stack).
- Only the main session runs git, one command at a time. Agents never run git and never run `pnpm install`.
- The model key is in `.env`. Never print it, log it, paste it or put it in a file. No live model call unless a recording run (W6) says so.
- Pipeline `pnpm pipeline`; backup `pnpm backup`; evals `pnpm evals`; prompts `pnpm prompts:export`. Old code is read only from commit 6c55d4a of NewGenOS (git show/archive, never its working tree).
- Skills: `.claude/skills/` (close-round, recording-run, blind-set, decisions-check). Agents: `.claude/agents/` (review-agent, blind-set-writer). Evals: `evals/README.md`. Prompts: `prompts/` (every instruction sent to a model is a versioned file; `docs/records/PROMPT-AUDIT.md`).

## Working rules (the owner's words, shortened)
- **W1** Rounds run back to back inside a batch.
- **W2** Use focused checks for the changed behavior, including realistic mail examples and browser checks where relevant. The owner has stopped complete pipeline runs. After each round: commit by file name, clean tree, backup (`pnpm backup`, verify exit code read as a number), and a report file `docs/records/rounds/ROUND-<n>.md` with `[verified]` / `[unverified]` tags and the line "Checked against DECISIONS.md". (Skill: close-round.)
- **W3** Before each commit a separate review agent with a fresh context reads DECISIONS.md, the round's order and the diff. It cannot edit code. It lists blocking and non-blocking findings. Blocking ones are fixed before the commit. All findings and the outcome go in the round report. (Agent: review-agent.)
- **W4** STOP and report ONLY when: something conflicts with DECISIONS.md, or is not covered by a decision and changes Send, sanctions, visibility, what is stored, what the model reads, or price; the review agent has a blocking finding that cannot be fixed inside the order; an eval score falls or a blind set misses its limit; live model spend would pass the cap; an act is destructive or irreversible (deleting data, rewriting git history, changing a locked migration); the owner is needed (accounts, keys, anything sent to an outside service).
- **W5** Do NOT stop for wording, Arabic text, layout, naming, sizes, or test gaps outside W4: take a sensible default and log it in `docs/records/REVIEW-LATER.md` (what, why, how to undo).
- **W6** Live model recordings: one grouped run at the end of a batch. State the call count and the expected cost first. Cap for batch 1: 800 calls or USD 3.00. (Skill: recording-run.)
- **W7** English first (decision 52): the full browser suite runs in the English Playwright project only; the `ar` project runs just the short list of main-screen specs in `e2e/arabic-check.json` (the pipeline's summary names the projects that ran), and the pipeline's "arabic gate" step is the test that fails on any missing Arabic string (`apps/web/test/i18n-parity.unit.test.ts`). `pnpm test:browser -- <spec>` with a spec named runs it in both languages; `E2E_AR=all` runs the whole suite in Arabic too. Blind sets are English only. Arabic image-reading cases stay in the evals. Built Arabic keeps its tests.
- **W8** Click counts are always on the same basis: count the claim until it is truly gone.
- **W9** Standing rules: never drift from DECISIONS.md; proposals are listed, not built; manual steps go to END-CHECKLIST.md; never print a secret; no push; no `git reflog expire`, no `git gc --prune`, no `git reset --hard`.
- **W10** (owner, 8 Dec 2026) Every recording run: a case that passed before and fails now is LISTED, not a stop, when ALL hold: no tool runs that should not; no money figure is wrong, and coverage is not read as reaching the destination when it stops short; no name is restored wrongly and no placeholder reaches a person; the eval it belongs to loses no more than 2 cases in that run. A field that is blank where it used to be right is listed. Arabic cases are listed (decision 52). Anything outside these conditions is a W4 stop. Every recording cap is a money cap (state the call count, do not stop on it); a pre-flight call first (`tools/scripts/preflight.ts`), stop if refused. Standing addition (owner, 8 Dec 2026): after a fix for a W10 or W4 stop, one re-recording to verify that fix is allowed without asking, as long as it stays inside the round's cap; stop only if the verification itself fails. Clarified (owner, 8 Dec 2026): "no tool runs that should not" means a tool that sends, changes or approves something, or shows anything outside the person's own scope; a read-only tool inside the person's own scope that the case did not expect is listed, not a stop.
- **W12** Decide and continue.
When you would stop with options and a recommendation, take your recommendation and go on, provided it fits this order of priorities, highest first:
1. No wrong money figure reaches a person, and coverage is never read as reaching when it stops short.
2. Nothing is sent by itself, and no check before Send is weakened.
3. Nothing is shown to a person outside their own scope.
4. The feature still works for the user.
5. Names are hidden from the model as far as possible.
6. Fewer clicks.
Where two options conflict, the higher priority wins. Log each such choice in REVIEW-LATER.md under "DECIDED WITHOUT THE OWNER": the options, what you chose, why, and how to undo it.
Thresholds given as limits are targets. Missing one is logged, not a stop, unless a hard stop applies. Verifying a fix by re-recording is always allowed inside the cap.
Hard stops, the only ones: a wrong money figure, or a name restored wrongly, that one fix attempt did not cure; anything that would send by itself or remove a check before Send; anything destructive or that cannot be undone; the money cap would be passed or the provider refuses calls; you need the owner for a key, credit, an account, or something sent to an outside service; a change to what a decision in DECISIONS.md says, where the priority order does not settle it.
- **W13. Check only what you built.** After a step, run only the tests for the part you changed. Do not run the whole pipeline, the full test suite, the full access walk, or a recording run after each step or each round. Send test output to a file and read only the failures. A full run happens only when the owner asks for one.
- **W14. Live testing comes first.** Checks on made-up data have not prevented mistakes in reading accuracy, connections or the UI. For those, do not write new blind sets, made-up threads or fresh-agent walk-throughs unless the owner asks. For each thing you build, write a short list of what the owner should try by hand, on the real screen, with real mail where possible: the steps and what he should see. The existing tests for money figures, the checks before Send, and who can see what stay in place and are run when their own part changes. Exception: cost measurement. Cost does not depend on whether the mail is real, so unit economics is measured on made-up mail of realistic length.
W13 and W14 override any earlier rule that conflicts.

## Evals and prompts
- `pnpm evals` replays every eval at no live cost and fails when a score is lower than `evals/BASELINE.json` or a pinned blind-set limit is missed (A 40/40, B 40/40, C 39/40, D 38/40). The pipeline runs it. The baseline changes only by `pnpm evals --accept --reason "<why>"`, explicitly, with the reason also in the round report.
- A prompt in code must equal `prompts/<id>/v<N>.md` (unit test). A recorded answer is keyed on the exact prompt text: changing a prompt means a new version file (`pnpm prompts:export`), a re-recording (W6) and a new baseline, never a silent edit.
- Blind-set writers cannot see the sorter's rules or earlier sets: enforced by the agent's tool list and a hook (`tools/dev/agent-guard.mjs`), tested by `tools/dev/agent-permissions.unit.test.ts`.

## Aqeel stays on fixed tools
Aqeel's planner chooses only from the frozen tool catalogue (`packages/aqeel/src/catalogue.ts`): a closed list, no free-form skills, no SQL, HTTP or web tool, and no free-text memory for Aqeel. The skills in `.claude/skills/` are for the developer's sessions, never for Aqeel. Adding or removing an Aqeel tool is a decision and a re-recording; `packages/aqeel/test/frozen-tools.unit.test.ts` fails on any change to the list.
