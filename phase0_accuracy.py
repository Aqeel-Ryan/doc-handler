"""
Week 0 gate: can we extract the cutoff set reliably from real booking confirmations?

Usage:
    export ANTHROPIC_API_KEY=sk-ant-...
    poetry run python scripts/phase0_accuracy.py \
        --corpus fixtures/booking_confirmations \
        --top-carriers maersk,msc,cma_cgm,hapag_lloyd

Exit code 0 = gate passed (>=95% exact match on si/vgm/cy cutoffs for the
named top carriers). Exit code 1 = gate failed. Per PLAN.md: fail this and
stop — revisit the architecture before building on it.

This script is intentionally NOT part of src/marsa/. It throws away every
abstraction (Extractor Protocol, provenance tracking, hallucination guard
as a hard reject) except the one thing worth testing this early: can an
LLM reading the raw text layer get the datetime fields right.
"""

import argparse
import json
import os
import re
import sys
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path

import pdfplumber
from anthropic import Anthropic

DATETIME_FIELDS = ["si_cutoff_utc", "vgm_cutoff_utc", "cy_cutoff_utc"]
BONUS_FIELDS = ["dg_cutoff_utc", "booking_cutoff_utc"]  # logged, not gating

EXTRACTION_SCHEMA = """Return ONLY a JSON object, no markdown fences, no commentary, with these
exact keys. Use null for any field not present on the document. All datetime
values must be normalised to UTC in ISO 8601 format (e.g. "2026-10-08T06:00:00Z").
If a field is a local time on the document, convert it using the timezone that
document's port of loading implies, and note your assumption is best-effort.

{
  "vessel": string | null,
  "voyage": string | null,
  "etd_utc": string | null,
  "si_cutoff_utc": string | null,
  "vgm_cutoff_utc": string | null,
  "cy_cutoff_utc": string | null,
  "dg_cutoff_utc": string | null,
  "booking_cutoff_utc": string | null
}"""


@dataclass
class CaseResult:
    carrier: str
    case_id: str
    field_matches: dict[str, bool | None] = field(default_factory=dict)
    extracted: dict | None = None
    expected: dict | None = None
    error: str | None = None


def extract_text(pdf_path: Path) -> str:
    """Text-layer extraction. No vision fallback in Week 0 — a booking
    confirmation that needs OCR is itself a finding worth recording, not
    silently patched over."""
    with pdfplumber.open(pdf_path) as pdf:
        text = "\n".join(page.extract_text() or "" for page in pdf.pages)
    if len(text.strip()) < 100:
        raise ValueError(
            "near-empty text layer — this looks like a scan; log it, "
            "don't route it through vision silently for this measurement"
        )
    return text


def call_llm(client: Anthropic, model: str, raw_text: str) -> dict:
    response = client.messages.create(
        model=model,
        max_tokens=1024,
        temperature=0,
        system=EXTRACTION_SCHEMA,
        messages=[{"role": "user", "content": raw_text}],
    )
    text = "".join(block.text for block in response.content if block.type == "text")
    text = re.sub(r"^```json\s*|\s*```$", "", text.strip())
    return json.loads(text)


def normalise_for_compare(value: str | None) -> str | None:
    if not value:
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00")).isoformat()
    except ValueError:
        return value.strip()


def run_case(client: Anthropic, model: str, case_dir: Path, carrier: str) -> CaseResult:
    case_id = case_dir.name
    result = CaseResult(carrier=carrier, case_id=case_id)

    expected_path = case_dir / "expected.json"
    pdf_path = case_dir / "input.pdf"
    if not expected_path.exists() or not pdf_path.exists():
        result.error = "missing input.pdf or expected.json"
        return result

    expected = json.loads(expected_path.read_text())
    result.expected = expected

    try:
        raw_text = extract_text(pdf_path)
        extracted = call_llm(client, model, raw_text)
    except Exception as exc:  # noqa: BLE001 — Week 0 wants to see every failure mode
        result.error = f"{type(exc).__name__}: {exc}"
        return result

    result.extracted = extracted
    for f in DATETIME_FIELDS + BONUS_FIELDS:
        exp_val = normalise_for_compare(expected.get(f))
        got_val = normalise_for_compare(extracted.get(f))
        if exp_val is None:
            result.field_matches[f] = None  # not applicable to this document
        else:
            result.field_matches[f] = exp_val == got_val
    return result


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--corpus", type=Path, default=Path("fixtures/booking_confirmations"))
    parser.add_argument("--model", default=os.environ.get("MARSA_MODEL", "claude-sonnet-5"))
    parser.add_argument(
        "--top-carriers",
        default="maersk,msc,cma_cgm,hapag_lloyd",
        help="comma-separated carrier slugs the 95% gate is measured against",
    )
    parser.add_argument("--threshold", type=float, default=0.95)
    args = parser.parse_args()

    if not args.corpus.exists():
        print(f"No corpus at {args.corpus}. See fixtures/booking_confirmations/README.md "
              f"for how to build it before running this script.")
        return 1

    client = Anthropic()
    top_carriers = set(args.top_carriers.split(","))
    results: list[CaseResult] = []

    for carrier_dir in sorted(args.corpus.iterdir()):
        if not carrier_dir.is_dir():
            continue
        carrier = carrier_dir.name
        for case_dir in sorted(carrier_dir.iterdir()):
            if not case_dir.is_dir():
                continue
            print(f"  extracting {carrier}/{case_dir.name} ...", file=sys.stderr)
            results.append(run_case(client, args.model, case_dir, carrier))

    if not results:
        print("Corpus directory exists but has no cases in it yet.")
        return 1

    # --- per-carrier, per-field accuracy table ---
    carriers = sorted({r.carrier for r in results})
    print("\ncarrier            field              correct / total   accuracy")
    print("-" * 68)
    gate_correct, gate_total = 0, 0
    for carrier in carriers:
        carrier_results = [r for r in results if r.carrier == carrier]
        errored = [r for r in carrier_results if r.error]
        for r in errored:
            print(f"{carrier:<18} {'(extraction error)':<18} {r.case_id}: {r.error}")
        for f in DATETIME_FIELDS + BONUS_FIELDS:
            applicable = [r for r in carrier_results if r.field_matches.get(f) is not None]
            correct = sum(1 for r in applicable if r.field_matches[f])
            total = len(applicable)
            if total == 0:
                continue
            acc = correct / total
            marker = "*" if f in BONUS_FIELDS else " "
            print(f"{carrier:<18} {f:<18} {correct:>3} / {total:<10} {acc:>6.1%} {marker}")
            if f in DATETIME_FIELDS and carrier in top_carriers:
                gate_correct += correct
                gate_total += total
    print("-" * 68)
    print("* bonus field, logged only — not part of the gate")

    if gate_total == 0:
        print(f"\nNo cases found for the gating carriers ({args.top_carriers}). "
              f"Fill out the corpus before this measurement means anything.")
        return 1

    gate_accuracy = gate_correct / gate_total
    passed = gate_accuracy >= args.threshold
    print(f"\nGATE — si/vgm/cy cutoff exact-match for [{args.top_carriers}]: "
          f"{gate_correct}/{gate_total} = {gate_accuracy:.1%} "
          f"(need >= {args.threshold:.0%})")
    print("PASS — proceed to the walking skeleton (PLAN.md weeks 1-2)." if passed
          else "FAIL — stop. Revisit the extraction/architecture approach before writing pipeline code.")
    return 0 if passed else 1


if __name__ == "__main__":
    raise SystemExit(main())
