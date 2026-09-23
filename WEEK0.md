# Starting to write code — the actual sequence

Don't start on `src/marsa/`. Everything in PLAN.md's module list is downstream
of one two-day measurement. Do this first, in this order:

## 1. Environment (10 minutes)

```bash
pyenv install 3.12.7          # if not already installed
pyenv local 3.12.7
curl -sSL https://install.python-poetry.org | python3 -
poetry install
export ANTHROPIC_API_KEY=sk-ant-...
```

## 2. Gather the corpus (this is the actual work — budget the two days)

Collect 5 real booking confirmations from each of your top 8 carriers into
`fixtures/booking_confirmations/<carrier>/<case_id>/input.pdf`, per the
README in that folder. Pull from real files, not sample templates —
you're measuring how each carrier's actual layout behaves, not whether
extraction works in principle.

## 3. Hand-label the ground truth

For each case, write `expected.json` next to `input.pdf`. This is a human
reading the PDF once and writing down what it says, converted to UTC. See
`fixtures/booking_confirmations/README.md` for the exact schema and rules.

Two days of gathering + labelling is the whole cost of this step. It's the
best money spent in the entire project, because everything else assumes
this works.

## 4. Run the gate

```bash
poetry run python scripts/phase0_accuracy.py \
    --corpus fixtures/booking_confirmations \
    --top-carriers maersk,msc,cma_cgm,hapag_lloyd
```

Reads exit code 0/1. Prints a per-carrier, per-field accuracy table so you
can see *which* carrier or *which* field is dragging the number down, not
just the pass/fail.

## 5. What the result means

- **>= 95% on si/vgm/cy cutoffs for the top 4 carriers** — proceed to
  PLAN.md's weeks 1–2 walking skeleton. That's where `src/marsa/`, the
  `import-linter` boundary contract, and the append-only assertion store
  actually start getting built.
- **Below 95%** — stop before writing pipeline code. Look at the per-field
  breakdown first: if one carrier is dragging the average down, the fix
  might just be dropping that carrier from the "top 4" gating set rather
  than a fundamentally different extraction approach. If it's failing
  broadly, that's the signal to revisit the text-layer-first design in
  PLAN.md §2 before committing to it.

## What this script deliberately throws away

It skips the hallucination guard's hard-reject behaviour, the provenance
bbox tracking, the `Extractor` Protocol, and the append-only assertion
model — all real parts of the eventual pipeline (PLAN.md §1–§2), all
irrelevant to the one question Week 0 exists to answer. Don't extend this
script; once the gate passes, this corpus becomes `fixtures/extract/` test
fixtures for the real `extract` module, and this script gets deleted.
