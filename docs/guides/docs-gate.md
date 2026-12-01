---
type: guide
status: current
summary: "The docs gate: what `pnpm lint` checks about the notes, how to fix each failure, and when a false positive may go in the allowlist."
aliases: ["Docs gate", "check-docs"]
tags: [marsa/docs]
---
# The docs gate

`pnpm lint` runs `tools/dev/check-docs.mjs` (alone: `pnpm docs:check`). It fails when a note says something the repository can show is false. Each message is `note:line: [check] what is wrong`.

| Check | Fails when | Fix |
|---|---|---|
| frontmatter | `type`, `status` or `summary` is missing, keys are out of order, `status` is not `current`/`stale`/`archived`, or a note is in `docs/archive/` without being `archived` (or the reverse) | Edit the frontmatter |
| wikilinks | A wikilink does not resolve from the vault root | Fix the link, or move the note and update every path (`git grep "docs/<NAME>"`) |
| reachability | A note outside `docs/archive/` is not linked from [[docs/README]] | Add it to the right row or list |
| code-paths | A backticked `apps/`, `packages/`, `services/` or `tools/` path does not exist | Fix the path, or say it was deleted |
| commands | A backticked `pnpm <name>` is not a script in any `package.json` | Fix the command |
| env-vars | A backticked `UPPER_SNAKE` name is in neither `.env.example` nor any code; or an `.env.example` name is in no living note | Fix the name; the second case is covered by the generated [[docs/reference/ENVIRONMENT]] |
| decisions | A `D-nn` in a note, or in a code comment, is not in [[docs/reference/DECISIONS]] | Fix the number or add the decision |
| migrations | A named migration number or file does not exist | Fix the number |
| generated | `docs/reference/ENVIRONMENT.md` differs from `.env.example` | `pnpm docs:env` |

Records (`docs/records/`) and `docs/archive/` are dated snapshots: they only get the frontmatter, wikilink and reachability checks (archive is exempt from reachability).

## The allowlist

`tools/dev/check-docs.allow.json` lists false positives, grouped by check, each with a `value` and a `reason`. Use it only when the note is right and the checker cannot know: a name the customer chooses, a file generated from local data, or history that records code deleted on a stated date. An entry that no longer matches anything fails the gate, so the list cannot go stale. Review its diff in every change.

## Which notes may be stale: `pnpm docs:stale`

There is no hand-kept map of notes to code. A note owns every existing `apps/`, `packages/`, `services/` or `tools/` path it names in backticks, the same paths the gate verifies. `pnpm docs:stale` lists `current` notes whose owned code was committed after the note was, oldest drift first. It ignores test files, generated notes and drift under a day (`--min-days N`).

- `pnpm docs:stale --since origin/main`: before a push or a review, the notes whose cited code changed in that range while the note did not. Read each one against the code, then fix it or add a `known-issues` line.
- `--strict` exits 1 when anything is listed, for a hook or CI step. It is off by default because a code change often leaves a note true.
- `--all` includes `stale` notes.

**Pre-push hook.** `pnpm hooks:install` (once per clone) points git at `.githooks/`; its `pre-push` runs `pnpm docs:stale --since <what the remote already has>` and prints the list. It never blocks a push.

It is a prompt to look, not proof. Only a note that cites code by path can be matched, so a guide that never names a file is never flagged.

## Not checked

Prose. The gate proves that names, paths, commands and numbers exist; it does not prove that a sentence about behaviour is true. A full audit of every note against the code is deferred until development resumes.
