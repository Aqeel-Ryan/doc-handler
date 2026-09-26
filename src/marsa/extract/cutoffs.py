"""Deterministic cutoff candidates + Jev arbitration + UTC normalisation.

Candidate generation is pure regex/keyword matching; Jev only arbitrates
among the candidates found here (see WEEK0.md §4)."""

import re
from datetime import timedelta, timezone

from dateutil import parser as dateutil_parser

from marsa.extract.jev import jev_evaluate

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
# seen in the corpus need to be here; an unknown code fails loudly rather
# than guessing.
PORT_UTC_OFFSET_HOURS: dict[str, int] = {
    "AEJEA": 4,  # Jebel Ali, UAE
    "SAJED": 3,  # Jeddah, Saudi Arabia
    "QAHAM": 3,  # Hamad Port, Qatar
}

DATE_RE = re.compile(r"\b\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4},?\s+\d{1,2}:\d{2}\b")
POL_LOCODE_RE = re.compile(
    r"(?:Port of Loading|POL|Loading Port)[:\s]+.*?\(([A-Za-z]{5})\)", re.IGNORECASE
)


class PolNotFoundError(ValueError):
    def __init__(self):
        super().__init__("no Port of Loading LOCODE found in text")


class UnknownPortError(ValueError):
    def __init__(self, locode: str):
        self.locode = locode
        super().__init__(
            f"unknown port LOCODE {locode!r} — add it to PORT_UTC_OFFSET_HOURS"
        )


def find_pol_locode(raw_text: str) -> str:
    match = POL_LOCODE_RE.search(raw_text)
    if not match:
        raise PolNotFoundError()
    return match.group(1).upper()


def find_pol_offset_hours(raw_text: str) -> int:
    code = find_pol_locode(raw_text)
    if code not in PORT_UTC_OFFSET_HOURS:
        raise UnknownPortError(code)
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


def build_questions(candidates: dict[str, list[str]]) -> dict[str, dict]:
    """One boolean question to grade a lone candidate, one choice question to
    pick between several. A field with zero candidates gets no question —
    it's already null."""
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
    return questions


def apply_answers(
    candidates: dict[str, list[str]], answers: dict[str, dict]
) -> dict[str, str | None]:
    """Map Jev's answers back onto the candidate values. Raises KeyError /
    ValueError / TypeError if an answer isn't the shape Jev documents."""
    resolved: dict[str, str | None] = {f: None for f in candidates}
    for field_name, values in candidates.items():
        answer = answers.get(field_name)
        if answer is None or not values:  # ignore answers to questions never asked
            continue
        if answer["type"] == "boolean":
            if answer["probability"] >= 0.5:
                resolved[field_name] = values[0]
        elif answer["type"] == "choice":
            choice_key = answer["choice"]
            if choice_key != "opt_none":
                resolved[field_name] = values[int(choice_key.split("_", 1)[1])]
    return resolved


def resolve_fields(
    raw_text: str, candidates: dict[str, list[str]], api_key: str
) -> dict[str, str | None]:
    """Jev arbitrates only where the deterministic step couldn't decide. All
    questions for a case are bundled into one gateway call."""
    questions = build_questions(candidates)
    if not questions:
        return {f: None for f in candidates}
    response = jev_evaluate(raw_text, questions, api_key)
    return apply_answers(candidates, response.get("answers", {}))


def normalise_local_datetime(date_str: str | None, offset_hours: int) -> str | None:
    if date_str is None:
        return None
    local_naive = dateutil_parser.parse(date_str)
    local_aware = local_naive.replace(tzinfo=timezone(timedelta(hours=offset_hours)))
    return local_aware.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
