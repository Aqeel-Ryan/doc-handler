"""
Week 0 gate: can we extract the cutoff set reliably from real booking confirmations?

Usage:
    export JEV_KEY=...   # TypeSafe API key (or put it in .env)
    poetry run python scripts/phase0_accuracy.py \
        --corpus fixtures/booking_confirmations \
        --top-carriers maersk,msc,cma_cgm,hapag_lloyd

Exit code 0 = gate passed (>=95% exact match on si/vgm/cy cutoffs for the
named top carriers). Exit code 1 = gate failed. Per PLAN.md: fail this and
stop — revisit the architecture before building on it.

This script is intentionally NOT part of src/marsa/. It throws away every
abstraction (Extractor Protocol, provenance tracking) except the one thing
worth testing this early: can a deterministic-candidates + Jev-arbitration
pipeline get the cutoff datetime fields right, with no general-purpose LLM
call anywhere in the path (see WEEK0.md §4 for the pipeline description).
The pipeline steps themselves live in marsa.extract so the API can share them.
"""

import argparse
import sys
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path

from pydantic import ValidationError

from marsa.extract import (
    extract_text,
    find_candidates,
    find_pol_offset_hours,
    get_api_key,
    normalise_local_datetime,
    resolve_fields,
)
from marsa.extract.jev import ENV_FILE
from marsa.models import BookingConfirmation, CutoffSet

DATETIME_FIELDS = ["si_cutoff_utc", "vgm_cutoff_utc", "cy_cutoff_utc"]
BONUS_FIELDS = ["dg_cutoff_utc", "booking_cutoff_utc"]  # logged, not gating


@dataclass
class CaseResult:
    carrier: str
    case_id: str
    field_matches: dict[str, bool | None] = field(default_factory=dict)
    extracted: dict | None = None
    expected: dict | None = None
    error: str | None = None


def load_api_key() -> str:
    key = get_api_key()
    if key:
        return key
    print(f"error: JEV_KEY not set (checked env and {ENV_FILE})", file=sys.stderr)
    sys.exit(1)


def normalise_for_compare(value: str | None) -> str | None:
    if not value:
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00")).isoformat()
    except ValueError:
        return value.strip()


def field_match(expected: dict, extracted: dict, field_name: str) -> bool | None:
    """None means the field isn't applicable to this document (expected is
    null) and shouldn't count toward accuracy either way."""
    exp_val = normalise_for_compare(expected.get(field_name))
    if exp_val is None:
        return None
    got_val = normalise_for_compare(extracted.get(field_name))
    return exp_val == got_val


def run_case(api_key: str, case_dir: Path, carrier: str) -> CaseResult:
    case_id = case_dir.name
    result = CaseResult(carrier=carrier, case_id=case_id)

    expected_path = case_dir / "expected.json"
    pdf_path = case_dir / "input.pdf"
    if not expected_path.exists() or not pdf_path.exists():
        result.error = "missing input.pdf or expected.json"
        return result

    # A bad label is reported, not silently compared — it would skew the gate.
    try:
        expected = BookingConfirmation.model_validate_json(
            expected_path.read_text()
        ).model_dump(mode="json")
    except ValidationError as exc:
        result.error = f"invalid expected.json: {exc}"
        return result
    result.expected = expected

    try:
        raw_text = extract_text(pdf_path)
        offset_hours = find_pol_offset_hours(raw_text)
        candidates = find_candidates(raw_text)
        resolved = resolve_fields(raw_text, candidates, api_key)
        extracted = CutoffSet.model_validate({
            field_name: normalise_local_datetime(date_str, offset_hours)
            for field_name, date_str in resolved.items()
        }).model_dump(mode="json")
    except (
        Exception
    ) as exc:  # noqa: BLE001 — Week 0 wants to see every failure mode
        result.error = f"{type(exc).__name__}: {exc}"
        return result

    result.extracted = extracted
    for f in DATETIME_FIELDS + BONUS_FIELDS:
        result.field_matches[f] = field_match(expected, extracted, f)
    return result


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--corpus", type=Path, default=Path("fixtures/booking_confirmations"))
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

    top_carriers = set(args.top_carriers.split(","))

    case_dirs: list[tuple[str, Path]] = []
    for carrier_dir in sorted(args.corpus.iterdir()):
        if not carrier_dir.is_dir():
            continue
        carrier = carrier_dir.name
        for case_dir in sorted(carrier_dir.iterdir()):
            if case_dir.is_dir():
                case_dirs.append((carrier, case_dir))

    if not case_dirs:
        print("Corpus directory exists but has no cases in it yet. See "
              "fixtures/booking_confirmations/README.md for how to build it "
              "before running this script.")
        return 1

    api_key = load_api_key()
    results: list[CaseResult] = []
    for carrier, case_dir in case_dirs:
        print(f"  extracting {carrier}/{case_dir.name} ...", file=sys.stderr)
        results.append(run_case(api_key, case_dir, carrier))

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
