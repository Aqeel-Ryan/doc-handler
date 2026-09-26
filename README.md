# doc-handler

This repository is currently scoped to the **Week 0 extraction-accuracy
gate only** — a throwaway measurement that decides whether the rest of the
MARSA architecture is worth building.

- See `WEEK0.md` for the human process: gathering booking confirmations,
  hand-labelling ground truth, and running the gate script.
- See `notes/PLAN.md` for the architecture this gate unlocks.

**The parts of `src/marsa/` started so far are `models/` (the Pydantic
schemas that `expected.json` labels and the extracted output must satisfy),
`extract/` (the Week 0 pipeline steps, shared by the gate script and the
API) and `api/` (a FastAPI layer over them, added by the human running the
gate). Do not build any other part of the production pipeline before the
Week 0 gate passes on real documents.** That decision belongs to the human
running the gate, not to whoever opens this repo next.

## Running the API

```
poetry run uvicorn marsa.api.app:app --reload    # docs at http://127.0.0.1:8000/docs
```

| Endpoint | What it does |
|---|---|
| `GET /health` | liveness + whether `AI_GATEWAY_API_KEY` is configured |
| `POST /extract/text` | multipart `file` (PDF) → raw text layer; no Jev call |
| `POST /jev/resolve` | JSON `{text, candidates?}` → Jev's pick per cutoff field (document-local time) |
| `POST /extract/cutoffs` | multipart `file` (PDF) → full workflow → UTC `CutoffSet` |

```
curl -F file=@fixtures/booking_confirmations/synthetic_test/case_01/input.pdf \
     localhost:8000/extract/cutoffs
```

Errors always come back as `{"error": {"code", "message", "detail"}}`. The
codes and their HTTP statuses are defined in `src/marsa/api/errors.py`
(`ErrorCode`) and listed per endpoint in `/docs`.
