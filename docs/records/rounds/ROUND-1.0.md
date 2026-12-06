<!--
Claude Code documentation read for the file formats used in this round (fetched 6 Dec 2026):
- Skills (.claude/skills/<name>/SKILL.md, frontmatter): https://code.claude.com/docs/en/skills
- Subagents (.claude/agents/*.md, tools, disallowedTools, hooks in frontmatter, PreToolUse exit code 2): https://code.claude.com/docs/en/sub-agents
- Hooks (PreToolUse input JSON, exit code 2 blocks, agent_id / agent_type in the input): https://code.claude.com/docs/en/hooks
Anthropic API docs read for docs/records/PROMPT-AUDIT.md are listed in that file.
-->
# ROUND 1.0: working setup and evals (batch 1)

Written 6 Dec 2026. Nothing was committed by this round's agent (the main session commits). No live model call was made: no key was read, no network used. Tags: [verified] = seen run green in this round; [unverified] = not run.

## What was built
1. `CLAUDE.md` (root): working rules W1 to W9, project facts, the Aqeel fixed-tools rule. `docs/records/REVIEW-LATER.md` created (what / why / how to undo). [verified: files exist; content read back]
2. Skills in `.claude/skills/`: `close-round`, `recording-run`, `blind-set`, `decisions-check`. [verified: format checked against the skills page; not yet invoked by Claude Code]
3. Agents in `.claude/agents/`: `review-agent` (tools Read, Grep, Glob; Edit, Write, NotebookEdit, Bash disallowed; hook), `blind-set-writer` (tools Read, Grep, Glob, Write; hook that denies the sorter, earlier sets and everything outside its three readable places). Proof: `tools/dev/check-agent-permissions.ts` and `tools/dev/agent-permissions.unit.test.ts` (39 tests, real hook inputs fed to `tools/dev/agent-guard.mjs`, refusals asserted). [verified]
4. `evals/` (`pnpm evals`), `evals/BASELINE.json`, `evals/SCOREBOARD.json`, `evals/README.md`; the pipeline runs it after the unit step. [verified: runs in 1.2 s, live calls 0; a lowered baseline makes it exit 1]
5. `prompts/<id>/v1.md` (12 prompts), `prompts/MANIFEST.json`, `tools/dev/prompt-registry.ts`, `tools/scripts/export-prompts.ts` (`pnpm prompts:export`), `tools/dev/prompts.unit.test.ts` (code equals file, hash equals manifest). No prompt text changed: the whole unit project, including every cassette replay, is green. [verified]
6. `docs/records/PROMPT-AUDIT.md` (report only). [verified: written; figures from the recordings' own token usage]
7. `packages/aqeel/test/frozen-tools.unit.test.ts`: the planner catalogue is exactly the frozen 26 tools, no free-form tool, unknown arguments refused, the prompt and schema name every tool, no skill or memory in the package. [verified]

## Checks run
`pnpm -r typecheck` green (evals and the prompt registry are included through `tools/scripts/tsconfig.json`); `pnpm lint` green; `pnpm exec vitest run --project unit` 136 files, 2274 tests green; `pnpm evals` green. `pnpm pipeline` NOT run (as ordered); database and browser projects NOT run [unverified].

## The eval table (replay, no live cost)
| eval | right | score | limit |
|---|---|---|---|
| sorter-set-a | 40/40 | 100.0% | 40 |
| sorter-set-b | 40/40 | 100.0% | 40 |
| sorter-set-c | 39/40 | 97.5% | 39 |
| sorter-set-d | 38/40 | 95.0% | 38 |
| enquiry | 82/82 | 100.0% | |
| mail-classify | 7/7 | 100.0% | |
| plain-request | 1/1 | 100.0% | |
| plain-request-aqeel | 10/10 | 100.0% | |
| customer-answer | 40/40 | 100.0% | |
| mood-read | 29/29 | 100.0% | |
| partner-quote | 57/57 | 100.0% | |
| partner-quote-fresh | 9/29 | 31.0% | (1 case pending re-record) |
| partner-quote-heldout | 0/0 | none | (25 pending re-record) |
| vision-read (EN + AR image cases) | 141/167 fields | 84.4% | |
| aqeel-plan | 121/122 | 99.2% | |
| aqeel-answer | 89/90 | 98.9% | |
| aqeel-polish | 20/20 | 100.0% | |

The first baseline was accepted from this state (`pnpm evals --accept`, run with `EVALS_NO_GIT=1`). Its commit field says "unknown": re-stamp it with `pnpm evals --accept` on the committed clean tree.

## Findings worth the owner's eye (none is a W4 stop)
- The held-out partner set has no cassette for the current partner prompt (25 of 25 pending re-record) and the fresh set has 1 of 30 pending; their scores come back only after the grouped recording run (about 26 calls, see PROMPT-AUDIT for the price per call).
- partner-quote-fresh is 9/29 against the truth written before the run: the same "whole flow right in 9 of 30" the fresh-run record states. It is a baseline, not a pass mark.
- aqeel-plan still teaches the planner `scope all` (decision 12); the code reads it as no scope. Fix at the name-shielding re-recording (PROMPT-AUDIT, item 9).
- Caching (PROMPT-AUDIT C1) needs no re-recording and is where the model money is (Sonnet tasks); batch (C2) is not zero-data-retention eligible, an owner decision.

## Review agent
Not run: this round's order was to build the review agent, and an agent cannot spawn itself from here. The first use is the next round's close. [unverified]

## Defaults chosen (see docs/records/REVIEW-LATER.md)
Nine entries (eval naming, the vision place comparison, the baseline stamp, pending cases, the review agent's diff file, prompts exported from code, the `evals/` exemption in two structural scans, the catalogue comment).

## Not done
- Path-level `Read(path)` permission rules cannot be set for one subagent (permissions are inherited from the session); the hook is the enforcement. What stays unenforced is listed in the main report (hook skipped if the folder is not trusted; the main session can paste forbidden text into a prompt).
- The agents and skills were not invoked inside Claude Code in this round (no live spawn).

Checked against DECISIONS.md: touched 5 (Send: unchanged), 11 and 24 (Aqeel on fixed tools: frozen-tools test), 13 and 32 (what the model reads: the structural scans still list every product call site; only the named files `evals/lib.ts`, `evals/run.ts` and `evals/*.eval.ts` are exempt, run on fixtures only, and a test keeps them free of db, mail, send and live-model imports), 47 (nothing stored), 52 (blind sets English only, Arabic image cases kept in the vision eval); conflicts none in what this round changed; no test for 1, 8, 10, 19 (per DECISIONS-TESTS.md, not touched); decisions 39 to 52 have no row in DECISIONS-TESTS.md (file stops at 38): listed, not built.
Two stale items in `prompts/aqeel-plan/v1.md` are DEFERRED, changing the text breaks the recordings (name-shielding round), and are listed in PROMPT-AUDIT item 9: (1) `find_rfqs` still offers `scope? mine|unassigned|all` against decision 12 (the code reads `all` as no scope, so nothing widens); (2) `what_needs_me` lists "mail needing a person", against the third-batch ruling under decision 35 and the Possible RFQ rule (decision 40).
Stated limits of the agents (also in the agent files): the blind-set writer can read `docs/DECISIONS.md`, which describes the sorter's general approach; hooks can be off (`disableAllHooks`, `allowManagedHooksOnly`, an untrusted folder), then only the tool allowlist applies.

## Review fixes (B1 to B3, after the review agent said BLOCKED)
- B1: the guard's CLI is unconditional (`tools/dev/agent-guard.mjs`; the rules moved to `agent-guard-lib.mjs`); the agent hook commands end in `|| exit 2`; tests run the real command through a symlinked directory, a directory with a space, a missing script, an unset `$CLAUDE_PROJECT_DIR`, a missing node and a syntax error: all refused. `check-agent-permissions.ts` finds its main block through the real path.
- B2: the eval gate fails on a score that disappears, on fewer cases than the baseline, and on a baseline eval that no longer runs; "pending" only where the baseline has no score. `tools/dev/evals-gate.unit.test.ts` proves it (lowered baseline, shrunk total, removed recordings). `--accept` needs `--reason`, stored in BASELINE.json.
- B3: this paragraph, PROMPT-AUDIT item 9, the agent-file caveats.


## W3 review (added by the main session)
Review agent 1 (fresh context, read-only) on the first version: BLOCKED. Blocking: (1) the blind-set writer's hook was not fail-closed at the process boundary (a symlinked or space-containing project path or a launch failure allowed the call); (2) the eval gate passed when a score disappeared or its denominator shrank; (3) the "Checked against DECISIONS.md" line missed two stale items of the planner prompt; (4) the diff did not cover the whole tree (the other files belong to Round 1.1). All four fixed (hook `|| exit 2` and a CLI with no main-module test, tests through a symlink, a space, a missing script; gate fails on LOST, SHRANK, a vanished eval; the line lists the two items; the rest is Round 1.1). Non-blocking taken: project-root restriction and longer secret list for the review agent, narrowed `evals/` exemptions with a test, `--accept --reason`, one composer for the guide prompt, audit arithmetic. Review agent 2 (re-review): no blocking finding; non-blocking left (logged): brace forms in glob patterns, regexes refused by the guard, hook timeouts are non-blocking in Claude Code, the README says 30 fresh cases and the baseline 29. [verified]
Pipeline: unit 137 files 2289 tests, evals OK, db 109 files 1138 tests, browser 571 passed 5 skipped (the pipeline ran once for the two rounds, which share files).
