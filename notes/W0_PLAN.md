# W0 build brief — for Claude Code

You are building repository boilerplate for the Week 0 gate of the MARSA
project. Read `PLAN.md` and `A-product-and-industry.pdf` in this directory
first for context, but note: **this task is scoped to Week 0 only.** Week 0
is a single throwaway measurement script that decides whether the rest of
PLAN.md's architecture is worth building. Do not build the real pipeline.

Environment setup (pyenv, Poetry install, `ANTHROPIC_API_KEY`) is already
done by the human. Do not touch environment configuration. Your job is the
repository contents only.

## Explicit non-goals — do not do these

- Do **not** create `src/marsa/` or any package structure. That's PLAN.md's
  weeks 1–2 walking skeleton, gated on this script passing. It doesn't
  exist yet.
- Do **not** set up Postgres, FastAPI, Alembic, S3, or any dependency from
  PLAN.md's stack table beyond what's already in `pyproject.toml`.
- Do **not** implement the `Extractor` Protocol, the hallucination guard,
  provenance bbox tracking, or the append-only assertion model. Week 0's
  script deliberately skips all of these — they're real, but premature here.
- Do **not** commit `.env` files, API keys, or any file containing real
  document contents from a real forwarder.
- Do **not** invent or fabricate sample booking-confirmation PDFs with
  realistic-looking carrier branding, letterhead, or logos — if smoke-test
  fixtures are needed before real documents arrive, generate plain-text
  or minimally-formatted mock content clearly labelled as synthetic in
  the filename and in a header comment, not something that could be
  mistaken for a real carrier document.

## What to build

### 1. Directory structure

```
marsa/
├── pyproject.toml              # already exists — verify, don't replace
├── .gitignore
├── README.md                   # repo-level orientation, see below
├── WEEK0.md                    # already exists — leave as-is
├── scripts/
│   └── phase0_accuracy.py      # already drafted — review, fix bugs, keep the same CLI contract
├── fixtures/
│   └── booking_confirmations/
│       ├── README.md           # already exists — leave as-is
│       ├── maersk/.gitkeep
│       ├── msc/.gitkeep
│       ├── cma_cgm/.gitkeep
│       ├── hapag_lloyd/.gitkeep
│       ├── one/.gitkeep
│       ├── cosco/.gitkeep
│       ├── evergreen/.gitkeep
│       └── oocl/.gitkeep
└── tests/
    └── test_phase0_accuracy.py
```

Carrier folder list above is a starting default (from the product doc's
named carriers plus common GCC-lane additions) — if the human tells you a
different top-8, use theirs instead. Each carrier folder should be empty
except a `.gitkeep` so the tree is committable before real PDFs exist.

### 2. `scripts/phase0_accuracy.py`

A draft already exists in this repo. Review it for correctness, but keep
its CLI contract stable (`--corpus`, `--model`, `--top-carriers`,
`--threshold` flags; same `expected.json` schema as documented in
`fixtures/booking_confirmations/README.md`). Refactor internals freely —
split into smaller functions, improve error messages — as long as:
- It runs with **zero PDFs in the corpus** and prints a clear message
  instead of crashing (this is the smoke test — see acceptance criteria).
- It never silently swallows an extraction error; every failure shows up
  in the printed table with the case ID and exception message.
- It makes no network call anywhere except the one `Anthropic.messages.create`
  call per document. No retries, no caching, no queue — this is Week 0.

### 3. `tests/test_phase0_accuracy.py`

Unit-test the **pure functions only** — `normalise_for_compare` and the
field-matching logic. These must run with `pytest` and pass with **no
`ANTHROPIC_API_KEY` set and no network access**, since CI and the human's
first `pytest` run shouldn't require live credentials. Do not attempt to
test `call_llm` or `extract_text` with mocks that fake a full PDF/LLM
round-trip — that's brittle and low-value at this stage. If you want
coverage on `extract_text`'s near-empty-text detection, write one small
real PDF fixture with almost no text (e.g. a blank page) rather than
mocking `pdfplumber`.

Cases worth covering in `normalise_for_compare`:
- `None` input returns `None`
- Same instant in different ISO-8601 representations (`Z` vs `+00:00`
  vs `+00:00` with different second-precision) compares equal
- A non-ISO garbage string doesn't crash — falls back to stripped
  string comparison

### 4. `.gitignore`

Standard Python/Poetry ignores (`__pycache__/`, `*.pyc`, `.venv/`,
`dist/`, `.pytest_cache/`) plus explicitly: `.env`, `*.pdf` under
`fixtures/booking_confirmations/**` (real carrier documents should never
be force-added to git even by accident — the human adds them deliberately
per case), and any `expected.json` is the one exception that **should**
be tracked (it's hand-labelled ground truth, not a real document).

### 5. `README.md` (repo root)

Short. State plainly: this repository is currently scoped to the Week 0
extraction-accuracy gate only. Point to `WEEK0.md` for the human process
(gathering documents, labelling, running the gate) and to `PLAN.md` for
the architecture this gate unlocks. Include one explicit sentence warning
against building `src/marsa/` before the gate passes — this file is a
guardrail for the next person (human or agent) who opens the repo.

## Acceptance criteria — verify all of these before finishing

1. `poetry install` succeeds against the existing `pyproject.toml`.
2. `poetry run pytest` passes with no environment variables set and no
   network access.
3. `poetry run python scripts/phase0_accuracy.py --corpus fixtures/booking_confirmations`
   runs to completion with an empty corpus and prints a message telling
   the human to populate it — exit code 1, not a stack trace.
4. The directory tree matches the layout above exactly.
5. `git status` shows nothing under `fixtures/booking_confirmations/**/*.pdf`
   as trackable — the `.gitignore` rule actually works. Test this by
   creating a throwaway `fixtures/booking_confirmations/maersk/test/input.pdf`
   with dummy bytes and confirming `git status` doesn't list it, then
   delete the throwaway file.

Stop and report back once all five pass. Do not proceed to Week 1's
walking skeleton, `src/marsa/`, or any pipeline module regardless of how
tempting it is to keep going — that decision belongs to the human, after
they've run the gate against real documents.
