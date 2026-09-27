# Starting to write code — the actual sequence

Don't start on `src/marsa/`. Everything in PLAN.md's module list is downstream
of one two-day measurement. Do this first, in this order:

## 1. Environment (10 minutes)

```bash
pyenv install 3.12.7          # if not already installed
pyenv local 3.12.7
curl -sSL https://install.python-poetry.org | python3 -
poetry install
export JEV_KEY=...   # TypeSafe API key, for Jev (or put it in .env)
# Jev rate limit / model / retries: config/jev.toml (rpm = 1200 by default)
```

No `ANTHROPIC_API_KEY` is needed for this gate. The Week 0 pipeline does not
call a general-purpose LLM anywhere — see step 4.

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

The pipeline, with no general-purpose LLM call anywhere in it:

1. **Text layer** — `pdfplumber`, same as before.
2. **Candidate generation (deterministic, regex only)** — every date/time-
   looking span in the text becomes a candidate, tagged to a field
   (`si_cutoff_utc`, `vgm_cutoff_utc`, ...) by looking up the label before
   it in the carrier terminology registry
   (`registry/carrier_cutoff_terms.yaml`, carrier detected from the document
   header). Labels the registry can't map — `review_needed`, not listed, or
   unknown carrier — are never guessed; they go to the extraction-improvement
   queue (`var/review_queue.jsonl`) and are counted separately in the
   accuracy output. A field with zero candidates is `null` — decided in
   code, before any network call.
3. **Jev (`jev-latest`, direct via the TypeSafe API / `typesafe-sdk`)** resolves what the
   regex couldn't decide on its own, one bundled call per case, paced by
   the global `rpm` in `config/jev.toml`:
   - one candidate for a field → a `noul` (yes/no) question for a confidence
     score on that candidate (Jev isn't picking, just grading);
   - more than one candidate → a `choice` question over the literal
     candidate strings, so Jev picks which one, with a probability.
   Jev never generates a value — it only scores or selects among what the
   regex already found in the source text.
4. **Normalisation (deterministic)** — whatever string Jev settles on is
   parsed with `dateutil` and converted from POL-local time to UTC using a
   small hardcoded LOCODE→timezone table built from the corpus's actual
   ports.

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
  broadly, check whether it's the regex/keyword candidate-and-label
  matching missing or mis-anchoring values (step 2) versus Jev choosing
  wrong between candidates it was actually given (step 3) — those call for
  different fixes, and the per-field table should tell you which.

## What this script deliberately throws away

It skips the provenance bbox tracking, the `Extractor` Protocol, and the
append-only assertion model — all real parts of the eventual pipeline
(PLAN.md §1–§2), all irrelevant to the one question Week 0 exists to
answer. Don't extend this script; once the gate passes, this corpus
becomes `fixtures/extract/` test fixtures for the real `extract` module,
and this script gets deleted.

**The ceiling of this approach, specifically:** the regex/keyword
candidate-and-label matching in step 2 *is* the extraction accuracy
ceiling. Jev can only arbitrate among candidates that step 2 actually
surfaced and tagged to the right field — it cannot recover a value the
regex missed entirely or anchored to the wrong label. Whether that
heuristic holds up is exactly what running this gate against real
carrier layouts (not just the clean `synthetic_test` fixtures) is for.
