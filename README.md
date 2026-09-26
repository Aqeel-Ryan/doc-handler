# doc-handler

This repository is currently scoped to the **Week 0 extraction-accuracy
gate only** — a throwaway measurement that decides whether the rest of the
MARSA architecture is worth building.

- See `WEEK0.md` for the human process: gathering booking confirmations,
  hand-labelling ground truth, and running the gate script.
- See `notes/PLAN.md` for the architecture this gate unlocks.

**The only part of `src/marsa/` started so far is `src/marsa/models/` (the
Pydantic schemas that `expected.json` labels and the extracted output must
satisfy). Do not build any other part of the production pipeline before
the Week 0 gate passes on real documents.** That decision belongs to the
human running the gate, not to whoever opens this repo next.
