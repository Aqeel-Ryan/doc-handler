---
name: decisions-check
description: The "Checked against DECISIONS.md" procedure - read docs/DECISIONS.md and the diff, list conflicts and the touched decisions that have no test. Use before a round report and before a commit.
argument-hint: "[what to check: a diff, a round, or a plan]"
allowed-tools: Read Grep Glob
---

Produce the line `Checked against DECISIONS.md` for $ARGUMENTS. Docs for this skill format: https://code.claude.com/docs/en/skills.

1. Read `docs/DECISIONS.md` in full (decisions 1 to 52; later batches override earlier wording: the sixth and fifth batches and "Accepted details" are part of it).
2. Read the change: the diff file or the files named. List what it touches in these terms: Send (decision 5, 45, 42), sanctions (21, 22), visibility (12), what is stored (13, 47), what the model reads (13, 11), price (19), the language rule (9, 52), the per-user switch rule (2, 51), Aqeel scope (11, 24, 39).
3. For each decision the change touches, say: no conflict / CONFLICT (quote the decision and the line of the diff) / not covered by any decision. A conflict, or something not covered that changes Send, sanctions, visibility, what is stored, what the model reads, or price, is a W4 STOP: say so first.
4. Open `docs/records/DECISIONS-TESTS.md` and find the row of each touched decision: list the touched decisions that have **no test** or only a partial one (the table's own wording), and the test files that hold the others. Decisions above 38 have no row yet: list them as "no row in DECISIONS-TESTS.md" and name the test that covers them if you can find one by Grep.
5. Output exactly:
   `Checked against DECISIONS.md: touched <numbers>; conflicts <none | list>; no test: <numbers and why>; not covered by a decision: <none | list>.`
   followed, if there are conflicts, by the quoted decision and line.
Do not edit anything.
