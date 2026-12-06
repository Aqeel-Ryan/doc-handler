---
name: blind-set
description: Writing a blind set for the sorter - a new set of synthetic English mails written by an agent that cannot see the rules module or earlier sets (enforced by a hook), then run once untouched and pinned. Use when a new blind set is due.
disable-model-invocation: true
argument-hint: "[set letter, e.g. E]"
---

A blind set is a fair test only if its writer has not seen how the sorter decides. Blind sets are English only (decision 52). The restriction is enforced by `.claude/agents/blind-set-writer.md` (tool allowlist plus the hook `tools/dev/agent-guard.mjs`, proved by `tools/dev/agent-permissions.unit.test.ts`), not by instructions. Docs: https://code.claude.com/docs/en/sub-agents (hooks in frontmatter), https://code.claude.com/docs/en/skills.

Steps for set $ARGUMENTS (main session):
1. Write the brief `docs/records/blind-brief/set-<x>.md` from `docs/records/blind-brief/BRIEF-TEMPLATE.md`: count, mix of classes, file shape. The brief says WHAT to write (kinds of mail, classes) and never HOW the sorter decides. Do not paste rules, rule names, word lists or any earlier mail into the brief or the prompt.
2. Run `pnpm exec tsx tools/dev/check-agent-permissions.ts` (must print ok). If it fails, stop: the writer is not safe to run.
3. Start the `blind-set-writer` subagent with a prompt that names only the brief file and the output file `docs/records/blind-drafts/set-<x>.json`. Do not tell it anything about the sorter.
4. When it is done: validate the JSON shape only (ids unique, classes valid, 40 items, no real names or addresses, no key). Do NOT run the sorter on it yet and do NOT edit the mails.
5. Move the file to `packages/intake/test/fixtures/sort-heldout/set-<x>.json`, add `'<x>'` to `loadSet` and `tools/scripts/sort-heldout-report.ts`, and run it ONCE, untouched: `pnpm exec tsx tools/scripts/sort-heldout-report.ts <x>`.
6. Record the first-run result in `docs/records/SORTER-HELDOUT.md` exactly as it came (misses, which rule fired). Pin the result in `packages/intake/test/sort-heldout.unit.test.ts` as the earlier sets are, and add the set and its limit to `evals/sorter.eval.ts` (limit = the pinned right count).
7. A miss that is a real defect may be fixed by a GENERAL rule change (not a patch for one mail); then say so in the record and note that the set is no longer a fair test of that rule. If a set misses its limit later: W4 STOP.
8. Delete the draft from `docs/records/blind-drafts/` (the writer may read that folder, so keep it empty between sets: the next writer must never see an earlier set).
