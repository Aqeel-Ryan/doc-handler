# CLAUDE.md

MARSA: reads every document on a sea-freight shipment, cross-checks them, and turns each disagreement into a problem with an owner, a deadline and a drafted message. TypeScript monorepo (`apps/`, `packages/`, `tools/`, `services/`). Project overview: `README.md`.

## Docs: read little, in this order

The docs are an Obsidian vault (the repo root). Don't read them all; most are history.

1. Start at `docs/README.md`. Its "What are you doing?" table names the one to three notes for a task.
2. Before opening a note, read only its frontmatter (the first ~12 lines): `summary`, `status`, `known-issues`.
   - `status: current`: trust it, but check each `known-issues` entry against the code before relying on that part.
   - `status: stale`: useful background; verify anything you act on against the code.
   - `status: archived` (everything in `docs/archive/`): history. Don't act on it, and don't read it unless asked or a code comment cites it.
3. Folders by kind: `docs/reference/` (rules and facts), `docs/guides/` (how-to), `docs/plans/` (intent, not a description of the code), `docs/records/` (true on their date), `docs/archive/`.
4. `docs/reference/DECISIONS.md` overrides `docs/reference/SPEC.md` wherever they disagree. Search it for the D-number a code comment cites rather than reading it end to end.

## Docs: when you write or change them

- New note: put it in the folder for its kind and start it with frontmatter in this order: `type`, `status`, `summary` (one line), optional `known-issues`, `aliases` and `tags` (`marsa/...`). Then add it to the right row or list in `docs/README.md`.
- Link with wikilinks from the vault root, without `.md`: `[[docs/reference/DECISIONS]]`, `[[services/ocr/README]]`. Several notes are named README, so never use a bare `[[README]]` except for the root one. Inside a table cell, write the alias separator as `\|`.
- When something you change makes a note wrong, fix the note, or add a `known-issues` entry if you can't fix it now. When a plan is done, set `status: archived` and move it to `docs/archive/`.
- Generated notes: don't edit them by hand.
  - `docs/reference/DOCUMENT-FIELDS.md`: edit `packages/kernel/src/catalogue.ts` (frontmatter in `catalogue-doc.ts`), then run `pnpm docs:fields`. A unit test fails if they drift.
  - `docs/reference/ENVIRONMENT.md`: edit `.env.example`, then run `pnpm docs:env`.
  - `docs/design/built/*.md`: written by `tools/dev/*-check.ts`.
  - The results section of `docs/plans/OCR-BAKEOFF.md`: written by `pnpm ocr:bakeoff`, between its markers.
- Moving a note: update every `docs/...` path in code comments, `.env.example` and the scripts above too (`git grep "docs/<NAME>"`). Exception: never edit an applied migration in `packages/db/migrations/`, even a comment (`docs/reference/MIGRATIONS-RULE.md`).

## Docs: the gate

`pnpm lint` runs `tools/dev/check-docs.mjs` (also `pnpm docs:check`). It fails on a note with bad frontmatter, a wikilink that does not resolve, a note not linked from `docs/README.md`, a code path, `pnpm` script, env var, D-number or migration that does not exist, and a drifted generated note. A false positive goes in `tools/dev/check-docs.allow.json` with a reason; an entry that stops matching also fails. Records and `docs/archive/` skip the code checks.

## Knowledge graph

If `graphify-out/graph.json` exists (it is gitignored, so it is local to one machine), use it first for questions about the codebase's architecture, how files and modules relate, "how does X work" or "what connects to Y":

```
graphify query "<question>"
```

Only fall back to grepping or reading files if the graph doesn't have the answer, or if the question is about something added since the graph was last built (run `/graphify --update` to refresh it).
