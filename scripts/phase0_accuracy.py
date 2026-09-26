"""
Week 0 gate: can we extract the cutoff set reliably from real booking confirmations?

Usage:
    export AI_GATEWAY_API_KEY=...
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
"""

import argparse
import json
import os
import re
import sys
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pdfplumber
from dateutil import parser as dateutil_parser
from pydantic import ValidationError

from marsa.models import BookingConfirmation, CutoffSet

GATEWAY_URL = "https://ai-gateway.vercel.sh/v4/ai/evaluation-model"
MODEL_ID = "typesafe-ai/jev"

DATETIME_FIELDS = ["si_cutoff_utc", "vgm_cutoff_utc", "cy_cutoff_utc"]
BONUS_FIELDS = ["dg_cutoff_utc", "booking_cutoff_utc"]  # logged, not gating

# label + candidate-line keywords for each cutoff field. Candidate generation
# is pure regex/keyword matching — no model call — so this table *is* the
# extraction accuracy ceiling: Jev can only arbitrate among candidates found
# here, never recover one this table missed or mis-anchored. See WEEK0.md.
FIELD_KEYWORDS: dict[str, tuple[str, list[str]]] = {
    "si_cutoff_utc": (
        "Shipping Instruction (SI) cut-off",
        ["shipping instruction", "si cut-off", "si cutoff"],
    ),
    "vgm_cutoff_utc": ("VGM cut-off", ["vgm"]),
    "cy_cutoff_utc": (
        "CY / gate-in cut-off",
        ["cy cut-off", "cy cutoff", "cy /", "gate-in"],
    ),
    "dg_cutoff_utc": (
        "DG (dangerous goods) cut-off",
        ["dg cut-off", "dg cutoff", "dangerous goods"],
    ),
    "booking_cutoff_utc": (
        "booking cut-off",
        ["booking cutoff", "booking cut-off", "booking accepted"],
    ),
}

# Port of Loading LOCODE -> fixed UTC offset in hours. All cutoffs on a
# booking confirmation are expressed in POL local time. Only ports actually
# seen in the corpus need to be here; an unknown code fails the case loudly
# (see run_case) rather than guessing.
PORT_UTC_OFFSET_HOURS: dict[str, int] = {
    "AEJEA": 4,  # Jebel Ali, UAE
    "SAJED": 3,  # Jeddah, Saudi Arabia
    "QAHAM": 3,  # Hamad Port, Qatar
}

DATE_RE = re.compile(r"\b\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4},?\s+\d{1,2}:\d{2}\b")
POL_LOCODE_RE = re.compile(
    r"(?:Port of Loading|POL|Loading Port)[:\s]+.*?\(([A-Za-z]{5})\)", re.IGNORECASE
)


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


ENV_FILE = Path(__file__).resolve().parent.parent / ".env"


def load_api_key() -> str:
    key = os.environ.get("AI_GATEWAY_API_KEY")
    if key:
        return key
    if ENV_FILE.exists():
        for line in ENV_FILE.read_text().splitlines():
            line = line.strip()
            if line.startswith("AI_GATEWAY_API_KEY="):
                key = line.split("=", 1)[1].strip()
                if key:
                    return key
    print(f"error: AI_GATEWAY_API_KEY not set (checked env and {ENV_FILE})", file=sys.stderr)
    sys.exit(1)


def jev_evaluate(state: str, questions: dict, api_key: str) -> dict:
    body = {"state": state, "questions": questions}
    request = urllib.request.Request(
        GATEWAY_URL,
        data=json.dumps(body).encode("utf-8"),
        method="POST",
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "ai-gateway-protocol-version": "0.0.1",
            "ai-evaluation-model-specification-version": "4",
            "ai-model-id": MODEL_ID,
        },
    )
    with urllib.request.urlopen(request) as response:
        return json.loads(response.read())


def find_pol_offset_hours(raw_text: str) -> int:
    match = POL_LOCODE_RE.search(raw_text)
    if not match:
        raise ValueError("no Port of Loading LOCODE found in text")
    code = match.group(1).upper()
    if code not in PORT_UTC_OFFSET_HOURS:
        raise ValueError(
            f"unknown port LOCODE {code!r} — add it to PORT_UTC_OFFSET_HOURS"
        )
    return PORT_UTC_OFFSET_HOURS[code]


def find_candidates(raw_text: str) -> dict[str, list[str]]:
    """Deterministic: every date/time-looking line, tagged to a field by
    keyword proximity. No model call in this function."""
    candidates: dict[str, list[str]] = {f: [] for f in FIELD_KEYWORDS}
    for line in raw_text.splitlines():
        date_match = DATE_RE.search(line)
        if not date_match:
            continue
        lowered = line.lower()
        for field_name, (_, keywords) in FIELD_KEYWORDS.items():
            if any(kw in lowered for kw in keywords):
                candidates[field_name].append(date_match.group(0))
    return candidates


def resolve_fields(
    raw_text: str, candidates: dict[str, list[str]], api_key: str
) -> dict[str, str | None]:
    """Jev arbitrates only where the deterministic step couldn't decide:
    one boolean question to grade a lone candidate, one choice question to
    pick between several. A field with zero candidates never reaches Jev —
    it's already null. All questions for a case are bundled into one
    gateway call."""
    questions: dict[str, dict] = {}
    for field_name, values in candidates.items():
        if not values:
            continue
        label, _ = FIELD_KEYWORDS[field_name]
        if len(values) == 1:
            questions[field_name] = {
                "type": "boolean",
                "instructions": (
                    f"Does this text correctly state that '{values[0]}' is "
                    f"the {label} time (not a different cutoff, and not the "
                    f"vessel's ETD)?"
                ),
            }
        else:
            criteria = {f"opt_{i}": v for i, v in enumerate(values)}
            criteria["opt_none"] = "none of these is the correct value"
            questions[field_name] = {
                "type": "choice",
                "instructions": f"Which of these values is the {label} time stated in this text?",
                "criteria": criteria,
            }

    resolved: dict[str, str | None] = {f: None for f in candidates}
    if not questions:
        return resolved

    response = jev_evaluate(raw_text, questions, api_key)
    answers = response.get("answers", {})
    for field_name, values in candidates.items():
        answer = answers.get(field_name)
        if answer is None:
            continue
        if answer["type"] == "boolean":
            if answer["probability"] >= 0.5:
                resolved[field_name] = values[0]
        elif answer["type"] == "choice":
            choice_key = answer["choice"]
            if choice_key != "opt_none":
                resolved[field_name] = values[int(choice_key.split("_", 1)[1])]
    return resolved


def normalise_local_datetime(date_str: str | None, offset_hours: int) -> str | None:
    if date_str is None:
        return None
    local_naive = dateutil_parser.parse(date_str)
    local_aware = local_naive.replace(tzinfo=timezone(timedelta(hours=offset_hours)))
    return local_aware.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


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
