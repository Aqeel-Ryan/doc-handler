---
name: close-round
description: The closing routine of a build round (working rules W2 and W3) - review agent, full pipeline, commit by file name, clean tree, backup, round report. Use when a round's work is done and must be closed.
disable-model-invocation: true
argument-hint: "[round number, e.g. 1.0]"
---

Close round $ARGUMENTS of MARSA Spot. Only the main session does this; only the main session runs git, one command at a time, and agents never run git or `pnpm install`. Always `cd ~/Documents/MarsaSpot` first. Never print a secret. No push. No `git reflog expire`, `gc --prune` or `reset --hard`.

Docs for the format of this skill and of the agents it calls: https://code.claude.com/docs/en/skills and https://code.claude.com/docs/en/sub-agents.

1. **Decisions line.** Run the `decisions-check` skill on the round's diff. Keep its output for the report.
2. **Review agent (W3).** Save the diff to a file the review agent can read (it has no Bash): `git diff` plus the new files list into `docs/records/rounds/.review-diff.patch` (untracked helper; delete it after the commit). Start the `review-agent` subagent with a fresh context. Its prompt names: `docs/DECISIONS.md`, the round's order (paste the owner's words or give the file), and the diff file. It returns BLOCKING and NON-BLOCKING findings.
   - Blocking findings are fixed before the commit (then re-run the review agent on the new diff). A blocking finding that cannot be fixed inside the order is a W4 STOP: report to the owner.
   - Non-blocking findings go into the round report; a default chosen without stopping goes into `docs/records/REVIEW-LATER.md` (what, why, how to undo) (W5).
3. **Pipeline, once per commit (W2).** `pnpm pipeline` (lint, typecheck, unit, evals, database, browser en+ar). One run per commit: if a fix changes the tree after a green run, run it again, but do not run it twice for the same tree. If an eval score fell or a blind set missed its limit: STOP (W4). Never run `pnpm evals --accept` to make a failure go away; accept only a deliberate, explained change.
4. **Report file** `docs/records/rounds/ROUND-<n>.md`: what was done; every claim tagged `[verified]` (you saw it run green) or `[unverified]`; the eval table; the review agent's findings and the outcome; the line `Checked against DECISIONS.md: <numbers of the decisions the round touched; those with no test are named (docs/records/DECISIONS-TESTS.md)>`; defaults chosen (pointing at REVIEW-LATER.md); manual steps added to `docs/END-CHECKLIST.md`; click counts on the same basis (W8: count the claim until it is truly gone).
5. **Commit by file name** (never `git add -A` or `.`): `git add <file> ...` listing the round's files one by one, then `git commit` with the message and the attribution lines the session was given. Then `git status --porcelain` must be empty (clean tree). Run `pnpm evals` on the clean tree so the scoreboard records the new HEAD (it updates `evals/SCOREBOARD.json`; commit that file in its own small commit if it changed, without a second pipeline run, since it is data only).
6. **Backup.** `pnpm backup`; the verify step must exit 0: read the numeric exit code (`echo $?` right after) and put it in the report.
7. Tell the owner: round closed, the commit hash, the table, the findings, anything for REVIEW-LATER.md, and what the next round is. Rounds run back to back inside a batch (W1): go on to the next round unless a W4 stop applies.
